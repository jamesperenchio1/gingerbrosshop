/**
 * Storefront business constants.
 * Kept in one place so marketing copy can be updated without touching UI code.
 */

/** Free shipping threshold in Thai Baht. */
export const FREE_SHIPPING_THRESHOLD = 500;

/**
 * Flat standard delivery fee in Baht, charged on orders below the free-shipping
 * threshold. Mirrors `SHIPPING_FLAT` in `api/_lib/handlers/checkout.ts` — keep
 * the two in step or the cart shows a total Stripe won't honour.
 */
export const STANDARD_SHIPPING_FEE = 50;

/** Currency symbol used in customer-facing copy. */
export const CURRENCY_SYMBOL = '฿';
/**
 * Standard delivery on subscription plans is free — the per-delivery fee was
 * dropped so the subscription price is the price the shopper sees. Keep this at
 * 0 (rather than deleting the idea) so the cart and the product page agree with
 * `api/_lib/handlers/checkout.ts`, which adds no delivery line item at all.
 */
export const SUBSCRIPTION_DELIVERY_FEE = 0;
