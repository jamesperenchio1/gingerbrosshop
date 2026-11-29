import type { MouseEvent } from 'react';

/**
 * Instagram, Facebook, LINE, TikTok, Snapchat, Pinterest, LinkedIn and X open
 * shared links in their own WebView instead of the system browser. Three things
 * break there: `target="_blank"` taps are silently swallowed (an outbound link
 * just does nothing), the WebView sometimes refuses the hand-off to Stripe
 * Checkout, and some shells report `Origin: null` which used to produce
 * redirects to `null/`.
 *
 * The user agents those shells send are the only reliable signal, and reading
 * them is client-only, so nothing here runs during render: prerendered HTML
 * stays identical to the first client render.
 *
 * LINE matters most for this shop: it is the dominant messaging app in
 * Thailand, so a campaign shared in a LINE group is the common entry point.
 */
const IN_APP_UA =
  /FBAN|FBAV|FB_IAB|Instagram|Line\/|TikTok|BytedanceWebview|musical_ly|Snapchat|Pinterest|LinkedInApp|Twitter|TwitterAndroid/i;

/** True inside a social app's in-app browser (Instagram, Facebook, LINE, TikTok…). */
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
