import type Stripe from 'stripe';
import { sendEmail } from '../mailer.js';
import { MAIL_FROM, FROM_EMAIL, wholesaleSubject, wholesaleConfirmationHtml } from '../email.js';
import {
  getSampleRequest,
  listSampleRequests,
  sampleStoreConfigured,
  updateSampleRequest,
  type SampleRequest,
  type SampleStatus,
} from '../samples.js';

/**
 * Sample requests for the admin console: the list, a fresh read of the Stripe
 * session behind one request, and re-sending the payment link. Stripe owns the
 * truth about money; this module only mirrors it onto the stored enquiry.
 */

export interface SampleListResult {
  samples: SampleRequest[];
  /** False when Upstash/KV is not configured, so the UI can say why it is empty. */
  storeConfigured: boolean;
  /** Paid but not yet marked as packed. */
  outstanding: number;
}

export async function listSamples(opts: { limit?: number; status?: SampleStatus } = {}): Promise<SampleListResult> {
  const samples = await listSampleRequests(opts);
  const unpaid = samples.filter((s) => s.status !== 'paid').length;
  return { samples, storeConfigured: sampleStoreConfigured(), outstanding: unpaid };
}

/** What Stripe currently says, for display next to the stored status. */
export interface SampleSessionState {
  sessionId: string;
  sessionStatus: string | null;
  paymentStatus: string | null;
  amountTotal: number | null;
  currency: string | null;
  url: string | null;
  expiresAt: string | null;
}

function toSessionState(session: Stripe.Checkout.Session): SampleSessionState {
  return {
    sessionId: session.id,
    sessionStatus: session.status ?? null,
    paymentStatus: session.payment_status ?? null,
    amountTotal: session.amount_total ?? null,
    currency: session.currency ?? null,
    url: session.url ?? null,
    expiresAt: session.expires_at ? new Date(session.expires_at * 1000).toISOString() : null,
  };
}

/**
 * Map a Stripe session onto the stored status. Paid and expired are the only
 * conclusions worth writing: an unpaid session can be an in-flight PromptPay
 * QR, so it must not downgrade a record that already says paid.
 */
function statusFromSession(session: Stripe.Checkout.Session, current: SampleStatus): SampleStatus {
  if (session.payment_status === 'paid' || session.payment_status === 'no_payment_required') return 'paid';
  // Paid is final here too: never walk it back to expired on a later read.
  if (current === 'paid') return 'paid';
  if (session.status === 'expired') return 'expired';
  return current;
}

/**
 * Re-read one session from Stripe and store the result. Used by the console's
 * "Check Stripe" action when the webhook has not landed (or was never
 * configured on a preview deployment).
 */
export async function syncSample(stripe: Stripe, ref: string): Promise<{ sample: SampleRequest; session: SampleSessionState | null }> {
  const sample = await getSampleRequest(ref);
  if (!sample) throw new Error(`Sample request #${ref} not found`);
  if (!sample.sessionId) {
    // No link was ever created: nothing at Stripe to read. Backfill the URL if
    // the session still exists under the metadata reference.
    throw new Error(`Sample request #${ref} has no Stripe session`);
  }

  const session = await stripe.checkout.sessions.retrieve(sample.sessionId);
  const status = statusFromSession(session, sample.status);
  const updated = await updateSampleRequest(ref, {
    status,
    amountMinor: session.amount_total ?? sample.amountMinor,
    currency: session.currency ?? sample.currency,
    paymentUrl: sample.paymentUrl ?? session.url ?? null,
    paidAt: sample.paidAt ?? (status === 'paid' ? new Date().toISOString() : null),
    lastEvent: `admin.sync:${session.status}:${session.payment_status}`,
  });

  return { sample: updated ?? { ...sample, status }, session: toSessionState(session) };
}

/**
 * Mail the payment link again. Uses the stored URL, or reads it back from
 * Stripe when the first email was lost. Returns the URL that was sent so the
 * console can show it as well.
 */
export async function resendSamplePaymentLink(stripe: Stripe | null, ref: string): Promise<{ url: string; to: string }> {
  const sample = await getSampleRequest(ref);
  if (!sample) throw new Error(`Sample request #${ref} not found`);
  if (!sample.email) throw new Error(`Sample request #${ref} has no email address`);

  let url = sample.paymentUrl;
  if (!url && sample.sessionId && stripe) {
    const session = await stripe.checkout.sessions.retrieve(sample.sessionId);
    url = session.url ?? null;
    if (url) await updateSampleRequest(ref, { paymentUrl: url });
  }
  if (!url) throw new Error(`Sample request #${ref} has no payment link`);

  await sendEmail({
    from: MAIL_FROM,
    to: sample.email,
    replyTo: FROM_EMAIL,
    subject: wholesaleSubject(ref, { quote: sample.wantsQuote, samples: true }),
    html: wholesaleConfirmationHtml(ref, url, { fizz: sample.fizz, tea: sample.tea }),
  });

  return { url, to: sample.email };
}
