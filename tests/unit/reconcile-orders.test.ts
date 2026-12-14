import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

/**
 * Stripe-side order reconciliation.
 *
 * `reconcilePayments` can only repair orders that are already stored, so a
 * settled session whose webhook was never delivered (endpoint disabled, secret
 * rotated, retries exhausted, event type not subscribed) has always been
 * invisible. For PromptPay — a delayed method that only becomes paid on
 * `async_payment_succeeded` — that means real money with no order, no email
 * and no analytics, for ever.
 *
 * These tests prove `reconcileOrders` enumerates Stripe, writes what is
 * missing through the same paid-order path as the webhook, writes nothing at
 * all in a dry run, and does not duplicate work on a second pass.
 */

interface MockSession {
  id: string;
  status?: string;
  payment_status?: string;
  created?: number;
  amount_total?: number;
  currency?: string;
  metadata?: Record<string, string>;
  customer_details?: { email?: string };
  customer_email?: string | null;
}

const m = vi.hoisted(() => {
  // The order store, keyed by session id, so a second run sees what the first
  // one wrote — the whole point of the idempotency assertions.
  const saved = new Map<string, Record<string, unknown>>();
  // Redis, behind the durable watermark.
  const store = new Map<string, unknown>();
  return {
    saved,
    store,
    redis: {
      get: vi.fn(async (key: string) => store.get(key) ?? null),
      set: vi.fn(async (key: string, value: unknown) => {
        store.set(key, value);
        return 'OK';
      }),
    },
    getOrders: vi.fn(async (): Promise<unknown[]> => []),
    getOrderBySessionId: vi.fn(async (id: string): Promise<Record<string, unknown> | undefined> => saved.get(id)),
    updateOrder: vi.fn(async (id: string, patch: Record<string, unknown>) => {
      const next = { sessionId: id, ...(saved.get(id) ?? {}), ...patch };
      saved.set(id, next);
      return next;
    }),
    processPaidSession: vi.fn(
      async (
        stripe: unknown,
        session: MockSession,
      ): Promise<{ order: Record<string, unknown>; failures: string[]; fulfilled: boolean }> => {
        const order = { sessionId: session.id, status: session.payment_status };
        saved.set(session.id, order);
        return { order, failures: [], fulfilled: true };
      },
    ),
    list: vi.fn(async (): Promise<{ data: MockSession[]; has_more: boolean }> => ({
      data: [],
      has_more: false,
    })),
    retrieve: vi.fn(async (id: string): Promise<MockSession> => ({ id })),
    reportCronProblem: vi.fn(),
  };
});

vi.mock('@upstash/redis', () => ({
  Redis: { fromEnv: () => m.redis },
}));

vi.mock('../../api/_lib/orders.js', () => ({
  getOrders: m.getOrders,
  getOrderBySessionId: m.getOrderBySessionId,
  updateOrder: m.updateOrder,
}));

vi.mock('../../api/_lib/stripe.js', () => ({
  getStripe: () => ({ checkout: { sessions: { list: m.list, retrieve: m.retrieve } } }),
}));

vi.mock('../../api/_lib/cron.js', () => ({
  requireCronAuth: () => true,
  reportCronProblem: m.reportCronProblem,
}));

vi.mock('../../api/_lib/fulfil.js', () => ({
  isSettled: (session: { payment_status?: string }) =>
    session?.payment_status === 'paid' || session?.payment_status === 'no_payment_required',
  processPaidSession: m.processPaidSession,
}));

import { reconcileOrders, reconcileQuietly } from '../../api/_lib/reconcile.js';
import handler from '../../api/_lib/handlers/reconcile-orders.js';

/** A settled Checkout Session, as Stripe returns it. */
function paidSession(overrides: Partial<MockSession> = {}): MockSession {
  return {
    id: 'cs_missing',
    status: 'complete',
    payment_status: 'paid',
    created: 1796531200, // 2026-12-06T04:26:40Z
    amount_total: 14000,
    currency: 'thb',
    metadata: {},
    customer_details: { email: 'buyer@example.com' },
    ...overrides,
  };
}

interface MockResponse {
  statusCode: number;
  _json: unknown;
  status(code: number): MockResponse;
  json(body: unknown): MockResponse;
}

function mockRes(): MockResponse {
  const res: MockResponse = {
    statusCode: 200,
    _json: null,
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(body) {
      res._json = body;
      return res;
    },
  };
  return res;
}

describe('reconcileOrders', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.saved.clear();
    m.store.clear();
    process.env.STRIPE_SECRET_KEY = 'sk_test_x';
  });

  it('writes a settled session the shop has no order for, once', async () => {
    m.list.mockResolvedValue({ data: [paidSession()], has_more: false });

    const first = await reconcileOrders({ dryRun: false });
    expect(first.recovered).toEqual(['cs_missing']);
    expect(first).toMatchObject({ scanned: 1, settled: 1, alreadyPresent: 0, dryRun: false });
    expect(m.processPaidSession).toHaveBeenCalledOnce();
    expect(m.processPaidSession).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'cs_missing' }), {
      trigger: 'reconcile',
      effects: false,
    });
    // Written by the same paid-order path as the webhook, then flagged so the
    // record itself says it came from the safety net.
    expect(m.updateOrder).toHaveBeenCalledWith('cs_missing', {
      recovered: true,
      recoveredAt: expect.any(String),
      effectsSkipped: 'historical',
    });

    // A second run finds the order and does nothing: no second order, no
    // second set of effects, no duplicate email.
    const second = await reconcileOrders({ dryRun: false });
    expect(second.alreadyPresent).toBe(1);
    expect(second.recovered).toEqual([]);
    expect(m.processPaidSession).toHaveBeenCalledOnce();
  });

  it('writes nothing and sends nothing in a dry run', async () => {
    m.list.mockResolvedValue({ data: [paidSession()], has_more: false });

    // Default is a dry run: an operator looking must not create orders.
    const result = await reconcileOrders({});

    expect(result.dryRun).toBe(true);
    expect(m.processPaidSession).not.toHaveBeenCalled();
    expect(m.updateOrder).not.toHaveBeenCalled();
    expect(result.recovered).toEqual([]);
    expect(result.missing).toEqual([
      {
        sessionId: 'cs_missing',
        created: '2026-12-06T04:26:40.000Z',
        amountTotal: 14000,
        currency: 'THB',
        // Masked: a diagnostic response must not carry a customer's address.
        customerEmail: 'b***@example.com',
      },
    ]);
    // Nothing was learned about a complete window, so the watermark stands.
    expect(m.store.has('reconcile:watermark')).toBe(false);
  });

  it('skips the sample-delivery and internal sessions', async () => {
    m.list.mockResolvedValue({
      data: [
        paidSession({ id: 'cs_sample', metadata: { kind: 'sample_shipping' } }),
        paidSession({ id: 'cs_internal', metadata: { isInternal: 'true' } }),
      ],
      has_more: false,
    });

    const result = await reconcileOrders({ dryRun: false });

    // Sample deliveries live in the samples path, not in orders; internal
    // sessions are the owner's own test purchases.
    expect(result.skipped).toEqual([
      { sessionId: 'cs_sample', reason: 'sample_shipping' },
      { sessionId: 'cs_internal', reason: 'internal' },
    ]);
    expect(result.recovered).toEqual([]);
    expect(m.processPaidSession).not.toHaveBeenCalled();
  });

  it('promotes a local order Stripe has since settled', async () => {
    // The async-payment gap: recorded unpaid, money cleared later, and the
    // `async_payment_succeeded` delivery never arrived.
    m.saved.set('cs_promptpay', { sessionId: 'cs_promptpay', status: 'unpaid' });
    m.list.mockResolvedValue({
      data: [paidSession({ id: 'cs_promptpay', payment_status: 'paid' })],
      has_more: false,
    });

    const result = await reconcileOrders({ dryRun: false, applyEffects: true });

    expect(m.processPaidSession).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: 'cs_promptpay' }),
      { trigger: 'reconcile', effects: true },
    );
    expect(result.alreadyPresent).toBe(1);
    expect(result.recovered).toEqual(['cs_promptpay']);
    // Effects were run, so nothing is left marked as skipped.
    expect(m.updateOrder).toHaveBeenCalledWith('cs_promptpay', { effectsSkipped: null });
  });

  it('leaves abandoned and unpaid sessions alone', async () => {
    m.list.mockResolvedValue({
      data: [
        paidSession({ id: 'cs_expired', status: 'expired', payment_status: 'unpaid' }),
        paidSession({ id: 'cs_awaiting', payment_status: 'unpaid' }),
      ],
      has_more: false,
    });

    const result = await reconcileOrders({ dryRun: false });

    expect(result).toMatchObject({ scanned: 2, settled: 0, recovered: [], failed: [] });
    expect(m.processPaidSession).not.toHaveBeenCalled();
  });

  it('starts from the watermark minus an overlap when no window is given', async () => {
    m.store.set('reconcile:watermark', '2026-12-10T00:00:00.000Z');
    m.list.mockResolvedValue({ data: [], has_more: false });

    const result = await reconcileOrders({ since: undefined, until: '2026-12-14T00:00:00.000Z' });

    // Three days of overlap so a session created during the previous run is
    // not skipped at the boundary.
    expect(result.window.since).toBe('2026-12-07T00:00:00.000Z');
    expect(m.list).toHaveBeenCalledWith(
      expect.objectContaining({
        created: {
          gte: Math.floor(Date.parse('2026-12-07T00:00:00.000Z') / 1000),
          lte: Math.floor(Date.parse('2026-12-14T00:00:00.000Z') / 1000),
        },
      }),
    );
  });

  it('clamps a requested window to 31 days', async () => {
    m.list.mockResolvedValue({ data: [], has_more: false });

    const result = await reconcileOrders({ since: '2025-01-01T00:00:00.000Z', until: '2026-01-01T00:00:00.000Z' });

    const span = Date.parse(result.window.until) - Date.parse(result.window.since);
    expect(span).toBe(31 * 24 * 60 * 60 * 1000);
  });

  it('advances the watermark only after a clean run', async () => {
    m.list.mockResolvedValue({ data: [paidSession()], has_more: false });
    m.processPaidSession.mockResolvedValueOnce({
      order: { sessionId: 'cs_missing' },
      failures: ['sellerNotification'],
      fulfilled: false,
    });

    const result = await reconcileOrders({ dryRun: false, applyEffects: true });

    expect(result.failed).toEqual([{ sessionId: 'cs_missing', reason: 'sellerNotification' }]);
    // The order is written (that was the loss) but the effect is not pretended
    // to have happened: a later run retries it.
    expect(m.updateOrder).toHaveBeenCalledWith('cs_missing', expect.objectContaining({ effectsSkipped: 'sellerNotification' }));
    expect(m.store.has('reconcile:watermark')).toBe(false);
  });

  it('checks one session by id, outside the window', async () => {
    m.retrieve.mockResolvedValue(paidSession({ id: 'cs_one' }));

    const result = await reconcileOrders({ sessionId: 'cs_one', dryRun: false, applyEffects: true });

    expect(m.retrieve).toHaveBeenCalledWith('cs_one');
    expect(m.list).not.toHaveBeenCalled();
    expect(result.recovered).toEqual(['cs_one']);
    // A one-off lookup says nothing about the rest of the window.
    expect(m.store.has('reconcile:watermark')).toBe(false);
  });

  it('reports failures without leaking a raw Stripe error or an email', async () => {
    m.list.mockResolvedValue({ data: [paidSession({ id: 'cs_broken' })], has_more: false });
    m.processPaidSession.mockRejectedValueOnce(new Error("No such customer: 'buyer@example.com'"));

    const result = await reconcileOrders({ dryRun: false });

    expect(result.failed).toEqual([{ sessionId: 'cs_broken', reason: 'processing failed' }]);
    expect(JSON.stringify(result)).not.toContain('buyer@example.com');
    expect(m.reportCronProblem).toHaveBeenCalled();
  });

  it('repairs, rather than reports, when the daily cron calls it', async () => {
    // The cron path is `reconcileQuietly`: local repair first, then this scan
    // with writes and effects on, so a missed webhook is healed within a day.
    m.getOrders.mockResolvedValue([]);
    m.list.mockResolvedValue({ data: [paidSession()], has_more: false });

    await reconcileQuietly();

    expect(m.processPaidSession).toHaveBeenCalledOnce();
    expect(m.updateOrder).toHaveBeenCalledWith('cs_missing', expect.objectContaining({ recovered: true }));
  });
});

describe('reconcile-orders endpoint', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.saved.clear();
    m.store.clear();
    process.env.STRIPE_SECRET_KEY = 'sk_test_x';
  });

  async function call(query: Record<string, string> = {}, body?: Record<string, unknown>) {
    const res = mockRes();
    await handler({ method: body ? 'POST' : 'GET', query, headers: {}, body } as unknown as VercelRequest, res as unknown as VercelResponse);
    return res;
  }

  it('defaults to a dry run so a plain GET cannot write an order', async () => {
    m.list.mockResolvedValue({ data: [paidSession()], has_more: false });

    const res = await call();

    expect(res.statusCode).toBe(200);
    expect(res._json).toMatchObject({ dryRun: true, scanned: 1 });
    expect(m.processPaidSession).not.toHaveBeenCalled();
    expect(m.updateOrder).not.toHaveBeenCalled();
  });

  it('writes when the operator asks for it', async () => {
    m.list.mockResolvedValue({ data: [paidSession()], has_more: false });

    const res = await call({}, { dryRun: 'false', applyEffects: 'true' });

    expect(res.statusCode).toBe(200);
    expect(res._json).toMatchObject({ dryRun: false, recovered: ['cs_missing'] });
    expect(m.processPaidSession).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      trigger: 'reconcile',
      effects: true,
    });
  });

  it('rejects an unusable window instead of silently widening it', async () => {
    const res = await call({ since: 'yesterday' });

    expect(res.statusCode).toBe(400);
    expect(m.list).not.toHaveBeenCalled();
  });

  it('rejects a method it does not answer', async () => {
    const res = mockRes();
    await handler({ method: 'DELETE', query: {}, headers: {} } as unknown as VercelRequest, res as unknown as VercelResponse);
    expect(res.statusCode).toBe(405);
  });
});
