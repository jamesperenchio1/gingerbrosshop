/**
 * Client half of checkout idempotency.
 *
 * On 12 Dec one shopper produced six ฿780 Stripe sessions in 2.5 minutes and the
 * alert read them as six checkouts. Two things caused it: every press created a
 * session (the server had no memory of the attempt), and opening the cart
 * pre-created one after 2 seconds of idle. These tests pin the client contract:
 *
 *   - one stable attempt id per cart/plan/contact combination,
 *   - the background prefetch and the click that consumes it share one session,
 *   - a click is counted exactly once, a prefetch is never counted,
 *   - a stale or closed session never strands the shopper.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { captures } = vi.hoisted(() => ({
  captures: [] as Array<{ event: string; properties: Record<string, unknown> }>,
}));

// The real client no-ops without VITE_POSTHOG_KEY, which would make every
// assertion below pass for the wrong reason.
vi.mock('@/lib/posthog', () => ({
  captureEvent: (event: string, properties: Record<string, unknown> = {}) => {
    captures.push({ event, properties });
  },
  isInternalVisitor: () => false,
  checkoutAnalytics: () => ({}),
}));

import { startCheckout, checkoutAttemptId, isFreshPrefetch, PREFETCH_MAX_AGE_MS } from '@/lib/checkout';
import type { CartItem } from '@/types/cart';

const line = (overrides: Partial<CartItem> = {}): CartItem => ({
  id: 'price_sixpack',
  priceId: 'price_sixpack',
  productId: 'ginger-fizz-6pack',
  name: 'Ginger Fizz · 6 pack',
  variant: 'ginger-fizz-6pack',
  price: 780,
  quantity: 1,
  image: '',
  badge: '',
  badgeColor: '',
  ...overrides,
});

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 400, status, text: async () => JSON.stringify(body) } as unknown as Response;
}

let posted: Array<Record<string, unknown>> = [];
let fetchMock: ReturnType<typeof vi.fn>;

function attempted() {
  return captures.filter((c) => c.event === 'checkout_attempted');
}

beforeEach(() => {
  captures.length = 0;
  posted = [];
  fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    posted.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return jsonResponse({ url: `https://checkout.stripe.com/session-${posted.length}`, reused: false });
  });
  vi.stubGlobal('fetch', fetchMock);
});

describe('attempt identity', () => {
  it('is stable for the same cart and contact details', () => {
    const first = checkoutAttemptId(['ginger-fizz-6pack:1|||', ' BOB ', 'standard']);
    const second = checkoutAttemptId(['ginger-fizz-6pack:1|||', ' BOB ', 'standard']);
    expect(first).toBe(second);
    // Shaped for the API's validation, short enough to read in a log.
    expect(first).toMatch(/^att_[a-z0-9]{4,32}$/);
  });

  it('changes when the cart, plan, quantity, gift, email or note changes', () => {
    const base = ['ginger-fizz-6pack:1|||', '', 'standard'];
    const ids = new Set([
      checkoutAttemptId(base),
      checkoutAttemptId(['ginger-fizz-6pack:2|||', '', 'standard']),
      checkoutAttemptId(['price_weekly:1|||', '', 'standard']),
      checkoutAttemptId(['ginger-fizz-6pack:1|gift@example.com:Gift:Enjoy||', '', 'standard']),
      checkoutAttemptId(['ginger-fizz-6pack:1|||', 'shopper@example.com', 'standard']),
      checkoutAttemptId(['ginger-fizz-6pack:1|||', '', 'leave with the guard']),
    ]);
    expect(ids.size).toBe(6);
  });

  it('does not collide when the separator moves', () => {
    expect(checkoutAttemptId(['a|b'])).not.toBe(checkoutAttemptId(['a', 'b']));
  });

  it('treats a background session older than 45 minutes as stale', () => {
    const now = Date.now();
    expect(isFreshPrefetch(now - 1000, now)).toBe(true);
    expect(isFreshPrefetch(now - PREFETCH_MAX_AGE_MS - 1, now)).toBe(false);
  });
});

describe('one request per attempt', () => {
  it('two rapid presses of the same attempt share one request and count once', async () => {
    const item = line();
    const [a, b] = await Promise.all([
      startCheckout([item], { attemptId: 'att_doubletap1' }),
      startCheckout([item], { attemptId: 'att_doubletap1' }),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(attempted()).toHaveLength(1);
    expect(attempted()[0].properties).toMatchObject({
      attempt_id: 'att_doubletap1',
      currency: 'THB',
      value: 780,
      item_count: 1,
      has_subscription: false,
      has_mixed_cart: false,
      from_prefetch: false,
    });
    // The API only dedupes what it can identify.
    expect(posted[0].attemptId).toBe('att_doubletap1');
  });

  it('a background prefetch is not a checkout; the click that follows is', async () => {
    const item = line();
    await startCheckout([item], { attemptId: 'att_prefetch001', prefetch: true });

    expect(posted[0]).toMatchObject({ attemptId: 'att_prefetch001', prefetch: true });
    expect(attempted()).toHaveLength(0);

    // Server-side, the click finds the session this attempt already created.
    fetchMock.mockImplementationOnce(async (_url: string, init: RequestInit) => {
      posted.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return jsonResponse({ url: 'https://checkout.stripe.com/session-1', reused: true });
    });
    const url = await startCheckout([item], { attemptId: 'att_prefetch001', fromPrefetch: true });

    expect(url).toBe('https://checkout.stripe.com/session-1');
    expect(attempted()).toHaveLength(1);
    expect(attempted()[0].properties).toMatchObject({ attempt_id: 'att_prefetch001', from_prefetch: true });
  });

  it('a click during the prefetch waits for it, then posts its own click', async () => {
    const item = line();
    let release!: (value: unknown) => void;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));

    const prefetch = startCheckout([item], { attemptId: 'att_racing0001', prefetch: true });
    // The human is already pressing pay while the background request is open.
    const click = startCheckout([item], { attemptId: 'att_racing0001', fromPrefetch: true });

    // Only the background request is on the wire: a second session cannot start.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // The click is counted immediately, not after the network settles.
    expect(attempted()).toHaveLength(1);

    release(jsonResponse({ url: 'https://checkout.stripe.com/session-1' }));
    await prefetch;
    await click;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(attempted()).toHaveLength(1);
  });

  it('retries once when the stored session has closed', async () => {
    fetchMock
      .mockImplementationOnce(async (_url: string, init: RequestInit) => {
        posted.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return jsonResponse({ error: 'Session is not open', code: 'SESSION_CLOSED' }, 409);
      })
      .mockImplementationOnce(async (_url: string, init: RequestInit) => {
        posted.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return jsonResponse({ url: 'https://checkout.stripe.com/session-fresh', reused: false });
      });

    const url = await startCheckout([line()], { attemptId: 'att_closed00001' });

    expect(url).toBe('https://checkout.stripe.com/session-fresh');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // Both attempts carry the same id: the second one is the same purchase.
    expect(posted.map((body) => body.attemptId)).toEqual(['att_closed00001', 'att_closed00001']);
    expect(attempted()).toHaveLength(1);
  });

  it('keeps checkout_started and the Meta event on the same single call site', async () => {
    await startCheckout([line()], { attemptId: 'att_legacy0001' });
    const names = captures.map((c) => c.event);
    expect(names).toContain('checkout_attempted');
    expect(names).toContain('checkout_started');
    expect(names.filter((n) => n === 'checkout_started')).toHaveLength(1);
    expect(attempted()).toHaveLength(1);
  });

  it('reports a mixed cart so the two-leg checkout can be spotted', async () => {
    await startCheckout(
      [line(), line({ id: 'price_weekly', priceId: 'price_weekly', isSubscription: true, interval: 'per week' })],
      { attemptId: 'att_mixed00001', splitCheckout: true },
    );
    expect(attempted()[0].properties).toMatchObject({ has_subscription: true, has_mixed_cart: true });
    expect(posted[0]).toMatchObject({ attemptId: 'att_mixed00001', splitCheckout: true });
  });

  it('surfaces a server rejection so the drawer can show a retry', async () => {
    fetchMock.mockImplementationOnce(async () => jsonResponse({ error: 'Too many requests', code: 'RATE_LIMITED' }, 429));
    await expect(startCheckout([line()], { attemptId: 'att_ratelimit1' })).rejects.toThrow(/Too many requests/);
  });
});
