import { describe, it, expect, vi, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({
  getOrders: vi.fn(async (): Promise<unknown[]> => []),
  captureServerException: vi.fn(),
}));

vi.mock('../../api/_lib/rateLimit.js', () => ({
  rateLimit: vi.fn(async () => ({ allowed: true, remaining: 10, reset: Date.now() })),
  getClientIp: vi.fn(() => '127.0.0.1'),
}));

vi.mock('../../api/_lib/posthog.js', () => ({
  captureServerException: m.captureServerException,
}));

vi.mock('../../api/_lib/orders.js', () => ({
  getOrders: m.getOrders,
}));

import handler from '../../api/_lib/handlers/orders-by-email';

const ORDER = {
  sessionId: 'cs_test_ABCD1234',
  paymentIntentId: null,
  subscriptionId: null,
  customerEmail: 'buyer@example.com',
  customerName: 'Buyer',
  customerPhone: null,
  shippingAddress: null,
  items: [{ id: 'ginger-fizz', description: 'Ginger Fizz', quantity: 1, amountTotal: 14000 }],
  amountTotal: 14000,
  currency: 'THB',
  status: 'paid',
  createdAt: '2026-01-01T00:00:00.000Z',
  trackingNumber: null,
  trackingCarrier: null,
};

function mockReq(query: Record<string, unknown>): Parameters<typeof handler>[0] {
  return {
    method: 'GET',
    headers: {},
    socket: { remoteAddress: '127.0.0.1' },
    query,
  } as unknown as Parameters<typeof handler>[0];
}

function mockRes() {
  const res = {
    statusCode: 200,
    _json: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: unknown) {
      this._json = data;
      return this;
    },
  };
  return res as unknown as Parameters<typeof handler>[1] & { statusCode: number; _json: Record<string, unknown> };
}

beforeEach(() => {
  m.getOrders.mockReset();
  m.getOrders.mockResolvedValue([ORDER]);
});

describe('orders-by-email ownership check', () => {
  it('refuses an email-only lookup', async () => {
    const res = mockRes();
    await handler(mockReq({ email: 'buyer@example.com' }), res);

    expect(res.statusCode).toBe(400);
    expect(res._json).toMatchObject({ needsOrderNumber: true });
    expect(m.getOrders).not.toHaveBeenCalled();
  });

  it('refuses a malformed order number', async () => {
    const res = mockRes();
    await handler(mockReq({ email: 'buyer@example.com', order: '../../etc/passwd' }), res);

    expect(res.statusCode).toBe(400);
    expect(m.getOrders).not.toHaveBeenCalled();
  });

  it('returns the same 404 for a wrong order number and an unknown email', async () => {
    const wrongNumber = mockRes();
    await handler(mockReq({ email: 'buyer@example.com', order: 'ZZZZ9999' }), wrongNumber);
    expect(wrongNumber.statusCode).toBe(404);

    const unknownEmail = mockRes();
    await handler(mockReq({ email: 'nobody@example.com', order: 'ABCD1234' }), unknownEmail);
    expect(unknownEmail.statusCode).toBe(404);

    expect(wrongNumber._json).toEqual(unknownEmail._json);
  });

  it('returns the history when the order number matches, without leaking session ids', async () => {
    const res = mockRes();
    await handler(mockReq({ email: 'BUYER@example.com', order: '#abcd1234' }), res);

    expect(res.statusCode).toBe(200);
    const { orders } = res._json as { orders: Record<string, unknown>[] };
    expect(orders).toHaveLength(1);
    expect(orders[0].orderId).toBe('ABCD1234');
    expect(JSON.stringify(orders)).not.toContain('cs_test_');
  });

  it('returns a friendly 500 when the order store is unavailable', async () => {
    m.getOrders.mockRejectedValueOnce(new Error('redis down'));
    const res = mockRes();
    await handler(mockReq({ email: 'buyer@example.com', order: 'ABCD1234' }), res);

    expect(res.statusCode).toBe(500);
    expect(res._json.error).not.toMatch(/redis/i);
  });
});
