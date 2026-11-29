import type { VercelRequest, VercelResponse } from '@vercel/node';
import type Stripe from 'stripe';
import { Redis } from '@upstash/redis';
import { getStripe, type SessionWithShipping } from './_lib/stripe.js';
import { saveOrder, type Order } from './_lib/orders.js';
import { MAIL_FROM, MAIL_FROM_WEBSITE, SELLER_EMAIL, sellerNotificationHtml, backInStockHtml } from './_lib/email.js';
import { getResend } from './_lib/email.js';
import { getStockAlertSubscribers, removeStockAlertSubscriber } from './_lib/stockAlerts.js';
import { sendOrQueue, withUnsubscribe } from './_lib/mailer.js';
import { captureServerEventSoon } from './_lib/posthog.js';
import { claimOnce, releaseClaim } from './_lib/idempotency.js';
import { buildOrder, fulfilPaidOrder, isSettled, loadLineItems, report } from './_lib/fulfil.js';

const stripeSecret = process.env.STRIPE_SECRET_KEY;
const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

export const config = {
  api: {
    bodyParser: false,
  },
};

async function buffer(req: VercelRequest): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  if (!stripeSecret || !webhookSecret) {
    res.status(500).json({ error: 'Stripe keys not configured' });
    return;
  }

  const stripe = getStripe(stripeSecret);
  const buf = await buffer(req);
  const sig = req.headers['stripe-signature'] as string | undefined;

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(buf, sig ?? '', webhookSecret);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Webhook verification failed';
    console.error('Webhook error:', message);
    res.status(400).json({ error: 'Invalid signature' });
    return;
  }

  // Product pages are prerendered from the catalog at build time, so a catalog
  // change should refresh them. Optional: does nothing unless a Vercel Deploy
  // Hook URL is configured. Debounced so a burst of edits triggers one rebuild.
  if (/^(product|price)\.(created|updated|deleted)$/.test(event.type) && process.env.VERCEL_DEPLOY_HOOK_URL) {
    try {
      const first = await Redis.fromEnv().set('rebuild-debounce', '1', { nx: true, ex: 120 });
      if (first) await fetch(process.env.VERCEL_DEPLOY_HOOK_URL, { method: 'POST', signal: AbortSignal.timeout(5000) });
    } catch (err) {
      report('webhook', 'rebuildTrigger', err);
    }
  }

  // Back-in-stock alerts. Isolated so a Resend/Redis problem here can never
  // block the order handling below.
  if (event.type === 'product.updated') {
    try {
      const product = event.data.object as Stripe.Product;
      const stockStatus = product.metadata?.stock_status ?? 'in_stock';
      if (stockStatus !== 'out_of_stock') {
        const subscribers = await getStockAlertSubscribers(product.id);
        if (subscribers.length > 0 && getResend()) {
          const productUrl = `https://gingerbrosshop.com/product/${product.metadata?.app_id ?? product.id}`;
          for (const email of subscribers) {
            const message = await withUnsubscribe({
              from: MAIL_FROM,
              to: email,
              subject: `${product.name} is back in stock at GingerBros`,
              html: backInStockHtml(product.name, productUrl),
            });
            const outcome = await sendOrQueue(message, { context: 'back-in-stock', marketing: true });
            if (outcome !== 'lost') await removeStockAlertSubscriber(product.id, email);
          }
        }
      }
    } catch (err) {
      report('webhook', 'backInStock', err);
    }
  }

  if (
    event.type === 'checkout.session.completed' ||
    event.type === 'checkout.session.async_payment_succeeded' ||
    event.type === 'checkout.session.async_payment_failed'
  ) {
    const session = event.data.object as SessionWithShipping;
    const settled = event.type !== 'checkout.session.async_payment_failed' && isSettled(session);
    const lineItems = await loadLineItems(stripe, session.id);

    let order: Order;
    try {
      order = await saveOrder(
        buildOrder(session, lineItems, event.type === 'checkout.session.async_payment_failed' ? 'failed' : undefined),
      );
    } catch (err) {
      // The order store is the source of truth. Without it nothing downstream
      // can be trusted, so fail and let Stripe redeliver.
      report('webhook', 'saveOrder', err);
      res.status(500).json({ error: 'Failed to persist order' });
      return;
    }

    if (!settled) {
      // PromptPay and other async methods redirect the shopper before the money
      // settles. Record the order, but do not notify, grant credit or count a
      // purchase until `async_payment_succeeded` arrives (or the reconciliation
      // cron sees it settled).
      captureServerEventSoon(
        event.type === 'checkout.session.async_payment_failed' ? 'order_payment_failed' : 'order_pending_payment',
        order.customerEmail || `session:${order.sessionId}`,
        {
          $insert_id: `${order.sessionId}-${event.type === 'checkout.session.async_payment_failed' ? 'failed' : 'pending'}`,
          order_id: order.sessionId,
          value: order.amountTotal / 100,
          currency: order.currency,
          payment_status: session.payment_status,
          mode: order.mode,
        },
      );

      if (event.type === 'checkout.session.async_payment_failed') {
        // Tell the shop so a failed PromptPay attempt can be followed up.
        if (getResend() && SELLER_EMAIL) {
          const key = `seller-payment-failed:${order.sessionId}`;
          if (await claimOnce(key)) {
            const outcome = await sendOrQueue(
              {
                from: MAIL_FROM_WEBSITE,
                to: SELLER_EMAIL,
                subject: `Payment failed for order #${order.sessionId.slice(-8).toUpperCase()}`,
                html: sellerNotificationHtml(
                  session,
                  lineItems,
                  `PromptPay/async payment did not complete. Customer: ${order.customerEmail ?? 'unknown'}`,
                ),
              },
              { context: 'seller-payment-failed' },
            );
            if (outcome === 'lost') await releaseClaim(key);
          }
        }
      }

      res.status(200).json({ received: true, fulfilled: false, paymentStatus: session.payment_status });
      return;
    }

    const failures = await fulfilPaidOrder(stripe, session, order, lineItems);
    if (failures.length > 0) {
      // Returning 5xx makes Stripe retry. Claims already taken mean the effects
      // that did succeed are not repeated.
      res.status(500).json({ received: false, failures });
      return;
    }
  }

  res.status(200).json({ received: true });
}
