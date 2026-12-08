import { Suspense, lazy, useEffect, useLayoutEffect } from 'react';
import { Routes, Route, useLocation, useHref } from 'react-router';
import { Analytics } from '@vercel/analytics/react';
import { SpeedInsights } from '@vercel/speed-insights/react';
import { CartProvider, useCart } from '@/context/CartContext';
import { I18nProvider, useI18n } from '@/context/I18nContext';
import { prefersReducedMotion } from '@/lib/reveal';
import Navigation from '@/sections/Navigation';
import Footer from '@/sections/Footer';
import PromoNotice from '@/components/PromoNotice';
import CheckoutCancelledNotice from '@/components/CheckoutCancelledNotice';
import AnnouncementBar from '@/components/AnnouncementBar';
import CartDrawer from '@/sections/CartDrawer';
import HomePage from '@/pages/HomePage';
import { Toaster } from '@/components/ui/sonner';
import ErrorBoundary from '@/components/ErrorBoundary';
import BackToTop from '@/components/BackToTop';
import LocalePrompt from '@/components/LocalePrompt';
import { REFERRAL_CODE_STORAGE_KEY } from '@/lib/checkout';
import { isLinkHost } from '@/lib/linkhost';
import { localeFromPath } from '@/lib/locale';
import { trackPageView } from '@/lib/metaPixel';
import { capturePageView, captureEvent } from '@/lib/posthog';

/** Loads a shared cart from `?cart=<uuid>` and pre-fills CartContext, then removes the param. */
function CartLinkLoader() {
  const location = useLocation();
  const { clearCart, addItem, openCart } = useCart();
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('cart');
    if (!id) return;
    const params = new URLSearchParams(location.search);
    params.delete('cart');
    window.history.replaceState(null, '', params.toString() ? `?${params}` : window.location.pathname);
    fetch(`/api/share-cart?id=${encodeURIComponent(id)}`)
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data.items) && data.items.length > 0) {
          clearCart();
          // Restoring a shared cart isn't the visitor adding anything, so
          // don't report AddToCart for each line.
          for (const item of data.items) addItem(item, { silent: true });
          openCart();
          captureEvent('shared_cart_opened', {
            shared_cart_id: id,
            item_count: data.items.length,
          });
        }
      })
      .catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

/** One page view per route (the first load included), for GA4, Meta and PostHog. */
function PageViewTracker() {
  const { pathname } = useLocation();
  const href = useHref(pathname);
  useEffect(() => {
    trackPageView(href);
    capturePageView(href);
  }, [href]);
  return null;
}

/** Picks up `?ref=CODE` from a shared referral link and remembers it for checkout. */
function ReferralCapture() {
  const location = useLocation();
  useEffect(() => {
    const ref = new URLSearchParams(location.search).get('ref');
    if (ref) {
      const code = ref.toUpperCase();
      try {
        localStorage.setItem(REFERRAL_CODE_STORAGE_KEY, code);
      } catch {
        // Storage blocked (in-app private mode): the code still rides along
        // for this visit via the URL, it just isn't remembered.
      }
      captureEvent('referral_link_visited', { referral_code: code });
    }
  }, [location.search]);
  return null;
}

/**
 * Reset scroll to the top on every route change, preserving in-page #hash
 * navigation.
 *
 * This used to fight ScrollTrigger, which re-applied a cached scroll position
 * on refresh and dragged new routes back to the previous page's offset. With
 * the animation library gone there is no cache to fight: paired with
 * `history.scrollRestoration = 'manual'` in main.tsx, this is the only thing on
 * the page that moves the scroll position.
 */
function ScrollToTop() {
  const { pathname, hash, state } = useLocation();
  const keepScroll = (state as { keepScroll?: boolean } | null)?.keepScroll;
  useLayoutEffect(() => {
    if (keepScroll) return; // e.g. switching pack size on a product page
    if (hash) {
      const timer = setTimeout(() => {
        try {
          document.querySelector(hash)?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
        } catch {
          // Malformed hash — nothing to scroll to.
        }
      }, 100);
      return () => clearTimeout(timer);
    }
    window.scrollTo(0, 0);
  }, [pathname, hash, keepScroll]);
  return null;
}

function SkipLink() {
  const { t } = useI18n();
  return <a href="#main" className="skip-link">{t('skipToContent')}</a>;
}

/** Lightweight branded fallback while a lazy page chunk loads. */
function PageLoader() {
  return (
    <div className="min-h-screen min-h-svh bg-warm-white flex items-center justify-center">
      <div className="w-8 h-8 border-2 border-deep-brown/20 border-t-deep-brown rounded-full animate-spin" />
    </div>
  );
}

const ProductDetail = lazy(() => import('@/pages/ProductDetail'));
const ThaiProductPage = lazy(() => import('@/pages/ThaiProductPage'));
const OrderSuccess = lazy(() => import('@/pages/OrderSuccess'));
const AdminOrders = lazy(() => import('@/pages/AdminOrders'));
const AdminLinks = lazy(() => import('@/pages/AdminLinks'));
const AdminLoginPage = lazy(() => import('@/pages/AdminLogin'));
const LinkPage = lazy(() => import('@/pages/LinkPage'));
const FAQPage = lazy(() => import('@/pages/FAQPage'));
const ShippingPage = lazy(() => import('@/pages/ShippingPage'));
const ReturnsPage = lazy(() => import('@/pages/ReturnsPage'));
const PrivacyPage = lazy(() => import('@/pages/PrivacyPage'));
const TermsPage = lazy(() => import('@/pages/TermsPage'));
const WholesalePage = lazy(() => import('@/pages/WholesalePage'));
const ShopPage = lazy(() => import('@/pages/ShopPage'));
const StoryPage = lazy(() => import('@/pages/StoryPage'));
const FindUsPage = lazy(() => import('@/pages/FindUsPage'));
const TrackOrderPage = lazy(() => import('@/pages/TrackOrderPage'));
const BlogPage = lazy(() => import('@/pages/BlogPage'));
const OrdersPage = lazy(() => import('@/pages/OrdersPage'));
const NotFound = lazy(() => import('@/pages/NotFound'));

/** Thai shoppers get the Thai purchase page; everyone else gets the full page. */
function ProductRoute() {
  const { locale } = useI18n();
  return locale === 'th' ? <ThaiProductPage /> : <ProductDetail />;
}

function AppContent() {
  return (
    <>
      {/* Kept outside Suspense: these are pure side-effect components (scroll
          reset, referral capture, shared-cart loading) with no visual output.
          If they lived inside the Suspense boundary below, navigating to a
          not-yet-loaded lazy route would suspend the whole boundary, including
          these, discarding the in-flight scroll-to-top effect until the lazy
          chunk resolves, so the new page could render mid-scroll (landing on
          the wrong section instead of the top). */}
      <ScrollToTop />
      <PageViewTracker />
      <ReferralCapture />
      <CartLinkLoader />
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/product/:id" element={<ProductRoute />} />
          <Route path="/order/success" element={<OrderSuccess />} />
          <Route path="/faq" element={<FAQPage />} />
          <Route path="/shipping" element={<ShippingPage />} />
          <Route path="/returns" element={<ReturnsPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/shop" element={<ShopPage />} />
          <Route path="/story" element={<StoryPage />} />
          <Route path="/find-us" element={<FindUsPage />} />
          <Route path="/business" element={<WholesalePage />} />
          <Route path="/track" element={<TrackOrderPage />} />
          <Route path="/guide" element={<BlogPage />} />
          <Route path="/guide/:slug" element={<BlogPage />} />
          <Route path="/orders" element={<OrdersPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </>
  );
}

/**
 * Toasts sit bottom-right by default, but the cart drawer owns the bottom of
 * the screen while it is open (and is full-width on mobile), so a toast there
 * lands on top of the checkout button and footer links. While the drawer is
 * open, move toasts to the top centre, clear of the drawer header.
 *
 * On phones the closed position also clears the sticky add-to-cart bar on
 * product pages and the in-app browser's toolbar (safe-area inset).
 */
function AppToaster() {
  const { state } = useCart();
  return (
    <Toaster
      position={state.isOpen ? 'top-center' : 'bottom-right'}
      offset={state.isOpen ? { top: 84 } : undefined}
      mobileOffset={state.isOpen ? { top: 84 } : { bottom: 'calc(5.5rem + env(safe-area-inset-bottom, 0px))' }}
    />
  );
}

export default function App() {
  // The router's basename ("/th" or "") carries the locale on server and client.
  const locale = localeFromPath(useHref('/'));
  // link.gingerbrosshop.com is just the link-in-bio page: no shop nav, cart or
  // routes, so the page stays light and loads fast from social apps. /links is
  // the same page on the main domain, handy for previewing.
  const isServer = typeof window === 'undefined';
  if (!isServer && (isLinkHost() || window.location.pathname.replace(/\/$/, '') === '/links')) {
    return (
      <ErrorBoundary>
        <Suspense fallback={null}>
          <LinkPage />
        </Suspense>
        <Analytics />
      </ErrorBoundary>
    );
  }

  // Full-screen admin console: every /admin/* route renders on its own, without
  // the shop nav, cart or any storefront chrome.
  const path = isServer ? '/' : window.location.pathname;
  if (path === '/admin' || path.startsWith('/admin/')) {
    const page = path.startsWith('/admin/login') ? (
      <AdminLoginPage />
    ) : path.startsWith('/admin/links') ? (
      <AdminLinks />
    ) : (
      <AdminOrders />
    );
    return (
      <ErrorBoundary>
        <Suspense fallback={<PageLoader />}>{page}</Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <I18nProvider locale={locale}>
      {/* The boundary sits above the cart so a failure inside the cart (or in
          one of its effects) renders the recoverable error screen instead of
          blanking the app. Provider ordering is unchanged. */}
      <ErrorBoundary>
        <CartProvider>
          <SkipLink />
          <AnnouncementBar />
          <Navigation />
          <main id="main" tabIndex={-1} className="outline-none">
            <AppContent />
          </main>
          <Footer />
          <CartDrawer />
          <AppToaster />
          <PromoNotice />
          <CheckoutCancelledNotice />
          <LocalePrompt />
          <BackToTop />
          <Analytics />
          <SpeedInsights />
        </CartProvider>
      </ErrorBoundary>
    </I18nProvider>
  );
}
