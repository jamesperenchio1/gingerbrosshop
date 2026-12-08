import { getStoredPromo } from '@/lib/promo';
import type { CartItem } from '@/types/cart';
import { trackPixelEvent } from '@/lib/metaPixel';
import { getStoredSource, getStoredUtmContent } from '@/lib/source';
import { captureEvent, isInternalVisitor } from '@/lib/posthog';
import { postJson } from '@/lib/http';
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

/** Delivery method chosen in the cart. Only used for subscriptions — one-time
 *  orders pick their shipping rate on Stripe's own checkout page. */
export type DeliveryMethod = 'standard' | 'hand-delivered';

export const DELIVERY_METHOD_STORAGE_KEY = 'gbros-delivery-method';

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

export async function startCheckout(
  items: CartItem[],
  options?: {
    email?: string;
    referralCode?: string;
    orderNote?: string;
    deliveryMethod?: DeliveryMethod;
    /**
     * First (one-time) leg of a mixed cart: the API appends
     * `pending_subscription=1` to the success URL so the success page knows a
     * subscription checkout still has to run, even if the shopper is handed off
     * to a different browser.
     */
    splitCheckout?: boolean;
    /** Background session pre-creation: the shopper hasn't clicked checkout yet, so don't report InitiateCheckout. */
    prefetch?: boolean;
    /** The caller already reported InitiateCheckout for this click. */
    skipTracking?: boolean;
  },
): Promise<string> {
  if (!options?.prefetch && !options?.skipTracking) trackInitiateCheckout(items);
  const path = typeof window !== 'undefined' ? window.location.pathname : '/';

  const data = await postJson<{ url?: string }>('/api/checkout', {
    items: items.map((i) => ({ priceId: i.priceId ?? i.id, quantity: i.quantity, productId: i.productId })),
    giftInfo: getGiftInfo(items),
    email: options?.email?.trim() || undefined,
    referralCode: options?.referralCode?.trim() || undefined,
    orderNote: options?.orderNote?.trim() || undefined,
    deliveryMethod: options?.deliveryMethod,
    splitCheckout: options?.splitCheckout || undefined,
    // Tells the API this session is a background pre-creation, so its
    // `checkout_session_created` event can be excluded from checkout funnels.
    prefetch: options?.prefetch || undefined,
    promoCode: getStoredPromo() ?? undefined,
    // Thai pages get Stripe's page in Thai, and "back" returns to this page.
    locale: localeFromPath(path),
    returnPath: path.replace(/\/+$/, '') || '/',
    source: getStoredSource(),
    utmContent: getStoredUtmContent(),
    // Our own QA traffic: lets the server tag its checkout event as internal.
    internal: isInternalVisitor() || undefined,
  });

  if (!data?.url) throw new Error('Checkout is unavailable right now. Please try again.');
  return data.url;
}

/**
 * The shopper clicked and is being sent to a session that was created in the
 * background (reported with is_prefetch:true). Tell the API so the checkout is
 * counted as a real one. Fire and forget: it must never delay the redirect.
 */
export function claimPrefetchedCheckout(url: string): void {
  const id = url.match(/cs_(?:live|test)_[A-Za-z0-9]+/)?.[0];
  if (!id) return;
  try {
    void fetch('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ claimSession: id, internal: isInternalVisitor() || undefined }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // analytics only
  }
}
