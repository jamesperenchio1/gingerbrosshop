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
 * `api/_lib/handlers/checkout.ts`, which now adds no delivery line item unless
 * the shopper picks the hand-delivered upgrade.
 */
export const SUBSCRIPTION_DELIVERY_FEE = 0;

/**
 * Hand-delivered option, charged in full on every order. Mirrors
 * `HAND_DELIVERED_AMOUNT` in `api/_lib/handlers/checkout.ts` (satang there).
 */
export const HAND_DELIVERED_FEE = 5000;

/**
 * Delivery estimate rules.
 * Cut-off is 14:00 Thailand time. Orders before cut-off deliver on the next
 * shipping day; orders after cut-off deliver on the shipping day after that.
 * Shipping days are Monday–Friday.
 */
export const DELIVERY_CUTOFF_HOUR = 14;
export const DELIVERY_DAYS = [1, 2, 3, 4, 5]; // Monday = 1, Friday = 5

/**
 * Returns the estimated delivery date for an order placed at the given time.
 * Defaults to "now" when called from the browser.
 */
export function getEstimatedDeliveryDate(from: Date = new Date()): Date {
  const date = new Date(from);
  const hour = date.getHours();
  const isBeforeCutoff = hour < DELIVERY_CUTOFF_HOUR;

  // Move to the next available shipping day, respecting cut-off.
  const daysToAdd = isBeforeCutoff ? 1 : 2;
  date.setDate(date.getDate() + daysToAdd);

  // Skip weekends until we land on a shipping day.
  while (!DELIVERY_DAYS.includes(date.getDay())) {
    date.setDate(date.getDate() + 1);
  }

  return date;
}

/**
 * The delivery promise in parts, so a caller can format the date in its own
 * locale and drop the numbers into translated copy. `getDeliveryEstimateMessage`
 * below is the English-only convenience wrapper; components that render Thai
 * copy should use this and the `deliverBy*` / `duration*` i18n keys instead.
 */
export interface DeliveryEstimate {
  /** True once today's cut-off has passed, so the wording is "order now". */
  afterCutoff: boolean;
  hours: number;
  minutes: number;
  /** Delivery date. Format it with the visitor's locale, not the server's. */
  date: Date;
}

export function getDeliveryEstimate(from: Date = new Date()): DeliveryEstimate {
  const cutoff = new Date(from);
  cutoff.setHours(DELIVERY_CUTOFF_HOUR, 0, 0, 0);
  const date = getEstimatedDeliveryDate(from);

  if (from >= cutoff) {
    return { afterCutoff: true, hours: 0, minutes: 0, date };
  }

  const msUntilCutoff = cutoff.getTime() - from.getTime();
  return {
    afterCutoff: false,
    hours: Math.floor(msUntilCutoff / (1000 * 60 * 60)),
    minutes: Math.floor((msUntilCutoff % (1000 * 60 * 60)) / (1000 * 60)),
    date,
  };
}

/**
 * Human-readable delivery estimate message, e.g.
 * "Order within 2h 14m for delivery by Thursday, 6 Aug".
 *
 * English only — kept for the English product page. Anything that can render
 * in Thai must use `getDeliveryEstimate` plus the i18n keys, or a Thai shopper
 * gets a Thai sentence wrapped around an English date.
 */
export function getDeliveryEstimateMessage(from: Date = new Date()): string {
  const cutoff = new Date(from);
  cutoff.setHours(DELIVERY_CUTOFF_HOUR, 0, 0, 0);

  const delivery = getEstimatedDeliveryDate(from);
  const deliveryLabel = delivery.toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  });

  if (from >= cutoff) {
    return `Order now for delivery by ${deliveryLabel}`;
  }

  const msUntilCutoff = cutoff.getTime() - from.getTime();
  const hours = Math.floor(msUntilCutoff / (1000 * 60 * 60));
  const minutes = Math.floor((msUntilCutoff % (1000 * 60 * 60)) / (1000 * 60));

  if (hours === 0) {
    return `Order within ${minutes}m for delivery by ${deliveryLabel}`;
  }

  return `Order within ${hours}h ${minutes}m for delivery by ${deliveryLabel}`;
}
