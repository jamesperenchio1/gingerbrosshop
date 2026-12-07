import { useI18n } from '@/context/I18nContext';
import { FREE_SHIPPING_THRESHOLD, STANDARD_SHIPPING_FEE } from '@/constants/store';
import { promoDiscount, usePromo } from '@/lib/promo';

/**
 * "Code FIRST50: ฿340 + ฿50 delivery at checkout" under a product price, shown
 * only when the shopper arrived with a valid `?promo=` code (e.g. from an ad).
 * Confirms the ad's promise on the landing page instead of leaving it to the
 * Stripe page, and names the delivery fee when the order is under the
 * free-shipping threshold (free shipping is measured before the code, as at
 * checkout), so the Stripe total never comes as a surprise.
 * usePromo() starts empty and validates after mount, so it is hydration-safe.
 */
export default function PromoPriceNote({ total }: { total: number }) {
  const { t } = useI18n();
  const promo = usePromo();
  const off = promoDiscount(promo, total);
  if (!promo || off <= 0) return null;
  const shipping = total >= FREE_SHIPPING_THRESHOLD ? 0 : STANDARD_SHIPPING_FEE;
  return (
    <p data-testid="promo-price-note" className="inline-flex w-fit items-center rounded-full bg-accent-green/10 px-3 py-1.5 font-body text-[13px] font-semibold text-green-ink">
      {shipping > 0
        ? t('promoOnPageShip', { code: promo.code, total: total - off, fee: shipping })
        : t('promoOnPage', { code: promo.code, total: total - off })}
    </p>
  );
}
