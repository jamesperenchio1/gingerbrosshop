import { getStoredPromo } from '@/lib/promo';
import type { CartItem } from '@/types/cart';
import { trackPixelEvent } from '@/lib/metaPixel';
import { getStoredSource } from '@/lib/source';
import { captureEvent } from '@/lib/posthog';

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
  },
): Promise<string> {
  if (!options?.prefetch) trackInitiateCheckout(items);

  const res = await fetch('/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      items: items.map((i) => ({ priceId: i.priceId ?? i.id, quantity: i.quantity, productId: i.productId })),
      giftInfo: getGiftInfo(items),
      email: options?.email?.trim() || undefined,
      referralCode: options?.referralCode?.trim() || undefined,
      orderNote: options?.orderNote?.trim() || undefined,
      deliveryMethod: options?.deliveryMethod,
      splitCheckout: options?.splitCheckout || undefined,
      promoCode: getStoredPromo() ?? undefined,
      source: getStoredSource(),
    }),
  });
  const data = await res.json();
  if (!res.ok || !data?.url) {
    throw new Error(data?.error ?? 'Checkout failed');
  }
  return data.url as string;
}
