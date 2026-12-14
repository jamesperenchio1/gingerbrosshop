import type { VercelRequest, VercelResponse } from '@vercel/node';
import type Stripe from 'stripe';
import { Redis } from '@upstash/redis';
import { getStripe, type SessionWithShipping } from './_lib/stripe.js';
import { saveOrder, type Order } from './_lib/orders.js';
import { MAIL_FROM, FROM_EMAIL, MAIL_FROM_WEBSITE, SELLER_EMAIL, sellerNotificationHtml, backInStockHtml, sampleShippingPaidHtml, sampleReceiptHtml } from './_lib/email.js';
import { getResend } from './_lib/email.js';
import { getStockAlertSubscribers, removeStockAlertSubscriber } from './_lib/stockAlerts.js';
import { sendOrQueue, withUnsubscribe } from './_lib/mailer.js';
import { captureServerEvent } from './_lib/posthog.js';
import { notifyLineSale } from './_lib/line/client.js';
import { claimOnce, releaseClaim } from './_lib/idempotency.js';
import {
  buildOrder,
  isSettled,
  loadLineItems,
  processPaidSession,
  report,
} from './_lib/fulfil.js';
import { recordSamplePayment, type SampleStatus } from './_lib/samples.js';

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
      await report('webhook', 'rebuildTrigger', err);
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
      await report('webhook', 'backInStock', err);
    }
  }

  // A sample-pack payment link that was never used. Without this the console
  // would show it as awaiting payment forever, next to requests that never got
  // a link at all.
  if (event.type === 'checkout.session.expired') {
    const expired = event.data.object as SessionWithShipping;
    if (expired.metadata?.kind === 'sample_shipping') {
      await recordSamplePayment({
        ref: String(expired.metadata.ref ?? ''),
        sessionId: expired.id,
        status: 'expired',
        lastEvent: event.type,
        amountMinor: expired.amount_total ?? null,
        currency: expired.currency ?? null,
      }).catch((err) => report('webhook', 'sampleStore', err));
      res.status(200).json({ received: true, kind: 'sample_shipping', status: 'expired' });
      return;
    }
  }

  if (
    event.type === 'checkout.session.completed' ||
    event.type === 'checkout.session.async_payment_succeeded' ||
    event.type === 'checkout.session.async_payment_failed'
  ) {
    const session = event.data.object as SessionWithShipping;

    // Sample-pack delivery for a wholesale enquiry: one ฿50 shipping line, not
    // a product order. It must never reach saveOrder/fulfilPaidOrder, which
    // would mail the requester an order confirmation and later a review
    // request. The enquiry itself arrived by email when the form was submitted;
    // payment is simply the go-ahead to post the bottles.
    if (session.metadata?.kind === 'sample_shipping') {
      const ref = String(session.metadata.ref ?? '');
      const key = `sample-shipping-paid:${session.id}`;
      const status: SampleStatus =
        event.type === 'checkout.session.async_payment_failed'
          ? 'failed'
          : isSettled(session)
            ? 'paid'
            : 'awaiting_payment';

      // Mirror Stripe onto the enquiry. Best-effort and idempotent, so it runs
      // for every event, not only the paid one: an unpaid QR still needs the
      // session id recorded for the console to check it again later.
      await recordSamplePayment({
        ref,
        sessionId: session.id,
        status,
        lastEvent: event.type,
        amountMinor: session.amount_total ?? null,
        currency: session.currency ?? null,
        businessName: session.metadata.businessName ?? null,
        address: session.metadata.address ?? null,
        email: session.customer_details?.email ?? session.customer_email ?? null,
        samples: session.metadata.samples ?? null,
      }).catch((err) => report('webhook', 'sampleStore', err));

      // PromptPay and other async methods report completion before the money
      // settles. async_payment_succeeded delivers the settled event later.
      if (!isSettled(session)) {
        res.status(200).json({ received: true, kind: 'sample_shipping', paid: false });
        return;
      }
      if (getResend() && SELLER_EMAIL && (await claimOnce(key))) {
        const outcome = await sendOrQueue(
          {
            from: MAIL_FROM_WEBSITE,
            to: SELLER_EMAIL,
            subject: `Sample delivery paid #${ref}`,
            html: sampleShippingPaidHtml({
              ref,
              businessName: session.metadata.businessName,
              email: session.customer_details?.email ?? session.customer_email,
              samples: session.metadata.samples,
              address: session.metadata.address,
              amountMinor: session.amount_total ?? 0,
            }),
          },
          { context: 'sample-shipping-paid' },
        );
        if (outcome === 'lost') {
          // Let Stripe redeliver rather than dropping the only signal to ship.
          await releaseClaim(key);
          res.status(500).json({ received: false, failures: ['sampleShippingPaid'] });
          return;
        }
      }
      // The customer's own receipt. Stripe mails one too, but its footer points
      // at the account's contact address, so this is the copy that carries the
      // reference, the bottles and a number to call. Separate claim, so a Stripe
      // redelivery cannot duplicate it and a failed send can still retry.
      const buyerEmail = session.customer_details?.email ?? session.customer_email ?? null;
      const receiptKey = `sample-receipt:${session.id}`;
      if (getResend() && buyerEmail && (await claimOnce(receiptKey))) {
        const receipt = await sendOrQueue(
          {
            from: MAIL_FROM,
            to: buyerEmail,
            replyTo: FROM_EMAIL,
            subject: `Sample delivery paid #${ref}`,
            html: sampleReceiptHtml({
              ref,
              samples: session.metadata.samples,
              address: session.metadata.address,
              amountMinor: session.amount_total ?? 0,
            }),
          },
          { context: 'sample-receipt' },
        );
        if (receipt === 'lost') await releaseClaim(receiptKey);
      }

      await captureServerEvent(
        'wholesale_sample_shipping_paid',
        session.customer_details?.email ?? `session:${session.id}`,
        {
          $insert_id: `${session.id}-sample-shipping-paid`,
          ref,
          value: (session.amount_total ?? 0) / 100,
          currency: session.currency ?? 'thb',
        },
      );
      res.status(200).json({ received: true, kind: 'sample_shipping', paid: true });
      return;
    }

    const settled = event.type !== 'checkout.session.async_payment_failed' && isSettled(session);

    if (!settled) {
      const lineItems = await loadLineItems(stripe, session.id);

      let order: Order;
      try {
        order = await saveOrder(
          buildOrder(
            session,
            lineItems,
            event.type === 'checkout.session.async_payment_failed' ? 'failed' : undefined,
          ),
        );
      } catch (err) {
        // The order store is the source of truth. Without it nothing downstream
        // can be trusted, so fail and let Stripe redeliver.
        await report('webhook', 'saveOrder', err);
        res.status(500).json({ error: 'Failed to persist order' });
        return;
      }

      // PromptPay and other async methods redirect the shopper before the money
      // settles. Record the order, but do not notify, grant credit or count a
      // purchase until `async_payment_succeeded` arrives (or the reconciliation
      // cron sees it settled).
      await captureServerEvent(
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

    // A sale that came from the LINE bot: the owner's phone buzzes in LINE with
    // exactly what to pack. Claimed once so a Stripe redelivery cannot repeat it.
    if (session.metadata?.source === 'line_bot' && (await claimOnce(`line-sale:${session.id}`))) {
      await notifyLineSale(session).catch((err) => report('webhook', 'lineSale', err));
    }

    // Settled: through the shared paid-order path, the same one reconciliation
    // takes. Whichever finds the session first stores the order, and the effect
    // marks make a second find (webhook and cron racing, or a Stripe replay) a
    // no-op rather than a second email.
    let failures: string[];
    try {
      const result = await processPaidSession(stripe, session, { trigger: 'webhook' });
      failures = result.failures;
    } catch (err) {
      // Covers the order store refusing the write — Stripe must redeliver —
      // and anything else before the order could be recorded.
      await report('webhook', 'processPaidSession', err);
      res.status(500).json({ error: 'Failed to persist order' });
      return;
    }

    if (failures.length > 0) {
      // Returning 5xx makes Stripe retry. Effects already recorded mean the
      // ones that did succeed are not repeated.
      res.status(500).json({ received: false, failures });
      return;
    }
  }

  // Anything else — subscription renewals, refunds, a type we do not implement
  // — is acknowledged with 200 so Stripe stops retrying it, and logged so an
  // operator can see what arrived and was deliberately not handled. Answering
  // 5xx would make Stripe retry an event this endpoint will never implement,
  // for days.
  console.log(`[webhook] acknowledged unhandled event type: ${event.type}`);
  res.status(200).json({ received: true });
}
