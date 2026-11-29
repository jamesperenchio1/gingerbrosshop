import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getOrders, saveOrder, type Order } from '../orders.js';
import { getStripe } from '../stripe.js';
import { reportCronProblem, requireCronAuth } from '../cron.js';
import { buildOrder, fulfilPaidOrder, isSettled, loadLineItems } from '../fulfil.js';

/**
 * Payment reconciliation.
 *
 * PromptPay (and every other async method) redirects the shopper before the
 * money settles, so the order is stored as `unpaid` and the webhook only
 * fulfils it when Stripe sends `checkout.session.async_payment_succeeded`.
 * If that endpoint event is missing from the dashboard, or a delivery is
 * dropped for good, the order would sit unpaid forever while the customer was
 * charged — invisible to the shop.
 *
 * This cron asks Stripe directly: for every stored order still marked unpaid,
 * retrieve the session; if Stripe now says it is settled, save the correct
 * status and run the same idempotent fulfilment the webhook uses. Stripe is
 * the source of truth, not the webhook delivery.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  if (!requireCronAuth('payment-reconcile', req, res)) return;

  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) {
    reportCronProblem('payment-reconcile', 'STRIPE_SECRET_KEY is not configured, so no payment can be checked');
    res.status(500).json({ error: 'Stripe is not configured' });
    return;
  }

  const stripe = getStripe(secret);

  let orders: Order[];
  try {
    orders = await getOrders();
  } catch (err) {
    reportCronProblem('payment-reconcile', 'Could not read the order store', {
      error: err instanceof Error ? err.message : String(err),
    });
    res.status(500).json({ error: 'Could not read orders' });
    return;
  }

  const pending = orders.filter((o) => o.status === 'unpaid');
  let checked = 0;
  let settled = 0;
  const failed: string[] = [];
  const problems: string[] = [];

  for (const order of pending) {
    checked += 1;
    try {
      const session = await stripe.checkout.sessions.retrieve(order.sessionId);
      if (!isSettled(session)) continue;

      const lineItems = await loadLineItems(stripe, session.id);
      const updated = await saveOrder(buildOrder(session, lineItems));
      const failures = await fulfilPaidOrder(stripe, session, updated, lineItems);
      if (failures.length > 0) {
        failed.push(`${order.sessionId}: ${failures.join(', ')}`);
      } else {
        settled += 1;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // A session that no longer exists cannot be reconciled; report it so a
      // human can decide (refund / manual order) instead of looping forever.
      if (/no such checkout session/i.test(message)) {
        problems.push(`${order.sessionId}: session no longer exists in Stripe`);
        continue;
      }
      failed.push(`${order.sessionId}: ${message}`);
    }
  }

  if (problems.length > 0) {
    reportCronProblem('payment-reconcile', `${problems.length} order(s) could not be reconciled`, { problems });
  }
  if (failed.length > 0) {
    reportCronProblem('payment-reconcile', `${failed.length} paid order(s) failed fulfilment`, { failed });
  }

  res.status(failed.length > 0 ? 500 : 200).json({ checked, settled, failed, problems });
}
