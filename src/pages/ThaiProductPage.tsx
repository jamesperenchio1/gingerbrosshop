import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import SEO from '@/components/SEO';
import ProductGallery from '@/components/ProductGallery';
import { gallerySlides } from '@/lib/gallery';
import { SITE_URL } from '@/constants/site';
import PackPicker from '@/components/shop/PackPicker';
import PlanPicker from '@/components/shop/PlanPicker';
import { useCart } from '@/context/CartContext';
import { useI18n } from '@/context/I18nContext';
import { defaultPrice, planName, planParam, resolvePlanPrice, stockStatus, useCatalog, type CatalogPrice } from '@/lib/catalog';
import { usePlanQuery } from '@/lib/usePlanQuery';
import { getDeliveryEstimate } from '@/constants/store';
import { useProductReviews } from '@/lib/reviews';
import { buildCartItem } from '@/lib/cartItem';
import { drinkKind, mixOptions, packOptions, type PackOption } from '@/lib/drinks';

/**
 * Compact Thai product page.
 *
 * The full ProductDetail page is English-only editorial content. Rather than
 * showing Thai shoppers an English page, this renders the parts that matter for
 * buying: the shared photo gallery, Thai name, Thai description, purchase options, pack choice,
 * price and add to cart.
 *
 * Commerce is NOT forked: plans come from PlanPicker and cart lines from
 * buildCartItem, exactly as on ProductDetail. A Thai shopper clicking "set up a
 * subscription" must be able to buy that subscription, not a one-time bottle.
 */
export default function ThaiProductPage() {
  const { id = '' } = useParams();
  const { plan, setPlanParam } = usePlanQuery();
  const { t } = useI18n();
  const { products, loading } = useCatalog();
  const { addItem } = useCart();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedPriceId, setSelectedPriceId] = useState<string | null>(null);
  const [added, setAdded] = useState(false);
  const [quantity, setQuantity] = useState(1);
  const [isGift, setIsGift] = useState(false);
  const [giftName, setGiftName] = useState('');
  const [giftEmail, setGiftEmail] = useState('');
  const [giftMessage, setGiftMessage] = useState('');
  const [deliveryEstimate, setDeliveryEstimate] = useState('');
  const { reviews, average, count } = useProductReviews(id);

  // Depends on the visitor's clock, so it is filled in after mount instead of
  // during render (the prerendered HTML has no delivery date).
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const est = getDeliveryEstimate();
      const date = est.date.toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'short' });
      setDeliveryEstimate(
        est.afterCutoff
          ? t('deliverByNow', { date })
          : t('deliverByWithin', {
              n: est.hours > 0
                ? t('durationHours', { h: est.hours, m: est.minutes })
                : t('durationMinutes', { m: est.minutes }),
              date,
            }),
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [t]);

  const product = products.find((p) => p.id === id);
  const kind = product ? drinkKind(product) : null;

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <p className="font-body text-earth">{t('Loading…')}</p>
      </div>
    );
  }

  if (!product) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="font-display text-3xl font-bold text-deep-brown">{t('Product not found.')}</h1>
        <Link to="/shop" className="font-body font-semibold text-rust underline underline-offset-4">
          {t('Back to shop')}
        </Link>
      </div>
    );
  }

  // Equipment stays on the English page. Drinks get the Thai purchase view.
  if (!kind) {
    return (
      <>
        <SEO
          title={product.name}
          description={t('This item is available in English for now.')}
          path={`/product/${product.id}`}
          noindex
        />
        <div className="min-h-[60vh] flex flex-col items-center justify-center gap-4 px-6 text-center">
          <h1 className="font-display text-2xl font-bold text-deep-brown">{t('This item is available in English for now.')}</h1>
          <a href={`/product/${product.id}`} className="font-body font-semibold text-rust underline underline-offset-4">
            {t('View in English →')}
          </a>
          <Link to="/shop" className="font-body text-earth underline underline-offset-4">
            {t('Back to shop')}
          </Link>
        </div>
      </>
    );
  }

  const options: PackOption[] = kind === 'mix' ? mixOptions(products) : packOptions(products, kind);
  const activeId = selectedId ?? id;
  const index = Math.max(0, options.findIndex((option) => option.product.id === activeId));
  const selected = options[index] ?? options[0];

  if (!selected) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="font-display text-3xl font-bold text-deep-brown">{t('Product not found.')}</h1>
        <Link to="/shop" className="font-body font-semibold text-rust underline underline-offset-4">
          {t('Back to shop')}
        </Link>
      </div>
    );
  }

  const pickedPrice = selectedPriceId
    ? selected.product.prices.find((p) => p.priceId === selectedPriceId)
    : undefined;
  const price: CatalogPrice | undefined =
    pickedPrice ?? resolvePlanPrice(selected.product, plan) ?? defaultPrice(selected.product);

  const stock = stockStatus(selected.product);
  const out = stock === 'out_of_stock';
  const name = t(selected.product.name);
  const description = `${name} — ${
    kind === 'fizz'
      ? t('fizzDesc')
      : kind === 'tea'
        ? t('teaDesc')
        : t('A bottle of each, so you can try both.')
  }`;
  // Same photos as the English page; SEO wants an absolute URL.
  const firstPhoto = gallerySlides(selected.product)[0]?.src;
  const image = firstPhoto && !firstPhoto.startsWith('http') ? `${SITE_URL}${firstPhoto}` : firstPhoto;

  const onAdd = () => {
    if (!price || out) return;
    addItem(buildCartItem({
      product: selected.product,
      price,
      quantity,
      variant: selected.product.id,
      gift: {
        isGift,
        recipientName: giftName,
        recipientEmail: giftEmail,
        message: giftMessage,
      },
    }));
    setAdded(true);
    window.setTimeout(() => setAdded(false), 1200);
  };

  return (
    <>
      <SEO
        title={name}
        description={description}
        path={`/product/${selected.product.id}`}
        type="product"
        image={image}
        jsonLd={{
          '@context': 'https://schema.org',
          '@type': 'Product',
          name: selected.product.name,
          description,
          image: image ? [image] : undefined,
          brand: { '@type': 'Brand', name: 'GingerBros' },
          offers: {
            '@type': 'Offer',
            price: price?.unitAmount,
            priceCurrency: 'THB',
            availability: out ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
          },
        }}
      />

      <div className="bg-warm-white min-h-screen">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:py-14">
          <nav className="mb-6 font-body text-sm text-earth" aria-label={t('Breadcrumb')}>
            <Link to="/" className="hover:text-rust">
              {t('Home')}
            </Link>
            <span className="mx-2">/</span>
            <Link to="/shop" className="hover:text-rust">
              {t('Shop')}
            </Link>
          </nav>

          <div className="grid gap-8 lg:grid-cols-2 lg:gap-14">
            <div>
              <ProductGallery key={selected.product.id} product={selected.product} name={name} />
            </div>

            <div className="flex flex-col gap-5">
              <div>
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-rust">
                  {kind === 'fizz' ? 'Ginger Fizz' : kind === 'tea' ? 'Ginger Tea' : 'GingerBros'}
                </p>
                <h1 className="mt-2 font-display text-3xl font-bold leading-tight text-deep-brown sm:text-4xl">{name}</h1>
                <p className="mt-3 font-body text-base leading-relaxed text-earth">{description}</p>
              </div>

              <div className="flex flex-wrap items-end gap-3">
                <p data-testid="product-price" className="font-display text-3xl font-bold text-deep-brown">฿{price?.unitAmount}</p>
                <p className="pb-1 font-body text-sm text-earth">
                  {price?.recurring
                    ? planName(price, t)
                    : selected.bottles > 1
                      ? `${selected.bottles} × 330ml · ฿${selected.perBottle.toFixed(0)} ${t('perBottle')}`
                      : '330ml'}
                </p>
                <span
                  className={`mb-1 rounded-full px-2.5 py-1 font-body text-[11px] font-semibold ${
                    out ? 'bg-rust/10 text-rust' : stock === 'low_stock' ? 'bg-amber/20 text-deep-brown' : 'bg-accent-green/10 text-green-ink'
                  }`}
                >
                  {t(stock === 'out_of_stock' ? 'outOfStock' : stock === 'low_stock' ? 'lowStock' : 'inStock')}
                </span>
              </div>

              <PlanPicker
                product={selected.product}
                selectedPriceId={price?.priceId ?? ''}
                onSelect={(priceId) => {
                  setSelectedPriceId(priceId);
                  const price = selected.product.prices.find((p) => p.priceId === priceId);
                  setPlanParam(price ? planParam(price) : null);
                }}
              />

              {/* Each pack is its own product, so a pack choice is one-time only. */}
              {!price?.recurring && (
                <PackPicker
                  options={options}
                  value={index}
                  onChange={(next) => {
                    setSelectedId(options[next]?.product.id ?? null);
                    setSelectedPriceId(null);
                    // Picking a pack means one-time: the plan in the URL must
                    // not reappear and silently re-subscribe the new product.
                    setPlanParam(null);
                  }}
                  label={`${name}: ${t('packSize')}`}
                />
              )}

              <div className="flex items-center gap-4">
                <span className="font-body text-sm text-earth">{t('quantityLabel')}</span>
                <div className="inline-flex items-center rounded-full border border-soft-peach">
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    disabled={quantity <= 1}
                    aria-label={t('decreaseQty', { name })}
                    className="h-10 w-10 rounded-l-full font-body text-lg text-deep-brown disabled:text-earth/40"
                  >
                    −
                  </button>
                  <span aria-live="polite" className="w-8 text-center font-body font-semibold text-deep-brown">{quantity}</span>
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.min(24, q + 1))}
                    disabled={quantity >= 24}
                    aria-label={t('increaseQty', { name })}
                    className="h-10 w-10 rounded-r-full font-body text-lg text-deep-brown disabled:text-earth/40"
                  >
                    +
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={onAdd}
                disabled={out}
                className="inline-flex w-full items-center justify-center rounded-full bg-rust px-6 py-3.5 font-body font-semibold text-warm-white transition-colors hover:bg-deep-brown disabled:cursor-not-allowed disabled:bg-earth/40"
              >
                {out ? t('outOfStock') : added ? `✓ ${t('added')}` : t('addToCart')}
              </button>

              <p className="font-body text-sm leading-relaxed text-earth">{t('shippingAtCheckout')}</p>
              {deliveryEstimate && (
                <p className="font-body text-[13px] text-green-ink">{deliveryEstimate}</p>
              )}

              {/* Gift option — same fields as the English page. */}
              <div className="border-t border-soft-peach/50 pt-4">
                <label className="flex cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    checked={isGift}
                    onChange={(e) => setIsGift(e.target.checked)}
                    data-testid="gift-toggle"
                    className="h-5 w-5 rounded accent-deep-brown"
                  />
                  <span className="font-body text-[14px] font-medium text-deep-brown">{t('giftToggle')}</span>
                </label>
                {isGift && (
                  <div className="mt-3 space-y-3">
                    <label htmlFor="th-gift-name" className="sr-only">{t('giftRecipientName')}</label>
                    <input
                      id="th-gift-name"
                      type="text"
                      value={giftName}
                      onChange={(e) => setGiftName(e.target.value)}
                      placeholder={t('giftRecipientName')}
                      data-testid="gift-name"
                      className="w-full rounded-xl border border-soft-peach bg-cream px-4 py-2.5 font-body text-[14px] text-deep-brown placeholder:text-earth/80 focus:outline-none focus:ring-2 focus:ring-rust/30"
                    />
                    <label htmlFor="th-gift-email" className="sr-only">{t('giftRecipientEmail')}</label>
                    <input
                      id="th-gift-email"
                      type="email"
                      value={giftEmail}
                      onChange={(e) => setGiftEmail(e.target.value)}
                      placeholder={t('giftRecipientEmail')}
                      data-testid="gift-email"
                      className="w-full rounded-xl border border-soft-peach bg-cream px-4 py-2.5 font-body text-[14px] text-deep-brown placeholder:text-earth/80 focus:outline-none focus:ring-2 focus:ring-rust/30"
                    />
                    <label htmlFor="th-gift-message" className="sr-only">{t('giftMessage')}</label>
                    <textarea
                      id="th-gift-message"
                      value={giftMessage}
                      onChange={(e) => setGiftMessage(e.target.value)}
                      placeholder={t('giftMessageOptional')}
                      rows={3}
                      data-testid="gift-message"
                      className="w-full resize-none rounded-xl border border-soft-peach bg-cream px-4 py-2.5 font-body text-[14px] text-deep-brown placeholder:text-earth/80 focus:outline-none focus:ring-2 focus:ring-rust/30"
                    />
                  </div>
                )}
              </div>

              <div className="mt-2 border-t border-soft-peach/60 pt-5">
                <Link
                  to="/guide/how-to-serve-ginger-fizz"
                  className="font-body font-semibold text-rust underline decoration-amber/60 underline-offset-2 hover:text-deep-brown"
                >
                  {t('Read the guide →')}
                </Link>
              </div>

              <Link to="/shop" className="font-body text-sm text-earth underline underline-offset-4 hover:text-rust">
                {t('Back to shop')}
              </Link>
            </div>
          </div>

          {count > 0 && (
            <section className="mt-12 border-t border-soft-peach/60 pt-8" aria-labelledby="th-reviews">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-rust">{t('reviewsLabel')}</p>
              <h2 id="th-reviews" className="mt-2 font-display text-2xl font-bold text-deep-brown">{t('reviewsTitle')}</h2>
              <p className="mt-1 font-body text-sm text-earth">
                {average.toFixed(1)} · {t('reviewsCount', { n: count })}
              </p>
              <ul className="mt-5 grid gap-4 sm:grid-cols-2">
                {reviews.slice(0, 4).map((review) => (
                  <li key={review.id} className="rounded-2xl bg-white p-5">
                    <p className="font-body text-amber" aria-hidden="true">
                      {'★'.repeat(review.rating)}{'☆'.repeat(Math.max(0, 5 - review.rating))}
                    </p>
                    <p className="mt-2 font-body text-[14px] leading-relaxed text-deep-brown">{review.text}</p>
                    <p className="mt-2 font-body text-[12px] text-earth">{review.name}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
