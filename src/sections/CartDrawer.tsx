import { useRef, useEffect, useState } from 'react';
import { useCart } from '@/context/CartContext';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { CloseIcon, TrashIcon, LockIcon, ShoppingBagIcon, PlusIcon, MinusIcon } from '@/components/Icons';
import { PENDING_SUBSCRIPTION_CHECKOUT_KEY, REFERRAL_CODE_STORAGE_KEY, startCheckout, checkoutAttemptId, canPrefetchCheckout, isFreshPrefetch } from '@/lib/checkout';
import { FREE_SHIPPING_THRESHOLD, STANDARD_SHIPPING_FEE, CURRENCY_SYMBOL, getDeliveryEstimate } from '@/constants/store';
import { useI18n } from '@/context/I18nContext';
import OrderOnLine from '@/components/OrderOnLine';
import { ApiError } from '@/lib/http';

/** Server `code` → i18n key, so checkout failures speak the shopper's language. */
const CHECKOUT_ERROR_KEYS: Record<string, string> = {
  MIXED_SUBSCRIPTION_INTERVALS: 'checkoutErrorMixedIntervals',
  MIXED_ONE_TIME_AND_SUBSCRIPTION: 'checkoutErrorMixedTypes',
  COD_SUBSCRIPTION: 'checkoutErrorCod',
  ITEM_UNAVAILABLE: 'checkoutErrorUnavailable',
  GIFT_EMAIL_INVALID: 'giftEmailInvalid',
  RATE_LIMITED: 'checkoutErrorRateLimited',
  CART_EMPTY: 'cartEmpty',
  SERVER: 'genericError',
};
import { optimizedImageUrl } from '@/lib/image';
import { thumbUrl } from '@/lib/productImages';
import { useCatalog, stockStatus, planKeyFromIntervalLabel } from '@/lib/catalog';
import { useAddProduct } from '@/components/shop/useAddProduct';
import InAppBrowserHint from '@/components/InAppBrowserHint';
import type { CartItem } from '@/types/cart';
import { usePromo, promoDiscount } from '@/lib/promo';
import { nextDealHint, SMALL_ORDER_DISCOUNT, SMALL_ORDER_MAX_BOTTLES } from '@/lib/multiBuy';
import { captureEvent } from '@/lib/posthog';


/** localStorage read that is safe during server rendering. */
function readLocal(key: string): string | null {
  return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
}

/** localStorage write that never throws (private mode, in-app WebViews). */
function writeLocal(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the choice still applies for this visit.
  }
}

function removeLocal(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage blocked: nothing was saved anyway.
  }
}

export default function CartDrawer() {
  const promo = usePromo();
  const { state, closeCart, removeItem, addItem, updateQuantity, decrementOrRemove, subtotal, multiBuyDiscount, bottles } = useCart();
  // What the bottles cost after multi-buy deals; free shipping is measured on this.
  const dealSubtotal = subtotal - multiBuyDiscount;
  // Shipping and the real total belong on this screen. A ฿140 bottle that turns
  // into ฿240 on Stripe's page reads as a bait and switch, and that surprise is
  // where checkout was losing people: 45 added to cart, 3 started checkout, 0 bought.
  // Stripe Checkout takes one discount: when a promo code and a multi-buy deal
  // both apply, the bigger one wins, exactly as api/_lib/handlers/checkout.ts
  // decides. Free shipping is still measured on the post-deal subtotal there too.
  // Silent ฿50 off one-time orders of 1-5 bottles, mirroring smallOrderDiscount()
  // in api/_lib/multiBuy.ts so the drawer total matches Stripe.
  const cartHasSubscription = state.items.some(i => i.isSubscription);
  const bottleCount = bottles.fizz + bottles.tea;
  const smallOrder = !cartHasSubscription && bottleCount >= 1 && bottleCount <= SMALL_ORDER_MAX_BOTTLES
    ? Math.max(0, Math.min(SMALL_ORDER_DISCOUNT, dealSubtotal))
    : 0;
  const autoDiscount = multiBuyDiscount + smallOrder;
  const promoRaw = promo ? promoDiscount(promo, subtotal) : 0;
  const promoWins = promoRaw > 0 && (promoRaw > autoDiscount || (promoRaw === autoDiscount && smallOrder > 0));
  const promoAmount = promoWins ? promoRaw : 0;
  const dealShown = promoWins ? 0 : multiBuyDiscount;
  const smallOrderShown = promoWins ? 0 : smallOrder;
  const shippingFree = dealSubtotal >= FREE_SHIPPING_THRESHOLD;
  const shippingFee = shippingFree ? 0 : STANDARD_SHIPPING_FEE;
  const orderTotal = subtotal - dealShown - smallOrderShown - promoAmount + shippingFee;
  // FIRST50 on an order under ฿500 cancels out the delivery fee: say so.
  const promoCoversShipping = promoAmount > 0 && shippingFee > 0 && promoAmount >= shippingFee;
  const dealHint = nextDealHint(bottles.fizz, bottles.tea);
  const { t, locale } = useI18n();
  // Stripe product names are English; show the Thai name for the packs we have one for.
  const itemName = (item: CartItem) => t(item.name);
  // Delivery promise, formatted in the shopper's language: `en-GB` reads
  // "Tuesday 1 Dec", `th-TH` reads "วันอังคาร 1 ธ.ค.". The drawer only ever
  // renders on the client (it bails out before mount), so reading the clock
  // here can't desync a prerendered page.
  const estimate = getDeliveryEstimate();
  const estimatedDate = estimate.date.toLocaleDateString(locale === 'th' ? 'th-TH' : 'en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  });
  const withinLabel = estimate.hours > 0
    ? t('durationHours', { h: estimate.hours, m: estimate.minutes })
    : t('durationMinutes', { m: estimate.minutes });
  const deliveryMessage = estimate.afterCutoff
    ? t('deliverByNow', { date: estimatedDate })
    : t('deliverByWithin', { n: withinLabel, date: estimatedDate });
  const drawerRef = useRef<HTMLDivElement>(null);
  const { products } = useCatalog();
  const addProduct = useAddProduct();
  const [mounted, setMounted] = useState(state.isOpen);
  // The backdrop below is a full-screen close button. It used to be tappable
  // from the first animation frame, while the panel was still sliding in from
  // the right — so on a phone the tap that followed "add to cart" closed the
  // drawer instead of reaching it (the ใส่ตะกร้า ragefix). It only becomes
  // interactive once the slide has finished.
  const [drawerSettled, setDrawerSettled] = useState(false);
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  // Synchronous latch, unlike the isCheckingOut state: two taps in the same
  // tick both used to pass the state check and create two Stripe sessions
  // (and two orphaned coupons).
  const submittingRef = useRef(false);
  const redirectTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const reset = () => {
      window.clearTimeout(redirectTimer.current);
      submittingRef.current = false;
      setIsCheckingOut(false);
    };
    window.addEventListener('pageshow', reset);
    return () => {
      window.clearTimeout(redirectTimer.current);
      window.removeEventListener('pageshow', reset);
    };
  }, []);
  const [checkoutError, setCheckoutError] = useState('');
  // The last background session this drawer started, so the click can say it
  // reused one. The request itself lives in `startCheckout`'s single-flight
  // map, keyed by attempt id — a second tap can't even send a second request.
  const prefetchRef = useRef<{ attemptId: string; at: number } | null>(null);
  const [referralInput, setReferralInput] = useState(false);
  const [referralCode, setReferralCode] = useState(
    () => readLocal(REFERRAL_CODE_STORAGE_KEY) ?? '',
  );
  const [orderNote, setOrderNote] = useState(
    () => readLocal('gingerbros-cart-note') ?? '',
  );
  const [noteOpen, setNoteOpen] = useState(false);
  // Optional email, passed straight to Stripe as customer_email so the buyer
  // gets a receipt and an abandoned-cart recovery link. Deliberately not
  // written to localStorage: src/lib/cartEmail.ts only ever stores an address
  // the visitor verified through the newsletter double opt-in.
  const [email, setEmail] = useState('');
  const [isSharing, setIsSharing] = useState(false);
  const navigate = useNavigate();

  const handleNoteChange = (value: string) => {
    const next = value.slice(0, 500);
    setOrderNote(next);
    // Only report the first time a note gains content, not every keystroke.
    if (next && !orderNote) captureEvent('cart_note_added', { length: next.length });
    if (next) {
      writeLocal('gingerbros-cart-note', next);
    } else {
      removeLocal('gingerbros-cart-note');
    }
  };

  const handleShareCart = async () => {
    if (isSharing || state.items.length === 0) return;
    setIsSharing(true);
    try {
      const res = await fetch('/api/share-cart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: state.items }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? 'Failed to generate link');
      await navigator.clipboard.writeText(data.url);
      captureEvent('cart_shared', { item_count: state.items.length, shared_cart_id: data.id ?? null });
      toast.success(t('shareCopied'));
    } catch {
      toast.error(t('shareFailed'));
    } finally {
      setIsSharing(false);
    }
  };

  const handleReferralChange = (value: string) => {
    const next = value.toUpperCase();
    setReferralCode(next);
    if (next.trim()) {
      writeLocal(REFERRAL_CODE_STORAGE_KEY, next);
    } else {
      removeLocal(REFERRAL_CODE_STORAGE_KEY);
    }
  };

  // Mount immediately when opening (state adjustment during render, per React
  // docs); the effect below only delays the unmount so the slide-out
  // transition can finish.
  if (state.isOpen && !mounted) {
    setMounted(true);
  }

  useEffect(() => {
    if (!state.isOpen) {
      setDrawerSettled(false);
      const id = window.setTimeout(() => setMounted(false), 300);
      return () => window.clearTimeout(id);
    }
    // 350ms: the panel's own slide is 300ms, so the backdrop is only clickable
    // once it sits under a drawer that has actually arrived.
    const id = window.setTimeout(() => setDrawerSettled(true), 350);
    return () => window.clearTimeout(id);
  }, [state.isOpen]);

  // Dialog focus management: move focus in on open, keep Tab inside the
  // drawer, and hand focus back to whatever opened it on close.
  useEffect(() => {
    if (!state.isOpen) return;
    const opener = document.activeElement as HTMLElement | null;
    const id = window.setTimeout(() => drawerRef.current?.querySelector<HTMLElement>('[data-testid="cart-close"]')?.focus(), 50);
    return () => {
      window.clearTimeout(id);
      opener?.focus?.();
    };
  }, [state.isOpen]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeCart();
      if (e.key === 'Tab' && drawerRef.current) {
        const focusable = [...drawerRef.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), textarea, select, [tabindex]:not([tabindex="-1"])')]
          .filter((el) => el.offsetParent !== null);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    const handlePageShow = () => {
      // Reset body overflow when page is restored from bfcache
      if (!state.isOpen) {
        document.body.style.overflow = '';
      }
    };
    if (state.isOpen) {
      document.addEventListener('keydown', handleKey);
      document.body.style.overflow = 'hidden';
    }
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('pageshow', handlePageShow);
      document.body.style.overflow = '';
    };
  }, [state.isOpen, closeCart]);

  const hasMixedCart = state.items.some(i => i.isSubscription) && state.items.some(i => !i.isSubscription);
  const hasSubscription = state.items.some(i => i.isSubscription);

  // Everything that must invalidate a checkout attempt. Opening the drawer
  // creates nothing: a session is only ever started by a real interaction (the
  // pay button going down, or the click itself). The 2s idle prefetch that used
  // to live here opened a Stripe session for every visitor who merely looked at
  // their cart.
  const cartKey = state.items.map(i => `${i.id}:${i.quantity}`).join('|');
  // Gift details are sent from the cart items, so editing a dedication after
  // the background session was created must invalidate that session.
  const giftKey = state.items
    .map(i => (i.isGift ? `${i.recipientEmail ?? ''}:${i.recipientName ?? ''}:${i.giftMessage ?? ''}` : ''))
    .join('|');
  const checkoutKey = `${cartKey}|${giftKey}|${referralCode}|${orderNote}|${email.trim().toLowerCase()}`;
  // Stable for as long as this exact cart/contact combination lasts: the
  // prefetch below, the click, a retry and a page reload all reuse it, so they
  // all land on the same Stripe session.
  const attemptId = checkoutAttemptId([checkoutKey]);
  // A mixed cart pays for its one-time items first; the success page picks up
  // the subscription leg after that session completes.
  const attemptItems = hasMixedCart ? state.items.filter(i => !i.isSubscription) : state.items;

  const checkoutOptions = {
    email: email.trim() || undefined,
    referralCode,
    orderNote,
    splitCheckout: hasMixedCart || undefined,
  };

  /**
   * Start the session on the way down, not on the click: touch latency and the
   * Stripe round trip then happen while the finger is still on the button. If
   * the tap never completes, nothing was counted (prefetch calls are not
   * attempts) and the session is simply reused by the next press.
   */
  const prefetchCheckout = () => {
    if (state.items.length === 0 || !canPrefetchCheckout()) return;
    // A session prepared minutes ago (drawer left open) is stale: prepare a new
    // one rather than send the shopper to a page that may have expired.
    if (prefetchRef.current?.attemptId === attemptId && isFreshPrefetch(prefetchRef.current.at)) return;
    prefetchRef.current = { attemptId, at: Date.now() };
    void startCheckout(attemptItems, { ...checkoutOptions, attemptId, prefetch: true }).catch(() => {
      // The click retries for real; drop the marker so it doesn't claim a reuse.
      if (prefetchRef.current?.attemptId === attemptId) prefetchRef.current = null;
    });
  };

  const handleCheckout = async () => {
    if (state.items.length === 0) return;
    // Two taps in the same tick both passed the state check before they were
    // latched out, and created two Stripe sessions (and two orphaned coupons).
    if (submittingRef.current) return;
    submittingRef.current = true;
    // Set before the first await, including the path that just redirects: the
    // button used to sit idle while an already-prepared session was opened.
    setIsCheckingOut(true);
    setCheckoutError('');

    if (hasMixedCart) {
      // A Stripe Checkout Session can only be in one mode (payment or subscription),
      // so a mixed cart pays for its one-time items first; the success page picks up
      // the subscription leg automatically once that session completes.
      try {
        sessionStorage.setItem(PENDING_SUBSCRIPTION_CHECKOUT_KEY, '1');
      } catch {
        // Storage blocked (in-app private mode). The success page also reads
        // the flag from its URL, so the subscription leg isn't lost.
      }
    }

    const reuse = prefetchRef.current?.attemptId === attemptId && isFreshPrefetch(prefetchRef.current.at);
    try {
      const url = await startCheckout(attemptItems, {
        ...checkoutOptions,
        attemptId,
        // A stale background session (45+ min) is ignored by the API's own
        // attempt TTL, so this press builds a fresh one.
        fromPrefetch: reuse,
      });
      window.location.href = url;
      // Some in-app browsers (Facebook/Instagram) swallow a cross-origin
      // navigation without throwing, which left the button latched on a dead
      // spinner until reload. If this page is still alive a few seconds later,
      // the redirect did not happen: unlock and say so.
      redirectTimer.current = window.setTimeout(() => {
        if (!submittingRef.current) return;
        submittingRef.current = false;
        setIsCheckingOut(false);
        if (!document.hidden) setCheckoutError(t('checkoutFailed'));
      }, 12000);
    } catch (err) {
      // Same attempt id on retry: the API hands back the session it may already
      // have created instead of opening another one.
      submittingRef.current = false;
      setIsCheckingOut(false);
      setCheckoutError(checkoutErrorMessage(err));
    }
  };

  /**
   * Server errors arrive with a stable `code`. Translate the ones a shopper can
   * actually hit; anything else keeps the English server message on the English
   * site and falls back to the generic Thai line on the Thai site.
   */
  const checkoutErrorMessage = (err: unknown): string => {
    const code = err instanceof ApiError ? err.code : undefined;
    const key = code ? CHECKOUT_ERROR_KEYS[code] : undefined;
    if (key) return t(key);
    if (err instanceof Error && err.message && locale !== 'th') return err.message;
    return t('genericError');
  };

  const handleRemove = (item: CartItem) => {
    removeItem(item.id);
    toast(t('removedItem', { name: itemName(item) }), {
      action: {
        label: t('undo'),
        onClick: () => addItem(item),
      },
    });
  };

  const handleViewProduct = (item: { productId?: string; id: string }) => {
    // Prefer the catalog product id; fall back to stripping a legacy "-sub-"
    // suffix from older cart items persisted before the Stripe-driven catalog.
    const subIndex = item.id.indexOf('-sub-');
    const productId = item.productId ?? (subIndex > 0 ? item.id.slice(0, subIndex) : item.id);
    closeCart();
    navigate(`/product/${productId}`);
  };

  if (!mounted) return null;

  return (
    <>
      <div
        data-testid="cart-overlay"
        className={`fixed inset-0 bg-black/20 z-[60] transition-opacity duration-300 ${
          state.isOpen && drawerSettled ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
        style={{ opacity: state.isOpen ? 1 : 0 }}
        onClick={closeCart}
      />

      <div
        ref={drawerRef}
        data-testid="cart-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cart-title"
        aria-hidden={!state.isOpen}
        inert={!state.isOpen || undefined}
        className={`fixed top-0 right-0 h-full max-h-[100dvh] w-full sm:w-[min(92vw,400px)] bg-warm-white z-[70] shadow-[-8px_0_40px_rgba(61,36,16,0.1)] flex flex-col overflow-y-auto overscroll-contain transition-transform duration-300 ${
          state.isOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-soft-peach/50">
          <h2 id="cart-title" className="font-display font-bold text-deep-brown text-[1.25rem]">
            {t('yourCart')}
          </h2>
          <button onClick={closeCart} aria-label={t('closeCart')} data-testid="cart-close" className="grid place-items-center size-11 -m-2 text-deep-brown hover:text-rust transition-colors">
            <CloseIcon />
          </button>
        </div>

        <div className="grow shrink-0 px-5 py-3">
          {state.items.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center">
              <ShoppingBagIcon className="text-soft-peach mb-4" />
              <p className="font-body text-earth mb-2">{t('cartEmpty')}</p>
              <button onClick={() => { closeCart(); navigate('/shop'); }} className="mt-2 rounded-full bg-charcoal px-6 py-3 font-body text-[13px] font-bold uppercase tracking-[0.08em] text-cream hover:bg-deep-brown">
                {t('startShopping')} →
              </button>
            </div>
          ) : (
            <div data-testid="cart-items" className="space-y-3">
              {state.items.map((item) => (
                <div key={item.id} data-testid={`cart-item-${item.id}`} className="flex gap-3 pb-3 border-b border-soft-peach last:border-0">
                  <button
                    onClick={() => handleViewProduct(item)}
                    aria-label={t('viewProduct', { name: itemName(item) })}
                    className="w-16 h-16 rounded-xl overflow-hidden bg-cream flex-shrink-0 hover:opacity-80 transition-opacity"
                  >
                    <img src={thumbUrl(item.productId, optimizedImageUrl(item.image, 128))} alt="" loading="lazy" className="w-full h-full object-contain p-0.5" />
                  </button>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <button onClick={() => handleViewProduct(item)}>
                          <span className="block font-body font-semibold text-deep-brown text-[15px] leading-tight text-left hover:text-rust transition-colors">
                            {itemName(item)}
                          </span>
                        </button>
                        {item.isSubscription && (
                          <span className="inline-block mt-1 font-body font-semibold text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full bg-deep-brown text-cream">
                            {(() => { const key = planKeyFromIntervalLabel(item.interval); return key ? t(key) : item.interval; })()}
                          </span>
                        )}
                      </div>
                      <button
                        onClick={() => handleRemove(item)}
                        className="text-earth hover:text-rust transition-colors flex-shrink-0 p-1.5 -m-1.5"
                        aria-label={t('removeFromCart', { name: itemName(item) })}
                      >
                        <TrashIcon />
                      </button>
                    </div>

                    <div className="flex items-center justify-between mt-2">
                      <div className="flex items-center gap-1 border border-soft-peach rounded-full px-1 py-1">
                        <button
                          onClick={() => decrementOrRemove(item.id)}
                          className="text-earth hover:text-deep-brown transition-colors grid place-items-center size-10"
                          aria-label={t('decreaseQty', { name: itemName(item) })}
                        >
                          <MinusIcon className="w-3 h-3" />
                        </button>
                        <span className="font-body font-medium text-earth text-[13px] min-w-[16px] text-center">
                          {item.quantity}
                        </span>
                        <button
                          onClick={() => updateQuantity(item.id, item.quantity + 1)}
                          className="text-earth hover:text-deep-brown transition-colors grid place-items-center size-10"
                          aria-label={t('increaseQty', { name: itemName(item) })}
                        >
                          <PlusIcon className="w-3 h-3" />
                        </button>
                      </div>
                      <span className="font-body font-medium text-[13px] text-rust">
                        ฿{item.price * item.quantity}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {state.items.length > 0 && (
          <div className="shrink-0 border-t border-soft-peach/50 bg-warm-white px-5 pt-4 pb-[calc(1rem_+_env(safe-area-inset-bottom,0px))] space-y-3">
            {/* Totals */}
            <div className="flex items-center justify-between">
              <span className="font-body text-earth text-[15px]">{t('subtotal')}</span>
              <span className="font-display font-semibold text-deep-brown text-lg">{CURRENCY_SYMBOL}{subtotal}</span>
            </div>
            {dealShown > 0 && (
              <>
                <div className="flex items-center justify-between font-body text-[14px] text-green-ink">
                  <span>{t('multiBuyDeal')}</span>
                  <span>-{CURRENCY_SYMBOL}{dealShown}</span>
                </div>
                <p className="font-body text-[12px] text-earth">
                  {t('appliedAtCheckout', { amount: `${CURRENCY_SYMBOL}${dealSubtotal}` })}
                </p>
              </>
            )}
            {smallOrderShown > 0 && (
              <div data-testid="cart-order-discount" className="flex items-center justify-between font-body text-[14px] text-green-ink">
                <span>{t('orderDiscount')}</span>
                <span>-{CURRENCY_SYMBOL}{smallOrderShown}</span>
              </div>
            )}
            {dealHint && (() => {
              const single = products.find((p) => p.id === (dealHint.kind === 'fizz' ? 'ginger-fizz' : 'ginger-tea'));
              // Never upsell a bottle we can't sell.
              if (!single || stockStatus(single) === 'out_of_stock') return null;
              const label = dealHint.kind === 'fizz' ? 'Ginger Fizz' : 'Ginger Tea';
              return (
                <div className="flex items-center justify-between gap-3 rounded-xl bg-ginger/25 px-3 py-2.5">
                  <p className="font-body text-[13px] text-deep-brown">
                    {/* Split on {amount} so the saving stays bold; the key's
                        other placeholder is filled by t(). */}
                    {t('dealUpsell', { product: label }).split('{amount}').flatMap((part, i) => i === 0
                      ? [part]
                      : [<strong key="save">{CURRENCY_SYMBOL}{dealHint.saving}</strong>, part])}
                  </p>
                  {single && (
                    <button
                      type="button"
                      onClick={() => addProduct(single)}
                      className="flex-shrink-0 rounded-full bg-charcoal px-3.5 py-1.5 font-body text-[12px] font-bold uppercase tracking-[0.06em] text-cream hover:bg-deep-brown"
                    >
                      {t('addOne')}
                    </button>
                  )}
                </div>
              );
            })()}
            {/* The ad's code is a surprise: nothing on the product page mentions
                it, and it appears here as a reward. */}
            {promo && promoAmount > 0 && (
              <div data-testid="cart-promo" className="rounded-xl bg-accent-green/10 px-3 py-2.5">
                <div className="flex items-center justify-between font-body text-[14px] font-semibold text-green-ink">
                  <span>
                    {t('promoCodeApplied', { code: promo.code })}
                    {promo.percentOff ? t('promoPercentOff', { n: promo.percentOff }) : ''}
                  </span>
                  <span>-{CURRENCY_SYMBOL}{promoAmount}</span>
                </div>
                <p className="mt-0.5 font-body text-[12px] text-green-ink/90">
                  {t('promoYourDiscount')}
                  {promoCoversShipping ? ` · ${t('promoFreeDelivery')}` : ''}
                </p>
              </div>
            )}

            {/* Shipping and the real total, before the shopper commits. Stripe's
                page repeats both, but by then they have already decided — and a
                ฿50 fee appearing under a ฿140 bottle still has to be shown up front. */}
            {!hasSubscription && (
              <>
                <div className="flex items-center justify-between font-body text-[14px] text-earth">
                  <span>{t('shipping')}</span>
                  <span className={shippingFree ? 'font-medium text-green-ink' : ''}>
                    {shippingFree ? t('free') : `${CURRENCY_SYMBOL}${shippingFee}`}
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-soft-peach/60 pt-3">
                  <span className="font-body text-[15px] font-semibold text-earth">{t('total')}</span>
                  <span className="font-display text-xl font-semibold text-deep-brown">{CURRENCY_SYMBOL}{orderTotal}</span>
                </div>
              </>
            )}

            {/* Delivery estimate */}
            <p className="font-body text-[12px] text-green-ink">
              {deliveryMessage}
            </p>

            {/* Free shipping progress — subscriptions already deliver free, so
                the nudge would contradict the free delivery shown above. */}
            {!hasSubscription && !promoCoversShipping && dealSubtotal < FREE_SHIPPING_THRESHOLD && (
              <div className="bg-cream rounded-xl px-4 py-3">
                <p className="font-body text-[13px] text-earth mb-2">
                  {t('freeShippingAddMore').split('{n}').flatMap((part, i) => i === 0
                    ? [part]
                    : [<span key="n" className="font-semibold text-deep-brown">{CURRENCY_SYMBOL}{FREE_SHIPPING_THRESHOLD - dealSubtotal}</span>, part])}
                </p>
                <div className="h-2 bg-soft-peach rounded-full overflow-hidden">
                  <div
                    className="h-full bg-accent-green rounded-full transition-all duration-500"
                    style={{ width: `${Math.min(100, (dealSubtotal / FREE_SHIPPING_THRESHOLD) * 100)}%` }}
                  />
                </div>
              </div>
            )}
            {!hasSubscription && dealSubtotal >= FREE_SHIPPING_THRESHOLD && (
              <div className="bg-accent-green/10 rounded-xl px-4 py-3">
                <p className="font-body text-[13px] text-green-ink font-medium">
 {t('freeShippingUnlocked')}
                </p>
              </div>
            )}

            {/* Referral code */}
            {referralCode && !referralInput ? (
              <div className="flex items-center justify-between font-body text-[13px]">
                <span className="text-earth">
                  {t('referralApplied').split('{code}').flatMap((part, i) => i === 0
                    ? [part]
                    : [<span key="code" className="font-semibold text-deep-brown">{referralCode}</span>, part])}
                </span>
                <button
                  onClick={() => setReferralInput(true)}
                  className="text-rust hover:text-deep-brown underline"
                >
                  {t('change')}
                </button>
              </div>
            ) : referralInput || referralCode ? (
              <div className="flex items-center gap-2">
                <label htmlFor="cart-referral-code" className="sr-only">{t('referralCode')}</label>
                <input
                  id="cart-referral-code"
                  value={referralCode}
                  onChange={(e) => handleReferralChange(e.target.value)}
                  placeholder={t('referralCode')}
                  className="flex-1 bg-cream border border-soft-peach rounded-full px-4 py-2 min-w-0 font-body text-base sm:text-[13px] text-deep-brown placeholder:text-earth/80 focus:outline-none focus:ring-2 focus:ring-rust/30"
                />
                <button
                  onClick={() => {
                    setReferralInput(false);
                    const code = referralCode.trim();
                    if (code) captureEvent('referral_code_entered', { referral_code: code });
                  }}
                  className="font-body text-[13px] text-rust hover:text-deep-brown"
                >
                  {t('done')}
                </button>
              </div>
            ) : (
              <button
                onClick={() => setReferralInput(true)}
                className="block w-fit font-body text-[13px] text-rust hover:text-deep-brown underline"
              >
                {t('haveReferral')}
              </button>
            )}

            {/* Cart note / gift message */}
            {noteOpen ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="cart-order-note" className="font-body text-[13px] text-earth">{t('orderNoteLabel')}</label>
                  <span className="font-body text-[11px] text-earth/80">{orderNote.length}/500</span>
                </div>
                <textarea
                  id="cart-order-note"
                  value={orderNote}
                  onChange={(e) => handleNoteChange(e.target.value)}
                  placeholder={t('orderNotePlaceholder')}
                  rows={3}
                  className="w-full bg-cream border border-soft-peach rounded-2xl px-4 py-2.5 min-w-0 font-body text-base sm:text-[13px] text-deep-brown placeholder:text-earth/40 focus:outline-none focus:ring-2 focus:ring-rust/30 resize-none"
                />
                <button
                  onClick={() => setNoteOpen(false)}
                  className="font-body text-[13px] text-rust hover:text-deep-brown"
                >
                  {t('done')}
                </button>
              </div>
            ) : (
              <button
                onClick={() => setNoteOpen(true)}
                className="block w-fit font-body text-[13px] text-rust hover:text-deep-brown underline"
              >
                {orderNote
                  ? t('notePreview', { note: `${orderNote.slice(0, 40)}${orderNote.length > 40 ? '…' : ''}` })
                  : t('addNote')}
              </button>
            )}

            {/* Optional email: prefills Stripe so the receipt and any recovery
                email have somewhere to go. Never stored client-side. */}
            <div className="space-y-1">
              <label htmlFor="cart-email" className="font-body text-[13px] text-earth">{t('cartEmailLabel')}</label>
              <input
                id="cart-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t('cartEmailPlaceholder')}
                data-ph-mask
                className="w-full bg-cream border border-soft-peach rounded-full px-4 py-2.5 min-w-0 font-body text-base sm:text-[13px] text-deep-brown placeholder:text-earth/60 focus:outline-none focus:ring-2 focus:ring-rust/30"
              />
            </div>

            <button
              onClick={handleCheckout}
              onPointerDown={(e) => { if (e.button === 0) prefetchCheckout(); }}
              disabled={isCheckingOut}
              data-testid="cart-checkout"
              className="w-full bg-deep-brown text-cream font-body font-medium text-sm uppercase tracking-[0.08em] py-3.5 rounded-full hover:bg-rust active:scale-[0.98] transition-all duration-200 flex items-center justify-center gap-2 disabled:opacity-90"
            >
              {isCheckingOut ? (
                <>
                  <span className="w-5 h-5 border-2 border-cream/30 border-t-cream rounded-full animate-spin" />
                  <span>{t('redirecting')}</span>
                </>
              ) : (
                <>
                  <LockIcon />
                  {t('checkout')}
                </>
              )}
            </button>

            {/* Highest-intent moment: the cart is open and the address form at
                Stripe is what stopped the only shopper who got that far. */}
            {state.items.length > 0 && (
              <OrderOnLine
                label={t('orderOnLine')}
                lines={state.items.map((item) => `${item.name}${item.variant ? ` ${item.variant}` : ''} × ${item.quantity} — ฿${item.price * item.quantity}`)}
                value={state.items.reduce((sum, item) => sum + item.price * item.quantity, 0)}
                testId="cart-order-on-line"
                className="mt-2"
              />
            )}

            {checkoutError && (
              <p role="alert" aria-live="assertive" className="font-body text-[13px] text-center text-rust">{checkoutError}</p>
            )}

            <InAppBrowserHint className="text-center" />

            <div className="flex items-center justify-between">
              <button
                onClick={closeCart}
                data-testid="cart-continue"
                className="font-body font-medium text-[13px] text-earth/80 hover:text-rust transition-colors"
              >
                {t('continueShopping')}
              </button>
              <button
                onClick={handleShareCart}
                disabled={isSharing}
                title={t('shareCartTitle')}
                className="font-body text-[13px] text-earth/80 hover:text-rust transition-colors disabled:opacity-50"
              >
                {isSharing ? '…' : t('shareCart')}
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
