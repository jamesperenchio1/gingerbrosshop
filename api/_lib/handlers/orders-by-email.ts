import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getOrders } from '../orders.js';
import { rateLimit, getClientIp } from '../rateLimit.js';
import { str } from '../input.js';
import { captureServerException } from '../posthog.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ORDER_ID_RE = /^[A-Za-z0-9]{4,12}$/;

/**
 * Order history lookup.
 *
 * An email address on its own is not proof of ownership: anyone who knows a
 * customer's email could otherwise list their entire order history (dates,
 * amounts, items, tracking numbers). The caller must also supply the 8-char
 * order number from a receipt, which is the same secret /api/track-order
 * already requires. Only then is the full history for that address returned.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const { allowed } = await rateLimit({ key: `orders-by-email:${getClientIp(req)}`, limit: 20, windowSeconds: 60 });
  if (!allowed) {
    res.status(429).json({ error: 'Too many requests. Please try again in a minute.' });
    return;
  }

  const email = str(req.query.email).toLowerCase().trim();
  if (!email || !EMAIL_RE.test(email)) {
    res.status(400).json({ error: 'A valid email is required.' });
    return;
  }

  const orderRef = str(req.query.order).trim().toUpperCase().replace(/^#/, '');
  if (!orderRef || !ORDER_ID_RE.test(orderRef)) {
    res.status(400).json({
      error: 'Enter the order number from your receipt as well, so we know the orders are yours.',
      needsOrderNumber: true,
    });
    return;
  }

  try {
    const all = await getOrders();
    const mine = all.filter((o) => (o.customerEmail ?? '').toLowerCase() === email);
    const proof = mine.some((o) => o.sessionId.slice(-8).toUpperCase() === orderRef);
    if (!proof) {
      // Same answer whether the email is unknown or the order number is wrong,
      // so this cannot be used to discover which addresses have ordered.
      res.status(404).json({ error: 'We could not find an order matching that email and order number.' });
      return;
    }

    const orders = mine.map((o) => ({
      // NOTE: never expose the raw Stripe `sessionId` here. It is treated as a
      // bearer secret by /api/order-details and /api/portal, so returning it
      // would leak full PII (name, phone, address, invoices) and allow opening
      // the customer's Stripe billing portal. The UI only needs the public
      // 8-char order number.
      orderId: o.sessionId.slice(-8).toUpperCase(),
      amountTotal: o.amountTotal,
      currency: o.currency,
      status: o.status,
      createdAt: o.createdAt,
      items: o.items,
      trackingNumber: o.trackingNumber,
      trackingCarrier: o.trackingCarrier,
      isGift: o.isGift,
      mode: o.mode,
    }));

    res.status(200).json({ orders });
  } catch (err) {
    console.error('[orders-by-email]', err);
    try {
      await captureServerException(err, 'system:orders-by-email', { email });
    } catch {
      /* analytics must never mask the real error */
    }
    res.status(500).json({ error: 'We could not load your orders right now. Please try again in a moment.' });
  }
}
