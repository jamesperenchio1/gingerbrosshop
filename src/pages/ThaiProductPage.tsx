import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import SEO from '@/components/SEO';
import ResponsiveImage from '@/components/ResponsiveImage';
import PackPicker from '@/components/shop/PackPicker';
import PlanPicker from '@/components/shop/PlanPicker';
import { useCart } from '@/context/CartContext';
import { useI18n } from '@/context/I18nContext';
import { defaultPrice, planName, resolvePlanPrice, stockStatus, useCatalog, type CatalogPrice } from '@/lib/catalog';
import { buildCartItem } from '@/lib/cartItem';
import { drinkKind, mixOptions, packOptions, type PackOption } from '@/lib/drinks';

/**
 * Compact Thai product page.
 *
 * The full ProductDetail page is English-only editorial content. Rather than
 * showing Thai shoppers an English page, this renders the parts that matter for
 * buying: photo, Thai name, Thai description, purchase options, pack choice,
 * price and add to cart.
 *
 * Commerce is NOT forked: plans come from PlanPicker and cart lines from
 * buildCartItem, exactly as on ProductDetail. A Thai shopper clicking "set up a
 * subscription" must be able to buy that subscription, not a one-time bottle.
 */
export default function ThaiProductPage() {
  const { id = '' } = useParams();
  const [searchParams] = useSearchParams();
  const { t } = useI18n();
  const { products, loading } = useCatalog();
  const { addItem } = useCart();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedPriceId, setSelectedPriceId] = useState<string | null>(null);
  const [added, setAdded] = useState(false);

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
    pickedPrice ?? resolvePlanPrice(selected.product, searchParams.get('plan')) ?? defaultPrice(selected.product);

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
  const image = selected.product.images?.[0];

  const onAdd = () => {
    if (!price || out) return;
    addItem(buildCartItem({ product: selected.product, price, variant: selected.product.id }));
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
            <div className="rounded-3xl bg-pale-amber/30 p-4 sm:p-8">
              {image ? (
                <ResponsiveImage
                  src={image}
                  alt={name}
                  sizes="(min-width: 1024px) 520px, 100vw"
                  priority
                  className="h-auto w-full rounded-2xl object-cover"
                />
              ) : (
                <div className="aspect-square rounded-2xl bg-warm-white" />
              )}
            </div>

            <div className="flex flex-col gap-5">
              <div>
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-rust">
                  {kind === 'fizz' ? 'Ginger Fizz' : kind === 'tea' ? 'Ginger Tea' : 'GingerBros'}
                </p>
                <h1 className="mt-2 font-display text-3xl font-bold leading-tight text-deep-brown sm:text-4xl">{name}</h1>
                <p className="mt-3 font-body text-base leading-relaxed text-earth">{description}</p>
              </div>

              <div className="flex items-end gap-3">
                <p className="font-display text-3xl font-bold text-deep-brown">฿{price?.unitAmount}</p>
                <p className="pb-1 font-body text-sm text-earth">
                  {price?.recurring ? planName(price, t) : `${selected.bottles} × 330ml · ฿${selected.perBottle.toFixed(0)} ${t('perBottle')}`}
                </p>
              </div>

              <PlanPicker
                product={selected.product}
                selectedPriceId={price?.priceId ?? ''}
                onSelect={setSelectedPriceId}
              />

              {/* Each pack is its own product, so a pack choice is one-time only. */}
              {!price?.recurring && (
                <PackPicker
                  options={options}
                  value={index}
                  onChange={(next) => {
                    setSelectedId(options[next]?.product.id ?? null);
                    setSelectedPriceId(null);
                  }}
                  label={`${name}: ${t('packSize')}`}
                />
              )}

              <button
                type="button"
                onClick={onAdd}
                disabled={out}
                className="inline-flex w-full items-center justify-center rounded-full bg-rust px-6 py-3.5 font-body font-semibold text-warm-white transition-colors hover:bg-deep-brown disabled:cursor-not-allowed disabled:bg-earth/40"
              >
                {out ? t('outOfStock') : added ? `✓ ${t('added')}` : t('addToCart')}
              </button>

              <p className="font-body text-sm leading-relaxed text-earth">{t('shippingAtCheckout')}</p>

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
        </div>
      </div>
    </>
  );
}
