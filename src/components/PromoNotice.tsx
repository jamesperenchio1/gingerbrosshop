import { useEffect, useRef } from 'react';
import { usePromo } from '@/lib/promo';
import { captureEvent } from '@/lib/posthog';

/**
 * Records that a shopper arrived with a valid promo code (e.g. from the
 * FIRST50 ad). Shows nothing: the discount is a surprise that appears only in
 * the cart drawer (src/sections/CartDrawer.tsx) and on Stripe's page.
 */
export default function PromoNotice() {
  const promo = usePromo();
  const tracked = useRef(false);

  useEffect(() => {
    if (!promo || tracked.current) return;
    tracked.current = true;
    captureEvent('promo_notice_viewed', {
      promo_code: promo.code,
      percent_off: promo.percentOff ?? null,
      amount_off: promo.amountOff ?? null,
      visible: false,
    });
  }, [promo]);

  return null;
}
