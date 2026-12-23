import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useI18n } from '@/context/I18nContext';
import { checkoutErrorMessage } from '@/lib/checkoutError';
import { startCheckout } from '@/lib/checkout';
import { captureEvent } from '@/lib/posthog';
import type { CartItem } from '@/types/cart';

// One checkout per activation. Hovering, tabbing and scrolling must never
// create Stripe sessions. Invalidate pending responses on navigation.
export function useBuyNow(productId: string | undefined) {
  const { locale, t } = useI18n();
  const [buyingNow, setBuyingNow] = useState(false);
  const pending = useRef<symbol | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const cancel = () => {
      window.clearTimeout(timer.current);
      pending.current = null;
    };
    const reset = () => {
      cancel();
      setBuyingNow(false);
    };
    reset();
    window.addEventListener('pageshow', reset);
    return () => {
      cancel();
      window.removeEventListener('pageshow', reset);
    };
  }, [productId]);

  const buyNow = async (item: CartItem) => {
    if (pending.current) return;
    const attempt = Symbol();
    pending.current = attempt;
    setBuyingNow(true);
    captureEvent('buy_now_clicked', {
      product_id: item.productId,
      product_name: item.name,
      price_id: item.priceId ?? item.id,
      quantity: item.quantity,
      value: item.price * item.quantity,
      currency: 'THB',
      is_subscription: !!item.isSubscription,
      is_gift: !!item.isGift,
      locale,
    });
    try {
      const url = await startCheckout([item]);
      if (pending.current !== attempt) return;
      window.location.href = url;
      timer.current = window.setTimeout(() => {
        if (pending.current !== attempt) return;
        pending.current = null;
        setBuyingNow(false);
        if (document.hidden) return;
        captureEvent('checkout_redirect_timeout', { pathname: window.location.pathname });
        toast.error(t('checkoutFailed'));
      }, 12000);
    } catch (err) {
      if (pending.current !== attempt) return;
      pending.current = null;
      setBuyingNow(false);
      toast.error(checkoutErrorMessage(err, locale, t));
    }
  };
  return { buyingNow, buyNow };
}
