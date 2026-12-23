import type { VercelRequest, VercelResponse } from '@vercel/node';
import { waitUntil } from '@vercel/functions';
import { createHash, randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { Redis } from '@upstash/redis';
import { getStripe } from '../stripe.js';
import { rateLimit, getClientIp } from '../rateLimit.js';
import { getCredit } from '../credits.js';
import { multiBuyDiscount, smallOrderDiscount, bottlesFromMetadata, type BottleLine } from '../multiBuy.js';
import { captureServerEvent, anonymousId, cartProperties } from '../posthog.js';
import { str } from '../input.js';
import { SITE_URL } from '../email.js';

interface CheckoutLine {
  // The Stripe price ID to purchase. `id` is accepted as a legacy alias.
  priceId?: string;
  id?: string;
  quantity: number;
  // The app-level product ID (e.g. "ginger-fizz") used to determine shipping.
  productId?: string;
}

/**
 * A checkout attempt: the client's id for one press of the pay button, and the
 * unit of both idempotency and the checkout metric.
 *
 * The id is a hash of the cart, plan, email, delivery and note, so a reload, a
 * double tap, a background prefetch and the click that consumes it all land on
 * the same Stripe Checkout Session. Without this, every press created another
 * session: on 12 Dec one shopper produced six ฿780 sessions in 2.5 minutes and
 * the alert read them as six separate checkouts.
 */
const ATTEMPT_TTL_SECONDS = 1800;
const ATTEMPT_ID_PATTERN = /^att_[a-z0-9]{4,32}$/;

interface AttemptRecord {
  sessionId: string;
  url: string;
  createdAt: number;
  /** The session was pre-created in the background, before anyone pressed pay. */
  prefetch?: boolean;
}

let redisClient: Redis | null = null;
let redisResolved = false;

/** Null when Redis isn't configured: checkout then works, just without dedupe. */
function redis(): Redis | null {
  if (redisResolved) return redisClient;
  redisResolved = true;
  try {
    redisClient = Redis.fromEnv();
  } catch {
    redisClient = null;
  }
  return redisClient;
}

/**
 * The session already created for an attempt, if any. A read failure is
 * reported as "nothing stored": losing the shopper's checkout to a
 * bookkeeping lookup would be far worse than opening one extra session.
 */
async function readAttempt(key: string): Promise<AttemptRecord | null> {
  const client = redis();
  if (!client) return null;
  try {
    // Upstash deserialises JSON automatically, but a plain-string store (or a
    // different client build) returns the raw text, so accept both.
    const raw = await client.get<AttemptRecord | string>(key);
    if (!raw) return null;
    const record = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (record && typeof record.sessionId === 'string' && typeof record.url === 'string') {
      return record;
    }
    return null;
  } catch (err) {
    console.error('[checkout] attempt lookup failed', err);
    return null;
  }
}

async function writeAttempt(key: string, record: AttemptRecord): Promise<void> {
  const client = redis();
  if (!client) return;
  try {
    await client.set(key, JSON.stringify(record), { ex: ATTEMPT_TTL_SECONDS });
  } catch (err) {
    // Never lose a shopper's checkout over bookkeeping: log and let them pay.
    console.error('[checkout] attempt write failed', err);
  }
}

async function clearAttempt(key: string): Promise<void> {
  const client = redis();
  if (!client) return;
  try {
    await client.del(key);
  } catch (err) {
    console.error('[checkout] attempt delete failed', err);
  }
}

/**
 * An error that should be shown to the shopper with this status code. `code`
 * is a stable machine-readable reason the client can translate; the message
 * stays a readable English fallback.
 */
class CheckoutError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const { allowed } = await rateLimit({ key: `checkout:${getClientIp(req)}`, limit: 10, windowSeconds: 60 });
  if (!allowed) {
    res.status(429).json({ error: 'Too many requests. Please try again in a minute.', code: 'RATE_LIMITED' });
    return;
  }

  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) {
    res.status(500).json({ error: 'STRIPE_SECRET_KEY not configured' });
    return;
  }

  // Our own QA traffic (automated browsers, ?internal=1): tagged so the
  // project's test-account filter can exclude it from every metric below.
  const internal = req.body?.internal === true;

  // A click that reuses a background (prefetched) session, from a client bundle
  // cached before attempt ids existed. The current client dedupes on attemptId
  // instead, so this is only raw telemetry, never a checkout count.
  const claim = str(req.body?.claimSession);
  if (claim) {
    if (!/^cs_(live|test)_[A-Za-z0-9]{10,200}$/.test(claim)) {
      res.status(400).json({ error: 'Bad session', code: 'BAD_SESSION' });
      return;
    }
    try {
      const session = await getStripe(secret).checkout.sessions.retrieve(claim);
      if (session.status !== 'open') {
        res.status(409).json({ error: 'Session is not open', code: 'SESSION_CLOSED' });
        return;
      }
      await captureServerEvent('checkout_session_created', session.customer_email || anonymousId(req), {
        session_id: session.id,
        mode: session.mode,
        value: (session.amount_total ?? 0) / 100,
        currency: 'THB',
        promo_code: session.metadata?.promoCode || null,
        source: session.metadata?.source || null,
        utm_content: session.metadata?.utmContent || null,
        is_prefetch: false,
        from_prefetch: true,
        ...(internal ? { is_internal: true } : {}),
      });
      res.status(204).end();
    } catch (err) {
      console.error('[checkout claim]', err);
      res.status(404).json({ error: 'Session not found', code: 'SESSION_NOT_FOUND' });
    }
    return;
  }

  const items = (req.body?.items ?? []) as CheckoutLine[];
  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Cart is empty', code: 'CART_EMPTY' });
    return;
  }
  if (items.length > 50) {
    res.status(400).json({ error: 'Too many items in cart', code: 'CART_TOO_LARGE' });
    return;
  }

  const paymentMethod = str(req.body?.paymentMethod) || 'card';
  const referralCode = str(req.body?.referralCode);
  const customerEmail = str(req.body?.email).trim().toLowerCase();
  const promoCodeInput = str(req.body?.promoCode).trim().slice(0, 40);
  const source = str(req.body?.source).toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 48);
  // Which ad variant the shopper came from (utm_content), so orders can be split by A/B version.
  const utmContent = str(req.body?.utmContent).toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 48);
  const orderNote = str(req.body?.orderNote).trim().slice(0, 500);
  const giftRaw = req.body?.giftInfo as { isGift?: boolean; recipientEmail?: string; recipientName?: string; message?: string } | undefined;
  // Stripe metadata values are capped at 500 characters, and an unvalidated
  // recipient address means the gift email silently never arrives. Normalise
  // once here so every downstream write sees the same, bounded values.
  const giftInfo = giftRaw?.isGift
    ? {
        isGift: true as const,
        recipientEmail: str(giftRaw.recipientEmail).trim().toLowerCase().slice(0, 254),
        recipientName: str(giftRaw.recipientName).trim().slice(0, 100),
        message: str(giftRaw.message).trim().slice(0, 400),
      }
    : null;
  if (giftInfo?.recipientEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(giftInfo.recipientEmail)) {
    res.status(400).json({ error: "That recipient email doesn't look right. Please check it.", code: 'GIFT_EMAIL_INVALID' });
    return;
  }
  // A background pre-creation: the shopper pressed the pay button down but may
  // never complete the tap. Those sessions are real (the click reuses them by
  // attempt id) but they are not checkouts, so they are tagged rather than
  // hidden — `checkout_session_ready` carries the same flag.
  const isPrefetch = req.body?.prefetch === true;
  // Thai shoppers get Stripe's page, shipping names and buttons in Thai.
  const thai = req.body?.locale === 'th';
  // Where "back" on Stripe's page returns to: the page the shopper left from,
  // not the homepage. Only same-site paths, so it can't be an open redirect.
  const returnPathRaw = str(req.body?.returnPath);
  const returnPath = /^\/[A-Za-z0-9/_-]{0,200}$/.test(returnPathRaw) && !returnPathRaw.startsWith('//') ? returnPathRaw : '/';

  const stripe = getStripe(secret);

  // Which attempt this is. Required: without it there is nothing to dedupe on,
  // and a press that can't be identified is exactly how six sessions became
  // "six checkouts".
  // A press has to be identifiable, or six taps become six sessions. A client
  // that predates this field (an open tab, a cached bundle) still has to be able
  // to buy, so derive a stable id from what it sent instead of refusing it.
  const attemptIdRaw = str(req.body?.attemptId).trim();
  const attemptId = ATTEMPT_ID_PATTERN.test(attemptIdRaw)
    ? attemptIdRaw
    : `att_${createHash('sha1')
        .update(JSON.stringify({
          items: req.body?.items ?? null,
          email: str(req.body?.email) || null,
          note: str(req.body?.orderNote) || null,
        }))
        .digest('hex')
        .slice(0, 16)}`;
  // Old bundles have no random scope. Sell normally but never share their cache.
  const uuid = (v: unknown) => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(str(v)) ? str(v) : '';
  const scope = uuid(req.body?.checkoutScope) || randomUUID();
  // A cached page embeds the discount, language, return path and payment mode.
  // Protect old clients too, even when they reuse a cart-only attempt ID.
  const context = JSON.stringify([promoCodeInput, thai, returnPath, paymentMethod, req.body?.splitCheckout === true]);
  const variant = createHash('sha256').update(context).digest('hex');
  const attemptKey = `attempt:${scope}:${attemptId}:${variant}`;
  const browserId = uuid(req.body?.browserId);
  const browserSession = uuid(req.body?.browserSession);

  // A retry of an attempt that already started (a second tap, the click that
  // consumes a prefetched session, a reload) gets the same Stripe page back
  // instead of opening another session. `checkout_session_ready` is the
  // checkout metric, so it is only reported for a request a shopper made —
  // `reused` says the session already existed, `from_prefetch` says a
  // background pre-creation built it.
  const stored = await readAttempt(attemptKey);
  if (stored) {
    let session: Stripe.Checkout.Session | null = null;
    try {
      session = await stripe.checkout.sessions.retrieve(stored.sessionId);
    } catch (err) {
      // Deleted, or Stripe blinked: forget the attempt and build a new session.
      console.error('[checkout] stored session lookup failed', err);
    }
    if (session?.status === 'open') {
      if (!isPrefetch && browserId && !session.metadata?.browserId) {
        // PostHog may have initialized between pointer-down and click.
        try {
          await stripe.checkout.sessions.update(session.id, {
            metadata: { browserId, ...(browserSession ? { browserSession } : {}) },
          });
        } catch {
          console.warn('[checkout] could not attach browser attribution');
        }
      }
      if (!isPrefetch) waitUntil(captureServerEvent('checkout_session_ready', browserId || customerEmail || anonymousId(req), {
        ...(browserSession ? { $session_id: browserSession } : {}),
        attempt_id: attemptId,
        session_id: session.id,
        mode: session.mode,
        value: (session.amount_total ?? 0) / 100,
        currency: 'THB',
        promo_code: session.metadata?.promoCode || null,
        source: session.metadata?.source || null,
        utm_content: session.metadata?.utmContent || null,
        reused: true,
        from_prefetch: stored.prefetch === true,
        is_internal: internal,
      }).catch(() => false));
      res.status(200).json({ url: session.url ?? stored.url, reused: true });
      return;
    }
    // Closed, expired or unreachable: drop the key so this request creates the
    // replacement session below.
    await clearAttempt(attemptKey);
  }

  // The promo lookup doesn't depend on the cart, so when no store credit can
  // apply (no email) start it now and let it overlap the price lookups below.
  // The coupon is expanded so a code can be folded into a deal coupon below.
  const promoLookup = promoCodeInput
    ? stripe.promotionCodes
        .list({ code: promoCodeInput, active: true, limit: 1, expand: ['data.promotion.coupon'] })
        .catch((err) => {
          console.error('Promo code lookup failed:', err);
          return null;
        })
    : null;

  // Resolve and validate every price directly against Stripe — Stripe is the
  // source of truth, so there is no per-product env var or hardcoded map.
  const priceIdToQuantity = new Map<string, number>();
  // Legacy fallback for cold-chain shipping until every drink product carries
  // bottles_* metadata in Stripe.
  const LEGACY_DRINK_IDS = new Set(['ginger-fizz', 'ginger-fizz-6pack']);
  let hasDrinks = items.some((i) => !!i.productId && LEGACY_DRINK_IDS.has(i.productId));
  for (const item of items) {
    const priceId = item.priceId ?? item.id;
    if (!priceId) {
      res.status(400).json({ error: 'Missing price in cart item', code: 'ITEM_UNAVAILABLE' });
      return;
    }
    const qty = Math.max(1, Math.min(24, Math.floor(Number(item.quantity) || 1)));
    priceIdToQuantity.set(priceId, (priceIdToQuantity.get(priceId) ?? 0) + qty);
  }

  const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [];
  let recurringCount = 0;
  let subtotalMinor = 0;
  let subInterval: { interval: string; intervalCount: number } | null = null;
  // Stripe allows only one billing cadence per subscription session. Track each
  // distinct cadence so a cart mixing weekly and monthly is refused with a
  // readable error instead of a 500 from Stripe's API.
  const recurringCadences = new Set<string>();
  // One-time lines with their bottle counts, for multi-buy deal pricing.
  const bottleLines: BottleLine[] = [];
  const analyticsItems: Array<{ id: string; name: string; price: number; quantity: number }> = [];

  try {
    const resolved = await Promise.all(
      Array.from(priceIdToQuantity.entries()).map(async ([priceId, qty]) => {
        let price: Stripe.Price;
        try {
          price = await stripe.prices.retrieve(priceId, { expand: ['product'] });
        } catch {
          throw new CheckoutError('That item is no longer available. Please refresh and try again.', 400, 'ITEM_UNAVAILABLE');
        }
        if (!price.active) {
          throw new CheckoutError('That item is no longer available. Please refresh and try again.', 400, 'ITEM_UNAVAILABLE');
        }
        return { price, qty };
      }),
    );

    for (const { price, qty } of resolved) {
      if (price.recurring) {
        recurringCount++;
        const cadence = `${price.recurring.interval_count} ${price.recurring.interval}`;
        recurringCadences.add(cadence);
        if (!subInterval) {
          subInterval = { interval: price.recurring.interval, intervalCount: price.recurring.interval_count };
        }
      }
      subtotalMinor += (price.unit_amount ?? 0) * qty;
      lineItems.push({ price: price.id, quantity: qty });

      const product = price.product;
      const productMeta = product && typeof product === 'object' && !('deleted' in product && product.deleted)
        ? (product as Stripe.Product).metadata ?? {}
        : {};
      const bottlesFizz = bottlesFromMetadata(productMeta.bottles_fizz);
      const bottlesTea = bottlesFromMetadata(productMeta.bottles_tea);
      const productName = product && typeof product === 'object' && 'name' in product ? (product as Stripe.Product).name : price.id;
      analyticsItems.push({
        id: productMeta.app_id || price.id,
        name: productName,
        price: (price.unit_amount ?? 0) / 100,
        quantity: qty,
      });
      if (bottlesFizz + bottlesTea > 0) hasDrinks = true;
      if (!price.recurring) {
        bottleLines.push({ price: (price.unit_amount ?? 0) / 100, quantity: qty, bottlesFizz, bottlesTea });
      }
    }
  } catch (err) {
    if (err instanceof CheckoutError) {
      res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
      return;
    }
    console.error('[checkout] price resolution failed', err);
    res.status(400).json({ error: 'Unable to verify your cart right now. Please try again in a moment.' });
    return;
  }

  if (recurringCadences.size > 1) {
    res.status(400).json({
      error: 'Those subscriptions bill on different schedules. Please check out one schedule at a time.',
      code: 'MIXED_SUBSCRIPTION_INTERVALS',
    });
    return;
  }

  // Delivery is free on every subscription plan, and Stripe Checkout
  // subscription mode supports no shipping_options — so a subscription cart
  // bills for the drinks only. Hand delivery is arranged by message, never in
  // checkout (a ฿5,000 line item next to a ฿390 cart scared buyers off).
  const hasSubscription = recurringCount > 0;
  const hasOneTime = recurringCount < lineItems.length;

  if (hasSubscription && hasOneTime) {
    res.status(400).json({
      error: 'Cannot mix one-time and subscription items. Please checkout separately.',
      code: 'MIXED_ONE_TIME_AND_SUBSCRIPTION',
    });
    return;
  }

  // COD not available for subscriptions
  if (hasSubscription && paymentMethod === 'cod') {
    res.status(400).json({
      error: 'Cash on Delivery is not available for subscriptions. Please use card payment.',
      code: 'COD_SUBSCRIPTION',
    });
    return;
  }

  // In-app browsers (Instagram, Facebook) post with `Origin: null`, and a
  // missing Origin made this fall back to the Vercel host header. Either way
  // Stripe was handed a success_url like "null/order/success", so the shopper
  // who paid came back to a broken page (or none at all). The site has exactly
  // one public origin, so use it unconditionally.
  const origin = SITE_URL;

  const splitCheckout = req.body?.splitCheckout === true;

  const mode: Stripe.Checkout.SessionCreateParams.Mode = hasSubscription ? 'subscription' : 'payment';

  const metadata: Record<string, string> = {
    business: 'gingerbros',
    attemptId,
    ...(browserId ? { browserId } : {}),
    ...(browserSession ? { browserSession } : {}),
    referralCode: referralCode || '',
    orderNote: orderNote || '',
  };
  if (source) metadata.source = source;
  if (utmContent) metadata.utmContent = utmContent;
  if (thai) metadata.locale = 'th';
  // Lets the order reconciler recognise (and skip) QA traffic without guessing
  // from the browser.
  if (internal) metadata.isInternal = 'true';
  if (giftInfo?.isGift) {
    metadata.isGift = 'true';
    metadata.recipientEmail = giftInfo.recipientEmail ?? '';
    metadata.recipientName = giftInfo.recipientName ?? '';
    metadata.giftMessage = giftInfo.message ?? '';
  }

  // Multi-buy deals (2 Fizz ฿260, 1 Fizz + 1 Tea ฿240, ...) on one-time orders,
  // computed from Stripe's own prices and bottle metadata, never the client's.
  const multiBuyMinor = hasSubscription ? 0 : multiBuyDiscount(bottleLines) * 100;
  // Silent ฿50 off one-time orders of 1-5 bottles (api/_lib/multiBuy.ts). It is
  // not counted toward free shipping: that threshold stays on the deal price.
  const smallOrderMinor = hasSubscription ? 0 : smallOrderDiscount(bottleLines) * 100;
  const autoMinor = multiBuyMinor + smallOrderMinor;

  // Shipping: standard delivery is the default for everyone; cold-chain is an
  // optional upgrade when the cart contains drinks.
  const FREE_SHIPPING_THRESHOLD = 50000; // ฿500 in satang
  const SHIPPING_FLAT = 5000; // ฿50 in satang
  // Cold-chain is priced as an upgrade on top of standard shipping, so it stays
  // ฿100 whether or not standard shipping is free on this order.
  const COLD_CHAIN_UPGRADE = 10000; // ฿100 in satang
  const shippingFree = subtotalMinor - multiBuyMinor >= FREE_SHIPPING_THRESHOLD;
  const standardAmount = shippingFree ? 0 : SHIPPING_FLAT;
  const shippingOptions: Stripe.Checkout.SessionCreateParams.ShippingOption[] = [
    {
      shipping_rate_data: {
        type: 'fixed_amount',
        fixed_amount: { amount: standardAmount, currency: 'thb' },
        display_name: thai ? (shippingFree ? 'จัดส่งมาตรฐาน (ฟรี)' : 'จัดส่งมาตรฐาน') : shippingFree ? 'Free standard shipping' : 'Standard shipping',
        delivery_estimate: { minimum: { unit: 'business_day', value: 2 }, maximum: { unit: 'business_day', value: 4 } },
      },
    },
  ];
  if (hasDrinks) {
    const coldChainAmount = (shippingFree ? 0 : SHIPPING_FLAT) + COLD_CHAIN_UPGRADE;
    shippingOptions.push({
      shipping_rate_data: {
        type: 'fixed_amount',
        fixed_amount: { amount: coldChainAmount, currency: 'thb' },
        display_name: thai ? 'จัดส่งแบบควบคุมอุณหภูมิ (กล่องเก็บความเย็น)' : 'Cold-chain delivery',
        delivery_estimate: { minimum: { unit: 'business_day', value: 2 }, maximum: { unit: 'business_day', value: 4 } },
      },
    });
  }

  // Standard and cold-chain only. Hand delivery used to sit here as a flat
  // ฿5,000 third option, which read as a threat on a ฿390 cart; it is now
  // arranged offline by message instead.

  // Auto-apply the returnable-box store credit when the shopper's email has a
  // balance. Capped to the product subtotal so none is wasted (coupons discount
  // line items, not shipping). Stripe Checkout takes a single discount, so the
  // multi-buy deal and the credit are merged into one coupon, and neither can
  // also stack a typed code (`discounts` excludes `allow_promotion_codes`).
  let discounts: Stripe.Checkout.SessionCreateParams.Discount[] | undefined;
  let appliedMinor = 0;
  if (customerEmail) {
    const creditMinor = await getCredit(customerEmail);
    appliedMinor = Math.min(creditMinor, subtotalMinor - autoMinor);
    if (appliedMinor > 0) {
      metadata.creditEmail = customerEmail;
      metadata.creditApplied = String(appliedMinor);
    }
  }
  if (multiBuyMinor > 0) metadata.multiBuyDiscount = String(multiBuyMinor);
  if (smallOrderMinor > 0) metadata.smallOrderDiscount = String(smallOrderMinor);

  // A promo code from an ad link (?promo=FIRST50). Stripe Checkout takes one
  // discount. The code is only ever applied as the real promotion code, so
  // Stripe keeps enforcing its restrictions (first order only, expiry, limits);
  // it is never folded into an ad-hoc coupon. When a multi-buy deal also
  // applies, the bigger discount wins (the cart drawer shows the same choice).
  // Store credit is owed money, so it keeps priority over a code.
  const promo = promoLookup ? (await promoLookup)?.data[0] : undefined;
  const promoCoupon = promo?.promotion?.coupon;
  let promoMinor = 0;
  if (promo && promoCoupon && typeof promoCoupon !== 'string' && promoCoupon.valid !== false) {
    if (promoCoupon.amount_off && (!promoCoupon.currency || promoCoupon.currency === 'thb')) {
      promoMinor = Math.min(promoCoupon.amount_off, subtotalMinor);
    } else if (promoCoupon.percent_off) {
      promoMinor = Math.round((subtotalMinor * promoCoupon.percent_off) / 100);
    }
    metadata.promoCode = promo.code;
  }
  // On a tie with the small-order discount the code wins, so a shopper who came
  // from the FIRST50 ad sees that code at checkout; the amount is the same.
  const promoWins = !!promo && promoMinor > 0 && appliedMinor === 0
    && (promoMinor > autoMinor || (promoMinor === autoMinor && smallOrderMinor > 0));
  if (promoWins && multiBuyMinor > 0) {
    metadata.multiBuyReplacedByPromo = String(multiBuyMinor);
    delete metadata.multiBuyDiscount;
  }
  if (promoWins && smallOrderMinor > 0) {
    metadata.smallOrderReplacedByPromo = String(smallOrderMinor);
    delete metadata.smallOrderDiscount;
  }

  if (promoWins) {
    discounts = [{ promotion_code: promo!.id }];
  } else if (autoMinor + appliedMinor > 0) {
    const coupon = await stripe.coupons.create({
      amount_off: autoMinor + appliedMinor,
      currency: 'thb',
      duration: 'once',
      name: [
        multiBuyMinor > 0 && 'Multi-buy deal',
        smallOrderMinor > 0 && (thai ? 'ส่วนลด' : 'Discount'),
        appliedMinor > 0 && 'Box-return credit',
      ].filter(Boolean).join(' + '),
    });
    discounts = [{ coupon: coupon.id }];
  }

  try {
    const session = await stripe.checkout.sessions.create({
      mode,
      line_items: lineItems,
      success_url: `${origin}${thai ? '/th' : ''}/order/success?session_id={CHECKOUT_SESSION_ID}${splitCheckout ? '&pending_subscription=1' : ''}`,
      cancel_url: `${origin}${returnPath}?checkout=cancelled`,
      ...(thai ? { locale: 'th' as const } : {}),
      shipping_address_collection: { allowed_countries: ['TH'] },
      phone_number_collection: { enabled: true },
      customer_email: customerEmail || undefined,
      payment_method_types: paymentMethod === 'cod' ? ['card', 'promptpay'] : undefined,
      metadata,
      // A deal or credited order uses `discounts`; otherwise let shoppers type
      // a promo code. The two are mutually exclusive in Stripe Checkout.
      ...(discounts ? { discounts } : { allow_promotion_codes: true }),
      // One-time orders: collect shipping via Stripe's shipping_options (not
      // supported in subscription mode), always create a Customer for the
      // self-service portal, and generate a hosted invoice + PDF receipt.
      // Stripe handles all three automatically for recurring payments.
      ...(mode === 'payment'
        ? {
            shipping_options: shippingOptions,
            customer_creation: 'always' as const,
            invoice_creation: { enabled: true },
          }
        : {}),
    });
    // Remember the attempt before responding: a double tap or the click that
    // consumes a prefetched session must find this session, not open another.
    await writeAttempt(attemptKey, {
      sessionId: session.id,
      url: session.url ?? '',
      createdAt: Date.now(),
      prefetch: isPrefetch,
    });
    // A background pre-creation is not a checkout: it reports only the raw
    // `checkout_session_created` below. The click that reuses it reports
    // `checkout_session_ready` with reused:true, so one press counts once.
    if (!isPrefetch) {
      waitUntil(captureServerEvent('checkout_session_ready', browserId || customerEmail || anonymousId(req), {
        ...(browserSession ? { $session_id: browserSession } : {}),
        attempt_id: attemptId,
        session_id: session.id,
        mode,
        value: (session.amount_total ?? 0) / 100,
        currency: 'THB',
        promo_code: metadata.promoCode || promoCodeInput || null,
        source: source || null,
        utm_content: utmContent || null,
        reused: false,
        from_prefetch: false,
        is_internal: internal,
      }).catch(() => false));
    }
    waitUntil(captureServerEvent('checkout_session_created', customerEmail || anonymousId(req), {
      ...cartProperties(analyticsItems),
      session_id: session.id,
      mode,
      payment_method: paymentMethod,
      promo_code: promoCodeInput || null,
      referral_code: referralCode || null,
      source: source || null,
      utm_content: utmContent || null,
      has_gift: Boolean(giftInfo?.isGift),
      split_checkout: splitCheckout,
      is_prefetch: isPrefetch,
      // Raw telemetry only — count checkouts from `checkout_session_ready`.
      attempt_id: attemptId,
      // QA traffic (automated browsers, ?internal=1); excluded by the project's test-account filter.
      ...(internal ? { is_internal: true } : {}),
    }).catch(() => false));
    res.status(200).json({ url: session.url, reused: false });
  } catch (err) {
    if (err instanceof CheckoutError) {
      res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
      return;
    }
    // Never surface Stripe's message: it leaks account/price internals and is
    // meaningless to a shopper.
    console.error('[checkout]', err);
    res.status(500).json({ error: 'We could not start checkout. Please try again in a moment.', code: 'SERVER' });
  }
}
