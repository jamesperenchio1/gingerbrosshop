import type { MouseEvent } from 'react';

/**
 * Instagram and Facebook open shared links in their own WebView instead of the
 * system browser. Two things break there: `target="_blank"` taps are silently
 * swallowed (an outbound link just does nothing), and the WebView sometimes
 * refuses the hand-off to Stripe Checkout.
 *
 * The user agents those shells send are the only reliable signal, and reading
 * them is client-only, so nothing here runs during render: prerendered HTML
 * stays identical to the first client render.
 */
const IN_APP_UA = /FBAN|FBAV|Instagram/;

/** True inside Instagram/Facebook's in-app browser. */
export function isInAppBrowser(): boolean {
  return typeof navigator !== 'undefined' && IN_APP_UA.test(navigator.userAgent);
}

/**
 * Click handler for outbound links (`target="_blank"`). Outside an in-app
 * browser it does nothing and the browser opens the new tab as usual; inside
 * one it navigates the current tab instead, because the new tab never opens.
 */
export function openExternalLink(event: MouseEvent<HTMLAnchorElement>, href: string): void {
  if (!isInAppBrowser()) return;
  event.preventDefault();
  window.location.href = href;
}
