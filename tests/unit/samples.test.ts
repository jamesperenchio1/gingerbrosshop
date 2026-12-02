import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The store that joins a wholesale sample enquiry to the Stripe session paying
 * its ฿50 delivery, plus the two console actions that read money back from
 * Stripe (Check Stripe) and re-send the link.
 */

const mocks = vi.hoisted(() => {
  const hashes = new Map<string, unknown>();
  const zsets = new Map<string, Map<string, number>>();
  return {
    hashes,
    zsets,
    sendEmail: vi.fn(async () => 'email_test'),
    redis: {
      get: async (k: string) => hashes.get(k) ?? null,
      set: async (k: string, v: unknown) => {
        hashes.set(k, v);
        return 'OK';
      },
      del: async (k: string) => {
        hashes.delete(k);
        return 1;
      },
      zadd: async (k: string, entry: { score: number; member: string }) => {
        const set = zsets.get(k) ?? new Map<string, number>();
        set.set(entry.member, entry.score);
        zsets.set(k, set);
        return 1;
      },
      zrange: async (k: string, start: number, stop: number, opts?: { rev?: boolean }) => {
        const set = zsets.get(k);
        if (!set) return [];
        const entries = [...set.entries()].sort((a, b) => (opts?.rev ? b[1] - a[1] : a[1] - b[1]));
        return entries.slice(start, stop + 1).map(([member]) => member);
      },
    },
  };
});

vi.mock('@upstash/redis', () => ({ Redis: { fromEnv: () => mocks.redis } }));

vi.mock('../../api/_lib/mailer.js', () => ({ sendEmail: mocks.sendEmail }));

import {
  getSampleRequest,
  listSampleRequests,
  recordSamplePayment,
  sampleStoreConfigured,
  saveSampleRequest,
} from '../../api/_lib/samples';
import { resendSamplePaymentLink, syncSample } from '../../api/_lib/admin/samples';

const PAY_URL = 'https://checkout.stripe.com/c/pay/cs_test_sample';

function request(ref: string, patch: Partial<Parameters<typeof saveSampleRequest>[0]> = {}) {
  return saveSampleRequest({
    ref,
    businessName: 'Khao San Cafe',
    contactName: 'Somchai',
    email: 'somchai@example.com',
    phone: null,
    address: '1 Sukhumvit Rd, Bangkok 10110',
    fizz: 2,
    tea: 2,
    bottles: 4,
    wantsQuote: false,
    message: null,
    amountMinor: 5000,
    currency: 'thb',
    sessionId: `cs_${ref}`,
    paymentUrl: PAY_URL,
    ...patch,
  });
}

/** The slice of Stripe this module reads. */
function stripeWith(session: Record<string, unknown>) {
  return { checkout: { sessions: { retrieve: vi.fn(async () => session) } } } as unknown as Parameters<
    typeof syncSample
  >[0];
}

beforeEach(() => {
  mocks.hashes.clear();
  mocks.zsets.clear();
  mocks.sendEmail.mockClear();
});

describe('sample request store', () => {
  it('is configured and starts every request awaiting payment', async () => {
    expect(sampleStoreConfigured()).toBe(true);
    const saved = await request('A1B2C3');

    expect(saved).toMatchObject({ ref: 'A1B2C3', status: 'awaiting_payment', paidAt: null });
    expect(await getSampleRequest('A1B2C3')).toMatchObject({ bottles: 4, sessionId: 'cs_A1B2C3' });
  });

  it('lists newest first', async () => {
    await request('OLD001');
    await new Promise((resolve) => setTimeout(resolve, 5));
    await request('NEW001');

    const rows = await listSampleRequests();
    expect(rows.map((r) => r.ref)).toEqual(['NEW001', 'OLD001']);
  });

  it('filters by status', async () => {
    await request('PAID01');
    await request('WAIT01');
    await recordSamplePayment({ ref: 'PAID01', sessionId: 'cs_PAID01', status: 'paid', lastEvent: 'checkout.session.completed' });

    const paid = await listSampleRequests({ status: 'paid' });
    expect(paid.map((r) => r.ref)).toEqual(['PAID01']);
  });

  it('records a paid webhook against the enquiry it belongs to', async () => {
    await request('A1B2C3');

    const updated = await recordSamplePayment({
      ref: 'A1B2C3',
      sessionId: 'cs_A1B2C3',
      status: 'paid',
      lastEvent: 'checkout.session.completed',
      amountMinor: 5000,
      currency: 'thb',
    });

    expect(updated).toMatchObject({ status: 'paid', lastEvent: 'checkout.session.completed' });
    expect(updated?.paidAt).toBeTruthy();
    // The enquiry itself is untouched: this is the same request, now paid.
    expect(updated).toMatchObject({ businessName: 'Khao San Cafe', address: '1 Sukhumvit Rd, Bangkok 10110', bottles: 4 });
  });

  it('creates the record when the webhook beats the initial write', async () => {
    const created = await recordSamplePayment({
      ref: 'LATE01',
      sessionId: 'cs_LATE01',
      status: 'paid',
      lastEvent: 'checkout.session.completed',
      amountMinor: 5000,
      currency: 'thb',
      businessName: 'Late Cafe',
      address: '2 Sukhumvit Rd',
      email: 'late@example.com',
      samples: '1 fizz / 0 tea',
    });

    expect(created).toMatchObject({
      ref: 'LATE01',
      businessName: 'Late Cafe',
      email: 'late@example.com',
      address: '2 Sukhumvit Rd',
      status: 'paid',
    });
    expect(created?.paidAt).toBeTruthy();
  });

  it('never puts a paid request back on the chase list', async () => {
    await request('A1B2C3');
    await recordSamplePayment({ ref: 'A1B2C3', sessionId: 'cs_A1B2C3', status: 'paid', lastEvent: 'checkout.session.completed' });

    const updated = await recordSamplePayment({
      ref: 'A1B2C3',
      sessionId: 'cs_A1B2C3',
      status: 'expired',
      lastEvent: 'checkout.session.expired',
    });

    expect(updated).toMatchObject({ status: 'paid' });
    expect(updated?.paidAt).toBeTruthy();
  });
});

describe('console actions', () => {
  it('reads the session back from Stripe and stores the paid status', async () => {
    await request('A1B2C3');
    const stripe = stripeWith({ id: 'cs_A1B2C3', status: 'complete', payment_status: 'paid', amount_total: 5000, currency: 'thb', url: PAY_URL });

    const result = await syncSample(stripe, 'A1B2C3');

    expect(result.sample).toMatchObject({ status: 'paid', amountMinor: 5000 });
    expect(result.sample.paidAt).toBeTruthy();
    expect(result.session).toMatchObject({ sessionStatus: 'complete', paymentStatus: 'paid' });
  });

  it('marks an expired session expired, and does not undo a paid one', async () => {
    await request('WAIT01');
    const expired = await syncSample(
      stripeWith({ id: 'cs_WAIT01', status: 'expired', payment_status: 'unpaid', amount_total: 5000, currency: 'thb' }),
      'WAIT01',
    );
    expect(expired.sample.status).toBe('expired');

    await request('PAID02');
    await recordSamplePayment({ ref: 'PAID02', sessionId: 'cs_PAID02', status: 'paid', lastEvent: 'checkout.session.completed' });
    const stillPaid = await syncSample(
      stripeWith({ id: 'cs_PAID02', status: 'expired', payment_status: 'unpaid', amount_total: 5000, currency: 'thb' }),
      'PAID02',
    );
    expect(stillPaid.sample.status).toBe('paid');
  });

  it('refuses to sync a request that never got a session', async () => {
    await request('NOLINK', { sessionId: null, paymentUrl: null });
    await expect(syncSample(stripeWith({}), 'NOLINK')).rejects.toThrow(/no Stripe session/);
    await expect(syncSample(stripeWith({}), 'MISSING')).rejects.toThrow(/not found/);
  });

  it('re-sends the stored link to the address on the enquiry', async () => {
    await request('A1B2C3');

    const result = await resendSamplePaymentLink(null, 'A1B2C3');

    expect(result).toEqual({ url: PAY_URL, to: 'somchai@example.com' });
    expect(mocks.sendEmail).toHaveBeenCalledOnce();
    const message = mocks.sendEmail.mock.calls[0][0] as unknown as { to: string; subject: string; html: string };
    expect(message.to).toBe('somchai@example.com');
    expect(message.subject).toContain('#A1B2C3');
    expect(message.html).toContain('Pay ฿50 delivery');
  });

  it('finds the link at Stripe when the first email never stored one', async () => {
    await request('A1B2C3', { paymentUrl: null });

    const result = await resendSamplePaymentLink(stripeWith({ id: 'cs_A1B2C3', url: PAY_URL }), 'A1B2C3');

    expect(result.url).toBe(PAY_URL);
    expect((await getSampleRequest('A1B2C3'))?.paymentUrl).toBe(PAY_URL);
  });

  it('will not invent a link or an address', async () => {
    await request('NOLINK', { paymentUrl: null, sessionId: null });
    await expect(resendSamplePaymentLink(null, 'NOLINK')).rejects.toThrow(/no payment link/);

    await request('NOEMAIL', { email: null });
    await expect(resendSamplePaymentLink(null, 'NOEMAIL')).rejects.toThrow(/no email address/);
  });
});
