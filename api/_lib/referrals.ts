import { Redis } from '@upstash/redis';
import { randomBytes } from 'node:crypto';

const redis = Redis.fromEnv();
const REFERRAL_PREFIX = 'referral';

/**
 * Human-readable code derived from the email, with a random suffix when that
 * short hash is already taken. The previous version overwrote
 * `referral:owner:<code>` on a collision, which would send someone else's
 * reward to the wrong person.
 */
function baseCode(email: string): string {
  const hash = email.split('').reduce((a, b) => ((a << 5) - a + b.charCodeAt(0)) | 0, 0);
  return `BRO${Math.abs(hash).toString(36).toUpperCase().slice(0, 5)}`;
}

export async function getOrCreateReferralCode(email: string): Promise<string> {
  const normalised = email.toLowerCase();
  const key = `${REFERRAL_PREFIX}:code:${normalised}`;
  const existing = await redis.get<string>(key);
  if (existing) return existing;

  // NX on the owner key: whoever wins the race owns the code, and a collision
  // with someone else's code moves us to a random suffix instead of hijacking it.
  for (let attempt = 0; attempt < 3; attempt++) {
    const code =
      attempt === 0
        ? baseCode(normalised)
        : `${baseCode(normalised)}${randomBytes(2).toString('hex').toUpperCase()}`;
    const ownerKey = `${REFERRAL_PREFIX}:owner:${code}`;
    const stored = await redis.set(ownerKey, normalised, { nx: true });
    if (stored !== null) {
      await redis.set(key, code);
      return code;
    }
    const winner = await redis.get<string>(ownerKey);
    if (winner === normalised) {
      await redis.set(key, code);
      return code;
    }
  }
  throw new Error('Could not allocate a referral code');
}

export async function getReferralOwner(code: string): Promise<string | null> {
  return redis.get<string>(`${REFERRAL_PREFIX}:owner:${code.toUpperCase()}`);
}

/**
 * Record that `referredEmail` used `code`. Returns true only the first time
 * that pair is seen, so a reward cannot be farmed by reusing the same code.
 */
export async function recordReferralUsage(code: string, referredEmail: string): Promise<boolean> {
  const added = await redis.sadd(`${REFERRAL_PREFIX}:used:${code.toUpperCase()}`, referredEmail.toLowerCase());
  return added === 1;
}

export async function getReferralCount(code: string): Promise<number> {
  return redis.scard(`${REFERRAL_PREFIX}:used:${code.toUpperCase()}`);
}
