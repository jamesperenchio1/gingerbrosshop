import { Redis } from '@upstash/redis';

/**
 * Durable record of which post-payment side effects have already happened for
 * an order: `effect:<sessionId>:<name>` = ISO timestamp of the successful run.
 *
 * `claimOnce` (idempotency.ts) is a *lease*: it stops two deliveries that are in
 * flight together from both emailing the seller, but it expires after 30 days.
 * That is the wrong lifetime for "this customer was already thanked": Stripe
 * can retry a webhook for up to three days, and the reconciliation cron can
 * replay a months-old session on demand. A replay after the claim has expired
 * used to send the email / grant the credit again.
 *
 * So effects are recorded here **without a TTL**, and only after the action
 * succeeded. The claim stays as the concurrency interlock; this is the durable
 * evidence.
 *
 * Everything here fails open, like the claim store: with Redis unavailable a
 * duplicate email is possible, but a paid order must never be blocked because
 * a bookkeeping key could not be written. Failures are logged loudly because
 * that is the only signal the shop gets.
 */

const EFFECT_PREFIX = 'effect:';

let client: Redis | null = null;
let clientResolved = false;

function redis(): Redis | null {
  if (clientResolved) return client;
  clientResolved = true;
  // Redis.fromEnv() throws when neither the Upstash nor the Vercel KV
  // variables are present (local dev, preview without the integration).
  try {
    client = Redis.fromEnv();
  } catch {
    client = null;
  }
  return client;
}

const effectKey = (id: string, effect: string) => `${EFFECT_PREFIX}${id}:${effect}`;

/** Record that `effect` for `id` completed. Never throws. */
export async function markEffect(id: string, effect: string): Promise<void> {
  const r = redis();
  if (!r) {
    console.warn(`[effects] Redis not configured; "${effect}" for ${id} is not recorded`);
    return;
  }
  try {
    await r.set(effectKey(id, effect), new Date().toISOString());
  } catch (err) {
    console.warn(`[effects] could not record "${effect}" for ${id}:`, err);
  }
}

/**
 * True when `effect` for `id` already completed.
 *
 * Fails open (returns false) when Redis is unavailable: the alternative is
 * skipping the seller notification for a real order, which is worse than the
 * chance of a duplicate.
 */
export async function hasEffect(id: string, effect: string): Promise<boolean> {
  const r = redis();
  if (!r) {
    console.warn(`[effects] Redis not configured; cannot tell whether "${effect}" for ${id} ran`);
    return false;
  }
  try {
    return (await r.get(effectKey(id, effect))) != null;
  } catch (err) {
    console.warn(`[effects] could not read "${effect}" for ${id}:`, err);
    return false;
  }
}

/**
 * Every recorded effect for one order, as `{ name: timestamp }`. For debugging
 * and tests only — it uses KEYS, which is slow on a large keyspace.
 */
export async function getEffects(id: string): Promise<Record<string, string>> {
  const r = redis();
  if (!r) return {};
  try {
    const prefix = `${EFFECT_PREFIX}${id}:`;
    const keys = await r.keys(`${prefix}*`);
    if (!keys || keys.length === 0) return {};
    const values = await r.mget<(string | null)[]>(...keys);
    const out: Record<string, string> = {};
    keys.forEach((key, i) => {
      const value = values?.[i];
      if (value != null) out[key.slice(prefix.length)] = value;
    });
    return out;
  } catch (err) {
    console.warn(`[effects] could not list effects for ${id}:`, err);
    return {};
  }
}
