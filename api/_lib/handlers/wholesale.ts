import { randomBytes } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { rateLimit, getClientIp } from '../rateLimit.js';
import { sendEmail } from '../mailer.js';
import { getResend, MAIL_FROM, MAIL_FROM_WEBSITE, SELLER_EMAIL, FROM_EMAIL, SITE_URL, wholesaleSubject, wholesaleInquiryHtml, wholesaleConfirmationHtml, type WholesaleInquiry } from '../email.js';
import { getStripe } from '../stripe.js';
import { captureServerEvent } from '../posthog.js';
import { str } from '../input.js';
import { saveSampleRequest } from '../samples.js';

// The address ends up in the seller's Reply link and in outgoing mail headers,
// so besides the basic shape it must not contain characters that act as
// mailto/URL/header separators (? & = # % < > " , ; : \ /). Real addresses
// almost never use them.
export const EMAIL_RE = /^[^\s@?&=#%<>",;:\\/]+@[^\s@?&=#%<>",;:\\/]+\.[^\s@?&=#%<>",;:\\/]+$/;

const SEND_FAILED = `We couldn't send your inquiry. Please email ${FROM_EMAIL} instead.`;

/** Flat sample-pack delivery, in satang. Mirrors SAMPLE_SHIPPING_BAHT in the page. */
const SAMPLE_SHIPPING_SATANG = 5000;

/** 0–3 bottles per drink. Anything else on the wire is clamped, never trusted. */
function sampleCount(value: unknown): number {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.max(0, Math.min(3, n)) : 0;
}

/**
 * Stripe Checkout for the flat ฿50 sample-pack delivery.
 *
 * The bottles are free, so the session carries one shipping line and nothing
 * else. `metadata.kind` is what lets api/webhook.ts tell this apart from a
 * product order — it must never be saved as one. Returns null when Stripe is
 * unavailable: the enquiry still goes through and the shop can send a link by
 * hand rather than losing the lead.
 */
async function createSampleShippingSession(args: {
  ref: string;
  email: string;
  businessName: string;
  address: string;
  fizz: number;
  tea: number;
  locale: 'en' | 'th';
}): Promise<{ id: string; url: string | null } | null> {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) {
    console.error('wholesale: STRIPE_SECRET_KEY not set; sample request sent without a payment link');
    return null;
  }
  // /wholesale is a 308 redirect to /business; a redirect drops the query string
  // on some browsers and /th/wholesale does not exist at all, which left Thai
  // payers on a 404 after paying. Link the real pages directly.
  const base = args.locale === 'th' ? `${SITE_URL}/th/business` : `${SITE_URL}/business`;
  const back = `ref=${encodeURIComponent(args.ref)}`;
  const th = args.locale === 'th';
  const bottles = args.fizz + args.tea;
  try {
    const session = await getStripe(secret).checkout.sessions.create({
      mode: 'payment',
      // The bottles are free, so the only line is the courier. Naming the count
      // and the drinks keeps the Stripe receipt readable on its own.
      line_items: [
        {
          price_data: {
            currency: 'thb',
            unit_amount: SAMPLE_SHIPPING_SATANG,
            product_data: {
              name: th ? `ค่าส่งตัวอย่าง ${bottles} ขวด` : `Sample delivery — ${bottles} ${bottles === 1 ? 'bottle' : 'bottles'}`,
              description: `${args.fizz} × Ginger Fizz · ${args.tea} × Ginger Tea`,
              images: [`${SITE_URL}/images/gen/bottle-fizz.jpg`],
            },
          },
          quantity: 1,
        },
      ],
      customer_email: args.email,
      // Shows on the Stripe receipt and the card statement line detail.
      payment_intent_data: {
        description: `GingerBros samples #${args.ref}`,
        receipt_email: args.email,
      },
      // Stripe metadata values are capped at 500 characters.
      metadata: {
        kind: 'sample_shipping',
        ref: args.ref,
        businessName: args.businessName.slice(0, 200),
        address: args.address.slice(0, 450),
        samples: `${args.fizz} fizz / ${args.tea} tea`,
      },
      success_url: `${base}?paid=1&${back}`,
      cancel_url: `${base}?unpaid=1&${back}`,
    });
    // Both halves matter: the URL is the link we mail, the id is what the
    // console re-reads when it checks the payment again.
    return { id: session.id, url: session.url ?? null };
  } catch (err) {
    console.error('wholesale: could not create the sample shipping session:', err);
    return null;
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const { allowed } = await rateLimit({ key: `wholesale:${getClientIp(req)}`, limit: 5, windowSeconds: 3600 });
  if (!allowed) {
    res.status(429).json({ error: 'Too many requests. Please try again later.' });
    return;
  }

  const businessName = str(req.body?.businessName).trim();
  const contactName = str(req.body?.contactName).trim();
  const email = str(req.body?.email).toLowerCase().trim();
  const phone = str(req.body?.phone).trim() || undefined;
  const message = str(req.body?.message).trim();
  // Which options the sender ticked on the form. Booleans only: these pick the
  // subject label, so no sender-typed text can reach a subject line.
  const wants = {
    samples: req.body?.wantsSamples === true,
    quote: req.body?.wantsQuote !== false,
  };

  // Sample-pack details, used for the delivery payment and the shop's email.
  // The form requires an address before it will submit; older clients may not
  // send any of this, which must not block the enquiry.
  const sampleAddress = str(req.body?.sampleAddress).trim().slice(0, 450);
  const sampleFizz = sampleCount(req.body?.sampleFizz);
  const sampleTea = sampleCount(req.body?.sampleTea);
  const locale: 'en' | 'th' = str(req.body?.locale) === 'th' ? 'th' : 'en';

  if (!businessName || !contactName || !email || !message) {
    res.status(400).json({ error: 'Business name, contact name, email, and message are required.' });
    return;
  }
  if (!EMAIL_RE.test(email) || email.length > 254) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (businessName.length > 200 || contactName.length > 200 || message.length > 4000) {
    res.status(400).json({ error: 'One of the fields is too long.' });
    return;
  }

  const inquiry: WholesaleInquiry = { businessName, contactName, email, phone, message };
  // Server-made reference used in both email subjects (never sender-typed text).
  const ref = randomBytes(3).toString('hex').toUpperCase();

  if (!getResend()) {
    res.status(500).json({ error: 'Inquiry service is not configured.' });
    return;
  }
  if (!SELLER_EMAIL) {
    res.status(500).json({ error: 'Inquiry service is not configured.' });
    return;
  }

  try {
    // Stripe and the seller's notification do not depend on each other, so they
    // run together: the visitor only waits for the checkout URL they redirect to.
    const [paySession] = await Promise.all([
      wants.samples
        ? createSampleShippingSession({
            ref,
            email,
            businessName,
            address: sampleAddress,
            fizz: sampleFizz,
            tea: sampleTea,
            locale,
          })
        : Promise.resolve(null),
      sendEmail({
        from: MAIL_FROM_WEBSITE,
        to: SELLER_EMAIL,
        replyTo: email,
        subject: wholesaleSubject(ref, wants),
        html: wholesaleInquiryHtml(inquiry, ref, wants),
      }),
    ]);
    const payUrl = paySession?.url ?? null;

    // The visitor is done. The page redirects on this response when samples were
    // requested, so the ฿50 is paid in the same sitting rather than chased later.
    res.status(200).json({ success: true, checkoutUrl: payUrl, ref });

    // Everything below only has to finish before the function ends. The enquiry
    // is already in the inbox above, so a slow store or mailer must not hold the
    // redirect — that wait is what made the form feel slow. Its own try, because
    // a throw here cannot become a 500 any more.
    try {
      // The console shows whether this sender paid, so the inquiry and its
      // Stripe session have to be one record. Best-effort: the email above is
      // the durable copy, so a store outage must not fail anything.
      if (wants.samples) {
        await saveSampleRequest({
          ref,
          businessName,
          contactName: contactName || null,
          email,
          phone: phone ?? null,
          address: sampleAddress,
          fizz: sampleFizz,
          tea: sampleTea,
          bottles: sampleFizz + sampleTea,
          wantsQuote: wants.quote,
          message: message || null,
          amountMinor: SAMPLE_SHIPPING_SATANG,
          currency: 'thb',
          sessionId: paySession?.id ?? null,
          paymentUrl: payUrl,
        });
      }

      // Best-effort confirmation to the submitter. Same subject as the seller
      // notification, so the seller's plain Reply ("Re: <subject>") threads
      // under it in the customer's mailbox. Capped per address and per day, so
      // the form can't be used to mail strangers.
      const toAddress = await rateLimit({ key: `wholesale-confirm:${email}`, limit: 1, windowSeconds: 86400 });
      const overall = toAddress.allowed && (await rateLimit({ key: 'wholesale-confirm', limit: 20, windowSeconds: 86400 })).allowed;
      if (overall) {
        await sendEmail({
          from: MAIL_FROM,
          to: email,
          replyTo: FROM_EMAIL,
          subject: wholesaleSubject(ref, wants),
          html: wholesaleConfirmationHtml(ref, payUrl, { fizz: sampleFizz, tea: sampleTea }),
        }).catch((err) => console.error('Wholesale confirmation email failed:', err));
      }

      await captureServerEvent('wholesale_inquiry_submitted', email, {
        business_name: businessName,
        contact_name: contactName,
        has_phone: Boolean(phone),
        sample_pack: wants.samples,
        payment_link: Boolean(payUrl),
      });
    } catch (err) {
      console.error('Wholesale follow-up failed:', err);
    }
  } catch (err) {
    console.error('Wholesale inquiry error:', err);
    res.status(500).json({ error: SEND_FAILED });
  }
}
