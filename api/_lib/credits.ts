import { Redis } from '@upstash/redis';

// Store credit (e.g. the ฿100 returnable-box reward) keyed by customer email.
// Amounts are kept in minor units (satang) to match Stripe's coupon amount_off.
//
// Every mutation is a single Lua script so `get` → `set` can never interleave:
// two concurrent checkouts used to be able to spend the same credit twice, and
// two concurrent rewards could overwrite each other and lose one.
const CREDIT_KEY = 'store_credit';

let client: Redis | null | undefined;

function redis(): Redis | null {
  if (client !== undefined) return client;
  try {
    client = Redis.fromEnv();
  } catch {
    // Missing/env-less Redis should degrade to "no credit", not crash a route
    // at import time (dev, preview, unit tests).
    client = null;
  }
  return client;
}

function key(email: string): string {
  return `${CREDIT_KEY}:${email.toLowerCase().trim()}`;
}

const ADD_SCRIPT = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
local next = current + tonumber(ARGV[1])
redis.call('SET', KEYS[1], next)
return next
`;

// Deducts at most the available balance and returns what was actually spent,
// so a stale client-side quote can never push a balance below zero.
const CONSUME_SCRIPT = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
local want = tonumber(ARGV[1])
local spent = math.min(current, want)
redis.call('SET', KEYS[1], current - spent)
return spent
`;

/** Current credit balance for an email, in satang (0 when none). */
export async function getCredit(email: string): Promise<number> {
  if (!email) return 0;
  const store = redis();
  if (!store) return 0;
  try {
    return (await store.get<number>(key(email))) ?? 0;
  } catch (err) {
    console.error('Credit read error:', err);
    return 0;
  }
}

/**
 * Add credit (satang) to an email and return the new balance.
 * Throws when the store is unavailable, so callers can retry rather than
 * silently believing a reward was granted.
 */
export async function addCredit(email: string, amountMinor: number): Promise<number> {
  const store = redis();
  if (!store) throw new Error('Credit store is not configured (missing Upstash/KV credentials)');
  const amount = Math.max(0, Math.round(amountMinor));
  return Number(await store.eval(ADD_SCRIPT, [key(email)], [String(amount)]));
}

/**
 * Spend credit (satang) atomically, never below zero.
 * Returns the amount actually spent.
 */
export async function consumeCredit(email: string, amountMinor: number): Promise<number> {
  const store = redis();
  if (!store) throw new Error('Credit store is not configured (missing Upstash/KV credentials)');
  const amount = Math.max(0, Math.round(amountMinor));
  return Number(await store.eval(CONSUME_SCRIPT, [key(email)], [String(amount)]));
}
