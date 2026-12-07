import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useI18n } from '@/context/I18nContext';
import ResponsiveImage from '@/components/ResponsiveImage';
import StarRating from '@/components/StarRating';
import TasteMeter from '@/components/shop/TasteMeter';
import PackPicker from '@/components/shop/PackPicker';
import { useAddProduct } from '@/components/shop/useAddProduct';
import { captureEvent } from '@/lib/posthog';
import { prefetchProductDetail } from '@/lib/prefetch';
import { stockStatus } from '@/lib/catalog';
import type { DrinkKind, PackOption } from '@/lib/drinks';
import type { ReviewSummary } from '@/lib/reviews';

const THEME: Record<DrinkKind, { panel: string; card: string; ink: string; sub: string; button: string }> = {
  fizz: {
    panel: 'bg-[radial-gradient(circle_at_50%_60%,#F2B632_0%,#D4A34B_55%,#C9963A_100%)]',
    card: 'bg-warm-white border border-soft-peach',
    ink: 'text-deep-brown',
    sub: 'text-earth',
    button: 'bg-charcoal text-cream hover:bg-deep-brown',
  },
  tea: {
    panel: 'bg-[radial-gradient(circle_at_50%_60%,#5C3D1E_0%,#2B211A_60%,#1E1A17_100%)]',
    card: 'bg-charcoal border border-charcoal',
    ink: 'text-cream',
    sub: 'text-cream/85',
    button: 'bg-ginger text-charcoal hover:bg-amber',
  },
};

interface Props {
  kind: DrinkKind;
  options: PackOption[];
  review?: ReviewSummary;
  /** First card on the page: load its image at high priority. */
  priority?: boolean;
  headingLevel?: 'h2' | 'h3';
  /** Pack size to pre-pick (applied after mount, and only until the shopper picks one). */
  preferBottles?: number;
}

/**
 * One drink, every pack size. Picking a pack swaps the image, price and link
 * to that pack's own Stripe product, so "Ginger Fizz ×6" is one tap away
 * instead of a separate card further down the page.
 */
export default function DrinkCard({ kind, options, review, priority, headingLevel = 'h3', preferBottles }: Props) {
  const { t } = useI18n();
  const add = useAddProduct();
  const [index, setIndex] = useState(0);
  const touched = useRef(false);

  useEffect(() => {
    if (!preferBottles || touched.current) return;
    const preferred = options.findIndex((o) => o.bottles === preferBottles);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- ad-visit default, decided after hydration
    if (preferred >= 0) setIndex(preferred);
  }, [preferBottles, options]);
  const [added, setAdded] = useState(false);
  const theme = THEME[kind];
  const selected = options[Math.min(index, options.length - 1)];
  if (!selected) return null;
  const { product } = selected;
  const out = stockStatus(product) === 'out_of_stock';
  const Heading = headingLevel;
  const name = t(kind === 'fizz' ? 'fizzName' : 'teaName');

  const onAdd = () => {
    if (add(product)) {
      setAdded(true);
      window.setTimeout(() => setAdded(false), 1200);
    }
  };

  return (
    <article
      onMouseEnter={prefetchProductDetail}
      onFocus={prefetchProductDetail}
      className={`group relative grid min-w-0 md:grid-cols-[1.05fr_1fr] rounded-[28px] overflow-hidden shadow-card ${theme.card}`}
    >
      <Link
        to={`/product/${product.id}`}
        // A min-height only (no aspect ratio) so the panel still stretches to the
        // card's full height: a fixed height stops the grid stretch and leaves a
        // strip of card colour under the artwork. An aspect ratio plus a
        // min-height is worse still, it lets the browser widen the column to
        // satisfy both, which blew the panel out to 1800px on short laptops.
        className={`relative block min-w-0 aspect-[2/1] md:aspect-auto md:min-h-[clamp(360px,58vh,560px)] ${theme.panel}`}
        // Same destination as the title link: keep it out of the tab order.
        tabIndex={-1}
        aria-hidden="true"
      >
        <ResponsiveImage
          name={selected.bottles === 1 ? `bottle-${kind}` : product.id}
          src={product.images[0]}
          alt={name}
          priority={priority}
          sizes={selected.bottles === 1 ? '(min-width: 768px) 140px, 80px' : '(min-width: 1024px) 560px, (min-width: 768px) 50vw, 100vw'}
          className={`absolute inset-0 h-full w-full object-contain transition-transform duration-500 hover:scale-[1.03] ${selected.bottles === 1 ? 'px-6 py-8 md:py-12' : 'p-6 md:p-10'}`}
        />
        {product.badge && (
          <span className="absolute left-5 top-5 rounded-full bg-charcoal px-3 py-1 font-body text-[11px] font-semibold uppercase tracking-[0.1em] text-ginger">
            {t(product.badge)}
          </span>
        )}
      </Link>

      <div className="flex min-w-0 flex-col p-4 sm:p-8 lg:p-10">
        <span className={`font-body text-[12px] font-semibold uppercase tracking-[0.14em] ${kind === 'tea' ? 'text-ginger' : 'text-rust'}`}>
          {t(kind === 'fizz' ? 'fizzThai' : 'teaThai')}
        </span>
        <Heading className={`font-poster mt-1.5 text-[clamp(2rem,5vw,3.6rem)] leading-[1.05] [@media(max-height:800px)]:text-[clamp(1.8rem,4.4vw,2.6rem)] sm:mt-2 ${theme.ink}`}>
          <Link
            to={`/product/${product.id}`}
            data-ph-capture-attribute-product-id={product.id}
            data-ph-capture-attribute-pack-bottles={selected.bottles}
            onClick={() =>
              captureEvent('product_card_clicked', {
                product_id: product.id,
                product_name: product.name,
                pack_bottles: selected.bottles,
                value: selected.price,
                surface: headingLevel === 'h2' ? 'shop_page' : 'home',
              })
            }
            className="outline-none after:absolute after:inset-0 after:content-['']"
          >
            {name}
          </Link>
        </Heading>
        <p className={`mt-1.5 font-display text-[1.05rem] font-semibold sm:text-[1.15rem] [@media(max-height:800px)]:hidden ${theme.ink}`}>
          {t(kind === 'fizz' ? 'fizzTagline' : 'teaTagline')}
        </p>
        {review && review.count > 0 && (
          <div className="mt-1.5 flex items-center gap-1.5 [@media(max-height:800px)]:hidden">
            <StarRating value={Math.round(review.average)} size={14} />
            <span className={`font-body text-[12px] ${theme.sub}`}>{t('reviewsCount').replace('{n}', String(review.count))}</span>
          </div>
        )}

        {/* Price and buy controls come before the long copy on phones: the first
            screenful has to be shoppable, not just a bottle photo. */}
        <div className="relative z-10 mt-3 flex items-end justify-between gap-4 sm:mt-4">
          <div>
            <div className={`font-display text-[1.9rem] font-extrabold leading-none [@media(max-height:800px)]:text-[1.7rem] sm:text-[2.2rem] ${theme.ink}`}>฿{selected.price}</div>
            <div className={`mt-1 font-body text-[13px] ${theme.sub}`}>
              ฿{selected.perBottle} {t('perBottle')}
              {selected.saving > 0 && (
                <span className="ml-2 rounded-full bg-green-ink px-2 py-0.5 text-[11px] font-semibold text-white">
                  {t('youSave')} ฿{selected.saving}
                </span>
              )}
            </div>
          </div>
          <Link to={`/product/${product.id}`} className={`font-body text-[13px] font-semibold underline underline-offset-4 ${theme.ink}`}>
            {t('viewDetails')}
          </Link>
        </div>

        <div className="relative z-10 mt-3 [@media(max-height:800px)]:mt-2 sm:mt-4">
          <PackPicker options={options} value={index} onChange={(i) => { touched.current = true; setIndex(i); }} tone={kind === 'tea' ? 'dark' : 'light'} label={`${name}: ${t('packSize')}`} />
        </div>

        <button
          type="button"
          onClick={onAdd}
          disabled={out}
          data-testid={kind === 'fizz' ? 'add-to-cart' : 'add-to-cart-tea'}
          className={`relative z-10 mt-3 w-full rounded-full py-3.5 font-body [@media(max-height:800px)]:py-3 sm:mt-4 sm:py-4 text-[14px] font-bold uppercase tracking-[0.1em] transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 ${added ? 'bg-green-ink text-white' : theme.button}`}
        >
          {out ? t('outOfStock') : added ? `✓ ${t('added')}` : `${t('addToCart')} · ฿${selected.price}`}
        </button>
        <p className={`mt-2 text-center font-body text-[11px] font-medium ${theme.sub}`}>
          {selected.price >= 500 ? t('freeDelivery') : t('plusDelivery')}
        </p>

        <p className={`mt-4 font-body text-[15px] leading-relaxed ${theme.sub}`}>{t(kind === 'fizz' ? 'fizzDesc' : 'teaDesc')}</p>

        <div className="mt-5">
          <TasteMeter kind={kind} tone={kind === 'tea' ? 'dark' : 'light'} />
        </div>
      </div>
    </article>
  );
}
