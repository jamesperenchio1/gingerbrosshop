import { useCallback, useEffect, useState } from 'react';
import { bottlesFromMetadata } from '@/lib/multiBuy';

export interface CatalogPrice {
  priceId: string;
  appId: string | null;
  unitAmount: number | null;
  currency: string;
  nickname: string | null;
  recurring: { interval: string; intervalCount: number } | null;
}

export interface CatalogProduct {
  id: string;
  stripeProductId: string;
  name: string;
  description: string | null;
  images: string[];
  badge: string | null;
  badgeColor: string | null;
  category: string | null;
  metadata: Record<string, string>;
  prices: CatalogPrice[];
}

// Module-level cache so the catalog is fetched once per page load and shared
// across Shop, ProductDetail, etc. Also persisted to sessionStorage (matching
// the server's 60s s-maxage) so a full page reload can render immediately
// from stale data while a fresh fetch revalidates in the background.
const CACHE_KEY = 'gb_catalog_v1';
const CACHE_TTL_MS = 60_000;

function readStoredCache(): { products: CatalogProduct[]; ts: number } | null {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as { products: CatalogProduct[]; ts: number }) : null;
  } catch {
    return null;
  }
}

function writeStoredCache(products: CatalogProduct[]) {
  try {
    sessionStorage.setItem(CACHE_KEY, JSON.stringify({ products, ts: Date.now() }));
  } catch {
    // sessionStorage unavailable (private browsing, quota) — in-memory cache still works
  }
}

// A prerendered page carries the catalog it was built with in an inert JSON
// <script>. Seeding from it (rather than sessionStorage) keeps the first client
// render identical to the server HTML; it is stamped as already-stale so the
// live catalog is still fetched in the background.
function readInlineCatalog(): CatalogProduct[] | null {
  if (typeof document === 'undefined') return null;
  try {
    const raw = document.getElementById('__catalog__')?.textContent;
    return raw ? (JSON.parse(raw) as CatalogProduct[]) : null;
  } catch {
    return null;
  }
}

const inline = readInlineCatalog();

/**
 * The product a prerendered product page was built for.
 *
 * Prerendering writes the product into a `__product__` JSON tag on its own page.
 * A product page reads that first, so it can render the thing it already shows
 * in its HTML without waiting for — or depending on — the catalogue request.
 * The catalogue is still used for the pack/plan switcher once it arrives.
 */
let inlineProductCache: CatalogProduct | null | undefined;

export function inlineProduct(id: string): CatalogProduct | null {
  if (typeof document === 'undefined') return null;
  if (inlineProductCache === undefined) {
    try {
      const raw = document.getElementById('__product__')?.textContent;
      inlineProductCache = raw ? (JSON.parse(raw) as CatalogProduct) : null;
    } catch {
      inlineProductCache = null;
    }
  }
  return inlineProductCache && inlineProductCache.id === id ? inlineProductCache : null;
}

// Parenthesised on purpose: the inline catalog already matches the server HTML,
// so sessionStorage is only consulted when there is no inline seed.
const stored = (inline || typeof window === 'undefined') ? null : readStoredCache();
let cache: CatalogProduct[] | null = inline ?? stored?.products ?? null;
let cacheTimestamp = inline ? 0 : stored?.ts ?? 0;
/** Build-time / server render: seed the catalog so pages render with data. */
export function seedCatalog(products: CatalogProduct[] | null): void {
  cache = products;
  cacheTimestamp = Date.now();
}

let inflight: Promise<CatalogProduct[]> | null = null;

/**
 * How long a single catalogue request may hang before it is abandoned.
 *
 * Without this, a request that never resolves (the Facebook/Instagram in-app
 * browser suspending the tab, or a stalled edge response) left every product
 * page on "Loading…" forever: PostHog showed ~a third of paid product-page
 * sessions sitting 30 seconds on a page that never rendered a product and
 * never showed an error.
 */
const FETCH_TIMEOUT_MS = 8_000;

async function requestCatalog(): Promise<CatalogProduct[]> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch('/api/products', { signal: abort.signal });
    if (!res.ok) throw new Error(`Failed to load catalog (${res.status})`);
    const data = (await res.json()) as { products?: CatalogProduct[] };
    if (!Array.isArray(data.products) || data.products.length === 0) {
      throw new Error('Failed to load catalog (empty)');
    }
    cache = data.products;
    cacheTimestamp = Date.now();
    writeStoredCache(cache);
    return cache;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchCatalog(): Promise<CatalogProduct[]> {
  if (cache && Date.now() - cacheTimestamp < CACHE_TTL_MS) return cache;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      return await requestCatalog();
    } catch (first) {
      // One immediate retry. The usual failure on a phone is a single request
      // dying mid-flight, not the API being down.
      try {
        return await requestCatalog();
      } catch {
        // A stale catalogue still sells better than an error page or a spinner
        // that never stops.
        if (cache && cache.length > 0) return cache;
        throw first;
      }
    }
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

/** Human-readable label for a recurring interval, e.g. "every 2 weeks". */
export function intervalLabel(recurring: CatalogPrice['recurring']): string {
  if (!recurring) return 'one-time';
  const { interval, intervalCount } = recurring;
  if (intervalCount === 1) return `per ${interval}`;
  return `every ${intervalCount} ${interval}s`;
}

/**
 * i18n key for a price's plan label. Every locale-specific product page renders
 * plan names through this, so a page can never show "per week" in Thai again.
 * Returns null for intervals we don't have copy for (callers fall back to
 * `intervalLabel`, which is English but only ever used for analytics).
 */
export function planLabelKey(
  recurring: CatalogPrice['recurring'],
): 'oneTime' | 'perWeek' | 'everyTwoWeeks' | 'perMonth' | null {
  if (!recurring) return 'oneTime';
  if (recurring.interval === 'week' && recurring.intervalCount === 1) return 'perWeek';
  if (recurring.interval === 'week' && recurring.intervalCount === 2) return 'everyTwoWeeks';
  if (recurring.interval === 'month' && recurring.intervalCount === 1) return 'perMonth';
  return null;
}

/** Localized plan name: "One-time", "Per week", "Every 2 weeks", "Per month". */
export function planName(
  price: CatalogPrice,
  t: (key: string) => string,
): string {
  const key = planLabelKey(price.recurring);
  if (key) return t(key);
  return intervalLabel(price.recurring);
}

/** The `?plan=` value that selects a price, or null for one-time prices. */
export function planParam(price: CatalogPrice): string | null {
  switch (planLabelKey(price.recurring)) {
    case 'perWeek': return 'weekly';
    case 'everyTwoWeeks': return '2week';
    case 'perMonth': return 'monthly';
    default: return null;
  }
}

/**
 * Maps a cart item's stored interval label (always the English `intervalLabel`,
 * kept stable for analytics) back to an i18n key for display. Cart lines are
 * rendered on both locales, so the badge must not print "PER WEEK" in Thai.
 */
export function planKeyFromIntervalLabel(
  label: string | undefined,
): 'perWeek' | 'everyTwoWeeks' | 'perMonth' | null {
  switch (label) {
    case 'per week': return 'perWeek';
    case 'every 2 weeks': return 'everyTwoWeeks';
    case 'per month': return 'perMonth';
    default: return null;
  }
}

/**
 * Initial price for a product page, honouring `?plan=weekly|2week|monthly`.
 * Both the English and Thai product pages use this, which is the whole point:
 * a link promising a weekly plan can no longer land on a page that sells only
 * a one-time bottle.
 */
export function resolvePlanPrice(
  product: CatalogProduct,
  plan: string | null | undefined,
): CatalogPrice | undefined {
  if (plan) {
    const match = product.prices.find(
      (p) => p.recurring && planParam(p) === plan,
    );
    if (match) return match;
  }
  return defaultPrice(product);
}

/** The default (one-time, else cheapest) price for a product. */
export function defaultPrice(product: CatalogProduct): CatalogPrice | undefined {
  return product.prices.find((p) => !p.recurring) ?? product.prices[0];
}

/** The one-time (non-recurring) price for a product, if it has one. */
export function oneTimePrice(product: CatalogProduct): CatalogPrice | undefined {
  return product.prices.find((p) => !p.recurring);
}

export type StockStatus = 'in_stock' | 'low_stock' | 'out_of_stock';

/**
 * Reads stock status from the Stripe product's `stock_status` metadata key
 * (set it to `low_stock` or `out_of_stock` in the Stripe dashboard to flag a
 * product without fully deactivating it — deactivating removes it from the
 * catalog entirely). Defaults to `in_stock` when unset, since the catalog only
 * ever includes active Stripe products/prices in the first place.
 */
export function stockStatus(product: CatalogProduct): StockStatus {
  const raw = product.metadata.stock_status;
  return raw === 'low_stock' || raw === 'out_of_stock' ? raw : 'in_stock';
}

/**
 * Whole-number percent saved by `price` versus the one-time `reference` price.
 * Returns 0 when either amount is missing or there's no saving (so callers can
 * cheaply test `savingsPercent(...) > 0`).
 */
export function savingsPercent(price: CatalogPrice, reference: CatalogPrice | undefined): number {
  const base = reference?.unitAmount;
  const amount = price.unitAmount;
  if (!base || amount == null || amount >= base) return 0;
  return Math.round(((base - amount) / base) * 100);
}

/** The largest subscription saving across a product's prices, as a whole percent. */
export function maxSubscriptionSavings(product: CatalogProduct): number {
  const reference = oneTimePrice(product);
  return product.prices.reduce(
    (max, p) => (p.recurring ? Math.max(max, savingsPercent(p, reference)) : max),
    0,
  );
}

/** The cheapest recurring (subscription) price for a product, if any. */
export function cheapestSubscription(product: CatalogProduct): CatalogPrice | undefined {
  return product.prices
    .filter((p) => p.recurring)
    .sort((a, b) => (a.unitAmount ?? 0) - (b.unitAmount ?? 0))[0];
}

export interface UseCatalogResult {
  products: CatalogProduct[];
  loading: boolean;
  error: string | null;
  /** Re-run the fetch after a failure (the shop's "Try again" button). */
  retry: () => void;
}

export function useCatalog(): UseCatalogResult {
  const [products, setProducts] = useState<CatalogProduct[]>(cache ?? []);
  const [loading, setLoading] = useState(!cache);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    fetchCatalog()
      .then((p) => {
        if (active) {
          setProducts(p);
          setError(null);
          setLoading(false);
        }
      })
      .catch((e) => {
        if (active) {
          setError(e instanceof Error ? e.message : 'Failed to load catalog');
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  const retry = useCallback(() => {
    setError(null);
    setLoading(!cache);
    setAttempt((n) => n + 1);
  }, []);

  return { products, loading, error, retry };
}

/**
 * True when a product's prices encode size/type variants rather than
 * subscription intervals. Stripe nicknames are formatted `"<size> · <type>"`.
 */
export function hasVariantPrices(product: CatalogProduct): boolean {
  return (
    product.prices.length > 1 &&
    product.prices.every((p) => !p.recurring && p.nickname?.includes(' · '))
  );
}

/**
 * Unit label shown next to the price ("per bottle", "per 6-pack", …).
 * Driven by the Stripe product's `unit_label` metadata key so new SKUs don't
 * need a code change; falls back to a per-category default.
 */
export function unitLabel(product: CatalogProduct): string {
  const fromMetadata = product.metadata.unit_label?.trim();
  if (fromMetadata) return fromMetadata.startsWith('per ') ? fromMetadata : `per ${fromMetadata}`;
  if (product.category === 'brewing-equipment') return 'per unit';
  if (/pack/i.test(product.id) || /pack/i.test(product.name)) return 'per pack';
  return 'per bottle';
}

/** Bottles in one unit of this product, for multi-buy deal pricing. */
export function bottleCounts(product: CatalogProduct): { bottlesFizz: number; bottlesTea: number } {
  return {
    bottlesFizz: bottlesFromMetadata(product.metadata.bottles_fizz),
    bottlesTea: bottlesFromMetadata(product.metadata.bottles_tea),
  };
}
