import { Redis } from '@upstash/redis';
import { getOrderBySessionId, getOrders, updateOrder, type Order } from './orders.js';
import { getStripe, type SessionWithShipping } from './stripe.js';
import { reportCronProblem } from './cron.js';
import { isSettled, processPaidSession } from './fulfil.js';

export interface ReconcileResult {
  checked: number;
  settled: number;
  failed: string[];
  problems: string[];
}

/**
 * Payment reconciliation, local side.
 *
 * PromptPay (and every other async method) redirects the shopper before the
 * money settles, so the order is stored as `unpaid` and the webhook only
 * fulfils it when Stripe sends `checkout.session.async_payment_succeeded`.
 * If that event is missing from the dashboard, or a delivery is dropped for
 * good, the order would sit unpaid forever while the customer was charged —
 * invisible to the shop.
 *
 * This asks Stripe directly: for every stored order still marked unpaid,
 * retrieve the session; if Stripe now says it is settled, save the correct
 * status and run the same idempotent fulfilment the webhook uses. Stripe is
 * the source of truth, not the webhook delivery.
 *
 * It runs inside the two existing daily crons rather than on its own schedule:
 * Vercel's Hobby plan allows only two cron jobs and only once per day, and a
 * third (or sub-daily) entry makes *every* deployment fail at build time with
 * "Hobby accounts are limited to daily cron jobs".
 */
export async function reconcilePayments(): Promise<ReconcileResult> {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) {
    await reportCronProblem('payment-reconcile', 'STRIPE_SECRET_KEY is not configured, so no payment can be checked');
    throw new Error('Stripe is not configured');
  }

  const stripe = getStripe(secret);

  let orders;
  try {
    orders = await getOrders();
  } catch (err) {
    await reportCronProblem('payment-reconcile', 'Could not read the order store', {
      error: err instanceof Error ? err.message : String(err),
    });
    throw new Error('Could not read orders');
  }

  const pending = orders.filter((o) => o.status === 'unpaid');
  let checked = 0;
  let settled = 0;
  const failed: string[] = [];
  const problems: string[] = [];

  for (const order of pending) {
    checked += 1;
    try {
      const session = await stripe.checkout.sessions.retrieve(order.sessionId);
      if (!isSettled(session)) continue;

      // The one paid-order path, shared with the webhook. A stored-but-unpaid
      // order is promoted here by re-reading Stripe, and the effects are
      // deduped by their durable marks, so a webhook that arrives later for the
      // same session cannot notify anyone twice.
      const result = await processPaidSession(stripe, session as SessionWithShipping, {
        trigger: 'reconcile',
      });
      if (result.failures.length > 0) {
        failed.push(`${order.sessionId}: ${result.failures.join(', ')}`);
      } else {
        settled += 1;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // A session that no longer exists cannot be reconciled; report it so a
      // human can decide (refund / manual order) instead of looping forever.
      if (/no such checkout session/i.test(message)) {
        problems.push(`${order.sessionId}: session no longer exists in Stripe`);
        continue;
      }
      failed.push(`${order.sessionId}: ${message}`);
    }
  }

  if (problems.length > 0) {
    await reportCronProblem('payment-reconcile', `${problems.length} order(s) could not be reconciled`, { problems });
  }
  if (failed.length > 0) {
    await reportCronProblem('payment-reconcile', `${failed.length} paid order(s) failed fulfilment`, { failed });
  }

  return { checked, settled, failed, problems };
}

// --- Stripe-side reconciliation ------------------------------------------

export interface ReconcileOrdersOptions {
  /** Check one session by id instead of enumerating Stripe. */
  sessionId?: string;
  /** ISO timestamp; defaults to the durable watermark minus a small overlap. */
  since?: string;
  /** ISO timestamp; defaults to now. */
  until?: string;
  /** True by default: report what is missing without writing or sending. */
  dryRun?: boolean;
  /** False by default: a backfill must not email customers about old orders. */
  applyEffects?: boolean;
  /** Cap on sessions inspected in one run, so a summary stays bounded. */
  limit?: number;
}

export interface ReconcileOrdersResult {
  dryRun: boolean;
  window: { since: string; until: string };
  /** Sessions read from Stripe in this window. */
  scanned: number;
  /** Of those, complete sessions Stripe reports as settled. */
  settled: number;
  /** Sessions this run made right: written from Stripe, or promoted from unpaid. */
  recovered: string[];
  /** Dry run only: settled sessions with no local order. Masked, no PII. */
  missing: Array<{
    sessionId: string;
    created: string;
    amountTotal: number;
    currency: string;
    customerEmail: string | null;
  }>;
  alreadyPresent: number;
  skipped: Array<{ sessionId: string; reason: string }>;
  failed: Array<{ sessionId: string; reason: string }>;
  /** The scan hit `limit`; the window was not fully covered, so the watermark held. */
  truncated: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** How far back the watermark is re-read, so a session created mid-run is not missed. */
const OVERLAP_MS = 3 * DAY_MS;
const DEFAULT_LOOKBACK_MS = 7 * DAY_MS;
/** Stripe's own retention is longer, but a month of history is enough to heal a gap. */
const MAX_WINDOW_MS = 31 * DAY_MS;
const PAGE_SIZE = 100;
const DEFAULT_SCAN_LIMIT = 500;
const MAX_SCAN_LIMIT = 2000;
/** Bounded summary: the interesting cases are few, the response should stay small. */
const MAX_LISTED = 50;
const WATERMARK_KEY = 'reconcile:watermark';

let watermarkClient: Redis | null = null;
let watermarkClientResolved = false;

function watermarkRedis(): Redis | null {
  if (watermarkClientResolved) return watermarkClient;
  watermarkClientResolved = true;
  try {
    watermarkClient = Redis.fromEnv();
  } catch {
    watermarkClient = null;
  }
  return watermarkClient;
}

/**
 * The newest session `created` a clean run has already covered, so the next run
 * only needs to look at what came after it. Without it every run would rescan a
 * fixed window; with it, a dropped webhook is found by tomorrow's run even if
 * it happened just before the window boundary.
 *
 * Best-effort: no watermark just means the default lookback.
 */
async function readWatermark(): Promise<string | null> {
  const r = watermarkRedis();
  if (!r) return null;
  try {
    return (await r.get<string>(WATERMARK_KEY)) ?? null;
  } catch (err) {
    console.warn('[reconcile-orders] could not read the watermark:', err);
    return null;
  }
}

async function writeWatermark(iso: string): Promise<void> {
  const r = watermarkRedis();
  if (!r) {
    console.warn('[reconcile-orders] Redis not configured; the watermark was not advanced');
    return;
  }
  try {
    await r.set(WATERMARK_KEY, iso);
  } catch (err) {
    // The next run simply covers a wider window again.
    console.warn('[reconcile-orders] could not advance the watermark:', err);
  }
}

/** Enough to recognise an address in a report, not enough to leak it. */
function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const at = email.lastIndexOf('@');
  if (at <= 0) return null;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  return `${local.slice(0, 1)}${'*'.repeat(Math.min(Math.max(local.length - 1, 1), 3))}@${domain}`;
}

function parseTime(value: string | undefined): number | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

function isoSeconds(seconds: number | null | undefined): string | null {
  if (!seconds || !Number.isFinite(seconds)) return null;
  return new Date(seconds * 1000).toISOString();
}

/**
 * Payment reconciliation, Stripe side: find settled payments the shop has no
 * order for.
 *
 * `reconcilePayments` can only repair what is already in the store. A session
 * whose webhook was never delivered — endpoint disabled or secret rotated, a
 * delivery rejected, Stripe's retries exhausted, or an event type the webhook
 * destination was not subscribed to — has no record to repair, so it is
 * invisible forever. That is the defect this closes: before it, nothing ever
 * asked Stripe "what did you settle that I don't know about?".
 *
 * It matters most for PromptPay, which is a delayed payment method: a sale
 * arrives as `checkout.session.completed` with `payment_status: 'unpaid'` and
 * only becomes paid on `checkout.session.async_payment_succeeded`. If that
 * second event is missing the money is real and the shop never hears about it.
 *
 * This enumerates Checkout Sessions for a bounded window, keeps the settled
 * ones, and writes the missing orders through the same `processPaidSession` the
 * webhook uses. Effects are off by default: a backfill must not email a
 * customer about a two-month-old order. With `applyEffects` the seller is told
 * and analytics are recorded, which is what the daily cron asks for.
 *
 * Never logs or returns customer email or address — session ids only, with
 * emails masked, because the summary is returned over HTTP.
 */
export async function reconcileOrders(opts: ReconcileOrdersOptions = {}): Promise<ReconcileOrdersResult> {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) {
    await reportCronProblem('reconcile-orders', 'STRIPE_SECRET_KEY is not configured, so Stripe cannot be enumerated');
    throw new Error('Stripe is not configured');
  }
  const stripe = getStripe(secret);

  const dryRun = opts.dryRun !== false;
  const applyEffects = opts.applyEffects === true;
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? DEFAULT_SCAN_LIMIT) || DEFAULT_SCAN_LIMIT, 1), MAX_SCAN_LIMIT);

  const untilMs = parseTime(opts.until) ?? Date.now();
  let sinceMs = parseTime(opts.since) ?? NaN;
  if (!Number.isFinite(sinceMs)) {
    const mark = await readWatermark();
    const markMs = mark ? Date.parse(mark) : NaN;
    sinceMs = Number.isFinite(markMs) ? markMs - OVERLAP_MS : untilMs - DEFAULT_LOOKBACK_MS;
  }
  if (untilMs - sinceMs > MAX_WINDOW_MS) sinceMs = untilMs - MAX_WINDOW_MS;
  if (sinceMs > untilMs) sinceMs = untilMs - DAY_MS;

  const result: ReconcileOrdersResult = {
    dryRun,
    window: { since: new Date(sinceMs).toISOString(), until: new Date(untilMs).toISOString() },
    scanned: 0,
    settled: 0,
    recovered: [],
    missing: [],
    alreadyPresent: 0,
    skipped: [],
    failed: [],
    truncated: false,
  };

  // One session by id: what an operator asks for when a specific charge is in
  // question. It is deliberately outside the window and never moves it.
  const sessions: SessionWithShipping[] = [];
  if (opts.sessionId) {
    sessions.push((await stripe.checkout.sessions.retrieve(opts.sessionId)) as SessionWithShipping);
  } else {
    let startingAfter: string | undefined;
    for (;;) {
      const page = await stripe.checkout.sessions.list({
        limit: PAGE_SIZE,
        created: { gte: Math.floor(sinceMs / 1000), lte: Math.floor(untilMs / 1000) },
        ...(startingAfter ? { starting_after: startingAfter } : {}),
      });
      for (const session of page.data) {
        if (sessions.length >= limit) {
          result.truncated = true;
          break;
        }
        sessions.push(session as SessionWithShipping);
      }
      if (result.truncated || !page.has_more) break;
      const last = page.data[page.data.length - 1];
      if (!last) break;
      startingAfter = last.id;
    }
  }

  let newestCreated = 0;
  let clean = true;

  for (const session of sessions) {
    const sid = session.id;
    result.scanned += 1;

    // Sessions that were abandoned, expired or still awaiting a PromptPay scan
    // have nothing to recover yet. They are counted in `scanned` and left out
    // of the summary: a week of abandoned checkouts would bury the one that
    // matters.
    if (session.status !== 'complete' || !isSettled(session)) continue;
    result.settled += 1;

    const metadata = (session.metadata ?? {}) as Record<string, string>;
    // The ฿50 sample delivery owns its own records and must never become a
    // customer order (see the sample_shipping branch in api/webhook.ts). It is
    // skipped because another path handles it, not because it was lost.
    if (metadata.kind === 'sample_shipping') {
      if (result.skipped.length < MAX_LISTED) {
        result.skipped.push({ sessionId: sid, reason: 'sample_shipping' });
      }
      continue;
    }
    // The owner's own test purchases. Writing one would email the shop about an
    // order it placed itself and count revenue that does not exist.
    if (metadata.isInternal === 'true') {
      if (result.skipped.length < MAX_LISTED) {
        result.skipped.push({ sessionId: sid, reason: 'internal' });
      }
      continue;
    }

    const created = session.created ?? 0;
    if (created > newestCreated) newestCreated = created;

    try {
      let existing: Order | undefined;
      try {
        existing = await getOrderBySessionId(sid);
      } catch (err) {
        clean = false;
        result.failed.push({ sessionId: sid, reason: 'order store unreadable' });
        console.error(`[reconcile-orders] ${sid} could not be checked against the order store:`, err);
        continue;
      }

      if (existing) {
        result.alreadyPresent += 1;
        // Two kinds of already-present order still need the paid path:
        //  - `unpaid` (or `failed`) in the store but settled in Stripe — the
        //    async-payment gap, which `reconcilePayments` also repairs;
        //  - a recovery whose effects were skipped or failed, now being retried.
        // An admin's `cancelled` order is deliberately not one of them.
        const needsSettling = existing.status === 'unpaid' || existing.status === 'failed';
        const needsEffects = applyEffects && existing.effectsSkipped != null;
        if (!needsSettling && !needsEffects) continue;
        if (dryRun) {
          if (needsSettling) result.skipped.push({ sessionId: sid, reason: 'unpaid_would_settle' });
          continue;
        }

        // Effects stay on even when the caller did not ask for them: a paid
        // order the shop believed unpaid is a live payment, not history.
        const { failures } = await processPaidSession(stripe, session, {
          trigger: 'reconcile',
          effects: true,
        });
        // A failed effect list stays on the order so a later run retries it;
        // all effects done (or already recorded) clears the marker.
        await updateOrder(sid, { effectsSkipped: failures.length > 0 ? failures.join(', ') : null });
        if (failures.length > 0) {
          result.failed.push({ sessionId: sid, reason: failures.join(', ') });
          clean = false;
        }
        result.recovered.push(sid);
        continue;
      }

      if (dryRun) {
        if (result.missing.length < MAX_LISTED) {
          result.missing.push({
            sessionId: sid,
            created: isoSeconds(session.created) ?? '',
            amountTotal: session.amount_total ?? 0,
            currency: (session.currency ?? '').toUpperCase(),
            customerEmail: maskEmail(session.customer_details?.email ?? session.customer_email),
          });
        }
        continue;
      }

      const { failures } = await processPaidSession(stripe, session, { trigger: 'reconcile', effects: applyEffects });
      if (failures.length > 0) {
        // The order is written (that is the part that would otherwise be lost);
        // the effects that failed are retried by the next run because only the
        // successful ones were recorded.
        result.failed.push({ sessionId: sid, reason: failures.join(', ') });
        clean = false;
      }
      const recoveredAt = new Date().toISOString();
      await updateOrder(sid, {
        recovered: true,
        recoveredAt,
        // `historical` is the honest label for "written without the emails and
        // analytics", and it is what lets a later applyEffects run finish them.
        // A failed effect list is kept for the same reason.
        effectsSkipped: applyEffects ? (failures.length > 0 ? failures.join(', ') : null) : 'historical',
      });
      result.recovered.push(sid);
    } catch (err) {
      // No Stripe/Redis error text in the response: it can quote customer data.
      clean = false;
      result.failed.push({ sessionId: sid, reason: 'processing failed' });
      console.error(`[reconcile-orders] ${sid} failed:`, err instanceof Error ? err.message : err);
    }
  }

  // Advancing the watermark is what makes the next run cheap, so it is only
  // done when this one really covered the window: nothing failed, nothing was
  // cut off, and this was not a dry run. A truncated run that advanced anyway
  // would skip the sessions it never looked at for good.
  if (!dryRun && !opts.sessionId && clean && !result.truncated && newestCreated > 0) {
    const current = await readWatermark();
    const currentMs = parseTime(current ?? undefined) ?? NaN;
    if (!Number.isFinite(currentMs) || newestCreated * 1000 > currentMs) {
      const newestIso = isoSeconds(newestCreated);
      if (newestIso) await writeWatermark(newestIso);
    }
  }

  if (result.failed.length > 0) {
    await reportCronProblem('reconcile-orders', `${result.failed.length} session(s) could not be reconciled`, {
      window: result.window,
      failed: result.failed.slice(0, MAX_LISTED),
    });
  }
  console.log(
    `[reconcile-orders] ${result.window.since}..${result.window.until} scanned=${result.scanned} settled=${result.settled} recovered=${result.recovered.length} already=${result.alreadyPresent} failed=${result.failed.length}${result.truncated ? ' (truncated)' : ''}`,
  );

  return result;
}

/**
 * Reconcile without ever letting a payment problem break the cron that called
 * it (abandoned carts, review requests). Problems are reported, not thrown.
 *
 * Both passes run: the local one repairs orders Stripe settled after they were
 * stored, then the Stripe-side scan writes orders the webhook never delivered
 * at all. Effects are on for the scan because this is the daily safety net —
 * a missed webhook must be repaired, including telling the shop.
 */
export async function reconcileQuietly(): Promise<ReconcileResult | null> {
  let result: ReconcileResult | null = null;
  try {
    result = await reconcilePayments();
  } catch (err) {
    await reportCronProblem('payment-reconcile', 'Reconciliation run failed', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
  try {
    // `dryRun: false` is the whole point of the cron: it must repair, not
    // report. The route's default stays the safe one for a human.
    await reconcileOrders({ dryRun: false, applyEffects: true, limit: 200 });
  } catch (err) {
    await reportCronProblem('reconcile-orders', 'Stripe history scan failed', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return result;
}
