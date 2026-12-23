import { createHash } from 'node:crypto';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../api/_lib/rateLimit.js', () => ({
  rateLimit: vi.fn(async () => ({ allowed: true, remaining: 10, reset: Date.now() })),
  getClientIp: vi.fn(() => '127.0.0.1'),
}));

// Checkout attempt keys live in Upstash Redis. An in-memory Map behaves like the
// real key/value store here (get/set/del), and `state.fail` lets a test prove
// that a Redis outage never blocks a shopper from paying.
const h = vi.hoisted(() => {
  const store = new Map<string, string>();
  const state = { fail: false };
  const guard = () => {
    if (state.fail) throw new Error('redis unavailable');
  };
  return {
    store,
    state,
    redis: {
      get: async (key: string) => {
        guard();
        return store.get(key) ?? null;
      },
      set: async (key: string, value: string) => {
        guard();
        store.set(key, value);
        return 'OK';
      },
      del: async (key: string) => {
        guard();
        store.delete(key);
        return 1;
      },
    },
  };
});

vi.mock('@upstash/redis', () => ({ Redis: { fromEnv: () => h.redis } }));

let lastSessionCreateParams: Record<string, unknown> | null = null;
let createdCount = 0;
// Each created session gets its own id and url, like Stripe does, so a reuse
// can be told apart from a second session.
const createSessionMock = vi.fn(async (params: Record<string, unknown>) => {
  lastSessionCreateParams = params;
  createdCount += 1;
  return {
    id: `cs_test_created${createdCount}`,
    url: `https://checkout.stripe.com/test-session-${createdCount}`,
    status: 'open',
    mode: params.mode ?? 'payment',
    amount_total: 14000,
    metadata: params.metadata ?? {},
  };
});

// Mock price catalog: ids containing "sub" are recurring; "does-not-exist" throws.
// "price_fizz" / "price_tea" carry bottle metadata like the real drink products.
const retrievePriceMock = vi.fn(async (id: string) => {
  if (id === 'does-not-exist') {
    throw new Error('No such price');
  }
  const isTea = id === 'price_tea';
  const bottles = id === 'price_fizz' ? { bottles_fizz: '1' } : isTea ? { bottles_tea: '1' } : {};
  return {
    id,
    active: true,
    currency: 'thb',
    unit_amount: isTea ? 11900 : 14000,
    recurring: id.includes('sub') ? { interval: 'week', interval_count: 1 } : null,
    product: { id: `prod_${id}`, metadata: bottles },
  };
});

const createCouponMock = vi.fn(async (params: Record<string, unknown>) => ({ id: 'coupon_test', ...params }));

// FIRST50: ฿50 off, the promotion code advertised in the pack-size ad test.
const listPromotionCodesMock = vi.fn(async ({ code }: { code: string }) => ({
  data:
    code === 'FIRST50'
      ? [{ id: 'promo_first50', code: 'FIRST50', promotion: { coupon: { id: 'c50', valid: true, amount_off: 5000, currency: 'thb', percent_off: null } } }]
      : [],
}));

const { captureServerEventMock } = vi.hoisted(() => ({ captureServerEventMock: vi.fn(async (...args: unknown[]) => { void args; }) }));
vi.mock('../../api/_lib/posthog.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/_lib/posthog.js')>()),
  captureServerEvent: captureServerEventMock,
}));

const retrieveSessionMock = vi.fn(async (id: string) => ({
  id,
  status: id.endsWith('closed00000') ? 'complete' : 'open',
  mode: 'payment',
  amount_total: 39000,
  customer_email: null,
  metadata: { promoCode: 'FIRST50', utmContent: '3pack', source: 'fb' },
}));

vi.mock('stripe', () => ({
  default: vi.fn().mockImplementation(function () {
    return {
      prices: {
        retrieve: retrievePriceMock,
      },
      coupons: {
        create: createCouponMock,
      },
      promotionCodes: {
        list: listPromotionCodesMock,
      },
      checkout: {
        sessions: {
          create: createSessionMock,
          retrieve: retrieveSessionMock,
        },
      },
    };
  }),
}));

import handler from '../../api/_lib/handlers/checkout';

let attemptCounter = 0;
function mockReq(overrides: Partial<Parameters<typeof handler>[0]> = {}): Parameters<typeof handler>[0] {
  // Every request gets its own attempt id unless the test supplies one: the
  // handler now refuses a checkout it cannot dedupe, and two calls that share an
  // id intentionally share a session.
  const body: Record<string, unknown> = { checkoutScope: "11111111-1111-4111-8111-111111111111", ...((overrides.body ?? {}) as Record<string, unknown>) };
  if (!('claimSession' in body) && !('attemptId' in body)) {
    attemptCounter += 1;
    body.attemptId = `att_test${String(attemptCounter).padStart(4, '0')}`;
  }
  return {
    method: 'POST',
    headers: {},
    socket: { remoteAddress: '127.0.0.1' },
    ...overrides,
    body,
  } as Parameters<typeof handler>[0];
}

interface MockRes {
  statusCode: number;
  _json: unknown;
  status(code: number): MockRes;
  json(data: unknown): MockRes;
}

function mockRes() {
  const res: MockRes = {
    statusCode: 200,
    _json: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: unknown) {
      this._json = data;
      return this;
    },
    end() {
      return this;
    },
  } as MockRes & { end(): MockRes };
  return res as Parameters<typeof handler>[1];
}

describe('checkout API handler', () => {
  beforeEach(() => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_fake_key_for_validation';
    lastSessionCreateParams = null;
    createdCount = 0;
    h.store.clear();
    h.state.fail = false;
    createSessionMock.mockClear();
    retrievePriceMock.mockClear();
    createCouponMock.mockClear();
    retrieveSessionMock.mockClear();
    captureServerEventMock.mockClear();
  });

  it('rejects non-POST requests', async () => {
    const req = mockReq({ method: 'GET' });
    const res = mockRes();
    await handler(req, res);
    expect(res.statusCode).toBe(405);
    expect(res._json).toEqual({ error: 'Method not allowed' });
  });

  it('rejects empty cart', async () => {
    const req = mockReq({ body: { items: [] } });
    const res = mockRes();
    await handler(req, res);
    expect(res.statusCode).toBe(400);
    expect(res._json.error).toMatch(/Cart is empty/i);
  });

  it('rejects unknown product', async () => {
    const req = mockReq({ body: { items: [{ id: 'does-not-exist', quantity: 1 }] } });
    const res = mockRes();
    await handler(req, res);
    expect(res.statusCode).toBe(400);
    expect(res._json.error).toMatch(/no longer available/i);
  });

  it('rejects mixed one-time and subscription items', async () => {
    const req = mockReq({
      body: {
        items: [
          { id: 'ginger-fizz', quantity: 1, productId: 'ginger-fizz' },
          { id: 'ginger-fizz-sub-week', quantity: 1, productId: 'ginger-fizz' },
        ],
      },
    });
    const res = mockRes();
    await handler(req, res);
    expect(res.statusCode).toBe(400);
    expect(res._json.error).toMatch(/Cannot mix/i);
  });

  it('rejects missing stripe secret', async () => {
    delete process.env.STRIPE_SECRET_KEY;
    const req = mockReq({ body: { items: [{ id: 'ginger-fizz', quantity: 1, productId: 'ginger-fizz' }] } });
    const res = mockRes();
    await handler(req, res);
    expect(res.statusCode).toBe(500);
    expect(res._json.error).toMatch(/STRIPE_SECRET_KEY not configured/i);
  });

  it('passes gift info into Stripe session metadata', async () => {
    const req = mockReq({
      body: {
        items: [{ id: 'ginger-fizz', quantity: 1, productId: 'ginger-fizz' }],
        giftInfo: {
          isGift: true,
          recipientEmail: 'gift@example.com',
          recipientName: 'Gift Recipient',
          message: 'Enjoy!',
        },
      },
    });
    const res = mockRes();
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res._json.url).toMatch(/^https:\/\/checkout\.stripe\.com\//);

    expect(lastSessionCreateParams?.metadata).toMatchObject({
      isGift: 'true',
      recipientEmail: 'gift@example.com',
      recipientName: 'Gift Recipient',
      giftMessage: 'Enjoy!',
    });
  });

  it('passes the optional cart email to Stripe so the receipt reaches the shopper', async () => {
    const req = mockReq({
      body: {
        items: [{ id: 'ginger-fizz', quantity: 1, productId: 'ginger-fizz' }],
        email: '  Shopper@Example.COM ',
      },
    });
    const res = mockRes();
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    // Normalised once on the way in, so Stripe and the order record agree.
    expect(lastSessionCreateParams?.customer_email).toBe('shopper@example.com');
  });

  it('ignores a non-string email instead of crashing', async () => {
    const req = mockReq({
      body: {
        items: [{ id: 'ginger-fizz', quantity: 1, productId: 'ginger-fizz' }],
        email: ['a@example.com', 'b@example.com'],
      },
    });
    const res = mockRes();
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(lastSessionCreateParams?.customer_email).toBeUndefined();
  });

  it('passes referral code into Stripe session metadata', async () => {
    const req = mockReq({
      body: {
        items: [{ id: 'ginger-fizz', quantity: 1, productId: 'ginger-fizz' }],
        referralCode: 'BRO1234',
      },
    });
    const res = mockRes();
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(lastSessionCreateParams?.metadata).toMatchObject({ referralCode: 'BRO1234' });
  });

  it('applies the multi-buy deal and the small-order ฿50 as one coupon (1 Fizz + 1 Tea = ฿240 - ฿50)', async () => {
    const req = mockReq({
      body: {
        items: [
          { priceId: 'price_fizz', quantity: 1, productId: 'ginger-fizz' },
          { priceId: 'price_tea', quantity: 1, productId: 'ginger-tea' },
        ],
      },
    });
    const res = mockRes();
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(createCouponMock).toHaveBeenCalledWith(expect.objectContaining({ amount_off: 6900, name: 'Multi-buy deal + Discount' }));
    expect(lastSessionCreateParams?.discounts).toEqual([{ coupon: 'coupon_test' }]);
    expect(lastSessionCreateParams?.allow_promotion_codes).toBeUndefined();
  });

  it('uses the ad code, not the silent ฿50, when they tie, so FIRST50 shows at checkout', async () => {
    const req = mockReq({
      body: { items: [{ priceId: 'price_fizz', quantity: 1, productId: 'ginger-fizz' }], promoCode: 'FIRST50', utmContent: '3pack' },
    });
    const res = mockRes();
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(createCouponMock).not.toHaveBeenCalled();
    expect(lastSessionCreateParams?.discounts).toEqual([{ promotion_code: 'promo_first50' }]);
    const metadata = lastSessionCreateParams?.metadata as Record<string, string>;
    expect(metadata.promoCode).toBe('FIRST50');
    expect(metadata.utmContent).toBe('3pack');
  });

  it('applies the bigger of the automatic discounts and the ad promo code, never both', async () => {
    const req = mockReq({
      body: {
        items: [
          { priceId: 'price_fizz', quantity: 1, productId: 'ginger-fizz' },
          { priceId: 'price_tea', quantity: 1, productId: 'ginger-tea' },
        ],
        promoCode: 'FIRST50',
      },
    });
    const res = mockRes();
    await handler(req, res);

    // ฿19 deal + ฿50 small-order = ฿69 beats the ฿50 code.
    expect(res.statusCode).toBe(200);
    expect(createCouponMock).toHaveBeenCalledWith(expect.objectContaining({ amount_off: 6900 }));
    expect(lastSessionCreateParams?.discounts).toEqual([{ coupon: 'coupon_test' }]);
    const metadata = lastSessionCreateParams?.metadata as Record<string, string>;
    expect(metadata.multiBuyDiscount).toBe('1900');
    expect(metadata.smallOrderDiscount).toBe('5000');
  });

  it('lets the automatic ฿80 on 3 Fizz beat the ฿50 code', async () => {
    const req = mockReq({
      body: { items: [{ priceId: 'price_fizz', quantity: 3, productId: 'ginger-fizz' }], promoCode: 'FIRST50' },
    });
    const res = mockRes();
    await handler(req, res);

    // 3 Fizz: ฿30 deal + ฿50 small-order = ฿80 beats the ฿50 code.
    expect(res.statusCode).toBe(200);
    expect(createCouponMock).toHaveBeenCalledWith(expect.objectContaining({ amount_off: 8000 }));
  });

  it('gives no small-order discount from 6 bottles up', async () => {
    const req = mockReq({ body: { items: [{ priceId: 'price_fizz', quantity: 6, productId: 'ginger-fizz' }] } });
    const res = mockRes();
    await handler(req, res);

    // 6 Fizz listed ฿840, deal ฿780: only the ฿60 deal, no ฿50.
    expect(res.statusCode).toBe(200);
    expect(createCouponMock).toHaveBeenCalledWith(expect.objectContaining({ amount_off: 6000, name: 'Multi-buy deal' }));
    const metadata = lastSessionCreateParams?.metadata as Record<string, string>;
    expect(metadata.smallOrderDiscount).toBeUndefined();
  });

  it('ignores an unknown promo code and leaves the code box open', async () => {
    // A line with no bottles (equipment) gets no automatic discount.
    const req = mockReq({ body: { items: [{ priceId: 'price_equipment', quantity: 1, productId: 'ginger-fizz' }], promoCode: 'NOPE' } });
    const res = mockRes();
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(lastSessionCreateParams?.discounts).toBeUndefined();
    expect(lastSessionCreateParams?.allow_promotion_codes).toBe(true);
  });

  it('offers cold-chain delivery for tea and takes the silent ฿50 off a single bottle', async () => {
    const req = mockReq({ body: { items: [{ priceId: 'price_tea', quantity: 1, productId: 'ginger-tea' }] } });
    const res = mockRes();
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(createCouponMock).toHaveBeenCalledWith(expect.objectContaining({ amount_off: 5000, name: 'Discount' }));
    const options = (lastSessionCreateParams?.shipping_options as {
      shipping_rate_data: { display_name: string; fixed_amount: { amount: number } };
    }[]).map((o) => ({ name: o.shipping_rate_data.display_name, amount: o.shipping_rate_data.fixed_amount.amount }));
    const names = options.map((o) => o.name);
    expect(names).toContain('Cold-chain delivery');
    // ฿119 is under the ฿500 free-shipping threshold, so standard is ฿50 and
    // cold-chain adds its ฿100 upgrade on top of that.
    expect(options.find((o) => o.name === 'Standard shipping')?.amount).toBe(5000);
    expect(options.find((o) => o.name === 'Cold-chain delivery')?.amount).toBe(15000);
  });

  it('adds no delivery line item to a subscription, even if a client sends a legacy deliveryMethod', async () => {
    const body = { items: [{ priceId: 'price_sub_fizz', quantity: 1, productId: 'ginger-fizz' }] };

    const standardRes = mockRes();
    await handler(mockReq({ body }), standardRes);

    expect(standardRes.statusCode).toBe(200);
    expect(lastSessionCreateParams?.mode).toBe('subscription');
    // Delivery is free on every subscription plan, so the only line is the
    // drink itself — the total the shopper sees on the product page is what
    // Stripe charges, with nothing appended at checkout.
    const standardItems = lastSessionCreateParams?.line_items as {
      price?: string;
      price_data?: { unit_amount: number };
    }[];
    expect(standardItems).toHaveLength(1);
    expect(standardItems[0].price).toBe('price_sub_fizz');

    // Hand delivery was removed from checkout (it is arranged by message now).
    // A stale bundle that still sends `deliveryMethod` must not be able to
    // re-add the ฿5,000 recurring line.
    const handRes = mockRes();
    await handler(mockReq({ body: { ...body, deliveryMethod: 'hand-delivered' } }), handRes);

    expect(handRes.statusCode).toBe(200);
    const handItems = lastSessionCreateParams?.line_items as {
      price?: string;
      price_data?: { unit_amount: number };
    }[];
    expect(handItems).toHaveLength(1);
    expect(handItems[0].price).toBe('price_sub_fizz');
  });

  it('offers only standard and cold-chain shipping on a one-time order', async () => {
    const res = mockRes();
    await handler(
      mockReq({ body: { items: [{ priceId: 'price_fizz_6', quantity: 1, productId: 'ginger-fizz' }] } }),
      res,
    );

    expect(res.statusCode).toBe(200);
    expect(lastSessionCreateParams?.mode).toBe('payment');
    const options = (lastSessionCreateParams?.shipping_options ?? []) as {
      shipping_rate_data?: { fixed_amount?: { amount: number }; display_name?: string };
    }[];
    const amounts = options.map(o => o.shipping_rate_data?.fixed_amount?.amount);
    // Standard (free / ฿50 depending on threshold) and the ฿100 cold chain —
    // never the ฿5,000 hand-delivery rate that used to be the third choice.
    expect(amounts).not.toContain(500000);
    expect(options.length).toBeLessThanOrEqual(2);
  });

  it('rejects a gift with an unusable recipient address before creating a session', async () => {
    const req = mockReq({
      body: {
        items: [{ id: 'ginger-fizz', quantity: 1, productId: 'ginger-fizz' }],
        giftInfo: { isGift: true, recipientEmail: 'not-an-email', recipientName: 'Gift' },
      },
    });
    const res = mockRes();
    await handler(req, res);

    expect(res.statusCode).toBe(400);
    expect(res._json.error).toMatch(/recipient email/i);
    expect(createSessionMock).not.toHaveBeenCalled();
  });

  it('bounds gift text and ignores non-string gift fields instead of crashing', async () => {
    const req = mockReq({
      body: {
        items: [{ id: 'ginger-fizz', quantity: 1, productId: 'ginger-fizz' }],
        giftInfo: {
          isGift: true,
          recipientEmail: '  GIFT@Example.com ',
          recipientName: { $ne: null },
          message: 'x'.repeat(1000),
        },
      },
    });
    const res = mockRes();
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    const metadata = lastSessionCreateParams?.metadata as Record<string, string>;
    expect(metadata.recipientEmail).toBe('gift@example.com');
    expect(metadata.recipientName).toBe('');
    expect(metadata.giftMessage).toHaveLength(400);
  });

  it('Thai checkouts get Stripe in Thai, Thai shipping names, and return to the page they left', async () => {
    const req = mockReq({
      body: { items: [{ id: 'price_fizz', quantity: 1, productId: 'ginger-fizz' }], locale: 'th', returnPath: '/th/product/ginger-fizz-3pack' },
    });
    const res = mockRes();
    await handler(req, res);
    expect(res.statusCode).toBe(200);
    const p = lastSessionCreateParams as Record<string, unknown>;
    expect(p.locale).toBe('th');
    expect(p.cancel_url).toBe('https://gingerbrosshop.com/th/product/ginger-fizz-3pack?checkout=cancelled');
    expect(String(p.success_url)).toContain('/th/order/success?');
    const names = (p.shipping_options as { shipping_rate_data: { display_name: string } }[]).map((o) => o.shipping_rate_data.display_name);
    expect(names[0]).toBe('จัดส่งมาตรฐาน');
    expect(names.join(' ').replace('GingerBros', '')).not.toMatch(/[A-Za-z]{4,}/);
  });

  it('refuses an off-site return path (no open redirect)', async () => {
    for (const returnPath of ['//evil.example', 'https://evil.example', '/a?b=c', '/../x"']) {
      const res = mockRes();
      await handler(mockReq({ body: { items: [{ id: 'price_fizz', quantity: 1 }], returnPath } }), res);
      expect((lastSessionCreateParams as Record<string, unknown>).cancel_url).toBe('https://gingerbrosshop.com/?checkout=cancelled');
      expect((lastSessionCreateParams as Record<string, unknown>).locale).toBeUndefined();
    }
  });

  it('counts a click on a prefetched session as a real checkout', async () => {
    const res = mockRes();
    await handler(mockReq({ body: { claimSession: 'cs_live_abcdefghij123' } }), res);
    expect(res.statusCode).toBe(204);
    expect(createSessionMock).not.toHaveBeenCalled();
    expect(captureServerEventMock).toHaveBeenCalledWith(
      'checkout_session_created',
      expect.any(String),
      expect.objectContaining({ session_id: 'cs_live_abcdefghij123', is_prefetch: false, from_prefetch: true, utm_content: '3pack', value: 390 }),
    );
  });

  it('ignores claims for malformed or finished sessions', async () => {
    const bad = mockRes();
    await handler(mockReq({ body: { claimSession: 'cs_live_<script>' } }), bad);
    expect(bad.statusCode).toBe(400);
    const closed = mockRes();
    await handler(mockReq({ body: { claimSession: 'cs_live_closed00000' } }), closed);
    expect(closed.statusCode).toBe(409);
    expect(captureServerEventMock).not.toHaveBeenCalled();
  });

  it('still sells to a client that sends no attempt id, using a derived one', async () => {
    const body = { items: [{ priceId: 'price_fizz', quantity: 1, productId: 'ginger-fizz' }], attemptId: '' };

    const first = mockRes();
    await handler(mockReq({ body }), first);
    // A cached bundle or an open tab predates attemptId; refusing it would be a
    // checkout that cannot be completed at all.
    expect(first.statusCode).toBe(200);
    expect(first._json).toMatchObject({ reused: false });
    expect(createSessionMock).toHaveBeenCalledTimes(1);

    // The derived id is stable, so a double press still reuses the session.
    const second = mockRes();
    await handler(mockReq({ body }), second);
    expect(second._json).toMatchObject({ reused: true });
    expect(createSessionMock).toHaveBeenCalledTimes(1);
  });

  it.each(['att_', 'att_UPPER', 'attempt_1234', 'att_has-dashes', 42])(
    'accepts and replaces a malformed attempt id (%s)',
    async (attemptId) => {
      const res = mockRes();
      await handler(mockReq({ body: { items: [{ priceId: 'price_fizz', quantity: 1 }], attemptId } }), res);
      expect(res.statusCode).toBe(200);
      expect(createSessionMock).toHaveBeenCalledTimes(1);
    },
  );

  it.each([undefined, 'bad', '22222222-2222-4222-8222-222222222222'])('isolates identical carts across scopes %s', async checkoutScope => {
    const body = { items: [{ priceId: 'price_fizz', quantity: 1 }], attemptId: 'att_repeat0001' };
    const first = mockRes();
    const second = mockRes();
    await handler(mockReq({ body }), first);
    await handler(mockReq({ body: { ...body, checkoutScope } }), second);
    expect(second._json).toMatchObject({ reused: false });
    expect(createSessionMock).toHaveBeenCalledTimes(2);
  });

  it('reuses the session a repeated attempt already created', async () => {
    const body = { items: [{ priceId: 'price_fizz', quantity: 1, productId: 'ginger-fizz' }], attemptId: 'att_repeat0001' };

    const first = mockRes();
    await handler(mockReq({ body }), first);
    expect(first.statusCode).toBe(200);
    expect(first._json).toMatchObject({ reused: false });

    const second = mockRes();
    await handler(mockReq({ body }), second);
    expect(second.statusCode).toBe(200);
    // Same Stripe page, and only one session was ever created.
    expect(second._json).toEqual({ url: first._json.url, reused: true });
    expect(createSessionMock).toHaveBeenCalledTimes(1);
    expect(first._json.url).toBe('https://checkout.stripe.com/test-session-1');
  });

  it('reports the reuse of a prefetched session as the real checkout', async () => {
    const body = { items: [{ priceId: 'price_fizz', quantity: 1, productId: 'ginger-fizz' }], attemptId: 'att_prefetch01' };

    // Background pre-creation: raw telemetry only, never a checkout.
    const prefetch = mockRes();
    await handler(mockReq({ body: { ...body, prefetch: true } }), prefetch);
    expect(prefetch.statusCode).toBe(200);
    const prefetchEvents = captureServerEventMock.mock.calls.map(([event]) => event);
    expect(prefetchEvents).toEqual(['checkout_session_created']);
    expect(captureServerEventMock).toHaveBeenCalledWith(
      'checkout_session_created',
      expect.any(String),
      expect.objectContaining({ is_prefetch: true, attempt_id: 'att_prefetch01' }),
    );
    captureServerEventMock.mockClear();

    // The shopper pressed pay: same session, now counted exactly once.
    const click = mockRes();
    await handler(mockReq({ body }), click);
    expect(click.statusCode).toBe(200);
    expect(click._json).toEqual({ url: prefetch._json.url, reused: true });
    expect(createSessionMock).toHaveBeenCalledTimes(1);
    expect(captureServerEventMock).toHaveBeenCalledTimes(1);
    expect(captureServerEventMock).toHaveBeenCalledWith(
      'checkout_session_ready',
      expect.any(String),
      expect.objectContaining({
        attempt_id: 'att_prefetch01',
        reused: true,
        from_prefetch: true,
        is_internal: false,
      }),
    );
  });

  const defaultVariant = createHash('sha256').update(JSON.stringify(['', false, '/', 'card', false])).digest('hex');

  it('does not reuse an open checkout after the promo changes', async () => {
    const body = { items: [{ priceId: 'price_fizz', quantity: 1 }], attemptId: 'att_promotest' };
    const first = mockRes();
    await handler(mockReq({ body }), first);
    const next = mockRes();
    await handler(mockReq({ body: { ...body, promoCode: 'FIRST50' } }), next);
    expect(next.statusCode).toBe(200);
    expect(next._json.url).not.toBe(first._json.url);
    expect(createSessionMock).toHaveBeenCalledTimes(2);
  });

  it('returns a checkout URL even while both analytics sends are pending', async () => {
    captureServerEventMock.mockImplementationOnce(() => new Promise<void>(() => {}))
      .mockImplementationOnce(() => new Promise<void>(() => {}));
    const res = mockRes();
    await handler(mockReq({ body: { items: [{ priceId: 'price_fizz', quantity: 1 }] } }), res);
    expect(res.statusCode).toBe(200);
    expect(captureServerEventMock).toHaveBeenCalledTimes(2);
  });

  it('creates exactly one replacement session when the stored one is closed', async () => {
    // A session the shopper already paid for (or that expired): keeping the key
    // would send them back to a dead page.
    h.store.set(
      'attempt:11111111-1111-4111-8111-111111111111:att_closed0001' + ':' + defaultVariant,
      JSON.stringify({ sessionId: 'cs_live_closed00000', url: 'https://checkout.stripe.com/old', createdAt: Date.now() }),
    );

    const res = mockRes();
    await handler(
      mockReq({ body: { items: [{ priceId: 'price_fizz', quantity: 1, productId: 'ginger-fizz' }], attemptId: 'att_closed0001' } }),
      res,
    );

    expect(res.statusCode).toBe(200);
    expect(res._json).toMatchObject({ reused: false });
    expect(createSessionMock).toHaveBeenCalledTimes(1);
    // The dead key was replaced by the new session, so the retry that follows
    // comes back to this one.
    const stored = JSON.parse(h.store.get('attempt:11111111-1111-4111-8111-111111111111:att_closed0001' + ':' + defaultVariant) ?? '{}');
    expect(stored.sessionId).toBe('cs_test_created1');
    expect(captureServerEventMock).toHaveBeenCalledWith(
      'checkout_session_ready',
      expect.any(String),
      expect.objectContaining({ attempt_id: 'att_closed0001', reused: false }),
    );
  });

  it('creates a new session when the stored one cannot be retrieved', async () => {
    h.store.set(
      'attempt:11111111-1111-4111-8111-111111111111:att_gone000001' + ':' + defaultVariant,
      JSON.stringify({ sessionId: 'cs_live_vanished0', url: 'https://checkout.stripe.com/old', createdAt: Date.now() }),
    );
    retrieveSessionMock.mockRejectedValueOnce(new Error('No such checkout session'));

    const res = mockRes();
    await handler(
      mockReq({ body: { items: [{ priceId: 'price_fizz', quantity: 1, productId: 'ginger-fizz' }], attemptId: 'att_gone000001' } }),
      res,
    );

    expect(res.statusCode).toBe(200);
    expect(createSessionMock).toHaveBeenCalledTimes(1);
    expect(res._json).toMatchObject({ reused: false });
  });

  it('still checks out when Redis is down (log and continue)', async () => {
    h.state.fail = true;
    const res = mockRes();
    await handler(
      mockReq({ body: { items: [{ priceId: 'price_fizz', quantity: 1, productId: 'ginger-fizz' }], attemptId: 'att_redisdown1' } }),
      res,
    );
    expect(res.statusCode).toBe(200);
    expect(res._json.url).toMatch(/^https:\/\/checkout\.stripe\.com\//);
    expect(createSessionMock).toHaveBeenCalledTimes(1);
  });

  it('tags QA traffic in Stripe metadata so reconciliation can skip it', async () => {
    const res = mockRes();
    await handler(
      mockReq({
        body: { items: [{ priceId: 'price_fizz', quantity: 1, productId: 'ginger-fizz' }], internal: true },
      }),
      res,
    );
    expect(res.statusCode).toBe(200);
    expect(lastSessionCreateParams?.metadata).toMatchObject({ isInternal: 'true' });
    expect(captureServerEventMock).toHaveBeenCalledWith(
      'checkout_session_ready',
      expect.any(String),
      expect.objectContaining({ is_internal: true }),
    );
  });
});
