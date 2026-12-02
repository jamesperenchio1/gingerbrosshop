import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The free-sample flow: samples cost nothing, delivery is a flat ฿50. The
 * handler must hand back a Stripe Checkout URL for exactly that fee, and must
 * still deliver the enquiry when Stripe is unavailable.
 */

/** The slice of Stripe's session params these tests care about. */
interface SessionParams {
  mode: string;
  line_items: Array<{
    price_data: { currency: string; unit_amount: number; product_data: { name: string } };
    quantity: number;
  }>;
  customer_email: string;
  metadata: Record<string, string>;
  success_url: string;
  cancel_url: string;
}

const PAY_URL = 'https://checkout.stripe.com/c/pay/cs_test_sample';

const m = vi.hoisted(() => ({
  sent: [] as Array<{ to: string; subject: string; html: string }>,
  createSession: vi.fn<(params: SessionParams) => Promise<{ id: string; url: string }>>(),
  saveSampleRequest: vi.fn(async (record: unknown) => record),
}));

vi.mock('../../api/_lib/rateLimit.js', () => ({
  rateLimit: vi.fn(async () => ({ allowed: true, remaining: 10, reset: Date.now() })),
  getClientIp: vi.fn(() => '127.0.0.1'),
}));

vi.mock('../../api/_lib/mailer.js', () => ({
  sendEmail: vi.fn(async (message: { to: string; subject: string; html: string }) => {
    m.sent.push(message);
    return 'email_test';
  }),
}));

// Keep the real templates (they are pure) but pretend Resend and the seller
// address are configured, which the handler checks before doing anything.
vi.mock('../../api/_lib/email.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/_lib/email')>();
  return { ...actual, getResend: () => ({}), SELLER_EMAIL: 'seller@gingerbrosshop.com' };
});

vi.mock('../../api/_lib/posthog.js', () => ({
  captureServerEvent: vi.fn(async () => {}),
}));

vi.mock('../../api/_lib/stripe.js', () => ({
  getStripe: () => ({ checkout: { sessions: { create: m.createSession } } }),
}));

// The store that lets the console join this enquiry to its Stripe payment.
vi.mock('../../api/_lib/samples.js', () => ({
  saveSampleRequest: m.saveSampleRequest,
}));

import handler from '../../api/_lib/handlers/wholesale';

function mockReq(body: Record<string, unknown>): Parameters<typeof handler>[0] {
  return {
    method: 'POST',
    headers: {},
    socket: { remoteAddress: '127.0.0.1' },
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
  };
  return res as unknown as Parameters<typeof handler>[1] & MockRes;
}

const base = {
  businessName: 'Khao San Cafe',
  contactName: 'Somchai',
  email: 'somchai@example.com',
  message: 'We would like samples.',
};

const sampleBody = {
  ...base,
  wantsSamples: true,
  wantsQuote: false,
  sampleAddress: '1 Sukhumvit Rd, Bangkok 10110',
  sampleFizz: 2,
  sampleTea: 2,
  locale: 'en',
};

beforeEach(() => {
  m.sent.length = 0;
  m.createSession.mockClear();
  m.saveSampleRequest.mockClear();
  m.createSession.mockImplementation(async () => ({ id: 'cs_test_sample', url: PAY_URL }));
});

describe('wholesale sample delivery', () => {
  it('returns a Stripe link for the flat ฿50 delivery, and nothing else', async () => {
    const res = mockRes();
    await handler(mockReq(sampleBody), res);

    expect(res.statusCode).toBe(200);
    expect(res._json).toEqual({ success: true, checkoutUrl: PAY_URL, ref: expect.any(String) });

    const params = m.createSession.mock.calls[0][0];
    expect(params.mode).toBe('payment');
    expect(params.line_items).toHaveLength(1);
    expect(params.line_items[0].price_data).toMatchObject({ currency: 'thb', unit_amount: 5000 });
    expect(params.line_items[0].quantity).toBe(1);
    // The bottles are free, so there is never a second line for them.
    expect(params.line_items).toHaveLength(1);
    expect(params.customer_email).toBe('somchai@example.com');
    expect(params.metadata).toMatchObject({
      kind: 'sample_shipping',
      businessName: 'Khao San Cafe',
      address: '1 Sukhumvit Rd, Bangkok 10110',
      samples: '2 fizz / 2 tea',
    });
    expect(params.metadata.ref).toMatch(/^[0-9A-F]{6}$/);
    expect(params.success_url).toMatch(/^https:\/\/gingerbrosshop\.com\/business\?paid=1&ref=[0-9A-F]{6}$/);
    expect(params.cancel_url).toMatch(/^https:\/\/gingerbrosshop\.com\/business\?unpaid=1&ref=[0-9A-F]{6}$/);
  });

  it('stores the enquiry next to its Stripe session, so paid or not paid is visible', async () => {
    await handler(mockReq(sampleBody), mockRes());

    const ref = m.createSession.mock.calls[0][0].metadata.ref;
    expect(m.saveSampleRequest).toHaveBeenCalledOnce();
    expect(m.saveSampleRequest.mock.calls[0][0]).toMatchObject({
      ref,
      businessName: 'Khao San Cafe',
      email: 'somchai@example.com',
      address: '1 Sukhumvit Rd, Bangkok 10110',
      fizz: 2,
      tea: 2,
      bottles: 4,
      amountMinor: 5000,
      currency: 'thb',
      sessionId: 'cs_test_sample',
      paymentUrl: PAY_URL,
    });
  });

  it('stores the request even when Stripe gave it no link', async () => {
    m.createSession.mockRejectedValueOnce(new Error('stripe down'));
    await handler(mockReq(sampleBody), mockRes());

    expect(m.saveSampleRequest).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: null, paymentUrl: null, bottles: 4 }),
    );
  });

  it('stores nothing for a quote-only enquiry', async () => {
    await handler(mockReq({ ...base, wantsQuote: true, wantsSamples: false }), mockRes());
    expect(m.saveSampleRequest).not.toHaveBeenCalled();
  });

  it('puts the payment link in the confirmation email, so it survives a closed tab', async () => {
    await handler(mockReq(sampleBody), mockRes());

    const confirmation = m.sent.find((s) => s.to === 'somchai@example.com');
    expect(confirmation?.html).toContain('https://checkout.stripe.com/c/pay/cs_test_sample');
    expect(confirmation?.html).toContain('Pay ฿50 delivery');
  });

  it('keeps the checkout link out of the shop copy, so a reply-all cannot leak it', async () => {
    await handler(mockReq(sampleBody), mockRes());

    const seller = m.sent.find((s) => s.to === 'seller@gingerbrosshop.com');
    expect(seller?.html).not.toContain('https://checkout.stripe.com');
    expect(seller?.html).not.toContain('Admin → Samples');
  });

  it('asks for the fee in the reader’s language on the Thai page', async () => {
    await handler(mockReq({ ...sampleBody, locale: 'th' }), mockRes());

    const params = m.createSession.mock.calls[0][0];
    expect(params.success_url).toMatch(/^https:\/\/gingerbrosshop\.com\/th\/business\?paid=1&ref=/);
    expect(params.line_items[0].price_data.product_data.name).toMatch(/^ค่าส่งตัวอย่าง/);
  });

  it('creates no payment at all for a quote-only enquiry', async () => {
    const res = mockRes();
    await handler(mockReq({ ...base, wantsQuote: true, wantsSamples: false }), res);

    expect(res.statusCode).toBe(200);
    expect(res._json).toEqual({ success: true, checkoutUrl: null, ref: expect.any(String) });
    expect(m.createSession).not.toHaveBeenCalled();
  });

  it('still delivers the enquiry when Stripe fails', async () => {
    m.createSession.mockRejectedValueOnce(new Error('stripe down'));
    const res = mockRes();
    await handler(mockReq(sampleBody), res);

    // The lead is the valuable thing, so nothing 500s over the ฿50.
    expect(res.statusCode).toBe(200);
    expect(res._json).toEqual({ success: true, checkoutUrl: null, ref: expect.any(String) });
    expect(m.sent.map((s) => s.to)).toEqual(['seller@gingerbrosshop.com', 'somchai@example.com']);
  });

  it('clamps sample counts instead of trusting the wire', async () => {
    await handler(mockReq({ ...sampleBody, sampleFizz: 99, sampleTea: -4 }), mockRes());

    const params = m.createSession.mock.calls[0][0];
    expect(params.metadata.samples).toBe('3 fizz / 0 tea');
  });
});
