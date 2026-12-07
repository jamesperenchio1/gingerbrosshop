import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { toast } from 'sonner';
import { useI18n } from '@/context/I18nContext';
import { usePromo } from '@/lib/promo';
import { captureEvent } from '@/lib/posthog';

const TOASTED_KEY = 'gbros-promo-toasted';

function amount(percentOff: number | null, amountOff: number | null) {
  if (percentOff) return `${percentOff}%`;
  if (amountOff) return `฿${amountOff}`;
  return '';
}

/** Tells the shopper their promo is active: a toast on arrival, then a small pill. */
export default function PromoNotice() {
  const promo = usePromo();
  const { t } = useI18n();
  const { pathname } = useLocation();
  const [hidden, setHidden] = useState(false);
  const tracked = useRef(false);

  useEffect(() => {
    if (!promo || tracked.current) return;
    tracked.current = true;
    captureEvent('promo_notice_viewed', {
      promo_code: promo.code,
      percent_off: promo.percentOff ?? null,
      amount_off: promo.amountOff ?? null,
    });
  }, [promo]);

  useEffect(() => {
    if (!promo) return;
    try {
      if (sessionStorage.getItem(TOASTED_KEY) === promo.code) return;
      sessionStorage.setItem(TOASTED_KEY, promo.code);
    } catch {
      // toast may repeat if storage is blocked
    }
    toast.success(t('promoApplied', { amount: amount(promo.percentOff, promo.amountOff) }), {
      description: t('promoAppliedBody', { code: promo.code }),
      duration: 4000,
    });
  }, [promo, t]);

  // Product pages show the code next to the price (PromoPriceNote); a second
  // floating pill there only covered the pack picker on phones.
  const onProductPage = /\/product\//.test(pathname);
  if (!promo || hidden || onProductPage) return null;

  return (
    <div
      role="status"
      className="fixed left-3 bottom-3 max-md:bottom-[calc(10rem_+_env(safe-area-inset-bottom,0px))] z-40 flex items-center gap-2 rounded-full bg-deep-brown text-cream pl-4 pr-2 py-2 shadow-lg font-body text-[13px]"
    >
      <span>
        <strong className="font-semibold">{t('promoPill', { amount: amount(promo.percentOff, promo.amountOff), code: promo.code })}</strong>
      </span>
      <button
        type="button"
        onClick={() => setHidden(true)}
        aria-label={t('promoHide')}
        className="w-6 h-6 rounded-full hover:bg-white/15 leading-none"
      >
        ×
      </button>
    </div>
  );
}
