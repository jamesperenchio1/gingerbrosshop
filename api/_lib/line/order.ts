import { getStripe } from '../stripe.js';
import { shopItems, type ShopItem } from './catalogue.js';
import { POLICY } from './policy.js';
import type { Slots } from './state.js';

/**
 * Chat orders skip the part of Stripe Checkout that was losing every sale:
 * the address form. The bot collects the address in the conversation, then
 * sends a payment link that asks for nothing but how to pay.
 */

export interface OrderQuote {
  item: ShopItem;
  qty: number;
  unitBaht: number;
  subtotal: number;
  shipping: number;
  total: number;
  discountPct: number;
}

export async function quoteFromSlots(
  slots: Slots,
  offer?: { discountPct: number; freeShipping: boolean } | null,
): Promise<OrderQuote | null> {
  if (!slots.product) return null;
  // Drinks only. Without this, a mis-read product id can quote a tap (฿159)
  // or a keg (฿659) as if it were a bottle of ginger ale.
  const items = (await shopItems()).filter((i) => i.kind === 'drinks');
  const item =
    items.find((i) => i.id === slots.product) ??
    items.find((i) => i.name.toLowerCase().includes((slots.product ?? '').toLowerCase()));
  if (!item || item.prices.length === 0) return null;

  // "6 ขวด" means one 6-pack, not six 2-packs. If the customer gave a bottle
  // count that matches a pack of the same drink, sell that pack.
  let chosen = item;
  let qtyWanted = Math.min(Math.max(slots.qty ?? 1, 1), 12);
  const family = item.id.replace(/\d+pack$/, '');
  if (qtyWanted >= 2) {
    const pack = items.find((i) => {
      const m = /^(.*?)(\d+)pack$/.exec(i.id);
      return m && m[1] === family && Number(m[2]) === qtyWanted;
    });
    if (pack) {
      chosen = pack;
      qtyWanted = 1;
    }
  }

  const base = chosen.prices.find((p) => !p.interval) ?? chosen.prices[0];
  const qty = qtyWanted;
  const discountPct = Math.min(offer?.discountPct ?? 0, POLICY.maxDiscountPct);
  const unitBaht = Math.round(base.baht * (1 - discountPct / 100));
  const subtotal = unitBaht * qty;
  const freeShipping = offer?.freeShipping || subtotal >= POLICY.freeShippingThreshold;
  const shipping = freeShipping ? 0 : POLICY.flatShippingBaht;

  return { item: chosen, qty, unitBaht, subtotal, shipping, total: subtotal + shipping, discountPct };
}

export async function createPaymentLink(quote: OrderQuote, slots: Slots): Promise<string | null> {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) return null;
  if (quote.total > POLICY.maxAutoOrderBaht) return null;

  const stripe = getStripe(secret);
  const lineItems: Array<Record<string, unknown>> = [
    {
      quantity: quote.qty,
      price_data: {
        currency: 'thb',
        unit_amount: quote.unitBaht * 100,
        product_data: { name: quote.item.name },
      },
    },
  ];

  if (quote.shipping > 0) {
    lineItems.push({
      quantity: 1,
      price_data: {
        currency: 'thb',
        unit_amount: quote.shipping * 100,
        product_data: { name: 'Shipping' },
      },
    });
  }

  try {
    const link = await stripe.paymentLinks.create({
      line_items: lineItems as never,
      after_completion: {
        type: 'redirect',
        redirect: { url: 'https://gingerbrosshop.com/order/success?session_id={CHECKOUT_SESSION_ID}' },
      },
      metadata: {
        source: 'line_bot',
        customer_name: slots.name ?? '',
        phone: slots.phone ?? '',
        address: slots.address ?? '',
        area: slots.area ?? '',
        product: quote.item.name,
        qty: String(quote.qty),
      },
      payment_intent_data: { metadata: { source: 'line_bot', phone: slots.phone ?? '' } },
    });
    return link.url;
  } catch (err) {
    console.error('[line] payment link failed', err);
    return null;
  }
}
