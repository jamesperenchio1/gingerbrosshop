import type { VercelRequest, VercelResponse } from '@vercel/node';
import { reportCronProblem, requireCronAuth } from '../cron.js';
import { reconcileOrders } from '../reconcile.js';

/**
 * Manual / diagnostic entry point for the Stripe-side order reconciliation.
 *
 * The daily crons already call `reconcileOrders` (through `reconcileQuietly`),
 * so this route exists for the case a cron cannot cover: "a specific session
 * was charged and I cannot find the order" — pass `session=cs_...` and look.
 *
 * Safe by default: `dryRun` is true and `applyEffects` is false until the
 * operator says otherwise, so a curious GET cannot write an order, email a
 * customer or record revenue. It is deliberately **not** in `vercel.json`:
 * the Hobby plan allows two crons, daily only.
 *
 * Auth: the cron secret (`Authorization: Bearer $CRON_SECRET`), the same gate
 * the other scheduled endpoints use.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  if (!(await requireCronAuth('reconcile-orders', req, res))) return;

  // Query string for GET, JSON body for POST; the body wins when both are given
  // (Vercel parses it before the handler runs).
  const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
  const source: Record<string, unknown> = { ...(req.query as Record<string, unknown>), ...body };

  const since = text(source.since);
  const until = text(source.until);
  // An unusable timestamp would silently widen the window, so reject it.
  if (since && !Number.isFinite(Date.parse(since))) {
    res.status(400).json({ error: 'since must be an ISO timestamp' });
    return;
  }
  if (until && !Number.isFinite(Date.parse(until))) {
    res.status(400).json({ error: 'until must be an ISO timestamp' });
    return;
  }
  const limit = number(source.limit);
  if (source.limit != null && (limit == null || limit < 1)) {
    res.status(400).json({ error: 'limit must be a positive number' });
    return;
  }

  try {
    const result = await reconcileOrders({
      sessionId: text(source.session),
      since,
      until,
      dryRun: bool(source.dryRun) ?? true,
      applyEffects: bool(source.applyEffects) ?? false,
      limit: limit ?? undefined,
    });
    // 500 when a session could not be processed, so an operator (or a monitor)
    // sees a failed run rather than a 200 with an empty recovery list.
    res.status(result.failed.length > 0 ? 500 : 200).json(result);
  } catch (err) {
    await reportCronProblem('reconcile-orders', 'Reconciliation run failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    res.status(500).json({ error: 'Reconciliation failed' });
  }
}

/** First string from a query/body value; query params can arrive as arrays. */
function text(value: unknown): string | undefined {
  if (Array.isArray(value)) value = value[0];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function bool(value: unknown): boolean | undefined {
  const raw = text(value)?.toLowerCase();
  if (raw === undefined) return undefined;
  if (['true', '1', 'yes'].includes(raw)) return true;
  if (['false', '0', 'no'].includes(raw)) return false;
  return undefined;
}

function number(value: unknown): number | null {
  const raw = text(value);
  if (raw === undefined) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
}
