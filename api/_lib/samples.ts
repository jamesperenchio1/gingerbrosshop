import { Redis } from '@upstash/redis';

/**
 * Sample-pack requests and the ฿50 delivery payment they owe.
 *
 * Before this store existed the enquiry lived only in the shop's inbox and the
 * payment only in Stripe, so "did this one pay?" meant reading two places and
 * matching a reference by eye. A record here is written when the form is
 * submitted and updated by the Stripe webhook (and on demand from the admin),
 * which is what lets the console show paid / not paid against the sender.
 *
 * Stripe stays the source of truth for money: `status` here is a mirror that
 * can be re-read from the session at any time. A missing record therefore never
 * loses a payment and a stale one is repairable — reads and writes here are
 * best-effort, and a Redis outage must not fail an enquiry that has already
 * been emailed.
 *
 * One key per request under `sample:<ref>` plus a sorted-set index, the same
 * shape orders use: no read-modify-write of a single growing blob, so two
 * webhooks landing together cannot lose a record.
 */
export type SampleStatus = 'awaiting_payment' | 'paid' | 'expired' | 'failed';

export interface SampleRequest {
  /** Server-made reference shared with both emails and the Stripe metadata. */
  ref: string;
  createdAt: string;
  updatedAt: string;
  businessName: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  address: string;
  fizz: number;
  tea: number;
  bottles: number;
  wantsQuote: boolean;
  message: string | null;
  amountMinor: number;
  currency: string;
  sessionId: string | null;
  paymentUrl: string | null;
  status: SampleStatus;
  paidAt: string | null;
  /** Last Stripe event that touched the record, e.g. checkout.session.completed. */
  lastEvent: string | null;
}

export type NewSampleRequest = Omit<SampleRequest, 'createdAt' | 'updatedAt' | 'status' | 'paidAt' | 'lastEvent'> &
  Partial<Pick<SampleRequest, 'status' | 'paidAt' | 'lastEvent'>>;

const SAMPLE_PREFIX = 'sample:';
const SAMPLE_INDEX = 'samples:index';

let client: Redis | null = null;
let clientResolved = false;

function redis(): Redis | null {
  if (clientResolved) return client;
  clientResolved = true;
  try {
    client = Redis.fromEnv();
  } catch {
    client = null;
  }
  return client;
}

/** False in local dev and previews without the Upstash/KV integration. */
export function sampleStoreConfigured(): boolean {
  return redis() !== null;
}

const sampleKey = (ref: string) => `${SAMPLE_PREFIX}${ref}`;

function score(createdAt: string | undefined): number {
  const t = createdAt ? Date.parse(createdAt) : NaN;
  return Number.isFinite(t) ? t : Date.now();
}

/**
 * Write a new request. Returns null when the store is unavailable, which the
 * caller treats as "email only" rather than an error.
 */
export async function saveSampleRequest(input: NewSampleRequest): Promise<SampleRequest | null> {
  const r = redis();
  if (!r) return null;

  const now = new Date().toISOString();
  const record: SampleRequest = {
    ...input,
    createdAt: now,
    updatedAt: now,
    status: input.status ?? 'awaiting_payment',
    paidAt: input.paidAt ?? null,
    lastEvent: input.lastEvent ?? null,
  };
  try {
    await r.set(sampleKey(record.ref), record);
    await r.zadd(SAMPLE_INDEX, { score: score(record.createdAt), member: record.ref });
    return record;
  } catch (err) {
    console.error('samples: could not save request:', err);
    return null;
  }
}

export async function getSampleRequest(ref: string): Promise<SampleRequest | null> {
  const r = redis();
  if (!r || !ref) return null;
  try {
    return (await r.get<SampleRequest>(sampleKey(ref))) ?? null;
  } catch (err) {
    console.error('samples: could not read request:', err);
    return null;
  }
}

/**
 * Merge a patch into a stored request. Returns the updated record, or null when
 * it is not stored (unknown ref, or no Redis).
 */
export async function updateSampleRequest(ref: string, patch: Partial<SampleRequest>): Promise<SampleRequest | null> {
  const r = redis();
  if (!r || !ref) return null;
  const current = await getSampleRequest(ref);
  if (!current) return null;

  const next: SampleRequest = { ...current, ...patch, ref: current.ref, updatedAt: new Date().toISOString() };
  try {
    await r.set(sampleKey(ref), next);
    await r.zadd(SAMPLE_INDEX, { score: score(current.createdAt), member: ref });
    return next;
  } catch (err) {
    console.error('samples: could not update request:', err);
    return null;
  }
}

/**
 * Record what Stripe says happened to the delivery payment.
 *
 * Creates the record if it is missing: the webhook can arrive for a session
 * whose initial write failed, and a paid sample pack must still be visible.
 * Everything readable from the session is used to fill the stub.
 */
export async function recordSamplePayment(args: {
  ref: string;
  sessionId: string;
  status: SampleStatus;
  lastEvent: string;
  amountMinor?: number | null;
  currency?: string | null;
  businessName?: string | null;
  address?: string | null;
  email?: string | null;
  samples?: string | null;
}): Promise<SampleRequest | null> {
  const existing = await getSampleRequest(args.ref);
  if (!existing) {
    if (!args.ref) return null;
    return saveSampleRequest({
      ref: args.ref,
      businessName: args.businessName?.trim() || `Sample request #${args.ref}`,
      contactName: null,
      email: args.email ?? null,
      phone: null,
      address: args.address ?? '',
      fizz: 0,
      tea: 0,
      bottles: 0,
      wantsQuote: false,
      message: args.samples ? `Stripe metadata: ${args.samples}` : null,
      amountMinor: args.amountMinor ?? 0,
      currency: args.currency ?? 'thb',
      sessionId: args.sessionId,
      paymentUrl: null,
      status: args.status,
      paidAt: args.status === 'paid' ? new Date().toISOString() : null,
      lastEvent: args.lastEvent,
    });
  }

  return updateSampleRequest(args.ref, {
    // Paid is a one-way door in this mirror: Stripe redelivers events out of
    // order, and a stray `expired` after a successful payment must not put the
    // request back on the chase list.
    status: existing.status === 'paid' && args.status !== 'paid' ? 'paid' : args.status,
    sessionId: args.sessionId,
    // Never overwrite a recorded amount with a missing one.
    amountMinor: args.amountMinor ?? existing.amountMinor,
    currency: args.currency ?? existing.currency,
    // Paid is a one-way door in this mirror: a later stray event must not undo it.
    paidAt: existing.paidAt ?? (args.status === 'paid' ? new Date().toISOString() : null),
    lastEvent: args.lastEvent,
    // Fill gaps left by an older client that did not send the sample details.
    address: existing.address || args.address || '',
    email: existing.email ?? args.email ?? null,
  });
}

/**
 * Newest first. Filters after reading a page, so a status filter still returns
 * a full page when it can.
 */
export async function listSampleRequests(opts: { limit?: number; status?: SampleStatus } = {}): Promise<SampleRequest[]> {
  const r = redis();
  if (!r) return [];
  const limit = Math.max(1, Math.min(opts.limit ?? 50, 200));
  try {
    const refs = await r.zrange<string[]>(SAMPLE_INDEX, 0, limit - 1, { rev: true });
    if (!refs?.length) return [];
    const records = await Promise.all(refs.map((ref) => getSampleRequest(ref)));
    const found = records.filter((record): record is SampleRequest => record !== null);
    return opts.status ? found.filter((record) => record.status === opts.status) : found;
  } catch (err) {
    console.error('samples: could not list requests:', err);
    return [];
  }
}
