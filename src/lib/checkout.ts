import { getStoredPromo } from '@/lib/promo';
import type { CartItem } from '@/types/cart';
import { trackPixelEvent } from '@/lib/metaPixel';
import { getStoredSource, getStoredUtmContent } from '@/lib/source';
import { captureEvent, checkoutAnalytics, isInternalVisitor } from '@/lib/posthog';
import { ApiError, postJson } from '@/lib/http';
import { localeFromPath } from '@/lib/locale';

// Set right before redirecting to the first (one-time) leg of a split checkout.
// The success page reads it once to know it should pick up the subscription leg.
export const PENDING_SUBSCRIPTION_CHECKOUT_KEY = 'gbros-pending-subscription-checkout';

// The same flag carried in the success URL (`?pending_subscription=1`). iOS
// hands Instagram/Facebook checkouts off to the system browser, where
// sessionStorage is a different, empty store — the URL survives that jump.
export const PENDING_SUBSCRIPTION_CHECKOUT_PARAM = 'pending_subscription';

export function getGiftInfo(items: CartItem[]) {
  const giftItem = items.find((i) => i.isGift);
  if (!giftItem) return undefined;
  return {
    isGift: true as const,
    recipientEmail: giftItem.recipientEmail,
    recipientName: giftItem.recipientName,
    message: giftItem.giftMessage,
  };
}

export const REFERRAL_CODE_STORAGE_KEY = 'gbros-referral-code';

/**
 * Orders whose confirmation page has already been processed on this device.
 * The success page uses this so revisiting an old confirmation link (browser
 * history, a receipt email) never empties a cart the shopper has since refilled.
 */
const HANDLED_ORDERS_KEY = 'gbros-handled-orders';
const HANDLED_ORDERS_MAX = 25;

export function hasHandledOrder(sessionId: string): boolean {
  try {
    const raw = localStorage.getItem(HANDLED_ORDERS_KEY);
    if (!raw) return false;
    const list = JSON.parse(raw);
    return Array.isArray(list) && list.includes(sessionId);
  } catch {
    return false;
  }
}

export function markOrderHandled(sessionId: string): void {
  try {
    let list: string[] = [];
    try {
      const parsed = JSON.parse(localStorage.getItem(HANDLED_ORDERS_KEY) ?? '[]');
      if (Array.isArray(parsed)) list = parsed.filter((id): id is string => typeof id === 'string');
    } catch {
      list = [];
    }
    const next = [sessionId, ...list.filter((id) => id !== sessionId)].slice(0, HANDLED_ORDERS_MAX);
    localStorage.setItem(HANDLED_ORDERS_KEY, JSON.stringify(next));
  } catch {
    // Storage blocked: the in-memory cart is still cleared for this visit.
  }
}

export function trackInitiateCheckout(items: CartItem[]): void {
  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);
  const value = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  trackPixelEvent('InitiateCheckout', {
    content_ids: items.map((i) => i.productId ?? i.id),
    contents: items.map((i) => ({ id: i.productId ?? i.id, quantity: i.quantity, item_price: i.price, name: i.name })),
    content_type: 'product',
    num_items: itemCount,
    value,
    currency: 'THB',
  });
  captureEvent('checkout_started', {
    product_ids: items.map((i) => i.productId ?? i.id),
    contents: items.map((i) => ({ id: i.productId ?? i.id, quantity: i.quantity, item_price: i.price, name: i.name })),
    num_items: items.reduce((sum, i) => sum + i.quantity, 0),
    value: items.reduce((sum, i) => sum + i.price * i.quantity, 0),
    currency: 'THB',
    has_subscription: items.some((i) => i.isSubscription),
    is_gift: items.some((i) => i.isGift),
  });
}

/**
 * The parts of a cart that must mint a new checkout attempt when they change:
 * which price (plan), how many, and the gift dedication that a background
 * session bakes into Stripe metadata.
 */
export function checkoutAttemptParts(items: CartItem[]): string[] {
  return items.map((item) =>
    [
      item.priceId ?? item.id,
      item.quantity,
      item.isGift ? [item.recipientEmail ?? '', item.recipientName ?? '', item.giftMessage ?? ''].join(':') : '',
    ].join(':'),
  );
}

/**
 * Identity of one checkout attempt, as a stable id.
 *
 * FNV-1a (32-bit) over the parts, hex-encoded: the same cart, plan and contact
 * details hash to the same id on every render and after a reload, so a
 * background prefetch, the click that consumes it, a double tap and a
 * reload-retry all resolve to one Stripe Checkout Session. A real change
 * (another pack, plan, email, delivery or note) deliberately produces a new id
 * and therefore a new session.
 *
 * Not `crypto.randomUUID()`: a random id would make every reload look like a
 * brand-new attempt. That is the duplicate-session bug this replaces — on 12 Dec
 * one shopper created six ฿780 sessions in 2.5 minutes, and the alert read them
 * as six separate checkouts.
 */
export function checkoutAttemptId(parts: Array<string | number | null | undefined>): string {
  // A separator no cart field contains, so ["ab", "c"] and ["a", "bc"] differ.
  const input = parts.map((part) => String(part ?? '')).join('\u001f');
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `att_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * A background session older than this is no longer worth reusing: the API has
 * forgotten the attempt (30-minute key) and Stripe's page may have gone stale,
 * so clicking through it rebuilds one instead.
 */
export const PREFETCH_MAX_AGE_MS = 45 * 60 * 1000;

export function isFreshPrefetch(createdAt: number, now: number = Date.now()): boolean {
  return now - createdAt < PREFETCH_MAX_AGE_MS;
}

/**
 * Automated browsers (Playwright, SEO crawlers) never buy. A background
 * session per interaction only inflates the session count, which is how QA
 * traffic got read as shopper checkouts.
 */
export function canPrefetchCheckout(): boolean {
  return typeof navigator === 'undefined' || !navigator.webdriver;
}

/**
 * The last request for each attempt id. A second press shares it outright; a
 * press that consumes a background prefetch waits for that request to land and
 * then sends its own, so only one request is ever on the wire for an attempt and
 * the server records exactly one human click per attempt.
 */
const inFlight = new Map<string, { promise: Promise<string>; prefetch: boolean }>();

/**
 * Attempts already reported as `checkout_attempted` in this page load, so two
 * rapid calls with the same id count once. A retry after an error keeps its
 * attempt id on purpose, so it stays part of the same attempt.
 */
const reportedAttempts = new Set<string>();
const REPORTED_ATTEMPTS_MAX = 100;

export interface StartCheckoutOptions {
  email?: string;
  referralCode?: string;
  orderNote?: string;
  /**
   * First (one-time) leg of a mixed cart: the API appends
   * `pending_subscription=1` to the success URL so the success page knows a
   * subscription checkout still has to run, even if the shopper is handed off
   * to a different browser.
   */
  splitCheckout?: boolean;
  /**
   * Background session pre-creation: nobody has pressed pay yet, so this must
   * not be reported as an attempt (and must not mark the attempt as reported).
   */
  prefetch?: boolean;
  /** Stable identity for this attempt. Derived from the cart when omitted. */
  attemptId?: string;
  /** This click is finishing a session that was pre-created in the background. */
  fromPrefetch?: boolean;
}

/** The attempt id a caller gets when it doesn't derive its own. */
function derivedAttemptId(items: CartItem[], options?: StartCheckoutOptions): string {
  return checkoutAttemptId([
    'checkout',
    ...checkoutAttemptParts(items),
    options?.email?.trim().toLowerCase() ?? '',
    options?.referralCode?.trim() ?? '',
    options?.orderNote?.trim() ?? '',
  ]);
}

/**
 * `checkout_attempted` is the honest "a human pressed pay" milestone: once per
 * attempt id, never for a background prefetch. `checkout_started` (and the Meta
 * pixel) fire from this same call site so the old metric keeps working without
 * ever double-counting a click.
 */
function trackCheckoutAttempt(
  items: CartItem[],
  attemptId: string,
  opts: { prefetch?: boolean; fromPrefetch?: boolean; pathname: string },
): void {
  if (opts.prefetch) return;
  if (reportedAttempts.has(attemptId)) return;
  reportedAttempts.add(attemptId);
  if (reportedAttempts.size > REPORTED_ATTEMPTS_MAX) {
    const oldest = reportedAttempts.values().next().value;
    if (oldest) reportedAttempts.delete(oldest);
  }

  const hasSubscription = items.some((item) => item.isSubscription);
  const hasOneTime = items.some((item) => !item.isSubscription);
  captureEvent('checkout_attempted', {
    attempt_id: attemptId,
    value: items.reduce((sum, item) => sum + item.price * item.quantity, 0),
    currency: 'THB',
    item_count: items.reduce((sum, item) => sum + item.quantity, 0),
    has_subscription: hasSubscription,
    has_mixed_cart: hasSubscription && hasOneTime,
    from_prefetch: !!opts.fromPrefetch,
    pathname: opts.pathname,
    source: getStoredSource() ?? null,
    utm_content: getStoredUtmContent() ?? null,
  });
  trackInitiateCheckout(items);
}

/**
 * Post one checkout attempt. A 409 SESSION_CLOSED means the session behind this
 * attempt was paid or expired between the prefetch and the click; the server
 * has already dropped its attempt key, so one retry with the same id builds a
 * fresh session instead of stranding the shopper.
 */
async function postCheckout(body: Record<string, unknown>): Promise<{ url?: string }> {
  try {
    return await postJson<{ url?: string }>('/api/checkout', body);
  } catch (err) {
    if (err instanceof ApiError && (err.code === 'SESSION_CLOSED' || err.status === 409)) {
      return await postJson<{ url?: string }>('/api/checkout', body);
    }
    throw err;
  }
}

// Scope retries to this browsing tab, including reloads. Never persist contact data.
let volatileScope: string | undefined;
function checkoutScope() {
  const key = 'gb.checkout.scope';
  try {
    const existing = sessionStorage.getItem(key);
    if (existing) return existing;
    const scope = crypto.randomUUID();
    sessionStorage.setItem(key, scope);
    return scope;
  } catch {
    return volatileScope ??= crypto.randomUUID();
  }
}

export async function startCheckout(
  items: CartItem[],
  options?: StartCheckoutOptions,
): Promise<string> {
  const path = typeof window !== 'undefined' ? window.location.pathname : '/';
  const baseId = options?.attemptId ?? derivedAttemptId(items, options);
  const promoCode = getStoredPromo() ?? undefined;
  const attemptId = promoCode ? checkoutAttemptId([baseId, promoCode]) : baseId;

  trackCheckoutAttempt(items, attemptId, {
    prefetch: options?.prefetch,
    fromPrefetch: options?.fromPrefetch,
    pathname: path,
  });

  // The prefetch for this attempt may still be on the wire. A second press of
  // the same button shares that request; the click that consumes a background
  // session waits for it, then posts its own so the server can record the click.
  const pending = inFlight.get(attemptId);
  if (pending) {
    if (!pending.prefetch || options?.prefetch) return pending.promise;
    await pending.promise.catch(() => undefined);
  }

  const entry = { prefetch: options?.prefetch === true, promise: Promise.resolve('') as Promise<string> };
  entry.promise = postCheckout({
    checkoutScope: checkoutScope(),
    ...checkoutAnalytics(),
    items: items.map((i) => ({ priceId: i.priceId ?? i.id, quantity: i.quantity, productId: i.productId })),
    giftInfo: getGiftInfo(items),
    email: options?.email?.trim() || undefined,
    referralCode: options?.referralCode?.trim() || undefined,
    orderNote: options?.orderNote?.trim() || undefined,
    splitCheckout: options?.splitCheckout || undefined,
    // Tells the API this session is a background pre-creation, so its
    // `checkout_session_created` event can be excluded from checkout funnels.
    prefetch: options?.prefetch || undefined,
    // The unit of idempotency, and the unit of the checkout metric.
    attemptId,
    promoCode,
    // Thai pages get Stripe's page in Thai, and "back" returns to this page.
    locale: localeFromPath(path),
    returnPath: path.replace(/\/+$/, '') || '/',
    source: getStoredSource(),
    utmContent: getStoredUtmContent(),
    // Our own QA traffic: lets the server tag its checkout event as internal.
    internal: isInternalVisitor() || undefined,
  })
    .then((data) => {
      if (!data?.url) throw new Error('Checkout is unavailable right now. Please try again.');
      return data.url;
    })
    .finally(() => {
      if (inFlight.get(attemptId) === entry) inFlight.delete(attemptId);
    });

  inFlight.set(attemptId, entry);
  return entry.promise;
}
