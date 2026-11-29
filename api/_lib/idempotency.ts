import { Redis } from '@upstash/redis';

/**
 * Idempotency guards for side effects that must happen at most once per Stripe
 * object, even when Stripe redelivers an event (it retries on any non-2xx and
 * can deliver the same event more than once).
 *
 * The pattern is *claim, act, undo on failure*: if the action cannot be
 * completed we release the claim so the next delivery retries it. When Redis is
 * not configured we let the action run (failing open is better than never
 * emailing the merchant) but log loudly, because in that state duplicates are
 * possible.
 */

let client: Redis | null = null;
let clientResolved = false;

function redis(): Redis | null {
  if (clientResolved) return client;
  clientResolved = true;
  try {
    client = Redis.fromEnv();
  } catch {
    client = null;
  }
  return client;
}

const DEFAULT_TTL_SECONDS = 60 * 60 * 24 * 30;

/** Returns true when this caller owns the action, false when it already ran. */
export async function claimOnce(key: string, ttlSeconds = DEFAULT_TTL_SECONDS): Promise<boolean> {
  const r = redis();
  if (!r) {
    console.warn(`[idempotency] Redis not configured; "${key}" is not deduplicated`);
    return true;
  }
  try {
    const result = await r.set(`once:${key}`, '1', { nx: true, ex: ttlSeconds });
    return result === 'OK';
  } catch (err) {
    // Never let the guard itself stop a business-critical side effect.
    console.error(`[idempotency] claim failed for "${key}":`, err);
    return true;
  }
}

/** Release a claim after the action failed, so a retry can run it again. */
export async function releaseClaim(key: string): Promise<void> {
  const r = redis();
  if (!r) return;
  try {
    await r.del(`once:${key}`);
  } catch (err) {
    console.error(`[idempotency] release failed for "${key}":`, err);
  }
}

/** Run `fn` at most once per key. Returns false when it was already done. */
export async function oncePerKey(
  key: string,
  fn: () => Promise<void>,
  ttlSeconds = DEFAULT_TTL_SECONDS,
): Promise<boolean> {
  if (!(await claimOnce(key, ttlSeconds))) return false;
  try {
    await fn();
    return true;
  } catch (err) {
    await releaseClaim(key);
    throw err;
  }
}
