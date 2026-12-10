/**
 * Regression guard for the December ad-traffic audit.
 *
 * A third of paid sessions on the Thai product page never fired
 * `product_viewed`, and the page could show "Loading…" or "Product not found."
 * even though its prerendered HTML already contained the product. The catalogue
 * is a network request; the product page must not depend on it to show a
 * product that is already on screen.
 *
 * Two layers here:
 *   1. Prerendering writes the product into `__product__` on its own page, and
 *      `inlineProduct()` reads it back for that id only.
 *   2. Neither product page may render a spinner, a "not found" or a catalogue
 *      error panel while it has a product to show.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { CatalogProduct } from '@/lib/catalog';

const root = path.resolve(__dirname, '../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

const sixPack: CatalogProduct = {
  id: 'ginger-fizz-6pack',
  stripeProductId: 'prod_sixpack',
  name: 'Ginger Fizz 6-Pack',
  description: null as unknown as string,
  images: [],
  badge: null as unknown as string,
  badgeColor: null as unknown as string,
  category: 'drinks',
  metadata: {},
  prices: [
    {
      priceId: 'price_six',
      appId: null as unknown as string,
      unitAmount: 780,
      currency: 'thb',
      nickname: null as unknown as string,
      recurring: null as unknown as { interval: string; intervalCount: number },
    },
  ],
};

/** Import a fresh copy of the module so its one-shot seed read sees our DOM. */
async function freshInlineProduct() {
  vi.resetModules();
  const mod = await import('@/lib/catalog');
  return mod.inlineProduct;
}

beforeEach(() => {
  document.body.innerHTML = '';
  sessionStorage.clear();
});

describe('inlineProduct', () => {
  it('returns the product prerendered into this page', async () => {
    document.body.innerHTML = `<script id="__product__" type="application/json">${JSON.stringify(sixPack)}</script>`;
    const inlineProduct = await freshInlineProduct();
    expect(inlineProduct('ginger-fizz-6pack')?.id).toBe('ginger-fizz-6pack');
    expect(inlineProduct('ginger-fizz-6pack')?.prices[0].unitAmount).toBe(780);
  });

  it('refuses a prerender that belongs to a different product', async () => {
    document.body.innerHTML = `<script id="__product__" type="application/json">${JSON.stringify(sixPack)}</script>`;
    const inlineProduct = await freshInlineProduct();
    expect(inlineProduct('ginger-tea')).toBeNull();
  });

  it('returns null when the page was not prerendered with a product, or the tag is broken', async () => {
    const inlineProduct = await freshInlineProduct();
    expect(inlineProduct('ginger-fizz-6pack')).toBeNull();

    document.body.innerHTML = '<script id="__product__" type="application/json">{not json</script>';
    const broken = await freshInlineProduct();
    expect(broken('ginger-fizz-6pack')).toBeNull();
  });
});

describe('product pages never wait for the catalogue to show a product', () => {
  const pages = ['src/pages/ThaiProductPage.tsx', 'src/pages/ProductDetail.tsx'];

  it('prerender writes the product onto its own page', () => {
    const script = read('scripts/prerender.mjs');
    expect(script).toContain('__product__');
    expect(script).toContain('productTag');
  });

  for (const file of pages) {
    describe(file, () => {
      const source = read(file);

      it('falls back to the inline product when the catalogue is empty', () => {
        expect(source).toContain('inlineProduct(');
        expect(source).toMatch(/products\.length === 0 \? inlineProduct\(/);
        expect(source).toContain('const catalogue = inline ? [inline] : products;');
        expect(source).toMatch(/catalogue\.find\(\(p\) => p\.id === id\)/);
      });

      it('only shows the spinner, the error panel or "not found" when nothing can render', () => {
        expect(source).toContain('if (loading && !product)');
        expect(source).toMatch(/if \(catalogError && products\.length === 0 && !inline\)/);
        // Both pages still refuse to invent a product: the not-found branch is
        // reachable only after the inline product has been tried.
        expect(source).toContain('if (!product');
        expect(source.indexOf('if (!product')).toBeGreaterThan(source.indexOf('inlineProduct('));
      });
    });
  }
});
