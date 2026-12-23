import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ApiError } from '@/lib/http';
import { checkoutErrorMessage } from '@/lib/checkoutError';
import { cartReducer } from '@/context/CartContext';
import type { CartItem } from '@/types/cart';

const read = (path: string) => readFileSync(resolve(__dirname, '../../', path), 'utf8');

const line = (overrides: Partial<CartItem>): CartItem => ({
  id: 'price_weekly',
  priceId: 'price_weekly',
  productId: 'ginger-fizz',
  name: 'Ginger Fizz',
  variant: 'ginger-fizz',
  price: 119,
  quantity: 1,
  image: '',
  badge: '',
  badgeColor: '',
  isSubscription: true,
  interval: 'per week',
  ...overrides,
});

describe('one subscription per product', () => {
  it('replaces a weekly line when the same drink is added monthly', () => {
    const state = { items: [line({})], isOpen: false };
    const next = cartReducer(state, {
      type: 'ADD_ITEM',
      payload: line({ id: 'price_monthly', priceId: 'price_monthly', price: 133, interval: 'per month' }),
    });
    expect(next.items).toHaveLength(1);
    expect(next.items[0].id).toBe('price_monthly');
    expect(next.items[0].interval).toBe('per month');
  });

  it('keeps a one-time line alongside the subscription', () => {
    const state = { items: [line({})], isOpen: false };
    const next = cartReducer(state, {
      type: 'ADD_ITEM',
      payload: line({
        id: 'price_sixpack',
        priceId: 'price_sixpack',
        price: 780,
        isSubscription: false,
        interval: undefined,
        variant: 'ginger-fizz-6pack',
      }),
    });
    expect(next.items).toHaveLength(2);
  });

  it('does not merge two different drinks on the same cadence', () => {
    const state = { items: [line({})], isOpen: false };
    const next = cartReducer(state, {
      type: 'ADD_ITEM',
      payload: line({ id: 'price_tea', priceId: 'price_tea', productId: 'ginger-tea', name: 'Ginger Tea' }),
    });
    expect(next.items).toHaveLength(2);
  });
});

describe('checkout refuses mixed billing cadences', () => {
  it('detects distinct recurring intervals and returns a translated code', () => {
    const source = read('api/_lib/handlers/checkout.ts');
    expect(source).toContain('recurringCadences');
    expect(source).toContain("code: 'MIXED_SUBSCRIPTION_INTERVALS'");
    expect(source).toContain("code: 'MIXED_ONE_TIME_AND_SUBSCRIPTION'");
  });

  it('translates server error codes in the drawer', () => {
    const drawer = read('src/sections/CartDrawer.tsx');
    expect(drawer).toContain('checkoutErrorMessage(err, locale, t)');
    const mixed = new ApiError('server text', 400, false, 'MIXED_SUBSCRIPTION_INTERVALS');
    expect(checkoutErrorMessage(mixed, 'th', key => key)).toBe('checkoutErrorMixedIntervals');
    expect(checkoutErrorMessage(new ApiError('offline', 0), 'en', key => key)).toBe('checkoutOffline');
    expect(read('src/lib/http.ts')).toContain('code?: string');
  });
});

describe('plan selection survives hydration and reloads', () => {
  it('never reads ?plan= during the first render', () => {
    const hook = read('src/lib/usePlanQuery.ts');
    expect(hook).toContain('useEffect');
    expect(hook).toContain("searchParams.get('plan')");

    const english = read('src/pages/ProductDetail.tsx');
    const thai = read('src/pages/ThaiProductPage.tsx');
    expect(english).toContain('usePlanQuery');
    expect(thai).toContain('usePlanQuery');
    expect(english).not.toContain("searchParams.get('plan')");
    expect(thai).not.toContain("searchParams.get('plan')");
  });

  it('writes the chosen plan back to the URL', () => {
    const thai = read('src/pages/ThaiProductPage.tsx');
    // Switching pack keeps the plan only when the new pack offers the same
    // cadence; otherwise ?plan= is cleared so a one-time shopper is never
    // silently subscribed.
    expect(thai).toContain("if (match && want) params.set('plan', want)");
    expect(thai).toContain("else params.delete('plan')");
    expect(read('src/pages/ProductDetail.tsx')).toContain('setPlanParam(');
  });
});

describe('Thai product page has the same buying controls as English', () => {
  it('adds quantity and gift details to the cart line', () => {
    const thai = read('src/pages/ThaiProductPage.tsx');
    expect(thai).toContain('quantity,');
    expect(thai).toContain('recipientEmail: giftEmail');
    expect(thai).toContain('useProductReviews');
    expect(thai).toContain("t('quantityLabel')");
  });
});
