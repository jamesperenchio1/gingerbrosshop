import { describe, it, expect, vi, beforeEach } from 'vitest';

// --- Mocks ---------------------------------------------------------------
// Defined with vi.hoisted because vi.mock factories are lifted above imports.
const m = vi.hoisted(() => {
  // A real-ish claim store: the first call for a key wins, later calls lose.
  // That is what makes a duplicate Stripe delivery observable in these tests.
  const claimed = new Set<string>();
  // The durable effect record (`effect:<id>:<name>`), same shape effects.ts
  // keeps in Redis. A key present here means that effect already happened and
  // must not run again — including on a replay long after the claim expired.
  const effects = new Map<string, string>();
  return {
    claimed,
    effects,
    claimOnce: vi.fn(async (key: string) => {
      if (claimed.has(key)) return false;
      claimed.add(key);
      return true;
    }),
    releaseClaim: vi.fn(async (key: string) => {
      claimed.delete(key);
    }),
    hasEffect: vi.fn(async (id: string, effect: string) => effects.has(`${id}:${effect}`)),
    markEffect: vi.fn(async (id: string, effect: string) => {
      effects.set(`${id}:${effect}`, new Date().toISOString());
    }),
    getEffects: vi.fn(async (id: string) =>
      Object.fromEntries(
        [...effects]
          .filter(([key]) => key.startsWith(`${id}:`))
          .map(([key, value]) => [key.slice(id.length + 1), value]),
      ),
    ),
    saveOrder: vi.fn(async (order: unknown) => order),
    recordSamplePayment: vi.fn(async (args: unknown) => args),
    markCartRecovered: vi.fn(async () => {}),
    sendOrQueue: vi.fn(async () => 'sent'),
    getResend: vi.fn(() => ({ emails: { send: vi.fn() } })),
    sendMetaPurchaseEvents: vi.fn(async () => {}),
    captureServerEvent: vi.fn(async () => {}),
    captureServerException: vi.fn(),
    addCredit: vi.fn(async () => {}),
    consumeCredit: vi.fn(async () => {}),
    getReferralOwner: vi.fn(async () => 'owner@example.com'),
    recordReferralUsage: vi.fn(async () => true),
    constructEvent: vi.fn(),
  };
});

vi.mock('../../api/_lib/idempotency.js', () => ({
  claimOnce: m.claimOnce,
  releaseClaim: m.releaseClaim,
}));

vi.mock('../../api/_lib/effects.js', () => ({
  hasEffect: m.hasEffect,
  markEffect: m.markEffect,
  getEffects: m.getEffects,
}));

vi.mock('../../api/_lib/orders.js', () => ({
  saveOrder: m.saveOrder,
}));

vi.mock('../../api/_lib/samples.js', () => ({
  recordSamplePayment: m.recordSamplePayment,
}));

vi.mock('../../api/_lib/carts.js', () => ({
  markCartRecovered: m.markCartRecovered,
}));

vi.mock('../../api/_lib/email.js', () => ({
  getResend: m.getResend,
  MAIL_FROM: 'orders@gingerbrosshop.com',
  FROM_EMAIL: 'order@gingerbrosshop.com',
  MAIL_FROM_WEBSITE: 'GingerBros <order@gingerbrosshop.com>',
  SELLER_EMAIL: 'seller@gingerbrosshop.com',
  SUPPORT_REPLY_TO: 'order@gingerbrosshop.com',
  money: (minor: number) => String(Math.round(minor / 100)),
  sellerNotificationHtml: () => '<p>seller notification</p>',
  giftEmailHtml: () => '<p>gift email</p>',
  backInStockHtml: () => '<p>back in stock</p>',
  sampleShippingPaidHtml: () => '<p>sample shipping paid</p>',
  sampleReceiptHtml: () => '<p>sample receipt</p>',
}));

vi.mock('../../api/_lib/mailer.js', () => ({
  sendOrQueue: m.sendOrQueue,
  withUnsubscribe: vi.fn(async (message: unknown) => message),
}));

vi.mock('../../api/_lib/stockAlerts.js', () => ({
  getStockAlertSubscribers: vi.fn(async () => []),
  removeStockAlertSubscriber: vi.fn(async () => {}),
}));

vi.mock('../../api/_lib/handlers/metaCapi.js', () => ({
  sendMetaPurchaseEvents: m.sendMetaPurchaseEvents,
}));

vi.mock('../../api/_lib/posthog.js', () => ({
  captureServerEvent: m.captureServerEvent,
  captureServerException: m.captureServerException,
}));

vi.mock('../../api/_lib/credits.js', () => ({
  getCredit: vi.fn(async () => 0),
  addCredit: m.addCredit,
  consumeCredit: m.consumeCredit,
}));

vi.mock('../../api/_lib/referrals.js', () => ({
  getReferralOwner: m.getReferralOwner,
  recordReferralUsage: m.recordReferralUsage,
  getReferralCount: vi.fn(async () => 0),
  getOrCreateReferralCode: vi.fn(async () => 'BRO00000'),
}));

vi.mock('@upstash/redis', () => ({
  Redis: {
    fromEnv: vi.fn(() => ({
      get: vi.fn(),
      set: vi.fn(),
    })),
  },
}));

vi.mock('stripe', () => ({
  default: vi.fn().mockImplementation(function () {
    return {
      webhooks: {
        constructEvent: m.constructEvent,
      },
      checkout: {
        sessions: {
          listLineItems: vi.fn(async () => ({
            data: [
              {
                id: 'li_test',
                description: 'Ginger Fizz',
                quantity: 1,
                amount_total: 14000,
                price: { product: 'prod_test', unit_amount: 14000 },
              },
            ],
          })),
        },
      },
    };
  }),
}));

import handler from '../../api/webhook';

// --- Helpers -------------------------------------------------------------

function mockReq(bodyBuffer: Buffer): Parameters<typeof handler>[0] {
  return {
    method: 'POST',
    headers: { 'stripe-signature': 'sig_fake' },
    [Symbol.asyncIterator]: async function* () {
      yield bodyBuffer;
    },
  } as unknown as Parameters<typeof handler>[0];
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
  return res as Parameters<typeof handler>[1];
}

function session(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cs_test_123',
    status: 'complete',
    mode: 'payment',
    payment_status: 'paid',
    amount_total: 14000,
    currency: 'thb',
    created: Math.floor(Date.now() / 1000),
    payment_intent: 'pi_test_123',
    subscription: null,
    payment_method_types: ['card'],
    metadata: {},
    customer_details: {
      email: 'buyer@example.com',
      name: 'Buyer Name',
      phone: '+66912345678',
    },
    shipping_details: {
      name: 'Buyer Name',
      address: {
        line1: '123 Main St',
        city: 'Bangkok',
        postal_code: '10110',
        country: 'TH',
      },
    },
    ...overrides,
  };
}

async function deliver(type: string, object: Record<string, unknown>) {
  m.constructEvent.mockReturnValue({ type, data: { object } });
  const res = mockRes();
  await handler(mockReq(Buffer.from(JSON.stringify({ id: 'evt_test' }))), res);
  return res;
}

beforeEach(() => {
  m.claimed.clear();
  m.effects.clear();
  m.hasEffect.mockClear();
  m.markEffect.mockClear();
  m.getEffects.mockClear();
  m.constructEvent.mockReset();
  m.saveOrder.mockClear();
  m.sendOrQueue.mockClear();
  m.getResend.mockReset();
  m.getResend.mockReturnValue({ emails: { send: vi.fn() } });
  m.addCredit.mockClear();
  m.getReferralOwner.mockReset();
  m.getReferralOwner.mockResolvedValue('owner@example.com');
  m.recordReferralUsage.mockReset();
  m.recordReferralUsage.mockResolvedValue(true);
  m.captureServerEvent.mockClear();
  m.captureServerException.mockClear();
  m.sendMetaPurchaseEvents.mockClear();
});

// --- Tests ---------------------------------------------------------------

describe('webhook handler', () => {
  it('rejects non-POST requests', async () => {
    const req = { method: 'GET', headers: {} } as Parameters<typeof handler>[0];
    const res = mockRes();
    await handler(req, res);
    expect(res.statusCode).toBe(405);
  });

  it('saves gift metadata to the order on checkout.session.completed', async () => {
    const res = await deliver(
      'checkout.session.completed',
      session({
        metadata: {
          isGift: 'true',
          recipientEmail: 'gift@example.com',
          recipientName: 'Gift Recipient',
          giftMessage: 'Enjoy!',
          referralCode: 'BRO1234',
        },
      }),
    );

    expect(res.statusCode).toBe(200);
    expect(m.saveOrder).toHaveBeenCalledOnce();
    const savedOrder = m.saveOrder.mock.calls[0][0] as Record<string, unknown>;
    expect(savedOrder.isGift).toBe(true);
    expect(savedOrder.recipientEmail).toBe('gift@example.com');
    expect(savedOrder.recipientName).toBe('Gift Recipient');
    expect(savedOrder.giftMessage).toBe('Enjoy!');
    expect(savedOrder.referralCode).toBe('BRO1234');
  });

  it('records but does not fulfil an unpaid PromptPay order', async () => {
    const res = await deliver(
      'checkout.session.completed',
      session({ payment_status: 'unpaid', payment_method_types: ['promptpay'] }),
    );

    expect(res.statusCode).toBe(200);
    expect(res._json).toMatchObject({ received: true, fulfilled: false, paymentStatus: 'unpaid' });
    expect((m.saveOrder.mock.calls[0][0] as Record<string, unknown>).status).toBe('unpaid');
    // Nothing may be sent or credited before the money settles.
    expect(m.sendOrQueue).not.toHaveBeenCalled();
    expect(m.addCredit).not.toHaveBeenCalled();
    expect(m.sendMetaPurchaseEvents).not.toHaveBeenCalled();
    expect(m.captureServerEvent).toHaveBeenCalledWith(
      'order_pending_payment',
      expect.any(String),
      expect.objectContaining({ order_id: 'cs_test_123' }),
    );
  });

  it('fulfils the order when async payment_succeeded arrives', async () => {
    const res = await deliver(
      'checkout.session.async_payment_succeeded',
      session({ payment_status: 'paid', payment_method_types: ['promptpay'] }),
    );

    expect(res.statusCode).toBe(200);
    expect(m.sendOrQueue).toHaveBeenCalledOnce();
    expect(m.sendOrQueue.mock.calls[0][0]).toMatchObject({
      to: 'seller@gingerbrosshop.com',
    });
    expect(m.captureServerEvent).toHaveBeenCalledWith(
      'purchase',
      'buyer@example.com',
      expect.objectContaining({ $insert_id: 'cs_test_123-purchase' }),
    );
  });

  it('notifies the seller exactly once when Stripe delivers the same event twice', async () => {
    await deliver('checkout.session.completed', session());
    const second = await deliver('checkout.session.async_payment_succeeded', session());

    expect(second.statusCode).toBe(200);
    expect(m.sendOrQueue).toHaveBeenCalledOnce();
    expect(m.claimOnce).toHaveBeenCalledWith('seller-notified:cs_test_123');
  });

  it('grants referral credit to each side once, never on redelivery', async () => {
    const event = session({
      metadata: { referralCode: 'BROTEST1' },
    });

    await deliver('checkout.session.completed', event);
    await deliver('checkout.session.completed', event);

    expect(m.addCredit).toHaveBeenCalledTimes(2);
    expect(m.addCredit).toHaveBeenCalledWith('owner@example.com', 500);
    expect(m.addCredit).toHaveBeenCalledWith('buyer@example.com', 500);
  });

  it('does not reward a referral that has already been used by this buyer', async () => {
    m.recordReferralUsage.mockResolvedValueOnce(false);
    await deliver('checkout.session.completed', session({ metadata: { referralCode: 'BROTEST1' } }));

    expect(m.addCredit).not.toHaveBeenCalled();
  });

  it('requests redelivery when purchase capture fails and acknowledges recovery', async () => {
    vi.stubEnv('POSTHOG_API_KEY', 'test');
    try {
      m.captureServerEvent.mockResolvedValueOnce(false as never);
      const first = await deliver('checkout.session.completed', session());
      expect(first.statusCode).toBe(500);
      expect(first._json).toMatchObject({ failures: ['purchase'] });
      const retry = await deliver('checkout.session.completed', session());
      expect(retry.statusCode).toBe(200);
      expect(m.captureServerEvent.mock.calls.filter(([name]) => name === 'purchase')).toHaveLength(2);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('returns 500 so Stripe retries when the seller notification is lost', async () => {
    m.sendOrQueue.mockResolvedValueOnce('lost');
    const res = await deliver('checkout.session.completed', session());

    expect(res.statusCode).toBe(500);
    expect(res._json).toMatchObject({ received: false, failures: ['sellerNotification'] });
    // The claim is released, so the retry can succeed.
    expect(m.releaseClaim).toHaveBeenCalledWith('seller-notified:cs_test_123');
  });

  it('returns 500 when email is not configured, instead of silently dropping the order', async () => {
    m.getResend.mockReturnValue(null);
    const res = await deliver('checkout.session.completed', session());

    expect(res.statusCode).toBe(500);
    expect(res._json).toMatchObject({ failures: ['sellerNotification'] });
    expect(m.captureServerException).toHaveBeenCalledWith(
      expect.any(Error),
      'system:fulfil',
      expect.objectContaining({ context: 'sellerNotification' }),
    );
  });

  it('records a failed async payment and tells the shop', async () => {
    const res = await deliver(
      'checkout.session.async_payment_failed',
      session({ payment_status: 'unpaid', payment_method_types: ['promptpay'] }),
    );

    expect(res.statusCode).toBe(200);
    expect((m.saveOrder.mock.calls[0][0] as Record<string, unknown>).status).toBe('failed');
    expect(m.sendOrQueue).toHaveBeenCalledOnce();
    expect(m.sendOrQueue.mock.calls[0][0].subject).toMatch(/Payment failed/i);
    expect(m.captureServerEvent).toHaveBeenCalledWith(
      'order_payment_failed',
      expect.any(String),
      expect.objectContaining({ order_id: 'cs_test_123' }),
    );
  });

  it('stores the session totals and items, and records each effect once', async () => {
    const res = await deliver('checkout.session.completed', session());

    expect(res.statusCode).toBe(200);
    expect(m.saveOrder).toHaveBeenCalledOnce();
    const saved = m.saveOrder.mock.calls[0][0] as Record<string, unknown>;
    expect(saved).toMatchObject({
      sessionId: 'cs_test_123',
      amountTotal: 14000,
      currency: 'THB',
      status: 'paid',
      items: [{ description: 'Ginger Fizz', quantity: 1, amountTotal: 14000 }],
    });
    // The durable marks are what stop a replay from repeating any of this.
    expect(m.getEffects('cs_test_123')).resolves.toMatchObject({
      purchase: expect.any(String),
      seller_notified: expect.any(String),
      meta_capi: expect.any(String),
    });
  });

  it('does not repeat a recorded effect when Stripe redelivers the same event', async () => {
    await deliver('checkout.session.completed', session());
    const second = await deliver('checkout.session.completed', session());

    expect(second.statusCode).toBe(200);
    expect(m.sendOrQueue).toHaveBeenCalledOnce();
    // `purchase` is recorded, so the replay sends no second analytics event.
    expect(purchaseCaptures()).toHaveLength(1);
    expect(m.hasEffect).toHaveBeenCalledWith('cs_test_123', 'purchase');
  });

  it('keeps the effects that already succeeded when a retry follows a partial failure', async () => {
    m.sendOrQueue.mockResolvedValueOnce('lost');
    const first = await deliver('checkout.session.completed', session());
    expect(first.statusCode).toBe(500);

    const retry = await deliver('checkout.session.completed', session());
    expect(retry.statusCode).toBe(200);

    // Analytics succeeded on the first attempt and is not sent twice; the
    // seller notification failed, so that is the only thing retried.
    expect(purchaseCaptures()).toHaveLength(1);
    expect(m.sendOrQueue).toHaveBeenCalledTimes(2);
    expect(m.getEffects('cs_test_123')).resolves.toMatchObject({ seller_notified: expect.any(String) });
  });

  it('treats a PromptPay sale as pending until async_payment_succeeded, then fulfils it once', async () => {
    // What PromptPay looks like: `completed` arrives with the money still in
    // flight, and only `async_payment_succeeded` reports it settled.
    const pending = await deliver(
      'checkout.session.completed',
      session({ payment_status: 'unpaid', payment_method_types: ['promptpay'] }),
    );
    expect(pending.statusCode).toBe(200);
    expect(pending._json).toMatchObject({ fulfilled: false });
    expect(m.sendOrQueue).not.toHaveBeenCalled();
    expect(purchaseCaptures()).toHaveLength(0);

    const paid = await deliver(
      'checkout.session.async_payment_succeeded',
      session({ payment_status: 'paid', payment_method_types: ['promptpay'] }),
    );
    expect(paid.statusCode).toBe(200);
    expect(m.sendOrQueue).toHaveBeenCalledOnce();
    expect(purchaseCaptures()).toHaveLength(1);

    // Stripe can deliver the settled event more than once; nothing is added.
    const duplicate = await deliver(
      'checkout.session.async_payment_succeeded',
      session({ payment_status: 'paid', payment_method_types: ['promptpay'] }),
    );
    expect(duplicate.statusCode).toBe(200);
    expect(m.sendOrQueue).toHaveBeenCalledOnce();
    expect(purchaseCaptures()).toHaveLength(1);
    // One record either way: each delivery merges onto the same session key.
    const sessionIds = new Set(m.saveOrder.mock.calls.map(([order]) => (order as Record<string, unknown>).sessionId));
    expect(sessionIds.size).toBe(1);
  });

  it('acknowledges an event type it does not handle instead of failing the delivery', async () => {
    const res = await deliver('invoice.paid', { id: 'in_test_1' });

    expect(res.statusCode).toBe(200);
    expect(res._json).toMatchObject({ received: true });
    expect(m.saveOrder).not.toHaveBeenCalled();
    expect(m.captureServerEvent).not.toHaveBeenCalled();
  });
});

/** Every server-side `purchase` capture made so far. */
function purchaseCaptures(): unknown[][] {
  return m.captureServerEvent.mock.calls.filter(([event]) => event === 'purchase');
}

describe('sample delivery payment', () => {
  const paidSession = () =>
    session({
      amount_total: 5000,
      metadata: {
        kind: 'sample_shipping',
        ref: 'A1B2C3',
        businessName: 'Khao San Cafe',
        address: '1 Sukhumvit Rd, Bangkok 10110',
        samples: '2 fizz / 2 tea',
      },
    });

  it('never becomes a customer order: it just tells the shop to ship', async () => {
    const res = await deliver('checkout.session.completed', paidSession());

    expect(res.statusCode).toBe(200);
    expect(res._json).toMatchObject({ received: true, kind: 'sample_shipping', paid: true });
    // No order row, so no order confirmation, receipt or review request.
    expect(m.saveOrder).not.toHaveBeenCalled();
    expect(m.addCredit).not.toHaveBeenCalled();
    expect(m.sendMetaPurchaseEvents).not.toHaveBeenCalled();
    expect(m.sendOrQueue).toHaveBeenCalledTimes(2);
    expect(m.sendOrQueue.mock.calls[0][0]).toMatchObject({
      to: 'seller@gingerbrosshop.com',
      subject: 'Sample delivery paid #A1B2C3',
    });
    // The customer gets a branded receipt of their own, with no gmail address in it.
    expect(m.sendOrQueue.mock.calls[1][0]).toMatchObject({
      to: 'buyer@example.com',
      subject: 'Sample delivery paid #A1B2C3',
    });
    // The console only knows this request was paid because the webhook mirrored
    // the session onto the stored enquiry.
    expect(m.recordSamplePayment).toHaveBeenCalledWith(
      expect.objectContaining({ ref: 'A1B2C3', sessionId: 'cs_test_123', status: 'paid', amountMinor: 5000 }),
    );
    expect(m.captureServerEvent).toHaveBeenCalledWith(
      'wholesale_sample_shipping_paid',
      'buyer@example.com',
      expect.objectContaining({ ref: 'A1B2C3', value: 50 }),
    );
  });

  it('waits for an async payment to settle before telling the shop', async () => {
    const res = await deliver(
      'checkout.session.completed',
      { ...paidSession(), payment_status: 'unpaid', payment_method_types: ['promptpay'] },
    );

    expect(res.statusCode).toBe(200);
    expect(res._json).toMatchObject({ kind: 'sample_shipping', paid: false });
    expect(m.saveOrder).not.toHaveBeenCalled();
    expect(m.sendOrQueue).not.toHaveBeenCalled();
    // Still recorded, so the console keeps the session id to check later.
    expect(m.recordSamplePayment).toHaveBeenCalledWith(
      expect.objectContaining({ ref: 'A1B2C3', status: 'awaiting_payment' }),
    );
  });

  it('marks an abandoned payment link as expired', async () => {
    const res = await deliver('checkout.session.expired', { ...paidSession(), status: 'expired', payment_status: 'unpaid' });

    expect(res.statusCode).toBe(200);
    expect(res._json).toMatchObject({ kind: 'sample_shipping', status: 'expired' });
    expect(m.recordSamplePayment).toHaveBeenCalledWith(
      expect.objectContaining({ ref: 'A1B2C3', status: 'expired', lastEvent: 'checkout.session.expired' }),
    );
    expect(m.sendOrQueue).not.toHaveBeenCalled();
  });

  it('marks a failed async payment and does not tell the shop to ship', async () => {
    const res = await deliver('checkout.session.async_payment_failed', {
      ...paidSession(),
      payment_status: 'unpaid',
    });

    expect(res.statusCode).toBe(200);
    expect(res._json).toMatchObject({ kind: 'sample_shipping', paid: false });
    expect(m.recordSamplePayment).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }));
    expect(m.sendOrQueue).not.toHaveBeenCalled();
  });

  it('notifies once even when Stripe redelivers', async () => {
    await deliver('checkout.session.completed', paidSession());
    await deliver('checkout.session.async_payment_succeeded', paidSession());

    // One mail to the shop and one receipt to the customer, however often Stripe retries.
    expect(m.sendOrQueue).toHaveBeenCalledTimes(2);
    expect(m.claimOnce).toHaveBeenCalledWith('sample-shipping-paid:cs_test_123');
    expect(m.claimOnce).toHaveBeenCalledWith('sample-receipt:cs_test_123');
  });
});
