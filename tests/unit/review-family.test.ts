import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const store = vi.hoisted(() => new Map<string, unknown>());

vi.mock('@upstash/redis', () => ({
  Redis: {
    fromEnv: () => ({
      get: async (k: string) => store.get(k) ?? null,
      set: async (k: string, v: unknown) => {
        store.set(k, v);
        return 'OK';
      },
    }),
  },
}));

import { familyMembers, reviewFamily } from '../../api/_lib/reviewFamily';
import { addReview, getFamilyReviews, type Review } from '../../api/_lib/reviews';
import { getProductContent } from '@/lib/productContent';

const review = (id: string, productId: string, createdAt: string): Review => ({
  id,
  productId,
  name: 'A',
  rating: 5,
  text: 'Great',
  createdAt,
});

describe('review families', () => {
  it('maps every pack size to its drink', () => {
    expect(reviewFamily('ginger-fizz')).toBe('ginger-fizz');
    expect(reviewFamily('ginger-fizz-3pack')).toBe('ginger-fizz');
    expect(reviewFamily('ginger-tea-6pack')).toBe('ginger-tea');
    expect(reviewFamily('fizz-tea-duo')).toBe('fizz-tea-duo');
    expect(familyMembers('ginger-tea-2pack')).toEqual([
      'ginger-tea',
      'ginger-tea-2pack',
      'ginger-tea-3pack',
      'ginger-tea-6pack',
    ]);
    expect(familyMembers('fizz-tea-4pack')).toEqual(['fizz-tea-4pack']);
  });
});

describe('reviews are shared across ×1 to ×6', () => {
  beforeEach(() => store.clear());

  it('shows a 1-bottle review on the 3-pack and 6-pack, plus old pack-only reviews', async () => {
    await addReview(reviewFamily('ginger-fizz'), review('r1', 'ginger-fizz', '2026-12-01'));
    // A review stored under a pack id before reviews were shared.
    store.set('reviews:ginger-fizz-6pack', [review('r0', 'ginger-fizz-6pack', '2026-11-01')]);

    for (const id of ['ginger-fizz', 'ginger-fizz-3pack', 'ginger-fizz-6pack']) {
      const list = await getFamilyReviews(id);
      expect(list.map((r) => r.id)).toEqual(['r1', 'r0']);
    }
    expect(await getFamilyReviews('ginger-tea')).toEqual([]);
  });

  it('never lists the same review twice', async () => {
    store.set('reviews:ginger-tea', [review('dup', 'ginger-tea', '2026-12-02')]);
    store.set('reviews:ginger-tea-3pack', [review('dup', 'ginger-tea', '2026-12-02')]);
    expect((await getFamilyReviews('ginger-tea-3pack')).map((r) => r.id)).toEqual(['dup']);
  });

  it('the API stores new reviews under the family and reads the family', () => {
    const handler = readFileSync(resolve(__dirname, '../../api/_lib/handlers/reviews.ts'), 'utf8');
    expect(handler).toContain('addReview(reviewFamily(');
    expect(handler).toContain('getFamilyReviews(');
  });
});

describe('Pairs with: high-end Western dishes, never Thai street food', () => {
  const ids = ['ginger-fizz', 'ginger-fizz-3pack', 'ginger-tea', 'ginger-tea-6pack', 'fizz-tea-duo', 'fizz-tea-4pack'];
  it.each(ids)('%s has 4 pairings with Thai and English reasons', (id) => {
    const pairings = getProductContent(id).pairings ?? [];
    expect(pairings).toHaveLength(4);
    for (const p of pairings) {
      expect(p.dish && p.dishTh && p.why && p.whyTh).toBeTruthy();
      expect(`${p.dish} ${p.why}`).not.toMatch(/som tam|gai yang|moo ping|khao man|tom yum|tom kha|kra pao|sticky rice|night-market/i);
    }
  });
});

describe('FIRST50 is a surprise shown only in the cart', () => {
  const read = (p: string) => readFileSync(resolve(__dirname, '../../', p), 'utf8');
  it('product pages carry no promo notice', () => {
    expect(read('src/pages/ProductDetail.tsx')).not.toContain('PromoPriceNote');
    expect(read('src/pages/ThaiProductPage.tsx')).not.toContain('PromoPriceNote');
  });
  it('the cart drawer shows the discount and that it covers delivery', () => {
    const drawer = read('src/sections/CartDrawer.tsx');
    expect(drawer).toContain('data-testid="cart-promo"');
    expect(drawer).toContain("t('promoYourDiscount')");
    expect(drawer).toContain('promoCoversShipping');
  });
  it('no "+฿50 delivery" line under the price', () => {
    expect(read('src/components/shop/DrinkCard.tsx')).not.toContain('plusDelivery');
  });
});
