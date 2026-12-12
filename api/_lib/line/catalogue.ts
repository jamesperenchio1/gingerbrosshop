import type Stripe from 'stripe';
import { getStripe } from '../stripe.js';

/**
 * The only place the bot is allowed to learn a price. Every number it can say
 * to a customer comes from here, so a hallucinated price is impossible rather
 * than merely discouraged.
 */

export interface PackPrice {
  priceId: string;
  baht: number;
  interval: string | null;
}

export interface ShopItem {
  id: string;
  name: string;
  kind: string;
  stock: string | null;
  prices: PackPrice[];
}

const ZERO_DECIMAL = new Set(['bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf']);

function majorUnits(amount: number | null, currency: string): number {
  if (amount == null) return 0;
  return ZERO_DECIMAL.has(currency.toLowerCase()) ? amount : amount / 100;
}

let cached: { at: number; items: ShopItem[] } | null = null;
const CACHE_MS = 5 * 60 * 1000;

export async function shopItems(): Promise<ShopItem[]> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.items;

  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) return cached?.items ?? [];

  try {
    const stripe = getStripe(secret);
    const prices = await stripe.prices
      .list({ active: true, limit: 100, expand: ['data.product'] })
      .autoPagingToArray({ limit: 1000 });

    const byProduct = new Map<string, ShopItem>();

    for (const price of prices) {
      const product = price.product as Stripe.Product;
      if (!product || typeof product === 'string' || product.deleted || !product.active) continue;
      if (product.metadata?.hidden === 'true') continue;

      const existing = byProduct.get(product.id) ?? {
        id: product.metadata?.app_id || product.id,
        name: product.name,
        kind: product.metadata?.category || 'drinks',
        stock: product.metadata?.stock_status ?? null,
        prices: [],
      };

      existing.prices.push({
        priceId: price.id,
        baht: majorUnits(price.unit_amount, price.currency),
        interval: price.recurring?.interval ?? null,
      });

      byProduct.set(product.id, existing);
    }

    const items = [...byProduct.values()]
      .map((item) => ({ ...item, prices: item.prices.sort((a, b) => a.baht - b.baht) }))
      .sort((a, b) => a.name.localeCompare(b.name));

    cached = { at: Date.now(), items };
    return items;
  } catch (err) {
    console.error('[line] catalogue failed', err);
    return cached?.items ?? [];
  }
}

/** Flat list of every number the bot is permitted to write. */
export function allowedAmounts(items: ShopItem[], extra: number[] = []): number[] {
  const out = new Set<number>([0, 500, ...extra]);
  for (const item of items) {
    for (const price of item.prices) out.add(price.baht);
  }
  return [...out];
}
