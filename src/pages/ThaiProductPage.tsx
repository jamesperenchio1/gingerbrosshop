import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import SEO from '@/components/SEO';
import ProductGallery from '@/components/ProductGallery';
import StarRating from '@/components/StarRating';
import LineWidget from '@/components/LineWidget';
import OrderOnLine from '@/components/OrderOnLine';
import { galleryHero, gallerySlides } from '@/lib/gallery';
import { thumbUrl } from '@/lib/productImages';
import { startCheckout } from '@/lib/checkout';
import { trackPixelEvent } from '@/lib/metaPixel';
import { captureEvent, startSessionReplay } from '@/lib/posthog';
import { useProductRenderWatchdog } from '@/lib/productWatchdog';
import { SITE_URL } from '@/constants/site';
import PackPicker from '@/components/shop/PackPicker';
import PlanPicker from '@/components/shop/PlanPicker';
import { useCart } from '@/context/CartContext';
import { useI18n } from '@/context/I18nContext';
import { defaultPrice, inlineProduct, intervalLabel, planName, planParam, resolvePlanPrice, stockStatus, useCatalog, type CatalogPrice } from '@/lib/catalog';
import { usePlanQuery } from '@/lib/usePlanQuery';
import { FREE_SHIPPING_THRESHOLD, STANDARD_SHIPPING_FEE, getDeliveryEstimate } from '@/constants/store';
import { useProductReviews } from '@/lib/reviews';
import { reviewFamily } from '@/lib/reviewFamily';
import { buildCartItem } from '@/lib/cartItem';
import { drinkKind, mixOptions, packOptions, type PackOption } from '@/lib/drinks';
import { getProductContent } from '@/lib/productContent';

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
  const { products, loading, error: catalogError, retry: retryCatalog } = useCatalog();
  const { addItem, openCart } = useCart();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedPriceId, setSelectedPriceId] = useState<string | null>(null);
  const [added, setAdded] = useState(false);
  const [quantity, setQuantity] = useState(1);
  const [isGift, setIsGift] = useState(false);
  const [giftName, setGiftName] = useState('');
  const [giftEmail, setGiftEmail] = useState('');
  const [giftMessage, setGiftMessage] = useState('');
  const [deliveryEstimate, setDeliveryEstimate] = useState('');
  const [buyingNow, setBuyingNow] = useState(false);
  const [showSticky, setShowSticky] = useState(false);
  // The bar waits for a real scroll so it never sits on the first screen.
  const [scrolledPast, setScrolledPast] = useState(false);
  const buyingRef = useRef(false);
  const redirectTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const reset = () => {
      window.clearTimeout(redirectTimer.current);
      buyingRef.current = false;
      setBuyingNow(false);
    };
    window.addEventListener('pageshow', reset);
    return () => {
      buyingRef.current = false;
      window.clearTimeout(redirectTimer.current);
      window.removeEventListener('pageshow', reset);
    };
  }, []);
  // Buy-now prefetch debounce (see onPressPrefetch). Declared here because
  // hooks cannot sit below the loading/not-found early returns.
  const pressTimer = useRef<number | null>(null);
  const buyNowSession = useRef<{ key: string; promise: Promise<string> } | null>(null);
  const ctaRef = useRef<HTMLDivElement>(null);
  const trackedPrice = useRef<{ productId: string; priceId: string } | null>(null);
  // A prerendered product page ships its own product in `__product__`, so it can
  // render what its HTML already shows even if the catalogue request is slow or
  // fails. Only the pack/plan switcher needs the full catalogue — and an empty
  // catalogue is a moment, not an error page: the page must never blank itself
  // out into "Loading…" or "Product not found." while the product is on screen.
  const inline = products.length === 0 ? inlineProduct(id) : null;
  const catalogue = inline ? [inline] : products;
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

  const product = catalogue.find((p) => p.id === id);
  const kind = product ? drinkKind(product) : null;

  // Same events as the English page, so Meta can optimise on Thai product views
  // and the PostHog funnel has no blind spot between the shop and the cart.
  useEffect(() => {
    if (!product) return;
    const value = defaultPrice(product)?.unitAmount ?? 0;
    trackPixelEvent('ViewContent', {
      content_ids: [product.id],
      contents: [{ id: product.id, quantity: 1, item_price: value, name: product.name }],
      content_type: 'product',
      content_name: product.name,
      value,
      currency: 'THB',
    });
    captureEvent('product_viewed', {
      product_id: product.id,
      product_name: product.name,
      category: product.category,
      price: value,
      currency: 'THB',
      stock_status: stockStatus(product),
      is_subscription_available: product.prices.some((p) => p.recurring),
      badge: product.badge || undefined,
      locale: 'th',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product?.id]);

  // Fail loud in analytics if this page can't render its product.
  useProductRenderWatchdog(id, !!product, loading);

  // Record this page even when nobody touches it: 94% of paid visitors only look
  // at the product, and an interaction-triggered recording never starts for
  // them — which is exactly the session we need to watch.
  useEffect(() => {
    const timer = window.setTimeout(startSessionReplay, 2_500);
    return () => window.clearTimeout(timer);
  }, []);

  // Sticky buy bar on phones once the main button is off screen — and only
  // after the shopper has actually scrolled, so it never covers the first
  // screen (the CTA starts below the fold, so the observer reports
  // not-intersecting immediately).
  useEffect(() => {
    const el = ctaRef.current;
    if (!el || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(
      ([entry]) => setShowSticky(!entry.isIntersecting),
      { threshold: 0, rootMargin: '-1px 0px 0px 0px' },
    );
    observer.observe(el);
    const onScroll = () => setScrolledPast(window.scrollY > 160);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', onScroll);
    };
  }, [product?.id, loading]);

  if (loading && !product) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <p className="font-body text-earth">{t('Loading…')}</p>
      </div>
    );
  }

  if (catalogError && products.length === 0 && !inline) {
    // Never tell a shopper the product is gone because our API hiccuped.
    return (
      <div className="flex min-h-[60vh] items-center justify-center px-6">
        <div className="max-w-md text-center">
          <h1 className="mb-3 font-display text-3xl font-bold text-deep-brown">{t('catalogErrorTitle')}</h1>
          <p className="mb-6 font-body text-earth">{t('catalogErrorBody')}</p>
          <button
            type="button"
            onClick={retryCatalog}
            className="rounded-full bg-charcoal px-6 py-3 font-body text-sm font-semibold uppercase tracking-[0.08em] text-cream"
          >
            {t('catalogRetry')}
          </button>
        </div>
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

  const options: PackOption[] = kind === 'mix' ? mixOptions(catalogue) : packOptions(catalogue, kind);
  const activeId = selectedId ?? id;
  const index = Math.max(0, options.findIndex((option) => option.product.id === activeId));
  const selected = options[index] ?? options[0];
  const pairings = getProductContent(selected?.product.id).pairings;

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
  const lineTotal = (price?.unitAmount ?? 0) * quantity;
  const heroName = galleryHero(selected.product);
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

  const buildItem = (p: CatalogPrice) => buildCartItem({
    product: selected.product,
    price: p,
    quantity,
    variant: selected.product.id,
    gift: {
      isGift,
      recipientName: giftName,
      recipientEmail: giftEmail,
      message: giftMessage,
    },
  });

  const onAdd = () => {
    if (!price || out) return;
    addItem(buildItem(price));
    setAdded(true);
    // Take the shopper to the cart. The old behaviour flashed "✓ เพิ่มแล้ว" for
    // 1.2s and left them on the page with nothing to do next; in the two days
    // we measured, not one visitor opened the cart.
    openCart();
    window.setTimeout(() => setAdded(false), 1200);
  };

  // Report a plan or pack change once the shopper moves off the default.
  const reportOption = (p: CatalogPrice | undefined, productId: string) => {
    if (!p) return;
    const prev = trackedPrice.current;
    trackedPrice.current = { productId, priceId: p.priceId };
    if (prev && prev.priceId === p.priceId) return;
    captureEvent('product_option_selected', {
      product_id: productId,
      product_name: selected.product.name,
      price_id: p.priceId,
      nickname: p.nickname,
      price: p.unitAmount ?? 0,
      currency: 'THB',
      is_subscription: !!p.recurring,
      subscription_interval: p.recurring ? intervalLabel(p.recurring) : undefined,
      locale: 'th',
    });
  };

  const buyNowKey = `${price?.priceId}:${quantity}:${isGift ? `${giftName}|${giftEmail}|${giftMessage}` : ''}`;

  /** Start creating the checkout session early; safe to call repeatedly. */
  const prefetchBuyNow = () => {
    if (!price || out || buyNowSession.current?.key === buyNowKey) return;
    const promise = startCheckout([buildItem(price)], { prefetch: true });
    promise.catch(() => { if (buyNowSession.current?.promise === promise) buyNowSession.current = null; });
    buyNowSession.current = { key: buyNowKey, promise };
  };

  // A finger resting on the button while scrolling is not purchase intent, but
  // touchstart used to be enough to create a Stripe session — 18 of those in two
  // days with zero buy-now clicks behind them. Wait for the press to survive
  // 150ms and cancel on movement: a tap produces no touchmove, a scroll does.
  const cancelPress = () => {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  };
  const onPressPrefetch = () => {
    cancelPress();
    pressTimer.current = window.setTimeout(() => {
      pressTimer.current = null;
      prefetchBuyNow();
    }, 150);
  };

  const onBuyNow = async () => {
    if (!price || out || buyingRef.current) return;
    buyingRef.current = true;
    setBuyingNow(true);
    captureEvent('buy_now_clicked', {
      product_id: selected.product.id,
      product_name: selected.product.name,
      price_id: price.priceId,
      quantity,
      value: lineTotal,
      currency: 'THB',
      is_subscription: !!price.recurring,
      is_gift: isGift,
      locale: 'th',
    });
    try {
      const item = buildItem(price);
      // The prefetch below is keyed by the same cart, so `startCheckout` reuses
      // (and waits for) that session; it also reports the click exactly once.
      const prefetched = buyNowSession.current?.key === buyNowKey;
      let url: string;
      try {
        url = await startCheckout([item], { fromPrefetch: prefetched || undefined });
      } catch {
        url = await startCheckout([item]);
      }
      window.location.href = url;
      // Some embedded browsers silently ignore external navigation.
      window.clearTimeout(redirectTimer.current);
      redirectTimer.current = window.setTimeout(() => {
        if (!buyingRef.current) return;
        buyingRef.current = false;
        setBuyingNow(false);
        if (document.hidden) return;
        captureEvent('checkout_redirect_timeout', { pathname: window.location.pathname });
        toast.error(t('checkoutFailed'));
      }, 12000);
    } catch (err) {
      buyingRef.current = false;
      setBuyingNow(false);
      toast.error(err instanceof Error && err.message ? err.message : t('checkoutFailed'));
    }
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
        <div className="mx-auto max-w-6xl px-4 pb-28 pt-4 sm:px-6 sm:pt-8 lg:py-14 md:pb-8">
          <nav className="mb-6 hidden font-body text-sm text-earth sm:block" aria-label={t('Breadcrumb')}>
            <Link to="/" className="hover:text-rust">
              {t('Home')}
            </Link>
            <span className="mx-2">/</span>
            <Link to="/shop" className="hover:text-rust">
              {t('Shop')}
            </Link>
          </nav>

          {/* grid-cols-1 is minmax(0,1fr): a bare `grid` sizes its column to the
              widest child, and the thumbnail strip made the page 900px wide on
              phones, cutting the photo, price and buttons off the right edge. */}
          <div className="grid grid-cols-1 gap-5 sm:gap-8 lg:grid-cols-2 lg:gap-14">
            <div className="min-w-0">
              {/* Keyed on the drink, not the pack: a pack switch swaps the photo in place. */}
              <ProductGallery key={reviewFamily(selected.product.id)} product={selected.product} name={name} compact />
            </div>

            <div className="flex min-w-0 flex-col gap-4 sm:gap-5">
              <div>
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-rust">
                  {kind === 'fizz' ? 'Ginger Fizz' : kind === 'tea' ? 'Ginger Tea' : 'GingerBros'}
                </p>
                <h1 className="mt-1 font-display text-3xl font-bold leading-tight text-deep-brown sm:mt-2 sm:text-4xl">{name}</h1>
                <p className="mt-1.5 font-body text-[15px] text-earth">
                  {kind === 'fizz' ? t('fizzTagline') : kind === 'tea' ? t('teaTagline') : t('A bottle of each, so you can try both.')}
                </p>
                {count > 0 && (
                  <a href="#th-reviews" className="mt-2 inline-flex items-center gap-2">
                    <StarRating value={Math.round(average)} size={15} />
                    <span className="font-body text-[13px] text-earth underline underline-offset-2">
                      {average.toFixed(1)} · {t('reviewsCount', { n: count })}
                    </span>
                  </a>
                )}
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
                {!price?.recurring && selected.saving > 0 && (
                  <span className="mb-1 rounded-full bg-green-ink px-2.5 py-1 font-body text-[11px] font-bold text-white">
                    {t('youSave')} ฿{selected.saving}
                  </span>
                )}
              </div>

              <PlanPicker
                product={selected.product}
                selectedPriceId={price?.priceId ?? ''}
                onSelect={(priceId) => {
                  setSelectedPriceId(priceId);
                  const price = selected.product.prices.find((p) => p.priceId === priceId);
                  setPlanParam(price ? planParam(price) : null);
                  reportOption(price, selected.product.id);
                }}
              />

              {/* Every pack size has plans too. A switch keeps the chosen plan
                  when the new pack offers it, otherwise falls back to one-time
                  (never silently re-subscribing a one-time shopper). */}
              <PackPicker
                options={options}
                value={index}
                onChange={(next) => {
                  const nextProduct = options[next]?.product;
                  setSelectedId(nextProduct?.id ?? null);
                  const want = price?.recurring ? planParam(price) : null;
                  const match = want && nextProduct ? nextProduct.prices.find((p) => p.recurring && planParam(p) === want) : undefined;
                  if (nextProduct) reportOption(match ?? defaultPrice(nextProduct), nextProduct.id);
                  setSelectedPriceId(match?.priceId ?? null);
                  setPlanParam(match ? want : null);
                }}
                label={`${name}: ${t('packSize')}`}
              />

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

              <div ref={ctaRef} className="flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={onAdd}
                  disabled={out}
                  data-early-action="add"
                  data-testid="add-to-cart"
                  className={`inline-flex w-full items-center justify-center rounded-full px-6 py-3.5 font-body font-semibold transition-colors disabled:cursor-not-allowed disabled:bg-earth/40 ${
                    added ? 'bg-green-ink text-white' : 'bg-amber text-deep-brown hover:bg-warm-gold'
                  }`}
                >
                  {out ? t('outOfStock') : added ? `✓ ${t('added')}` : `${t('addToCart')} · ฿${lineTotal}`}
                </button>
                {!out && (
                  <button
                    type="button"
                    onClick={onBuyNow}
                    data-early-action="buy"
                    onPointerEnter={prefetchBuyNow}
                    onTouchStart={onPressPrefetch}
                    onTouchMove={cancelPress}
                    onFocus={prefetchBuyNow}
                    disabled={buyingNow}
                    data-testid="buy-now"
                    className="inline-flex w-full items-center justify-center rounded-full bg-deep-brown px-6 py-3.5 font-body font-semibold text-cream transition-colors hover:bg-rust disabled:opacity-70"
                  >
                    {buyingNow ? t('buyNowLoading') : t('buyNow')}
                  </button>
                )}
                {/* The only shopper who reached Stripe left at its address form
                    (2026-12-11). Thai buyers message before they type a card. */}
                <OrderOnLine
                  label={t('orderOnLine')}
                  lines={[`${name} × ${quantity} — ฿${lineTotal}`]}
                  value={lineTotal}
                  productId={product.id}
                />
              </div>

              {deliveryEstimate && (
                <p className="font-body text-[13px] text-green-ink">{deliveryEstimate}</p>
              )}
              <ul className="space-y-1.5 font-body text-[13px] leading-relaxed text-earth">
                <li>✓ {t('reassureShipping', { free: FREE_SHIPPING_THRESHOLD, fee: STANDARD_SHIPPING_FEE })}</li>
                <li>✓ {t('reassurePay')}</li>
                <li>✓ {t('reassureDamage')}</li>
              </ul>
              <p className="font-body text-[14px] leading-relaxed text-earth">{description}</p>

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

          {pairings && pairings.length > 0 && (
            <section className="mt-12 border-t border-soft-peach/60 pt-8" aria-labelledby="th-pairings">
              <h2 id="th-pairings" className="font-display text-2xl font-bold text-deep-brown">{t('pairsWith')}</h2>
              <ul data-testid="pairings" className="mt-5 grid gap-4 sm:grid-cols-2">
                {pairings.map((p) => (
                  <li key={p.dish} className="rounded-2xl bg-white p-5">
                    <h3 className="font-display text-[1.05rem] font-bold text-deep-brown">{p.dishTh}</h3>
                    <p className="mt-1 font-body text-[14px] leading-relaxed text-earth">{p.whyTh}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}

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

      {showSticky && scrolledPast && !out && price && (
        <div className="fixed bottom-0 left-0 right-0 z-40 border-t border-soft-peach/50 bg-warm-white/95 px-4 pb-[calc(0.75rem_+_env(safe-area-inset-bottom,0px))] pt-3 backdrop-blur-xl md:hidden">
          <div className="mx-auto flex max-w-[1280px] items-center gap-3">
            <img
              src={thumbUrl(heroName ?? selected.product.id, selected.product.images[0] ?? '')}
              alt=""
              loading="lazy"
              decoding="async"
              className="h-11 w-11 flex-shrink-0 rounded-lg bg-cream object-contain p-0.5"
            />
            <span className="min-w-0 flex-1 truncate font-display text-[14px] font-bold text-deep-brown">{name}</span>
            <button
              type="button"
              onClick={onAdd}
              data-early-action="add"
              data-testid="sticky-add-to-cart"
              className={`flex-shrink-0 rounded-full px-5 py-3 font-body text-[14px] font-bold transition-colors ${
                added ? 'bg-green-ink text-white' : 'bg-amber text-deep-brown hover:bg-warm-gold'
              }`}
            >
              {added ? `✓ ${t('added')}` : `${t('addToCart')} · ฿${lineTotal}`}
            </button>
          </div>
        </div>
      )}
      {/* LINE chat, lifted above the sticky bar when that is showing. */}
      <LineWidget raised={showSticky} hideOnMobile={!showSticky} />
    </>
  );
}
