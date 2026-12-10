import type Stripe from 'stripe';
import { type SessionWithShipping } from './stripe.js';
import { type Order } from './orders.js';
import { markCartRecovered } from './carts.js';
import {
  getResend,
  MAIL_FROM,
  MAIL_FROM_WEBSITE,
  SELLER_EMAIL,
  SUPPORT_REPLY_TO,
  money,
  sellerNotificationHtml,
  giftEmailHtml,
} from './email.js';
import { sendOrQueue } from './mailer.js';
import { sendMetaPurchaseEvents } from './handlers/metaCapi.js';
import { captureServerEvent, captureServerException } from './posthog.js';
import { claimOnce, releaseClaim } from './idempotency.js';

/** Stripe considers these fully settled: `paid`, or no money owed (100% off). */
export const SETTLED_PAYMENT_STATUSES = new Set(['paid', 'no_payment_required']);

export function isSettled(session: { payment_status?: string | null }): boolean {
  return SETTLED_PAYMENT_STATUSES.has(String(session.payment_status ?? ''));
}

/** One server-side error report, so a silent catch never stays silent. */
export async function report(source: string, context: string, err: unknown): Promise<void> {
  console.error(`[${source}] ${context}:`, err);
  try {
    await captureServerException(err instanceof Error ? err : new Error(String(err)), `system:${source}`, {
      context,
    });
  } catch {
    // Reporting must never break the caller.
  }
}

export async function loadLineItems(stripe: Stripe, sessionId: string): Promise<Stripe.LineItem[]> {
  try {
    const items = await stripe.checkout.sessions.listLineItems(sessionId, { limit: 100 });
    return items.data;
  } catch (err) {
    await report('fulfil', 'listLineItems', err);
    return [];
  }
}

export function buildOrder(
  session: SessionWithShipping,
  lineItems: Stripe.LineItem[],
  statusOverride?: string,
): Order {
  return {
    sessionId: session.id,
    paymentIntentId: typeof session.payment_intent === 'string' ? session.payment_intent : null,
    subscriptionId: typeof session.subscription === 'string' ? session.subscription : null,
    customerEmail: session.customer_details?.email ?? null,
    customerName: session.customer_details?.name ?? null,
    customerPhone: session.customer_details?.phone ?? null,
    shippingAddress:
      (session.shipping_details?.address as unknown as Record<string, unknown> | undefined) ?? null,
    items: lineItems.map((li) => ({
      id: li.price?.product?.toString() ?? li.id,
      description: li.description ?? 'Item',
      quantity: li.quantity ?? 1,
      amountTotal: li.amount_total,
    })),
    amountTotal: session.amount_total ?? 0,
    currency: session.currency?.toUpperCase() ?? 'THB',
    status: statusOverride ?? session.payment_status ?? 'unknown',
    mode: session.mode,
    isGift: session.metadata?.isGift === 'true',
    recipientEmail: session.metadata?.recipientEmail ?? null,
    recipientName: session.metadata?.recipientName ?? null,
    giftMessage: session.metadata?.giftMessage ?? null,
    referralCode: session.metadata?.referralCode ?? '',
    orderNote: session.metadata?.orderNote || null,
    source: session.metadata?.source || null,
    createdAt: new Date().toISOString(),
    trackingNumber: null,
    trackingCarrier: null,
  };
}

/**
 * Runs the post-payment side effects for a settled order.
 *
 * Every effect is individually guarded by a Redis claim keyed to the session,
 * so Stripe redelivering the same event (or the reconciliation cron re-reading
 * the session) cannot email the seller twice, resend the gift email, or grant
 * referral credit twice. A failed effect releases its claim and is reported
 * back to the caller so the webhook returns 5xx and Stripe retries it.
 */
export async function fulfilPaidOrder(
  stripe: Stripe,
  session: SessionWithShipping,
  order: Order,
  lineItems: Stripe.LineItem[],
): Promise<string[]> {
  const failures: string[] = [];
  const sid = order.sessionId;
  const resend = getResend();

  // 1. Never send an abandoned-cart reminder to someone who paid.
  if (order.customerEmail) {
    try {
      await markCartRecovered(order.customerEmail);
    } catch (err) {
      await report('fulfil', 'markCartRecovered', err);
    }
  }

  // 2. Authoritative purchase analytics. `$insert_id` dedupes against the
  //    client-side event on the success page and against Stripe redeliveries.
  const analyticsDistinctId = order.customerEmail || `session:${sid}`;
  await captureServerEvent('purchase', analyticsDistinctId, {
    $insert_id: `${sid}-purchase`,
    order_id: sid,
    session_id: sid,
    revenue: order.amountTotal / 100,
    value: order.amountTotal / 100,
    currency: order.currency,
    product_ids: order.items.map((i) => i.id),
    contents: order.items.map((i) => ({
      id: i.id,
      quantity: i.quantity,
      item_price: i.quantity ? i.amountTotal / 100 / i.quantity : 0,
      name: i.description,
    })),
    num_items: order.items.reduce((sum, i) => sum + i.quantity, 0),
    mode: order.mode,
    is_subscription: order.mode === 'subscription',
    is_gift: order.isGift,
    referral_code: order.referralCode || null,
    source: order.source,
    // Ad A/B attribution and what discount the shopper actually got, read from
    // the Stripe session metadata the checkout handler wrote.
    utm_content: session.metadata?.utmContent || null,
    promo_code: session.metadata?.promoCode || null,
    multi_buy_discount: Number(session.metadata?.multiBuyDiscount || 0) / 100,
    small_order_discount: Number(session.metadata?.smallOrderDiscount || 0) / 100,
    payment_method: session.payment_method_types?.[0] ?? null,
  });
  if (order.mode === 'subscription') {
    await captureServerEvent('subscription_created', analyticsDistinctId, {
      $insert_id: `${sid}-subscription`,
      subscription_id: order.subscriptionId ?? sid,
      order_id: sid,
      revenue: order.amountTotal / 100,
      currency: order.currency,
    });
  }

  // 3. Meta Conversions API mirror of the browser Purchase, deduped by event_id.
  //    Fire-and-forget: an ad-platform outage must not block fulfilment.
  sendMetaPurchaseEvents(
    {
      sessionId: sid,
      amountTotal: order.amountTotal,
      currency: order.currency,
      mode: order.mode ?? null,
      customerEmail: order.customerEmail,
      customerPhone: order.customerPhone,
      items: order.items.map((i) => ({ id: i.id, quantity: i.quantity })),
    },
    `https://gingerbrosshop.com/order/success?session_id=${sid}`,
  ).catch((err) => report('fulfil', 'metaCapi', err));

  // 4. Draw down store credit exactly once.
  const creditApplied = Number(session.metadata?.creditApplied ?? 0);
  const creditEmail = session.metadata?.creditEmail ?? '';
  if (creditApplied > 0 && creditEmail) {
    const key = `credit-consumed:${sid}`;
    if (await claimOnce(key)) {
      try {
        const { consumeCredit } = await import('./credits.js');
        await consumeCredit(creditEmail, creditApplied);
      } catch (err) {
        await releaseClaim(key);
        await report('fulfil', 'consumeCredit', err);
        failures.push('consumeCredit');
      }
    }
  }

  // 5. Merchant notification. This is the shop's only proof an order exists,
  //    so a failure is surfaced (and retried by Stripe) instead of swallowed.
  if (resend && SELLER_EMAIL) {
    const key = `seller-notified:${sid}`;
    if (await claimOnce(key)) {
      const outcome = await sendOrQueue(
        {
          from: MAIL_FROM_WEBSITE,
          to: SELLER_EMAIL,
          replyTo: order.customerEmail ?? undefined,
          subject: `New order #${sid.slice(-8).toUpperCase()} from ${
            session.customer_details?.name ?? 'a customer'
          }, ฿${money(session.amount_total)}`,
          html: sellerNotificationHtml(session, lineItems, session.metadata?.orderNote ?? ''),
        },
        { context: 'seller-order' },
      );
      if (outcome === 'lost') {
        await releaseClaim(key);
        await report('fulfil', 'sellerNotification', new Error('Seller notification could neither be sent nor queued'));
        failures.push('sellerNotification');
      }
    }
  } else {
    await report(
      'fulfil',
      'sellerNotification',
      new Error('RESEND_API_KEY or SELLER_EMAIL is not configured; no one was told about this order'),
    );
    failures.push('sellerNotification');
  }

  // 6. Gift email to the recipient.
  if (resend && order.isGift && order.recipientEmail) {
    const key = `gift-notified:${sid}`;
    if (await claimOnce(key)) {
      const outcome = await sendOrQueue(
        {
          from: MAIL_FROM,
          to: order.recipientEmail,
          replyTo: SUPPORT_REPLY_TO,
          subject: `${session.customer_details?.name ?? 'Someone'} sent you a GingerBros gift`,
          html: giftEmailHtml(
            session,
            lineItems,
            order.recipientName ?? '',
            order.giftMessage ?? '',
            session.customer_details?.name ?? 'A friend',
          ),
        },
        { context: 'gift' },
      );
      if (outcome === 'lost') {
        await releaseClaim(key);
        await report('fulfil', 'giftEmail', new Error('Gift email could neither be sent nor queued'));
        failures.push('giftEmail');
      }
    }
  }

  // 7. Referral reward: one grant per order, and only when this order is the
  //    first to use the code for this buyer.
  if (order.referralCode && order.customerEmail) {
    const key = `referral-rewarded:${sid}`;
    if (await claimOnce(key)) {
      try {
        const { getReferralOwner, recordReferralUsage } = await import('./referrals.js');
        const { addCredit } = await import('./credits.js');
        const owner = await getReferralOwner(order.referralCode);
        const buyer = order.customerEmail.toLowerCase();
        if (owner && owner !== buyer) {
          const firstUse = await recordReferralUsage(order.referralCode, buyer);
          if (firstUse) {
            await addCredit(owner, 500); // ฿5
            await addCredit(buyer, 500); // ฿5
          }
        }
      } catch (err) {
        await releaseClaim(key);
        await report('fulfil', 'referralReward', err);
        failures.push('referralReward');
      }
    }
  }

  return failures;
}
