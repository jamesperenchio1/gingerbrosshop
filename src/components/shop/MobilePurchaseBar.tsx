import { useI18n } from '@/context/I18nContext';
import { planName, type CatalogPrice } from '@/lib/catalog';

interface Props {
  name: string;
  price: CatalogPrice;
  quantity: number;
  onAdd: () => void;
  onBuy: () => void;
  busy: boolean;
}

export default function MobilePurchaseBar({ name, price, quantity, onAdd, onBuy, busy }: Props) {
  const { t } = useI18n();
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-soft-peach bg-warm-white px-4 pt-2 pb-[calc(0.5rem_+_env(safe-area-inset-bottom,0px))] md:hidden">
      <div className="flex items-center justify-between gap-2 text-sm text-deep-brown mb-1.5">
        <span className="truncate">{name} × {quantity}</span>
        <strong className="shrink-0">฿{(price.unitAmount ?? 0) * quantity} · {planName(price, t)}</strong>
      </div>
      <div className="grid grid-cols-2 gap-2 text-sm font-semibold">
        <button type="button" data-testid="sticky-add-to-cart" onClick={onAdd} disabled={busy}
          className="min-h-11 rounded-full bg-amber text-deep-brown">{t('addToCart')}</button>
        <button type="button" data-testid="sticky-buy-now" onClick={onBuy} disabled={busy}
          className="min-h-11 rounded-full bg-deep-brown text-cream">
          {busy ? t('buyNowLoading') : t('buyNow')}
        </button>
      </div>
    </div>
  );
}
