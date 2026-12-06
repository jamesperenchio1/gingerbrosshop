/**
 * Regression guard for the November checkout bug: the Thai product page was a
 * separate component with no notion of recurring prices, so a shopper who
 * clicked "สมัครรับสินค้าประจำ" (set up a subscription) landed on a page that
 * could only sell a one-time bottle. They reached Stripe, decided against the
 * one-time price, and left.
 *
 * Two layers here:
 *   1. Both locales must resolve plans through the same helper and build cart
 *      lines through the same builder.
 *   2. The pages must not re-grow a private one-time-only path.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  planKeyFromIntervalLabel,
  planName,
  planParam,
  resolvePlanPrice,
  type CatalogPrice,
  type CatalogProduct,
} from '@/lib/catalog';
import { buildCartItem } from '@/lib/cartItem';

const root = path.resolve(__dirname, '../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

function price(
  priceId: string,
  unitAmount: number,
  recurring: CatalogPrice['recurring'] = null,
): CatalogPrice {
  return { priceId, appId: null, unitAmount, currency: 'thb', nickname: null, recurring };
}

function product(id: string, prices: CatalogPrice[]): CatalogProduct {
  return {
    id,
    stripeProductId: `prod_${id}`,
    name: id,
    description: null,
    images: [],
    badge: null,
    badgeColor: null,
    category: 'drinks',
    metadata: {},
    prices,
  };
}

// Mirrors the live Stripe catalog for a drink: one-time plus three plans.
const FIZZ = product('ginger-fizz', [
  price('price_one_time', 1400),
  price('price_weekly', 1190, { interval: 'week', intervalCount: 1 }),
  price('price_2week', 1260, { interval: 'week', intervalCount: 2 }),
  price('price_monthly', 1330, { interval: 'month', intervalCount: 1 }),
]);

const SIXPACK = product('ginger-fizz-6pack', [
  price('price_6_one_time', 7800),
  price('price_6_weekly', 6800, { interval: 'week', intervalCount: 1 }),
]);

const EQUIPMENT = product('star-san', [price('price_equipment', 149000)]);

describe('resolvePlanPrice', () => {
  it('selects the plan named in ?plan= (the value the subscribe CTA links with)', () => {
    expect(resolvePlanPrice(FIZZ, 'weekly')?.priceId).toBe('price_weekly');
    expect(resolvePlanPrice(FIZZ, '2week')?.priceId).toBe('price_2week');
    expect(resolvePlanPrice(FIZZ, 'monthly')?.priceId).toBe('price_monthly');
    expect(resolvePlanPrice(SIXPACK, 'weekly')?.priceId).toBe('price_6_weekly');
  });

  it('falls back to the one-time price for no plan, an unknown plan, or equipment', () => {
    expect(resolvePlanPrice(FIZZ, null)?.priceId).toBe('price_one_time');
    expect(resolvePlanPrice(FIZZ, 'fortnightly-typo')?.priceId).toBe('price_one_time');
    expect(resolvePlanPrice(EQUIPMENT, 'weekly')?.priceId).toBe('price_equipment');
  });

  it('maps plans to the query values both pages share', () => {
    expect(planParam(FIZZ.prices[1])).toBe('weekly');
    expect(planParam(FIZZ.prices[2])).toBe('2week');
    expect(planParam(FIZZ.prices[3])).toBe('monthly');
    expect(planParam(FIZZ.prices[0])).toBeNull();
  });
});

describe('planName', () => {
  const th: Record<string, string> = {
    oneTime: 'ซื้อครั้งเดียว',
    perWeek: 'ทุกสัปดาห์',
    everyTwoWeeks: 'ทุก 2 สัปดาห์',
    perMonth: 'ทุกเดือน',
  };
  const t = (key: string) => th[key] ?? key;

  it('renders plan labels in the page locale, never English on the Thai page', () => {
    expect(planName(FIZZ.prices[1], t)).toBe('ทุกสัปดาห์');
    expect(planName(FIZZ.prices[3], t)).toBe('ทุกเดือน');
    expect(planName(FIZZ.prices[0], t)).toBe('ซื้อครั้งเดียว');
  });
});

describe('buildCartItem', () => {
  it('marks a recurring price as a subscription with its interval', () => {
    const item = buildCartItem({ product: FIZZ, price: FIZZ.prices[1] });
    expect(item.priceId).toBe('price_weekly');
    expect(item.isSubscription).toBe(true);
    expect(item.interval).toBe('per week');
    expect(item.price).toBe(1190);
  });

  it('keeps one-time prices one-time', () => {
    const item = buildCartItem({ product: FIZZ, price: FIZZ.prices[0] });
    expect(item.isSubscription).toBe(false);
    expect(item.interval).toBeUndefined();
  });
});

describe('product pages cannot fork commerce again', () => {
  // One buying page per locale is fine; a second *price* implementation is not.
  // Both must take plans and cart lines from the shared modules.
  for (const page of ['src/pages/ProductDetail.tsx', 'src/pages/ThaiProductPage.tsx']) {
    it(`${page} uses PlanPicker + buildCartItem`, () => {
      const source = read(page);
      expect(source).toContain("from '@/components/shop/PlanPicker'");
      expect(source).toContain("from '@/lib/cartItem'");
      expect(source).toContain('resolvePlanPrice');
    });
  }

  it('the Thai page never falls back to a one-time-only add', () => {
    const source = read('src/pages/ThaiProductPage.tsx');
    expect(source).not.toContain('useAddProduct');
    expect(source).not.toContain('oneTimePrice');
  });

  it('translates the cart line interval instead of printing English', () => {
    expect(planKeyFromIntervalLabel('per week')).toBe('perWeek');
    expect(planKeyFromIntervalLabel('every 2 weeks')).toBe('everyTwoWeeks');
    expect(planKeyFromIntervalLabel('per month')).toBe('perMonth');
    expect(planKeyFromIntervalLabel(undefined)).toBeNull();
    const drawer = read('src/sections/CartDrawer.tsx');
    expect(drawer).toContain('planKeyFromIntervalLabel(item.interval)');
  });

  it('the subscribe CTA still points at a product that sells plans', () => {
    const shop = read('src/sections/Shop.tsx');
    // The strip links to /product/...?plan=weekly; that product must have a plan.
    const match = shop.match(/to=\{`\/product\/\$\{[^}]+\}\?plan=weekly`\}/);
    expect(match, 'subscribe CTA must carry ?plan=weekly').toBeTruthy();
    expect(resolvePlanPrice(FIZZ, 'weekly')?.recurring).not.toBeNull();
  });
});
