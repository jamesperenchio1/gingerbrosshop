import type Stripe from 'stripe';
import { type SessionWithShipping } from './stripe.js';
import { saveOrder, type Order } from './orders.js';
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
import { hasEffect, markEffect } from './effects.js';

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
 * The one-shot side effects of a paid order, and the durable key each is
 * recorded under (`effect:<sessionId>:<name>`). Named here so the audit trail
 * in Redis can be read back without guessing.
 */
export const EFFECTS = {
  purchase: 'purchase',
  subscription: 'subscription_created',
  metaCapi: 'meta_capi',
  creditConsumed: 'credit_consumed',
  sellerNotified: 'seller_notified',
  giftEmailed: 'gift_emailed',
  referralRewarded: 'referral_rewarded',
} as const;

/**
 * Runs the post-payment side effects for a settled order.
 *
 * Each effect is guarded twice:
 *  - `claimOnce` is the concurrency interlock, so two deliveries landing
 *    together cannot both email the seller;
 *  - `hasEffect` is the durable record (no TTL), so a replay months later —
 *    after the 30-day claim has expired — cannot email, credit or reward again.
 *
 * A failed effect releases its claim (so the retry may run it) and is reported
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
  // A recorded effect must run at most once. `done` is read per effect rather
  // than in one batch so a Redis hiccup costs one effect, not the whole order.
  const done = (effect: string) => hasEffect(sid, effect);
  const record = (effect: string) => markEffect(sid, effect);

  // 1. Never send an abandoned-cart reminder to someone who paid. Idempotent by
  //    nature (a boolean flag on the cart), so it needs no guard.
  if (order.customerEmail) {
    try {
      await markCartRecovered(order.customerEmail);
    } catch (err) {
      await report('fulfil', 'markCartRecovered', err);
    }
  }

  // 2. Authoritative purchase analytics. `$insert_id` dedupes against the
  //    client-side event on the success page; the durable mark stops a replay
  //    from sending the same event again once the claim has expired.
  if (!(await done(EFFECTS.purchase))) {
    const analyticsDistinctId = session.metadata?.browserId || order.customerEmail || `session:${sid}`;
    const captured = await captureServerEvent('purchase', analyticsDistinctId, {
      $insert_id: `${sid}-purchase`,
      order_id: sid,
      session_id: sid,
      business: session.metadata?.business || null,
      attempt_id: session.metadata?.attemptId || null,
      is_internal: session.metadata?.isInternal === 'true',
      ...(session.metadata?.browserSession ? { $session_id: session.metadata.browserSession } : {}),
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
      payment_method: session.payment_method_types?.length === 1 ? session.payment_method_types[0] : null,
    });
    // Only an explicit delivery failure blocks the mark: otherwise a PostHog
    // outage would record the sale as reported and the retry would never send
    // it. `undefined` (a stubbed or older caller) is treated as delivered.
    if (captured !== false) await record(EFFECTS.purchase);
    else if (process.env.POSTHOG_API_KEY) failures.push(EFFECTS.purchase);
  }
  if (order.mode === 'subscription' && !(await done(EFFECTS.subscription))) {
    const captured = await captureServerEvent('subscription_created', order.customerEmail || `session:${sid}`, {
      $insert_id: `${sid}-subscription`,
      subscription_id: order.subscriptionId ?? sid,
      order_id: sid,
      revenue: order.amountTotal / 100,
      currency: order.currency,
    });
    if (captured !== false) await record(EFFECTS.subscription);
  }

  // 3. Meta Conversions API mirror of the browser Purchase, deduped by event_id.
  //    Awaited so the mark below survives the function freeze (an unawaited
  //    promise is exactly how the record got lost), but a CAPI failure is
  //    reported and never pushed to `failures`: an ad-platform outage must not
  //    fail an order that has already been paid for.
  if (!(await done(EFFECTS.metaCapi))) {
    const key = `meta-capi:${sid}`;
    if (await claimOnce(key)) {
      try {
        await sendMetaPurchaseEvents(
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
        );
        await record(EFFECTS.metaCapi);
      } catch (err) {
        await releaseClaim(key);
        await report('fulfil', 'metaCapi', err);
      }
    }
  }

  // 4. Draw down store credit exactly once.
  const creditApplied = Number(session.metadata?.creditApplied ?? 0);
  const creditEmail = session.metadata?.creditEmail ?? '';
  if (creditApplied > 0 && creditEmail && !(await done(EFFECTS.creditConsumed))) {
    const key = `credit-consumed:${sid}`;
    if (await claimOnce(key)) {
      try {
        const { consumeCredit } = await import('./credits.js');
        await consumeCredit(creditEmail, creditApplied);
        await record(EFFECTS.creditConsumed);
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
    if (!(await done(EFFECTS.sellerNotified)) && (await claimOnce(key))) {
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
      } else {
        await record(EFFECTS.sellerNotified);
      }
    }
  } else if (!(await done(EFFECTS.sellerNotified))) {
    await report(
      'fulfil',
      'sellerNotification',
      new Error('RESEND_API_KEY or SELLER_EMAIL is not configured; no one was told about this order'),
    );
    failures.push('sellerNotification');
  }

  // 6. Gift email to the recipient.
  if (resend && order.isGift && order.recipientEmail && !(await done(EFFECTS.giftEmailed))) {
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
      } else {
        await record(EFFECTS.giftEmailed);
      }
    }
  }

  // 7. Referral reward: one grant per order, and only when this order is the
  //    first to use the code for this buyer.
  if (order.referralCode && order.customerEmail && !(await done(EFFECTS.referralRewarded))) {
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
        // Also recorded when there was nothing to grant: otherwise every replay
        // would re-read the referral store looking for the same answer.
        await record(EFFECTS.referralRewarded);
      } catch (err) {
        await releaseClaim(key);
        await report('fulfil', 'referralReward', err);
        failures.push('referralReward');
      }
    }
  }

  return failures;
}

export type FulfilTrigger = 'webhook' | 'reconcile';

export interface ProcessPaidSessionOptions {
  /** Who is asking. Logged only, so the audit trail says how a gap was found. */
  trigger: FulfilTrigger;
  /**
   * Whether to run the side effects. Default true; reconcile passes false when
   * backfilling old sessions, because emailing a customer about an order from
   * months ago is worse than a quiet recovery.
   */
  effects?: boolean;
}

export interface ProcessPaidSessionResult {
  order: Order;
  /** Effect names that failed and should be retried. Empty means all good. */
  failures: string[];
  /** True only when the session was settled and every effect succeeded. */
  fulfilled: boolean;
}

/**
 * The single paid-order path, shared by the Stripe webhook and reconciliation.
 *
 * There used to be two: the webhook saved an order and then fulfilled it, while
 * reconciliation did its own save + fulfil. A session that never reached the
 * webhook therefore had no order at all, and nothing enumerated Stripe to
 * notice — so a settled payment whose event was lost (endpoint disabled, secret
 * rotated, retries exhausted, an event type not subscribed) left the shop with
 * no record of money it had taken. Both callers now go through here, so
 * "settled session in, one order and one set of effects out" is true whichever
 * way the session was discovered.
 *
 * Order first, always: the stored order is the shop's record and everything
 * downstream reads it. A throw from `saveOrder` propagates so the webhook can
 * answer 500 and Stripe can retry.
 */
export async function processPaidSession(
  stripe: Stripe,
  session: SessionWithShipping,
  opts: ProcessPaidSessionOptions,
): Promise<ProcessPaidSessionResult> {
  const lineItems = await loadLineItems(stripe, session.id);
  const order = await saveOrder(buildOrder(session, lineItems));

  const settled = isSettled(session);
  if (!settled || opts.effects === false) {
    if (settled) {
      console.log(`[fulfil] ${order.sessionId} recorded without effects (trigger: ${opts.trigger})`);
    }
    return { order, failures: [], fulfilled: false };
  }

  const failures = await fulfilPaidOrder(stripe, session, order, lineItems);
  return { order, failures, fulfilled: failures.length === 0 };
}

