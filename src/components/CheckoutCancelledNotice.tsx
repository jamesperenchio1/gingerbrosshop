import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { useCart } from '@/context/CartContext';
import { useI18n } from '@/context/I18nContext';
import { captureEvent } from '@/lib/posthog';

/**
 * Stripe's "back" link returns to the page the shopper left from with
 * `?checkout=cancelled`. Say nothing was charged, reopen the cart if it has
 * items, and drop the param so a reload doesn't repeat it.
 */
export default function CheckoutCancelledNotice() {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const { t } = useI18n();
  const { state, openCart } = useCart();
  const latest = useRef({ count: 0, openCart, t });
  useEffect(() => {
    latest.current = { count: state.items.length, openCart, t };
  });

  useEffect(() => {
    const params = new URLSearchParams(search);
    if (params.get('checkout') !== 'cancelled') return;
    params.delete('checkout');
    const rest = params.toString();
    navigate(`${pathname}${rest ? `?${rest}` : ''}${hash}`, { replace: true });
    // Wait for the cart to be restored from storage (CartProvider's effect
    // runs after this child's), then read it.
    // No cleanup: dropping the param re-runs this effect and must not cancel it.
    window.setTimeout(() => {
      const { count, openCart: open, t: tr } = latest.current;
      captureEvent('checkout_cancelled', { path: pathname, cart_items: count });
      toast(tr('checkoutCancelled'), { description: tr(count > 0 ? 'checkoutCancelledCart' : 'checkoutCancelledBody'), duration: 5000 });
      if (count > 0) open();
    }, 300);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}
