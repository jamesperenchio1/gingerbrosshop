import type { VercelRequest, VercelResponse } from '@vercel/node';
import { captureServerException } from './posthog.js';

/**
 * Shared guard for the scheduled endpoints (`/api/abandoned-cart-check`,
 * `/api/review-request`).
 *
 * These used to fail invisibly: with `CRON_SECRET` unset every run returned 401
 * and with `RESEND_API_KEY` unset they returned 200 `{sent: 0}`. Nothing in the
 * business noticed that no reminder or review email had gone out for weeks.
 * Every configuration problem is now an error response plus a PostHog
 * exception, so it shows up in Vercel logs and in Error Tracking on the first
 * run instead of never.
 */

/** Log + report a cron configuration or run failure. Never throws. */
export async function reportCronProblem(name: string, message: string, properties: Record<string, unknown> = {}): Promise<void> {
  console.error(`[cron:${name}] ${message}`);
  try {
    await captureServerException(new Error(message), `system:cron:${name}`, { cron: name, ...properties });
  } catch {
    // Reporting must never mask the original problem.
  }
}

/**
 * Returns true when the request really came from Vercel Cron. When the secret
 * is missing the run is impossible, so answer 500 (not 401) and report it.
 */
export async function requireCronAuth(name: string, req: VercelRequest, res: VercelResponse): Promise<boolean> {
  const cronToken = process.env.CRON_SECRET;
  if (!cronToken) {
    await reportCronProblem(name, 'CRON_SECRET is not configured, so this schedule can never run');
    res.status(500).json({ error: 'Scheduled job is not configured' });
    return false;
  }
  if (req.headers.authorization !== `Bearer ${cronToken}`) {
    res.status(401).json({ error: 'Unauthorized' });
    return false;
  }
  return true;
}

/** Returns true when email can actually be sent; otherwise reports why not. */
export async function requireEmail(name: string, res: VercelResponse): Promise<boolean> {
  if (!process.env.RESEND_API_KEY) {
    await reportCronProblem(name, 'RESEND_API_KEY is not configured, so no email can be sent');
    res.status(500).json({ error: 'Email is not configured' });
    return false;
  }
  return true;
}
