import { SUBSCRIPTION_DELIVERY_FEE } from '@/constants/store';
import {
  oneTimePrice,
  planName,
  planParam,
  savingsPercent,
  type CatalogProduct,
} from '@/lib/catalog';
import { useI18n } from '@/context/I18nContext';

function CheckIcon({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

interface PlanPickerProps {
  product: CatalogProduct;
  selectedPriceId: string;
  onSelect: (priceId: string) => void;
  className?: string;
}

/**
 * Subscription / one-time plan selector.
 *
 * Shared by the English and Thai product pages — the Thai page used to have no
 * plan selector at all, so a shopper who clicked "set up a subscription" could
 * only buy a one-time bottle. Anything that sells a product must render this,
 * and `?plan=` resolution goes through `resolvePlanPrice` in `@/lib/catalog`.
 */
export default function PlanPicker({ product, selectedPriceId, onSelect, className = '' }: PlanPickerProps) {
  const { t } = useI18n();
  const oneTime = oneTimePrice(product);
  const recurring = product.prices.filter((p) => p.recurring);
  if (recurring.length === 0) return null;

  const selected = product.prices.find((p) => p.priceId === selectedPriceId);
  const selectedSave = selected ? savingsPercent(selected, oneTime) : 0;
  const maxSavings = recurring.reduce((acc, p) => Math.max(acc, savingsPercent(p, oneTime)), 0);
  const cheapest = [...recurring].sort((a, b) => (a.unitAmount ?? 0) - (b.unitAmount ?? 0))[0];

  return (
    <div className={className}>
      <span className="font-body font-semibold text-[12px] uppercase tracking-[0.08em] text-rust mb-2 block">
        {t('purchaseOptions')}
      </span>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {product.prices.map((p) => {
          const isActive = p.priceId === selectedPriceId;
          const save = savingsPercent(p, oneTime);
          return (
            <button
              key={p.priceId}
              type="button"
              data-testid={`plan-${planParam(p) ?? 'one-time'}`}
              onClick={() => onSelect(p.priceId)}
              aria-pressed={isActive}
              className={`relative flex items-center gap-3 rounded-xl border-2 px-4 py-3 text-left transition-all ${isActive ? 'border-amber bg-amber/10' : 'border-soft-peach hover:border-amber/50'}`}
            >
              <span className={`flex-shrink-0 w-4 h-4 rounded-full border-2 flex items-center justify-center ${isActive ? 'border-amber' : 'border-soft-peach'}`}>
                {isActive && <span className="w-2 h-2 rounded-full bg-amber" />}
              </span>
              <span className="flex-1 flex flex-col">
                <span className="font-body font-medium text-[14px] text-deep-brown">{planName(p, t)}</span>
                {save > 0 && <span className="font-body font-semibold text-[11px] text-green-ink">{t('savePercent', { percent: save })}</span>}
                {/* Delivery is free on every subscription plan, so the price
                    shown on this card is exactly what the shopper is charged. */}
                {p.recurring && (
                  <span className="font-body text-[11px] text-earth mt-0.5">
                    {SUBSCRIPTION_DELIVERY_FEE > 0
                      ? `+ ฿${SUBSCRIPTION_DELIVERY_FEE} ${t('chilledDelivery')}`
                      : t('freeChilledDelivery')}
                  </span>
                )}
              </span>
              <span className="flex items-baseline gap-1.5">
                {save > 0 && oneTime?.unitAmount != null && (
                  <span className="font-body text-[12px] text-earth/80 line-through">฿{oneTime.unitAmount}</span>
                )}
                <span className="font-body font-semibold text-[15px] text-deep-brown">฿{p.unitAmount}</span>
              </span>
            </button>
          );
        })}
      </div>

      {selected?.recurring ? (
        <div className="mt-3 rounded-xl bg-accent-green/[0.07] border border-accent-green/20 px-4 py-3.5">
          <p className="font-body font-semibold text-[13px] text-deep-brown mb-2">
            {t('subscribeAndSave')}{selectedSave > 0 && ` · ${t('savePercent', { percent: selectedSave })}`}
          </p>
          <ul className="font-body text-[12px] text-earth/80 space-y-1.5">
            <li className="flex items-start gap-2">
              <CheckIcon className="text-green-ink flex-shrink-0 mt-0.5 h-3.5 w-3.5" />
              {t('deliveredEvery', { plan: planName(selected, t).toLowerCase() })}
            </li>
            <li className="flex items-start gap-2">
              <CheckIcon className="text-green-ink flex-shrink-0 mt-0.5 h-3.5 w-3.5" />
              {SUBSCRIPTION_DELIVERY_FEE > 0
                ? `฿${selected.unitAmount} + ฿${SUBSCRIPTION_DELIVERY_FEE} = ฿${(selected.unitAmount ?? 0) + SUBSCRIPTION_DELIVERY_FEE} ${t('perBottle')}`
                : t('perDeliveryIncluded', { amount: `฿${selected.unitAmount}` })}
            </li>
            <li className="flex items-start gap-2">
              <CheckIcon className="text-green-ink flex-shrink-0 mt-0.5 h-3.5 w-3.5" />
              {t('pauseAnytime')}
            </li>
          </ul>
        </div>
      ) : oneTime && maxSavings > 0 && cheapest ? (
        // The plan cards already list every subscription price, so this stays a
        // single inline nudge instead of a second full-width block competing
        // with them.
        <button
          type="button"
          onClick={() => onSelect(cheapest.priceId)}
          className="mt-3 inline-flex items-center gap-2 font-body text-[13px] text-earth hover:text-rust transition-colors"
        >
          <span className="font-semibold text-deep-brown">{t('savePercent', { percent: maxSavings })}</span>
          {t('subscribeNudge')} <span aria-hidden="true">→</span>
        </button>
      ) : null}
    </div>
  );
}
