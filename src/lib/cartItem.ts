import type { CartItem } from '@/types/cart';
import { bottleCounts, intervalLabel, type CatalogPrice, type CatalogProduct } from '@/lib/catalog';
import { thumbUrl } from '@/lib/productImages';

export interface GiftDetails {
  isGift: boolean;
  recipientName?: string;
  recipientEmail?: string;
  message?: string;
}

export interface BuildCartItemArgs {
  product: CatalogProduct;
  price: CatalogPrice;
  quantity?: number;
  /** Variant label. Defaults to the product id: drinks are one variant per pack. */
  variant?: string;
  gift?: GiftDetails;
}

/**
 * The one place a catalog price becomes a cart line.
 *
 * Both the English and Thai product pages call this. If a price is recurring the
 * line is marked as a subscription here, so a page cannot add a weekly plan as a
 * one-time bottle — the failure that made the Thai product page sell the wrong
 * thing.
 */
export function buildCartItem({ product, price, quantity = 1, variant, gift }: BuildCartItemArgs): CartItem {
  const isGift = !!gift?.isGift;
  return {
    id: price.priceId,
    priceId: price.priceId,
    productId: product.id,
    name: product.name,
    variant: variant ?? product.id,
    price: price.unitAmount ?? 0,
    quantity,
    image: thumbUrl(product.id, product.images[0] ?? ''),
    badge: product.badge ?? '',
    badgeColor: product.badgeColor ?? 'bg-sky-500',
    isSubscription: !!price.recurring,
    interval: price.recurring ? intervalLabel(price.recurring) : undefined,
    ...bottleCounts(product),
    isGift,
    recipientEmail: isGift ? gift?.recipientEmail : undefined,
    recipientName: isGift ? gift?.recipientName : undefined,
    giftMessage: isGift ? gift?.message : undefined,
  };
}
