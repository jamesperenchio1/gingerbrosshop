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
  if (href === LINE_WEB_URL) return openLine(event);
  if (!isInAppBrowser()) return;
  event.preventDefault();
  window.location.href = href;
}

const LINE_ID = '@852nqred';
export const LINE_WEB_URL = `https://line.me/R/ti/p/${LINE_ID}`;

/**
 * A LINE chat URL that opens the shop's account with the message already
 * written. LINE prefills the composer from `?text`, so the shopper only presses
 * send — the difference between "open a chat and describe your order" and
 * "this order is ready to send".
 */
export function lineOrderUrl(message: string): string {
  return `https://line.me/R/oaMessage/${LINE_ID}/?${encodeURIComponent(message)}`;
}

/**
 * Opens the shop's LINE account in the LINE app. In the Facebook/Instagram
 * in-app browsers a line.me link only loads LINE's web page (WebViews don't
 * hand universal links to apps) and takes the shopper off the shop. There we
 * use the app's own link: an Android intent (with line.me as the fallback when
 * LINE isn't installed) or the line:// scheme on iOS, falling back to line.me
 * if the app didn't take over. Inside LINE itself, and in normal browsers, the
 * line.me link already works, so the click is left alone.
 */
export function openLine(event: MouseEvent<HTMLAnchorElement>, message?: string): void {
  if (typeof navigator === 'undefined') return;
  const ua = navigator.userAgent;
  if (!isInAppBrowser() || /Line\//i.test(ua)) return;
  event.preventDefault();
  // With a message we open the chat composer pre-filled; without one we just
  // open the account (the floating button's behaviour, unchanged).
  const path = message ? `oaMessage/${LINE_ID}/?${encodeURIComponent(message)}` : `ti/p/${LINE_ID}`;
  const web = message ? lineOrderUrl(message) : LINE_WEB_URL;
  if (/Android/i.test(ua)) {
    window.location.href = `intent://${path}#Intent;scheme=line;package=jp.naver.line.android;S.browser_fallback_url=${encodeURIComponent(web)};end`;
    return;
  }
  const started = Date.now();
  window.location.href = `line://${path}`;
  window.setTimeout(() => {
    // Still here and visible: LINE isn't installed (or the prompt was refused).
    if (!document.hidden && Date.now() - started < 3000) window.location.href = web;
  }, 1500);
}
