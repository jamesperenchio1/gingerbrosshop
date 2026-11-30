import { useCallback, useEffect, useState } from 'react';
import { Beaker, CheckCircle2, Clock, Copy, ExternalLink, RefreshCw, Send, XCircle } from 'lucide-react';
import { adminApi, baht, type SampleListResponse, type SampleRow, type SampleStatus } from './api';
import ConfirmActionDialog from './ConfirmActionDialog';

/**
 * Wholesale sample requests, joined to the Stripe Checkout session that collects
 * their flat ฿50 delivery. The enquiry is stored when the form is submitted and
 * the payment status is written by the Stripe webhook, so one row answers "who
 * asked, and did they pay?" without opening two systems.
 */

const STATUS_FILTERS: Array<{ value: string; label: string }> = [
  { value: '', label: 'All requests' },
  { value: 'awaiting_payment', label: 'Awaiting payment' },
  { value: 'paid', label: 'Paid' },
  { value: 'expired', label: 'Link expired' },
  { value: 'failed', label: 'Payment failed' },
];

const STATUS_LABELS: Record<SampleStatus, string> = {
  awaiting_payment: 'Awaiting payment',
  paid: 'Paid',
  expired: 'Link expired',
  failed: 'Payment failed',
};

const STATUS_CLASSES: Record<SampleStatus, string> = {
  awaiting_payment: 'bg-amber/20 text-deep-brown',
  paid: 'bg-accent-green/20 text-green-ink',
  expired: 'bg-earth/15 text-earth',
  failed: 'bg-rust/10 text-rust',
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function SamplesTab() {
  const [samples, setSamples] = useState<SampleRow[]>([]);
  const [storeConfigured, setStoreConfigured] = useState(true);
  const [outstanding, setOutstanding] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [busyRef, setBusyRef] = useState<string | null>(null);
  const [resendRef, setResendRef] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await adminApi<SampleListResponse>({
        resource: 'samples',
        action: 'list',
        query: { limit: 100, status: statusFilter || undefined },
      });
      setSamples(data.samples ?? []);
      setStoreConfigured(data.storeConfigured);
      setOutstanding(data.outstanding ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sample requests');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const sync = async (ref: string) => {
    setBusyRef(ref);
    setError('');
    setNotice('');
    try {
      const data = await adminApi<{ sample: SampleRow }>({ method: 'POST', resource: 'samples', action: 'sync', body: { ref } });
      setSamples((prev) => prev.map((row) => (row.ref === ref ? data.sample : row)));
      setNotice(`#${ref} checked against Stripe: ${STATUS_LABELS[data.sample.status]}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the Stripe session');
    } finally {
      setBusyRef(null);
    }
  };

  const resend = async (ref: string) => {
    setError('');
    setNotice('');
    try {
      const data = await adminApi<{ to: string }>({
        method: 'POST',
        resource: 'samples',
        action: 'resend',
        body: { ref, confirm: ref },
      });
      setNotice(`Payment link sent to ${data.to}.`);
      setResendRef(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the payment link');
    }
  };

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setNotice('Payment link copied.');
    } catch {
      setError('Could not copy the link. Open it instead.');
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="bg-cream border border-soft-peach rounded-lg px-3 py-2 font-body text-deep-brown text-sm focus:outline-none focus:ring-2 focus:ring-rust/30"
        >
          {STATUS_FILTERS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={load}
          className="flex items-center gap-2 bg-deep-brown text-cream font-body text-sm px-4 py-2 rounded-lg hover:bg-rust transition-colors"
        >
          <RefreshCw className="w-4 h-4" />
          Refresh
        </button>
        <p className="font-body text-[12px] text-earth/80">
          {outstanding} of {samples.length} shown still owe the flat ฿50 delivery.
        </p>
      </div>

      <p className="font-body text-[12px] text-earth/80 mb-4">
        The bottles are free; the Flat ฿50 delivery is paid through the Stripe Checkout session created with the
        enquiry. &ldquo;Paid&rdquo; is written by the Stripe webhook. If a payment lands while you are looking,
        press Check Stripe on the row.
      </p>

      {!storeConfigured && (
        <p className="mb-4 font-body text-[13px] text-rust">
          Sample tracking needs Redis (UPSTASH_REDIS_REST_URL / _TOKEN). Without it, enquiries still reach the inbox
          and their payment links still work, but nothing shows here.
        </p>
      )}

      {error && <p className="mb-4 font-body text-[13px] text-rust">{error}</p>}
      {notice && <p className="mb-4 font-body text-[13px] text-green-ink">{notice}</p>}

      {loading && samples.length === 0 && (
        <div className="flex justify-center py-16">
          <div className="w-8 h-8 border-2 border-deep-brown/20 border-t-deep-brown rounded-full animate-spin" />
        </div>
      )}

      {!loading && samples.length === 0 && !error && (
        <div className="text-center py-16">
          <Beaker className="w-10 h-10 text-earth/30 mx-auto mb-3" />
          <p className="font-body text-earth">No sample requests{statusFilter ? ' with this status' : ''} yet.</p>
        </div>
      )}

      <div className="bg-cream rounded-2xl overflow-hidden">
        {samples.map((sample) => {
          const paid = sample.status === 'paid';
          const busy = busyRef === sample.ref;
          return (
            <div key={sample.ref} className="px-5 py-4 border-b border-soft-peach/50 last:border-0">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display font-semibold text-deep-brown">#{sample.ref}</span>
                    <span
                      className={`text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full inline-flex items-center gap-1 ${STATUS_CLASSES[sample.status]}`}
                    >
                      {paid ? <CheckCircle2 className="w-3 h-3" /> : sample.status === 'failed' ? <XCircle className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                      {STATUS_LABELS[sample.status]}
                    </span>
                    <span className="text-[11px] text-earth/80">{baht(sample.amountMinor)}</span>
                    {!sample.sessionId && sample.status !== 'paid' && (
                      <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full bg-rust/10 text-rust">
                        No link
                      </span>
                    )}
                  </div>
                  <p className="mt-1 font-body text-sm text-deep-brown truncate">{sample.businessName}</p>
                  <p className="font-body text-[12px] text-earth">
                    {sample.email ?? 'no email'} · {sample.bottles} bottle{sample.bottles === 1 ? '' : 's'}
                    {sample.bottles > 0 ? ` (${sample.fizz} fizz / ${sample.tea} tea)` : ''} ·{' '}
                    {formatDate(paid && sample.paidAt ? sample.paidAt : sample.createdAt)}
                    {paid && sample.paidAt ? ' paid' : ' requested'}
                  </p>
                  <p className="font-body text-[12px] text-earth/90 truncate" title={sample.address}>
                    {sample.address || 'No address captured'}
                  </p>
                  {sample.lastEvent && <p className="font-body text-[11px] text-earth/60 mt-0.5">{sample.lastEvent}</p>}
                </div>

                <div className="flex items-center gap-1.5 flex-shrink-0">
                  {sample.paymentUrl && (
                    <>
                      <a
                        href={sample.paymentUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="p-2 rounded-lg text-earth hover:text-deep-brown hover:bg-warm-white"
                        title="Open the Stripe payment page"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </a>
                      <button
                        type="button"
                        onClick={() => copy(sample.paymentUrl ?? '')}
                        className="p-2 rounded-lg text-earth hover:text-deep-brown hover:bg-warm-white"
                        title="Copy the payment link"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={busy || !sample.sessionId}
                    onClick={() => sync(sample.ref)}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg font-body text-[12px] text-deep-brown border border-soft-peach hover:bg-warm-white disabled:opacity-40"
                    title="Read this session from Stripe"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                    Check Stripe
                  </button>
                  {!paid && sample.email && (
                    <button
                      type="button"
                      onClick={() => setResendRef(sample.ref)}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-lg font-body text-[12px] text-cream bg-deep-brown hover:bg-rust"
                      title="Email the payment link again"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Resend link
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {resendRef && (
        <ConfirmActionDialog
          title={`Resend payment link #${resendRef}?`}
          description="This emails the Stripe Checkout link again to the address on the enquiry. It does not charge anything."
          confirmPhrase={resendRef}
          confirmLabel="Send link"
          onCancel={() => setResendRef(null)}
          onConfirm={({ confirm }) => {
            if (confirm) void resend(resendRef);
          }}
        />
      )}
    </div>
  );
}
