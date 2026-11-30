import { useEffect, useState } from 'react';
import { Store, Truck, BadgeCheck, Mail, CheckCircle, Package, TrendingDown, Clock, Minus, Plus, Check } from 'lucide-react';
import SEO from '@/components/SEO';
import { trackPixelEvent } from '@/lib/metaPixel';
import { identifyUser } from '@/lib/posthog';
import { useI18n } from '@/context/I18nContext';

const INPUT =
  'w-full bg-cream border border-soft-peach rounded-xl px-4 py-3 font-body text-deep-brown placeholder:text-earth/80 focus:outline-none focus:ring-2 focus:ring-amber/40';

const BUSINESS_TYPES = ['Café', 'Restaurant', 'Bar', 'Hotel / Resort', 'Shop / Grocery', 'Gym / Wellness', 'Event / Catering', 'Other'];
const VOLUMES = ['Just trying it', '1–5 cases / month', '5–20 cases / month', '20+ cases / month'];

const MAX_SAMPLES_PER_DRINK = 3;
/** Flat shipping fee for a sample pack, in baht. Samples themselves are free. */
const SAMPLE_SHIPPING_BAHT = 50;

type Drink = 'Ginger Fizz' | 'Ginger Tea · Thai Spice';
const DRINKS: { name: Drink; note: string }[] = [
  { name: 'Ginger Fizz', note: 'Sparkling · fresh ginger + real lime' },
  { name: 'Ginger Tea · Thai Spice', note: 'Still · ginger, lemongrass + spices' },
];

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`px-3.5 py-2 rounded-full text-[13px] font-body transition-colors border ${
        active ? 'bg-amber text-deep-brown border-amber font-medium' : 'bg-cream/10 text-cream/85 border-cream/30 hover:bg-cream/20'
      }`}
    >
      {children}
    </button>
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

function Stepper({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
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
        onClick={() => onChange(Math.min(MAX_SAMPLES_PER_DRINK, value + 1))}
        className="flex h-11 w-11 touch-manipulation items-center justify-center rounded-full bg-amber text-deep-brown hover:bg-warm-gold disabled:opacity-40"
        disabled={value >= MAX_SAMPLES_PER_DRINK}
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

function WholesaleForm() {
  const { t, locale } = useI18n();
  const L = (...args: string[]) => t(args[0]);
  const [businessName, setBusinessName] = useState('');
  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [businessType, setBusinessType] = useState('');

  const [wantsQuote, setWantsQuote] = useState(true);
  const [wantsSamples, setWantsSamples] = useState(false);

  // Quote details
  const [drinks, setDrinks] = useState<Drink[]>([]);
  const [sixPacks, setSixPacks] = useState(false);
  const [volume, setVolume] = useState('');
  const [coldChain, setColdChain] = useState(false);

  // Sample details
  const [sampleFizz, setSampleFizz] = useState(2);
  const [sampleTea, setSampleTea] = useState(2);
  const [address, setAddress] = useState('');

  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  // Where Stripe sent them back to. Read in an effect, never during render, so
  // the prerendered HTML still matches the first client render.
  const [payment, setPayment] = useState<'paid' | 'unpaid' | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('paid') === '1') setPayment('paid');
    else if (params.get('unpaid') === '1') setPayment('unpaid');
  }, []);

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

    const lines: string[] = [];
    lines.push(`Request: ${[wantsQuote && 'Price quote', wantsSamples && 'Free samples'].filter(Boolean).join(' + ')}`);
    if (businessType) lines.push(`Business type: ${businessType}`);
    if (wantsQuote) {
      lines.push('', '— QUOTE —');
      lines.push(`Drinks: ${drinks.join(', ') || 'Not specified'}${sixPacks ? ' (+ interested in retail 6-packs)' : ''}`);
      lines.push(`Volume: ${volume || 'Not specified'}`);
      lines.push(`Delivery: ${coldChain ? 'Cold-chain (insulated, with ice packs)' : 'Standard courier'}`);
    }
    if (wantsSamples) {
      lines.push('', '— SAMPLES —');
      lines.push(`Ginger Fizz: ${sampleFizz} bottle${sampleFizz === 1 ? '' : 's'}`);
      lines.push(`Ginger Tea · Thai Spice: ${sampleTea} bottle${sampleTea === 1 ? '' : 's'}`);
      lines.push(`Total: ${sampleTotal} bottles`);
      lines.push(`Shipping: flat ฿${SAMPLE_SHIPPING_BAHT}, paid by the requester through Stripe before dispatch`);
      lines.push(`Send to: ${address.trim()}`);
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
          sampleAddress: address.trim(),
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
        window.location.assign(data.checkoutUrl);
        return;
      }
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Failed to send inquiry.'));
    } finally {
      setLoading(false);
    }
  };

  // Back from Stripe. The enquiry is already with the shop, so show the
  // outcome instead of an empty form the visitor might submit twice.
  if (payment) {
    const paid = payment === 'paid';
    return (
      <div className="flex items-start gap-3 text-cream">
        {paid ? (
          <CheckCircle className="mt-0.5 w-6 h-6 text-green-ink flex-shrink-0" />
        ) : (
          <Clock className="mt-0.5 w-6 h-6 text-amber flex-shrink-0" />
        )}
        <p className="font-body text-[15px] leading-relaxed">
          {paid
            ? t('Thanks. The flat ฿{fee} delivery is paid. We will pack your samples and send them out within one business day.', { fee: SAMPLE_SHIPPING_BAHT })
            : t('Your inquiry is in, but the flat ฿{fee} delivery was not paid. The payment link is in the email we sent; reply to it if you need a new one.', { fee: SAMPLE_SHIPPING_BAHT })}
        </p>
      </div>
    );
  }

  if (sent) {
    return (
      <div className="flex items-start gap-3 text-cream">
        <CheckCircle className="mt-0.5 w-6 h-6 text-green-ink flex-shrink-0" />
        <p className="font-body text-[15px] leading-relaxed">
          {t('Thanks, {name}!', { name: contactName.split(' ')[0] })} {t('We have your request for')}{' '}
          <strong>{businessName}</strong>
          {wantsSamples ? ` ${t('(including {n} sample bottles)', { n: sampleTotal })}` : ''}{' '}
          {t('and will reply within 24 hours.')}
          {wantsSamples
            ? ` ${t('Samples are free; we will email a link to pay the flat ฿50 delivery.')}`
            : ''}
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-8">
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
      </section>

      {/* 2 — what */}
      <section id="wholesale-options" tabIndex={-1} className="scroll-mt-24 outline-none">
        <StepTitle n={2}>{t('What do you need?')}</StepTitle>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <TickCard checked={wantsQuote} onChange={setWantsQuote} title={t('A price quote')} desc={t('Trade prices for your venue.')} />
          <TickCard checked={wantsSamples} onChange={setWantsSamples} title={t('Taste it first (free samples)')} desc={t('Try the drinks with your team. Up to {max} of each, for a flat ฿{fee} shipping fee.', { max: MAX_SAMPLES_PER_DRINK, fee: SAMPLE_SHIPPING_BAHT })} />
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
            <Chip active={sixPacks} onClick={() => setSixPacks((v) => !v)}>{t('6-packs for retail shelves')}</Chip>
          </div>
          <p className="mt-4 mb-2 font-body text-[13px] text-cream/70">{t('Roughly how much per month?')}</p>
          <div className="flex flex-wrap gap-2">
            {VOLUMES.map((v) => (
              <Chip key={v} active={volume === v} onClick={() => setVolume(volume === v ? '' : v)}>{t(v)}</Chip>
            ))}
          </div>
          <label htmlFor="wholesale-cold-chain" className="mt-4 flex cursor-pointer touch-manipulation select-none items-start gap-3 py-1">
            <input id="wholesale-cold-chain" type="checkbox" checked={coldChain} onChange={(e) => setColdChain(e.target.checked)}
              className="mt-1 h-5 w-5 shrink-0 accent-[#F2B632]" />
            <span className="font-body text-[14px] text-cream">
              {t('Cold-chain delivery')}
              <span className="block text-[12px] text-cream/65">{t('Insulated box with ice packs (extra charge). Otherwise standard courier.')}</span>
            </span>
          </label>
        </section>
      )}

      {/* 4 — samples (kept last so ticking it never shifts the fields above) */}
      {wantsSamples && (
        <section id="wholesale-samples" tabIndex={-1} className="scroll-mt-24 rounded-2xl border border-cream/20 bg-cream/5 p-4 outline-none sm:p-5">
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
                <Stepper label={d.name} value={d.value} onChange={d.set} />
              </li>
            ))}
          </ul>
          <p className="mt-2 font-body text-[13px] text-cream/75">
            {sampleTotal === 0 ? t('Pick at least one bottle.') : t('{n} bottles in total (up to {max} of each). Samples are free; shipping is a flat ฿{fee}.', { n: sampleTotal, max: MAX_SAMPLES_PER_DRINK, fee: SAMPLE_SHIPPING_BAHT })}
          </p>
          <label htmlFor="wholesale-address" className="mt-4 mb-1.5 block font-body text-[13px] text-cream/70">{t('Where should we send them? *')}</label>
          <textarea id="wholesale-address" rows={2} value={address} onChange={(e) => setAddress(e.target.value)}
            placeholder={t('Venue name, street, district, province, postcode')} className={`${INPUT} resize-none`} />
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
        disabled={loading}
        className="w-full inline-flex items-center justify-center gap-2 bg-amber text-deep-brown font-body font-medium text-sm uppercase tracking-[0.08em] px-8 py-3.5 rounded-full hover:bg-warm-gold active:scale-[0.98] transition-all duration-200 disabled:opacity-70"
      >
        {loading ? (
          <span className="w-5 h-5 border-2 border-deep-brown/30 border-t-deep-brown rounded-full animate-spin" />
        ) : (
          <Mail className="w-5 h-5" />
        )}
        {loading ? t('Sending…') : wantsQuote && wantsSamples ? t('Send quote + samples request') : wantsSamples ? t('Request free samples') : t('Request my quote')}
      </button>
    </form>
  );
}

export default function WholesalePage() {
  const { t } = useI18n();
  const benefits = [
    {
      icon: <Store className="w-8 h-8 text-amber" />,
      title: t('Real Trade Pricing'),
      description: t('Competitive wholesale margins for cafes, restaurants, bars, hotels, gyms, and retailers. The more you commit, the better your rate.'),
    },
    {
      icon: <Truck className="w-8 h-8 text-amber" />,
      title: t('Reliable Delivery'),
      description: t('Scheduled wholesale deliveries across Thailand by standard courier, with cold-chain delivery available as an option.'),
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
        <div className="max-w-[900px] mx-auto px-6">
          <div className="text-center mb-16">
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

          {/* Signature Serve programme */}
          <div className="bg-charcoal text-cream rounded-[28px] p-8 md:p-10 mb-16">
            <span className="font-body text-[12px] font-bold uppercase tracking-[0.16em] text-ginger">{t('The Signature Serve programme')}</span>
            <h2 className="font-poster text-[clamp(2rem,5vw,3.2rem)] mt-3 mb-6">{t('Everything you need to sell it.')}</h2>
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[
                [t('Free samples'), t('Taste Fizz and Tea with your team before you commit. Up to 3 of each drink. Samples are free; shipping is a flat ฿50.')],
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

          {/* Benefits Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 mb-16">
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

          {/* Volume Tiers */}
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

          {/* Products */}
          <div className="bg-cream rounded-xxl p-8 md:p-10 mb-12">
            <h2 className="font-display font-semibold text-deep-brown text-[1.35rem] mb-2">
              {t('Wholesale Products')}
            </h2>
            <p className="font-body text-[14px] text-earth mb-6">
              {t('Two drinks. Both come in a 330ml bottle, 24 bottles to a case. Mix and match.')}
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
            <p className="font-body text-[13px] text-earth/80 mt-5">
              {t('Selling in a shop? Ask for 6-packs (6 × 330ml, 4 packs per case). Same bottles, just packed for shelves.')}
            </p>
          </div>

          {/* How to Order */}
          <div id="quote" className="scroll-mt-24 bg-deep-brown rounded-xxl p-8 md:p-10 text-cream">
            <h2 className="font-display font-semibold text-[1.35rem] mb-4">
              {t('Request a Quote')}
            </h2>
            <p className="font-body text-[15px] text-cream/80 leading-relaxed mb-6">
              {t('Tell us about your business and the volume you need. We will respond with custom trade pricing and delivery options within 24 hours.')}
            </p>
            <WholesaleForm />
          </div>
        </div>
      </div>
    </div>
  );
}
