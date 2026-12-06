import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getStripe, type SessionWithShipping } from '../stripe.js';
import { getOrderBySessionId } from '../orders.js';
import { captureServerEvent, captureServerException } from '../posthog.js';
import { str } from '../input.js';

const SESSION_ID_RE = /^cs_[A-Za-z0-9_]+$/;
const SETTLED = new Set(['paid', 'no_payment_required']);

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) {
    res.status(500).json({ error: 'Order lookup is temporarily unavailable. Please contact us.' });
    return;
  }

  const sessionId = str(req.query.session_id);
  if (!SESSION_ID_RE.test(sessionId)) {
    res.status(400).json({ error: 'Invalid order reference' });
    return;
  }

  const stripe = getStripe(secret);

  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ['line_items.data.price.product', 'invoice'],
    });

    if (session.status !== 'complete') {
      res.status(400).json({ error: 'This order was not completed.' });
      return;
    }

    // Local metadata (tracking, gift recipient) is a nice-to-have. A Redis
    // outage must not take down the confirmation page for a paid order.
    let localOrder: Awaited<ReturnType<typeof getOrderBySessionId>>;
    try {
      localOrder = await getOrderBySessionId(sessionId);
    } catch (err) {
      await captureServerException(err instanceof Error ? err : new Error(String(err)), 'system:order-details', {
        context: 'localOrderLookup',
        session_id: sessionId,
      });
      localOrder = undefined;
    }

    const lineItems = session.line_items?.data.map((li) => ({
      // Same id the storefront uses for views/cart events (Stripe metadata.app_id).
      productId: (typeof li.price?.product === 'object' && li.price.product && !('deleted' in li.price.product && li.price.product.deleted)
        ? (li.price.product as { metadata?: Record<string, string>; id: string }).metadata?.app_id ?? (li.price.product as { id: string }).id
        : null),
      description: li.description ?? 'Item',
      quantity: li.quantity ?? 1,
      amountTotal: li.amount_total,
      unitAmount: li.price?.unit_amount ?? 0,
    }));

    // Hosted invoice + downloadable PDF (from Stripe Invoicing), when available.
    const invoice = typeof session.invoice === 'object' ? session.invoice : null;
    const sd = (session as SessionWithShipping).shipping_details;
    const paymentStatus = String(session.payment_status ?? 'unknown');
    const paid = SETTLED.has(paymentStatus);

    await captureServerEvent(
      'order_details_viewed',
      session.customer_details?.email ?? `session:${session.id}`,
      {
        session_id: session.id,
        mode: session.mode,
        amount_total: (session.amount_total ?? 0) / 100,
        currency: session.currency?.toUpperCase() ?? 'THB',
        item_count: lineItems?.length ?? 0,
        paid,
      },
    );

    res.status(200).json({
      sessionId: session.id,
      customerEmail: session.customer_details?.email ?? null,
      customerName: session.customer_details?.name ?? null,
      customerPhone: session.customer_details?.phone ?? null,
      shippingAddress: sd?.address ?? null,
      shippingName: sd?.name ?? null,
      amountSubtotal: session.amount_subtotal,
      amountShipping: session.total_details?.amount_shipping ?? 0,
      amountDiscount: session.total_details?.amount_discount ?? 0,
      amountTotal: session.amount_total,
      currency: session.currency?.toUpperCase() ?? 'THB',
      // `paid` is the field the UI must branch on. `status` is kept for
      // backwards compatibility with older clients.
      paid,
      paymentStatus,
      status: paymentStatus,
      isSubscription: session.mode === 'subscription',
      invoiceUrl: invoice?.hosted_invoice_url ?? null,
      invoicePdf: invoice?.invoice_pdf ?? null,
      createdAt: new Date(session.created * 1000).toISOString(),
      items: lineItems ?? [],
      trackingNumber: localOrder?.trackingNumber ?? null,
      trackingCarrier: localOrder?.trackingCarrier ?? null,
      isGift: localOrder?.isGift ?? false,
      recipientEmail: localOrder?.recipientEmail ?? null,
      recipientName: localOrder?.recipientName ?? null,
      giftMessage: localOrder?.giftMessage ?? null,
    });
  } catch (err) {
    const stripeError = err as { type?: string; statusCode?: number };
    const notFound = stripeError?.statusCode === 404 || stripeError?.type === 'StripeInvalidRequestError';
    // Never forward Stripe's internal message: it can name keys, price IDs and
    // account configuration.
    if (notFound) {
      res.status(404).json({ error: 'We could not find that order. Check the link in your receipt.' });
      return;
    }
    console.error('[order-details]', err);
    await captureServerException(err instanceof Error ? err : new Error(String(err)), 'system:order-details', {
      context: 'retrieveSession',
      session_id: sessionId,
    });
    res.status(500).json({ error: 'We could not load your order right now. Please try again in a moment.' });
  }
}
