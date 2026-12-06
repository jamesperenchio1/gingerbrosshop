import type { VercelRequest, VercelResponse } from '@vercel/node';
import { reportCronProblem, requireCronAuth } from '../cron.js';
import { reconcilePayments } from '../reconcile.js';

/**
 * Manual / diagnostic entry point for payment reconciliation.
 *
 * The work itself lives in `api/_lib/reconcile.ts` and also runs at the start
 * of both daily crons. This route exists so it can be triggered by hand (with
 * the CRON_SECRET) when an order looks stuck. It is deliberately **not** in
 * `vercel.json`: the Hobby plan allows two crons, daily only, and a third
 * entry fails the whole build.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  if (!(await requireCronAuth('payment-reconcile', req, res))) return;

  try {
    const result = await reconcilePayments();
    res.status(result.failed.length > 0 ? 500 : 200).json(result);
  } catch (err) {
    await reportCronProblem('payment-reconcile', 'Reconciliation run failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    res.status(500).json({ error: 'Reconciliation failed' });
  }
}
