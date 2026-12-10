import { useEffect } from 'react';
import { captureEvent } from '@/lib/posthog';

/** How long a product page may sit without a product before we call it broken. */
const WATCHDOG_MS = 5_000;

/**
 * Report a product page that cannot render its product.
 *
 * On 2026-12-10 a third of paid Facebook sessions landed on a product page that
 * showed a spinner or "ไม่พบสินค้า" instead of the product: the prerendered HTML
 * was correct, but the page rendered from client state, so an empty catalogue
 * replaced it. Nothing recorded that, so it ran for weeks. This makes the
 * failure an event — `product_page_missing` — which is what an alert can watch.
 *
 * It fires once per mount, only when the page has a product id and no product,
 * and carries `phase` (still loading, or resolved to nothing) so the two
 * failures are distinguishable.
 */
export function useProductRenderWatchdog(
  productId: string | undefined,
  hasProduct: boolean,
  loading: boolean,
): void {
  useEffect(() => {
    if (hasProduct || !productId) return;
    const timer = window.setTimeout(() => {
      captureEvent('product_page_missing', {
        product_id: productId,
        path: window.location.pathname,
        phase: loading ? 'loading' : 'not_found',
        has_inline_product: !!document.getElementById('__product__'),
      });
    }, WATCHDOG_MS);
    return () => window.clearTimeout(timer);
  }, [productId, hasProduct, loading]);
}
