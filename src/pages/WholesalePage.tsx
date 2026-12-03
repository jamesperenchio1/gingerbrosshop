import { useEffect, useRef, useState } from 'react';
import { Store, Truck, BadgeCheck, Mail, CheckCircle, Package, TrendingDown, Clock, Minus, Plus, Check } from 'lucide-react';
import SEO from '@/components/SEO';
import PageNav, { type PageNavItem } from '@/components/PageNav';
import AddressAutocomplete from '@/components/AddressAutocomplete';
import { trackPixelEvent } from '@/lib/metaPixel';
import { identifyUser } from '@/lib/posthog';
import { useI18n } from '@/context/I18nContext';

const INPUT =
  'w-full bg-cream border border-soft-peach rounded-xl px-4 py-3 font-body text-deep-brown placeholder:text-earth/80 focus:outline-none focus:ring-2 focus:ring-amber/40';

const BUSINESS_TYPES = ['Café', 'Restaurant', 'Bar', 'Hotel / Resort', 'Shop / Grocery', 'Gym / Wellness', 'Event / Catering', 'Other'];
const VOLUMES = ['Just trying it', '1–5 cases / month', '5–20 cases / month', '20+ cases / month', '50+ cases / month'];
/** Highlighted in the form. Deliberately the top tier so bigger accounts self-select. */
const RECOMMENDED_VOLUME = '50+ cases / month';

/** Samples are capped at 3 bottles in total, split however they like. */
const MAX_SAMPLE_TOTAL = 3;
/** Flat shipping fee for a sample pack, in baht. Samples themselves are free. */
const SAMPLE_SHIPPING_BAHT = 50;
const BOTTLES_PER_CASE = 24;

type Drink = 'Ginger Fizz' | 'Ginger Tea · Thai Spice';
const DRINKS: { name: Drink; note: string }[] = [
  { name: 'Ginger Fizz', note: 'Sparkling · fresh ginger + real lime' },
  { name: 'Ginger Tea · Thai Spice', note: 'Still · ginger, lemongrass + spices' },
];

function Chip({
  active, onClick, children, badge,
}: { active: boolean; onClick: () => void; children: React.ReactNode; badge?: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`relative px-3.5 py-2 rounded-full text-[13px] font-body transition-all border ${
        active ? 'bg-amber text-deep-brown border-amber font-medium' : 'bg-cream/10 text-cream/85 border-cream/30 hover:bg-cream/20'
      } ${
        badge && !active
          ? 'border-amber/70 text-cream shadow-[0_0_20px_-6px_rgba(242,182,50,0.9)]'
          : ''
      }`}
    >
      {children}
      {badge && (
        <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-amber px-2 py-[2px] font-body text-[9px] font-bold uppercase tracking-[0.08em] text-deep-brown">
          {badge}
        </span>
      )}
    </button>
  );
}

function InfoHint({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex align-middle">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className="ml-1.5 inline-flex h-[18px] w-[18px] items-center justify-center rounded-full border border-cream/40 font-body text-[11px] font-bold leading-none text-cream/75 transition-colors hover:border-amber hover:text-amber focus:outline-none focus:ring-2 focus:ring-amber/50"
      >
        i
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute left-1/2 top-full z-20 mt-2 w-60 -translate-x-1/2 rounded-xl bg-cream px-3 py-2 font-body text-[12px] leading-snug text-deep-brown shadow-xl shadow-black/20"
        >
          {children}
        </span>
      )}
    </span>
  );
}

function TickCard({
  checked, onChange, title, desc,
}: { checked: boolean; onChange: (v: boolean) => void; title: string; desc: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`flex items-start gap-3 text-left rounded-2xl border-2 px-4 py-3.5 transition-colors ${
        checked ? 'border-amber bg-amber/15' : 'border-cream/25 bg-cream/5 hover:border-cream/50'
      }`}
    >
      <span
        className={`mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-md border-2 ${
          checked ? 'bg-amber border-amber text-deep-brown' : 'border-cream/50'
        }`}
      >
        {checked && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
      </span>
      <span>
        <span className="block font-body text-[15px] font-semibold text-cream">{title}</span>
        <span className="block font-body text-[13px] text-cream/70">{desc}</span>
      </span>
    </button>
  );
}

function Stepper({
  label, value, onChange, canIncrease,
}: { label: string; value: number; onChange: (n: number) => void; canIncrease: boolean }) {
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        aria-label={`Fewer ${label}`}
        onClick={() => onChange(Math.max(0, value - 1))}
        className="flex h-11 w-11 touch-manipulation items-center justify-center rounded-full bg-cream/15 text-cream hover:bg-cream/25 disabled:opacity-40"
        disabled={value <= 0}
      >
        <Minus className="h-4 w-4" />
      </button>
      <span className="w-8 text-center font-body text-[17px] font-semibold text-cream" aria-live="polite">{value}</span>
      <button
        type="button"
        aria-label={`More ${label}`}
        onClick={() => onChange(Math.min(MAX_SAMPLE_TOTAL, value + 1))}
        className="flex h-11 w-11 touch-manipulation items-center justify-center rounded-full bg-amber text-deep-brown hover:bg-warm-gold disabled:opacity-40"
        disabled={!canIncrease}
      >
        <Plus className="h-4 w-4" />
      </button>
    </div>
  );
}

function StepTitle({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <h3 className="mb-3 flex items-center gap-2.5 font-body text-[15px] font-semibold text-cream">
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber text-[12px] font-bold text-deep-brown">{n}</span>
      {children}
    </h3>
  );
}

/** Shared shell for "we have your request" / "payment received". */
function ResultPanel({
  panelRef, tone, title, children, onReset,
}: {
  panelRef: React.RefObject<HTMLDivElement | null>;
  tone: 'paid' | 'unpaid' | 'sent';
  title: string;
  children: React.ReactNode;
  onReset: () => void;
}) {
  const { t } = useI18n();
  const paid = tone === 'paid';
  return (
    <div ref={panelRef} className="scroll-mt-28">
      <div className="flex items-start gap-3.5">
        <span
          className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full ${
            paid ? 'bg-green-ink/20 text-green-ink' : 'bg-amber/15 text-amber'
          }`}
        >
          {paid || tone === 'sent' ? <CheckCircle className="h-6 w-6" /> : <Clock className="h-6 w-6" />}
        </span>
        <div className="min-w-0">
          <h3 className="font-display text-[1.15rem] font-semibold leading-snug text-cream">{title}</h3>
          <div className="mt-2 space-y-3 font-body text-[14px] leading-relaxed text-cream/80">{children}</div>
        </div>
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-cream/15 pt-4">
        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center gap-1.5 font-body text-[13px] text-cream/70 underline decoration-cream/30 underline-offset-4 hover:text-cream"
        >
          {t('Send another request')}
        </button>
        <a
          href="mailto:order@gingerbrosshop.com"
          className="inline-flex items-center gap-1.5 font-body text-[13px] text-cream/70 underline decoration-cream/30 underline-offset-4 hover:text-cream"
        >
          order@gingerbrosshop.com
        </a>
      </div>
    </div>
  );
}

function WholesaleForm() {
  const { t, locale } = useI18n();
  const L = (...args: string[]) => t(args[0]);
  const [businessName, setBusinessName] = useState('');
  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [businessType, setBusinessType] = useState('');
  const [businessTypeOther, setBusinessTypeOther] = useState('');

  const [wantsQuote, setWantsQuote] = useState(true);
  const [wantsSamples, setWantsSamples] = useState(false);

  // Quote details
  const [drinks, setDrinks] = useState<Drink[]>([]);
  const [volume, setVolume] = useState('');

  // Sample details
  const [sampleFizz, setSampleFizz] = useState(0);
  const [sampleTea, setSampleTea] = useState(0);
  const [address, setAddress] = useState('');
  const [addressDetails, setAddressDetails] = useState('');

  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  // Where Stripe sent them back to. Read in an effect, never during render, so
  // the prerendered HTML still matches the first client render.
  const [payment, setPayment] = useState<'paid' | 'unpaid' | null>(null);
  const [orderRef, setOrderRef] = useState('');
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('paid') === '1') setPayment('paid');
    else if (params.get('unpaid') === '1') setPayment('unpaid');
    const ref = params.get('ref');
    if (ref) setOrderRef(ref);
  }, []);

  // Coming back from Stripe drops the browser at the top of the page, which
  // looks like nothing happened. Pull the receipt into view instead.
  useEffect(() => {
    if (!payment && !sent) return;
    const timer = window.setTimeout(() => {
      resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [payment, sent]);

  const toggleDrink = (d: Drink) => setDrinks((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]));
  const sampleTotal = sampleFizz + sampleTea;

  // Errors are shown at the bottom next to the submit button, so pull the
  // offending field into view instead of leaving the user staring at a
  // paragraph they cannot associate with anything on screen.
  const focusField = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.focus({ preventScroll: true });
  };

  const reset = () => {
    window.location.assign(window.location.pathname);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!wantsQuote && !wantsSamples) {
      setError(L('Tick at least one: a price quote or free samples.', 'เลือกอย่างน้อยหนึ่งอย่าง: ใบเสนอราคา หรือตัวอย่างฟรี'));
      focusField('wholesale-options');
      return;
    }
    if (wantsSamples && sampleTotal === 0) {
      setError(L('Choose how many sample bottles you would like.', 'เลือกจำนวนขวดตัวอย่างที่ต้องการ'));
      focusField('wholesale-samples');
      return;
    }
    if (wantsSamples && !address.trim()) {
      setError(L('Add an address so we know where to send your samples.', 'กรอกที่อยู่เพื่อให้เราส่งตัวอย่างได้'));
      focusField('wholesale-address');
      return;
    }

    const typeLabel = businessType === 'Other'
      ? (businessTypeOther.trim() ? `Other — ${businessTypeOther.trim()}` : 'Other')
      : businessType;

    // Google fills the street, city and postcode. The floor, unit and gate
    // directions are what actually gets a courier to the door, so they ride
    // along with the address everywhere it is stored or emailed.
    const fullAddress = [address.trim(), addressDetails.trim()].filter(Boolean).join(' · ');

    const lines: string[] = [];
    lines.push(`Request: ${[wantsQuote && 'Price quote', wantsSamples && 'Free samples'].filter(Boolean).join(' + ')}`);
    if (typeLabel) lines.push(`Business type: ${typeLabel}`);
    if (wantsQuote) {
      lines.push('', '— QUOTE —');
      lines.push(`Drinks: ${drinks.join(', ') || 'Not specified'}`);
      lines.push(`Volume: ${volume || 'Not specified'}`);
    }
    if (wantsSamples) {
      lines.push('', '— SAMPLES —');
      lines.push(`Ginger Fizz: ${sampleFizz} bottle${sampleFizz === 1 ? '' : 's'}`);
      lines.push(`Ginger Tea · Thai Spice: ${sampleTea} bottle${sampleTea === 1 ? '' : 's'}`);
      lines.push(`Total: ${sampleTotal} bottles`);
      lines.push(`Shipping: flat ฿${SAMPLE_SHIPPING_BAHT}, paid by the requester through Stripe before dispatch`);
      lines.push(`Send to: ${fullAddress}`);
    }
    if (message.trim()) lines.push('', 'Notes:', message.trim());

    setLoading(true);
    try {
      const res = await fetch('/api/wholesale', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessName, contactName, email, phone,
          wantsQuote, wantsSamples,
          message: lines.join('\n'),
          // Used to build the sample-delivery payment link, and to send them
          // back to the page in the language they were reading.
          sampleAddress: fullAddress,
          sampleFizz,
          sampleTea,
          locale,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? t('Something went wrong. Please try again.'));
      trackPixelEvent('Lead', { content_name: wantsSamples ? 'wholesale_samples' : 'wholesale_quote' });
      identifyUser(email.trim().toLowerCase(), { email: email.trim().toLowerCase(), business_name: businessName });
      // Samples are free, delivery is not: collect the flat fee now, while they
      // are still on the page, instead of chasing it over email.
      if (typeof data.checkoutUrl === 'string' && data.checkoutUrl) {
        setRedirecting(true);
        window.location.assign(data.checkoutUrl);
        return;
      }
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Failed to send inquiry.'));
      setRedirecting(false);
    } finally {
      setLoading(false);
    }
  };

  // Back from Stripe. The enquiry is already with the shop, so show the
  // outcome instead of an empty form the visitor might submit twice.
  if (payment) {
    const paid = payment === 'paid';
    return (
      <ResultPanel
        panelRef={resultRef}
        tone={payment}
        title={paid ? t('Payment received — you are all set.') : t('Your request is in — the delivery fee is not paid yet.')}
        onReset={reset}
      >
        {paid ? (
          <>
            <p>
              {t('We have your flat ฿{fee} sample delivery. We pack the bottles and hand them to the courier — you will get a dispatch email with tracking.', { fee: SAMPLE_SHIPPING_BAHT })}
            </p>
            <p>
              {t('Your trade price sheet follows by email within one business day.')}
            </p>
          </>
        ) : (
          <>
            <p>
              {t('Nothing is lost — your inquiry reached us. The samples only ship once the flat ฿{fee} delivery is paid, and the payment link is in the confirmation email we just sent you.', { fee: SAMPLE_SHIPPING_BAHT })}
            </p>
            <p>
              {t('If the link has expired, reply to that email or write to us below and we will send a fresh one.')}
            </p>
          </>
        )}
        {orderRef && (
          <div className="mt-1 inline-flex items-center gap-2 rounded-xl border border-cream/20 bg-cream/[0.06] px-3.5 py-2">
            <span className="font-body text-[11px] uppercase tracking-[0.12em] text-cream/50">{t('Reference')}</span>
            <span className="font-mono text-[13px] font-semibold tracking-wide text-cream">#{orderRef}</span>
          </div>
        )}
      </ResultPanel>
    );
  }

  if (sent) {
    return (
      <ResultPanel
        panelRef={resultRef}
        tone="sent"
        title={`${t('Thanks, {name}!', { name: contactName.split(' ')[0] })} ${t('We have your request.')}`}
        onReset={reset}
      >
        <p>
          {t('We will reply to')} <strong className="text-cream">{businessName}</strong>{' '}
          {t('within 24 hours with trade pricing')}
          {wantsSamples ? ` ${t('and the ฿{fee} sample delivery link.', { fee: SAMPLE_SHIPPING_BAHT })}` : '.'}
        </p>
      </ResultPanel>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-8">
      <div>
        <h2 className="font-display font-semibold text-[1.35rem] mb-3">{t('Request a Quote')}</h2>
        <p className="font-body text-[15px] text-cream/80 leading-relaxed">
          {t('Tell us about your business and the volume you need. We will respond with custom trade pricing within 24 hours.')}
        </p>
      </div>
      {/* 1 — who */}
      <section>
        <StepTitle n={1}>{t('Who are you?')}</StepTitle>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="wholesale-business-name" className="sr-only">{t('Business name')}</label>
            <input id="wholesale-business-name" required autoComplete="organization" value={businessName}
              onChange={(e) => setBusinessName(e.target.value)} placeholder={t('Business name *')} className={INPUT} />
          </div>
          <div>
            <label htmlFor="wholesale-contact-name" className="sr-only">{t('Your name')}</label>
            <input id="wholesale-contact-name" required autoComplete="name" value={contactName}
              onChange={(e) => setContactName(e.target.value)} placeholder={t('Your name *')} className={INPUT} />
          </div>
          <div>
            <label htmlFor="wholesale-email" className="sr-only">{t('Email')}</label>
            <input id="wholesale-email" required type="email" autoComplete="email" value={email}
              onChange={(e) => setEmail(e.target.value)} placeholder={t('Email *')} className={INPUT} />
          </div>
          <div>
            <label htmlFor="wholesale-phone" className="sr-only">{t('Phone or LINE')}</label>
            <input id="wholesale-phone" autoComplete="tel" value={phone}
              onChange={(e) => setPhone(e.target.value)} placeholder={t('Phone or LINE (optional)')} className={INPUT} />
          </div>
        </div>
        <p className="mt-4 mb-2 font-body text-[13px] text-cream/70">{t('What kind of place is it? (optional)')}</p>
        <div className="flex flex-wrap gap-2">
          {BUSINESS_TYPES.map((b) => (
            <Chip key={b} active={businessType === b} onClick={() => setBusinessType(businessType === b ? '' : b)}>{t(b)}</Chip>
          ))}
        </div>
        {businessType === 'Other' && (
          <div className="mt-3">
            <label htmlFor="wholesale-business-type-other" className="sr-only">{t('What kind of place?')}</label>
            <input
              id="wholesale-business-type-other"
              value={businessTypeOther}
              onChange={(e) => setBusinessTypeOther(e.target.value)}
              placeholder={t('Tell us what kind of place — bakery, cinema, festival…')}
              className={INPUT}
            />
          </div>
        )}
      </section>

      {/* 2 — what */}
      <section id="wholesale-options" tabIndex={-1} className="scroll-mt-28 outline-none">
        <StepTitle n={2}>{t('What do you need?')}</StepTitle>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <TickCard checked={wantsQuote} onChange={setWantsQuote} title={t('A price quote')} desc={t('Trade prices for your venue.')} />
          <TickCard checked={wantsSamples} onChange={setWantsSamples} title={t('Taste it first (free samples)')} desc={t('Try the drinks with your team. Up to {max} bottles in total, for a flat ฿{fee} shipping fee.', { max: MAX_SAMPLE_TOTAL, fee: SAMPLE_SHIPPING_BAHT })} />
        </div>
      </section>

      {/* 3 — quote */}
      {wantsQuote && (
        <section className="rounded-2xl border border-cream/20 bg-cream/5 p-4 sm:p-5">
          <StepTitle n={3}>{t('Tell us about your quote')}</StepTitle>
          <p className="mb-2 font-body text-[13px] text-cream/70">{t('Which drinks? Tap all that apply.')}</p>
          <div className="flex flex-wrap gap-2">
            {DRINKS.map((d) => (
              <Chip key={d.name} active={drinks.includes(d.name)} onClick={() => toggleDrink(d.name)}>{d.name}</Chip>
            ))}
          </div>
          <p className="mt-5 mb-2 flex flex-wrap items-center font-body text-[13px] text-cream/70">
            {t('Roughly how much per month?')}
            <InfoHint label={t('What counts as a case?')}>
              {t('A case is {n} × 330 ml bottles. Order in whole cases — the price per case drops as the monthly volume goes up.', { n: BOTTLES_PER_CASE })}
            </InfoHint>
          </p>
          <div className="flex flex-wrap gap-2 pt-2">
            {VOLUMES.map((v) => (
              <Chip
                key={v}
                active={volume === v}
                onClick={() => setVolume(volume === v ? '' : v)}
                badge={v === RECOMMENDED_VOLUME ? t('Recommended') : undefined}
              >
                {t(v)}
              </Chip>
            ))}
          </div>
          <p className="mt-4 font-body text-[12px] text-cream/55">
            {t('One case = {n} × 330 ml bottles.', { n: BOTTLES_PER_CASE })}
          </p>
        </section>
      )}

      {/* 4 — samples (kept last so ticking it never shifts the fields above) */}
      {wantsSamples && (
        <section id="wholesale-samples" tabIndex={-1} className="scroll-mt-28 rounded-2xl border border-cream/20 bg-cream/5 p-4 outline-none sm:p-5">
          <StepTitle n={wantsQuote ? 4 : 3}>{t('How many sample bottles?')}</StepTitle>
          <ul className="divide-y divide-cream/15">
            {[
              { name: 'Ginger Fizz', note: DRINKS[0].note, value: sampleFizz, set: setSampleFizz },
              { name: 'Ginger Tea · Thai Spice', note: DRINKS[1].note, value: sampleTea, set: setSampleTea },
            ].map((d) => (
              <li key={d.name} className="flex items-center justify-between gap-4 py-3 first:pt-0">
                <div>
                  <p className="font-body text-[15px] font-medium text-cream">{d.name}</p>
                  <p className="font-body text-[12px] text-cream/65">{t(d.note)}</p>
                </div>
                <Stepper
                  label={d.name}
                  value={d.value}
                  onChange={d.set}
                  canIncrease={sampleTotal < MAX_SAMPLE_TOTAL}
                />
              </li>
            ))}
          </ul>
          <p className="mt-2 font-body text-[13px] text-cream/75">
            {sampleTotal === 0
              ? t('Pick at least one bottle.')
              : t('{n} of {max} bottles chosen. Samples are free; shipping is a flat ฿{fee}.', { n: sampleTotal, max: MAX_SAMPLE_TOTAL, fee: SAMPLE_SHIPPING_BAHT })}
          </p>
          <label htmlFor="wholesale-address" className="mt-4 mb-1.5 block font-body text-[13px] text-cream/70">{t('Where should we send them? *')}</label>
          <AddressAutocomplete
            id="wholesale-address"
            value={address}
            onChange={setAddress}
            language={locale}
            placeholder={t('Start typing your venue or street…')}
            describedBy="wholesale-address-hint"
            className={INPUT}
          />
          <p id="wholesale-address-hint" className="mt-1.5 font-body text-[12px] text-cream/55">
            {t('Search the building or street, pick a suggestion, then edit it freely.')}
          </p>
          <label htmlFor="wholesale-address-details" className="mt-3 mb-1.5 block font-body text-[13px] text-cream/70">
            {t('Floor, room or gate (optional)')}
          </label>
          <input
            id="wholesale-address-details"
            type="text"
            maxLength={160}
            value={addressDetails}
            onChange={(event) => setAddressDetails(event.target.value)}
            placeholder={t('e.g. 12th floor, room 1204, loading dock at the rear')}
            className={INPUT}
            aria-describedby="wholesale-address-details-hint"
          />
          <p id="wholesale-address-details-hint" className="mt-1.5 font-body text-[12px] text-cream/55">
            {t('Anything the courier needs past the street address: floor, unit, gate code, who to ask for.')}
          </p>
        </section>
      )}

      {/* last — anything else */}
      <section>
        <label htmlFor="wholesale-message" className="mb-2 block font-body text-[13px] text-cream/70">{t('Anything else we should know? (optional)')}</label>
        <textarea id="wholesale-message" value={message} onChange={(e) => setMessage(e.target.value)}
          placeholder={t('Your venue, timing, questions…')} rows={3} className={`${INPUT} resize-none`} />
      </section>

      {error && <p role="alert" className="font-body text-[14px] text-amber">{error}</p>}
      <button
        type="submit"
        disabled={loading || redirecting}
        className="w-full inline-flex items-center justify-center gap-2 bg-amber text-deep-brown font-body font-medium text-sm uppercase tracking-[0.08em] px-8 py-3.5 rounded-full hover:bg-warm-gold active:scale-[0.98] transition-all duration-200 disabled:opacity-70"
      >
        {loading || redirecting ? (
          <span className="w-5 h-5 border-2 border-deep-brown/30 border-t-deep-brown rounded-full animate-spin" />
        ) : (
          <Mail className="w-5 h-5" />
        )}
        {redirecting
          ? t('Taking you to secure payment…')
          : loading
            ? t('Sending…')
            : wantsQuote && wantsSamples
              ? t('Send quote + samples request')
              : wantsSamples
                ? t('Request free samples')
                : t('Request my quote')}
      </button>
      {(loading || redirecting) && (
        <p className="text-center font-body text-[12px] text-cream/55">
          {t('Payment is handled by Stripe. Card and PromptPay accepted.')}
        </p>
      )}
    </form>
  );
}

export default function WholesalePage() {
  const { t } = useI18n();

  const navItems: PageNavItem[] = [
    { id: 'programme', label: t('Signature Serve') },
    { id: 'why', label: t('Why GingerBros') },
    { id: 'pricing', label: t('Pricing tiers') },
    { id: 'drinks', label: t('The drinks') },
    { id: 'quote', label: t('Request a quote') },
  ];

  const benefits = [
    {
      icon: <Store className="w-8 h-8 text-amber" />,
      title: t('Real Trade Pricing'),
      description: t('Competitive wholesale margins for cafes, restaurants, bars, hotels, gyms, and retailers. The more you commit, the better your rate.'),
    },
    {
      icon: <Truck className="w-8 h-8 text-amber" />,
      title: t('Reliable Delivery'),
      description: t('Scheduled wholesale deliveries across Thailand by standard courier, with tracking on every order.'),
    },
    {
      icon: <BadgeCheck className="w-8 h-8 text-amber" />,
      title: t('Consistent Quality'),
      description: t('Fresh Thai ginger in every bottle. Ginger Fizz with real lime, Ginger Tea slow-simmered with lemongrass and spices.'),
    },
    {
      icon: <TrendingDown className="w-8 h-8 text-amber" />,
      title: t('Volume Discounts'),
      description: t('Tiered pricing starting at just 1 case. Save more as your volume grows, no long-term contract required.'),
    },
    {
      icon: <Package className="w-8 h-8 text-amber" />,
      title: t('Flexible Packaging'),
      description: t('Ginger Fizz and Ginger Tea by the case. Mix and match to suit your menu.'),
    },
    {
      icon: <Clock className="w-8 h-8 text-amber" />,
      title: t('Fresh Rotation'),
      description: t('Every bottle is dated, and we plan deliveries with you so your fridge is always stocked with fresh bottles.'),
    },
  ];

  const tiers = [
    {
      name: t('Starter'),
      min: t('1 case'),
      discount: t('Trade rate'),
      description: t('Perfect for small cafes and trial placements.'),
    },
    {
      name: t('Regular'),
      min: t('5+ cases'),
      discount: t('Volume pricing'),
      description: t('Best for established venues with steady demand.'),
    },
    {
      name: t('Partner'),
      min: t('20+ cases'),
      discount: t('Partner rates'),
      description: t('For chains, hotels, and high-volume accounts.'),
    },
  ];

  const products = [
    {
      product: 'Ginger Fizz',
      what: t('Sparkling ginger drink. Fresh Thai ginger, real lime, low sugar. Best served ice cold, or in cocktails and mocktails.'),
    },
    {
      product: 'Ginger Tea · Thai Spice',
      what: t('Still, not fizzy. Real ginger slowly simmered with lemongrass, lime and spices. Serve iced or warm.'),
    },
  ];

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: t('GingerBros for Business'),
    description: t('Wholesale pricing and the Signature Serve programme for cafés, restaurants, bars and hotels in Thailand.'),
    url: 'https://gingerbrosshop.com/business',
    mainEntity: {
      '@type': 'Organization',
      name: 'GingerBros',
      url: 'https://gingerbrosshop.com',
    },
  };

  return (
    <div className="min-h-screen bg-warm-white">
      <SEO
        route="/business"
        jsonLd={jsonLd}
      />

      <div className="pt-28 pb-20">
        <div className="max-w-[1180px] mx-auto px-6">
          <div className="text-center mb-12 max-w-[820px] mx-auto">
            <span className="font-body font-medium text-[13px] uppercase tracking-[0.08em] text-rust mb-3 block">
              {t('FOR CAFÉS, BARS, RESTAURANTS & HOTELS')}
            </span>
            <h1 className="font-poster text-deep-brown text-[clamp(2.6rem,7vw,5rem)] mb-4">
              {t('Put GingerBros on your menu.')}
            </h1>
            <p className="font-body text-earth text-lg max-w-[600px] mx-auto leading-relaxed">
              {t("Modern ginger drinks your guests haven't seen before. Great margins, reliable supply, and a drink people ask about by name.")}
            </p>
            <a
              href="#quote"
              className="mt-6 inline-block rounded-full bg-charcoal px-8 py-4 font-body text-[13px] font-bold uppercase tracking-[0.1em] text-cream hover:bg-deep-brown"
            >
              {t('Request a quote →')}
            </a>
          </div>

          <div className="lg:grid lg:grid-cols-[190px_minmax(0,1fr)] lg:gap-12 xl:gap-16 lg:items-start">
            {/* Jump links: sticky rail on desktop, chip row on mobile. */}
            <div className="mb-8 lg:mb-0 lg:sticky lg:top-28 lg:self-start">
              <PageNav
                items={navItems}
                label={t('On this page')}
                heading={t('On this page')}
              />
            </div>

            <div className="min-w-0 max-w-[900px]">
              {/* Signature Serve programme */}
              <section id="programme" className="scroll-mt-28">
                <div className="bg-charcoal text-cream rounded-[28px] p-8 md:p-10 mb-12">
                  <span className="font-body text-[12px] font-bold uppercase tracking-[0.16em] text-ginger">{t('The Signature Serve programme')}</span>
                  <h2 className="font-poster text-[clamp(2rem,5vw,3.2rem)] mt-3 mb-6">{t('Everything you need to sell it.')}</h2>
                  <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {[
                      [t('Free samples'), t('Taste Fizz and Tea with your team before you commit. Up to 3 bottles in total. Samples are free; shipping is a flat ฿50.')],
                      [t('Recipe card'), t('Three signature serves your staff can make in seconds.')],
                      [t('Menu copy'), t('Ready-to-use descriptions in Thai and English.')],
                      [t('Tabletop display'), t('A small branded stand so guests notice it.')],
                      [t('Wholesale pricing'), t('Trade rates that get better as you grow.')],
                      [t('Social collabs'), t('We feature our partner venues on our channels.')],
                    ].map(([title, desc]) => (
                      <li key={title} className="rounded-2xl bg-cream/[0.06] p-5">
                        <h3 className="font-display text-[1.1rem] font-bold text-ginger">{title}</h3>
                        <p className="mt-1 font-body text-[14px] text-cream/85">{desc}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>

              {/* Benefits Grid */}
              <section id="why" className="scroll-mt-28">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 mb-12">
                  {benefits.map((benefit) => (
                    <div key={benefit.title} className="bg-cream rounded-xxl p-6">
                      <div className="mb-4">{benefit.icon}</div>
                      <h3 className="font-display font-semibold text-deep-brown text-[1.1rem] mb-2">
                        {benefit.title}
                      </h3>
                      <p className="font-body text-[14px] text-earth leading-relaxed">
                        {benefit.description}
                      </p>
                    </div>
                  ))}
                </div>
              </section>

              {/* Volume Tiers */}
              <section id="pricing" className="scroll-mt-28">
                <div className="bg-cream rounded-xxl p-8 md:p-10 mb-12">
                  <h2 className="font-display font-semibold text-deep-brown text-[1.35rem] mb-6">
                    {t('Volume Pricing Tiers')}
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {tiers.map((tier) => (
                      <div key={tier.name} className="bg-warm-white rounded-2xl p-5 text-center border-2 border-soft-peach/40 hover:border-amber transition-colors">
                        <p className="font-display font-bold text-deep-brown text-lg">{tier.name}</p>
                        <p className="font-body text-rust font-semibold text-[14px] mt-1">{tier.min}</p>
                        <p className="font-body text-green-ink font-semibold text-[13px] mt-0.5">{tier.discount}</p>
                        <p className="font-body text-earth text-[13px] mt-3 leading-relaxed">{tier.description}</p>
                      </div>
                    ))}
                  </div>
                  <p className="font-body text-[13px] text-earth/80 mt-6 text-center">
                    {t('Exact trade pricing is customised based on your volume, frequency, and location. Request a quote below.')}
                  </p>
                </div>
              </section>

              {/* Products */}
              <section id="drinks" className="scroll-mt-28">
                <div className="bg-cream rounded-xxl p-8 md:p-10 mb-12">
                  <h2 className="font-display font-semibold text-deep-brown text-[1.35rem] mb-2">
                    {t('Wholesale Products')}
                  </h2>
                  <p className="font-body text-[14px] text-earth mb-6">
                    {t('Two drinks. Both come in a 330ml bottle, {n} bottles to a case. Mix and match.', { n: BOTTLES_PER_CASE })}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {products.map((row) => (
                      <div key={row.product} className="bg-warm-white rounded-2xl p-5 border-2 border-soft-peach/40">
                        <p className="font-display font-bold text-deep-brown text-lg">{row.product}</p>
                        <p className="font-body text-rust font-semibold text-[13px] mt-1">{t('330ml bottle · 24 per case')}</p>
                        <p className="font-body text-earth text-[14px] mt-3 leading-relaxed">{row.what}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              {/* How to Order */}
              <section id="quote" className="scroll-mt-28">
                <div className="bg-deep-brown rounded-xxl p-8 md:p-10 text-cream">
                  <WholesaleForm />
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
