import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

/**
 * The payment-reconciliation cron is the safety net for the most expensive
 * possible failure: a PromptPay order is charged but Stripe's
 * `async_payment_succeeded` webhook never arrives, so the order stays `unpaid`
 * and the shop never hears about it. These tests prove the cron asks Stripe,
 * fulfils a now-paid order exactly once through the shared paid-order path, and
 * leaves settled/pending orders alone.
 */

interface StoredOrder {
  sessionId: string;
  status?: string;
  amountTotal?: number;
}

interface StripeSession {
  id: string;
  payment_status?: string;
}

const m = vi.hoisted(() => ({
  getOrders: vi.fn(async (): Promise<StoredOrder[]> => []),
  saveOrder: vi.fn(async (order: StoredOrder) => order),
  getOrderBySessionId: vi.fn(async (): Promise<StoredOrder | undefined> => undefined),
  updateOrder: vi.fn(async (_id: string, patch: Record<string, unknown>) => patch),
  retrieve: vi.fn(async (_id: string): Promise<StripeSession> => ({ id: _id })),
  processPaidSession: vi.fn(async (): Promise<{ order: unknown; failures: string[]; fulfilled: boolean }> => ({
    order: { sessionId: 'cs_test_unpaid' },
    failures: [],
    fulfilled: true,
  })),
  reportCronProblem: vi.fn(),
}));

vi.mock('../../api/_lib/orders.js', () => ({
  getOrders: m.getOrders,
  saveOrder: m.saveOrder,
  getOrderBySessionId: m.getOrderBySessionId,
  updateOrder: m.updateOrder,
}));

vi.mock('../../api/_lib/stripe.js', () => ({
  getStripe: () => ({ checkout: { sessions: { retrieve: m.retrieve, list: vi.fn() } } }),
}));

vi.mock('../../api/_lib/cron.js', () => ({
  requireCronAuth: () => true,
  reportCronProblem: m.reportCronProblem,
}));

vi.mock('../../api/_lib/fulfil.js', () => ({
  isSettled: (session: StripeSession) => session?.payment_status === 'paid',
  processPaidSession: m.processPaidSession,
}));

import handler from '../../api/_lib/handlers/payment-reconcile.js';

interface MockResponse {
  statusCode: number;
  _json: { checked?: number; settled?: number; failed?: string[]; problems?: string[] } | null;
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
      res._json = body as MockResponse['_json'];
      return res;
    },
  };
  return res;
}

async function run() {
  const res = mockRes();
  await handler({ method: 'GET', headers: {} } as VercelRequest, res as unknown as VercelResponse);
  return res;
}

const unpaidOrder: StoredOrder = { sessionId: 'cs_test_unpaid', status: 'unpaid', amountTotal: 14000 };
const paidOrder: StoredOrder = { sessionId: 'cs_test_paid', status: 'paid', amountTotal: 14000 };

describe('payment-reconcile cron', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.STRIPE_SECRET_KEY = 'sk_test_x';
    m.getOrders.mockResolvedValue([unpaidOrder, paidOrder]);
    m.processPaidSession.mockResolvedValue({
      order: { sessionId: 'cs_test_unpaid' },
      failures: [],
      fulfilled: true,
    });
  });

  it('fulfils an order Stripe now reports as paid', async () => {
    m.retrieve.mockResolvedValue({ id: 'cs_test_unpaid', payment_status: 'paid' });
    const res = await run();

    expect(m.retrieve).toHaveBeenCalledWith('cs_test_unpaid');
    expect(m.processPaidSession).toHaveBeenCalledTimes(1);
    expect(m.processPaidSession).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: 'cs_test_unpaid' }),
      { trigger: 'reconcile' },
    );
    expect(res.statusCode).toBe(200);
    expect(res._json).toMatchObject({ checked: 1, settled: 1 });
  });

  it('does nothing for an order Stripe still reports as unpaid', async () => {
    m.retrieve.mockResolvedValue({ id: 'cs_test_unpaid', payment_status: 'unpaid' });
    const res = await run();

    expect(m.processPaidSession).not.toHaveBeenCalled();
    expect(res._json).toMatchObject({ checked: 1, settled: 0 });
  });

  it('never touches an already-paid order', async () => {
    // The unpaid order is still unpaid; the already-paid one must not even be
    // re-fetched, let alone emailed about again.
    m.retrieve.mockResolvedValue({ id: 'cs_test_unpaid', payment_status: 'unpaid' });
    await run();

    expect(m.retrieve).toHaveBeenCalledTimes(1);
    expect(m.retrieve).toHaveBeenCalledWith('cs_test_unpaid');
    expect(m.processPaidSession).not.toHaveBeenCalled();
  });

  it('reports a fulfilment failure and returns 500 so the next run retries', async () => {
    m.retrieve.mockResolvedValue({ id: 'cs_test_unpaid', payment_status: 'paid' });
    m.processPaidSession.mockResolvedValue({
      order: { sessionId: 'cs_test_unpaid' },
      failures: ['sellerNotification'],
      fulfilled: false,
    });
    const res = await run();

    expect(res.statusCode).toBe(500);
    expect(res._json?.failed).toHaveLength(1);
    expect(m.reportCronProblem).toHaveBeenCalled();
  });

  it('reports a session that no longer exists instead of looping silently', async () => {
    m.retrieve.mockRejectedValue(new Error('No such checkout session: cs_test_unpaid'));
    const res = await run();

    expect(res.statusCode).toBe(200);
    expect(res._json?.problems).toHaveLength(1);
    expect(m.reportCronProblem).toHaveBeenCalledWith(
      'payment-reconcile',
      expect.stringContaining('could not be reconciled'),
      expect.anything(),
    );
  });
});
