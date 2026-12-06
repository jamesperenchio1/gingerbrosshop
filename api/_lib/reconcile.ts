import { getOrders, saveOrder } from './orders.js';
import { getStripe } from './stripe.js';
import { reportCronProblem } from './cron.js';
import { buildOrder, fulfilPaidOrder, isSettled, loadLineItems } from './fulfil.js';

export interface ReconcileResult {
  checked: number;
  settled: number;
  failed: string[];
  problems: string[];
}

/**
 * Payment reconciliation.
 *
 * PromptPay (and every other async method) redirects the shopper before the
 * money settles, so the order is stored as `unpaid` and the webhook only
 * fulfils it when Stripe sends `checkout.session.async_payment_succeeded`.
 * If that event is missing from the dashboard, or a delivery is dropped for
 * good, the order would sit unpaid forever while the customer was charged —
 * invisible to the shop.
 *
 * This asks Stripe directly: for every stored order still marked unpaid,
 * retrieve the session; if Stripe now says it is settled, save the correct
 * status and run the same idempotent fulfilment the webhook uses. Stripe is
 * the source of truth, not the webhook delivery.
 *
 * It runs inside the two existing daily crons rather than on its own schedule:
 * Vercel's Hobby plan allows only two cron jobs and only once per day, and a
 * third (or sub-daily) entry makes *every* deployment fail at build time with
 * "Hobby accounts are limited to daily cron jobs".
 */
export async function reconcilePayments(): Promise<ReconcileResult> {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) {
    await reportCronProblem('payment-reconcile', 'STRIPE_SECRET_KEY is not configured, so no payment can be checked');
    throw new Error('Stripe is not configured');
  }

  const stripe = getStripe(secret);

  let orders;
  try {
    orders = await getOrders();
  } catch (err) {
    await reportCronProblem('payment-reconcile', 'Could not read the order store', {
      error: err instanceof Error ? err.message : String(err),
    });
    throw new Error('Could not read orders');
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
    await reportCronProblem('payment-reconcile', `${problems.length} order(s) could not be reconciled`, { problems });
  }
  if (failed.length > 0) {
    await reportCronProblem('payment-reconcile', `${failed.length} paid order(s) failed fulfilment`, { failed });
  }

  return { checked, settled, failed, problems };
}

/**
 * Reconcile without ever letting a payment problem break the cron that called
 * it (abandoned carts, review requests). Problems are reported, not thrown.
 */
export async function reconcileQuietly(): Promise<ReconcileResult | null> {
  try {
    return await reconcilePayments();
  } catch (err) {
    await reportCronProblem('payment-reconcile', 'Reconciliation run failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
