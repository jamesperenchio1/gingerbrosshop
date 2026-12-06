/**
 * Split-checkout hand-off.
 *
 * A cart with one-time items plus a subscription pays in two Stripe sessions:
 * the one-time leg first, then the subscription. If the second call ever sent
 * the whole cart again, the shopper would be charged twice for the same box, so
 * these tests pin the payload and the success-page hand-off.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { startCheckout } from '@/lib/checkout';
import type { CartItem } from '@/types/cart';

const root = path.resolve(__dirname, '../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

function item(overrides: Partial<CartItem> = {}): CartItem {
  return {
    id: 'price_one_time',
    priceId: 'price_one_time',
    productId: 'ginger-fizz',
    name: 'Ginger Fizz',
    variant: 'ginger-fizz',
    price: 140,
    quantity: 1,
    image: '',
    badge: '',
    badgeColor: '',
    ...overrides,
  };
}

function captureCheckout(): { body: () => Record<string, unknown> } {
  let body: Record<string, unknown> = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      body = JSON.parse(String(init?.body ?? '{}'));
      return new Response(JSON.stringify({ url: 'https://checkout.stripe.com/c/pay/test' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  return { body: () => body };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('startCheckout payload', () => {
  it('sends only the items it is given, with their price ids and quantities', async () => {
    const capture = captureCheckout();

    const url = await startCheckout([item({ quantity: 2 })]);

    expect(url).toBe('https://checkout.stripe.com/c/pay/test');
    expect(capture.body().items).toEqual([
      { priceId: 'price_one_time', quantity: 2, productId: 'ginger-fizz' },
    ]);
  });

  it('marks the one-time leg of a mixed cart as a split checkout', async () => {
    const capture = captureCheckout();

    await startCheckout([item()], { splitCheckout: true });

    expect(capture.body().splitCheckout).toBe(true);
  });

  it('sends the subscription leg alone, without the split flag', async () => {
    const capture = captureCheckout();
    const subscription = item({
      id: 'price_weekly',
      priceId: 'price_weekly',
      price: 119,
      isSubscription: true,
      interval: 'per week',
    });

    await startCheckout([subscription]);

    expect(capture.body().items).toEqual([
      { priceId: 'price_weekly', quantity: 1, productId: 'ginger-fizz' },
    ]);
    expect(capture.body().splitCheckout).toBeUndefined();
  });
});

describe('OrderSuccess hand-off guardrails', () => {
  const page = read('src/pages/OrderSuccess.tsx');

  it('continues with the pending subscription items only', () => {
    expect(page).toContain('await startCheckout(pendingSubscriptionItems)');
  });

  it('reads the split flag from both the URL and sessionStorage', () => {
    expect(page).toContain('PENDING_SUBSCRIPTION_CHECKOUT_PARAM');
    expect(page).toContain('PENDING_SUBSCRIPTION_CHECKOUT_KEY');
  });

  it('never clears the cart before Stripe confirms payment', () => {
    const paidGuard = page.indexOf('if (!data.paid) return;');
    expect(paidGuard).toBeGreaterThan(-1);
    expect(page.indexOf('clearPersistedCart(')).toBeGreaterThan(paidGuard);
  });
});
