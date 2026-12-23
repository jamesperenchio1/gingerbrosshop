/**
 * PostHog client wrapper.
 *
 * The SDK is loaded lazily (never during the SSR/prerender build) and every
 * export is a safe no-op until `initPostHog()` has succeeded. That means event
 * calls can be sprinkled anywhere without guarding for `window` or for a
 * missing project key — important here because the site is prerendered and the
 * same modules run in Node during `npm run build`.
 *
 * Config:
 *  - `VITE_POSTHOG_KEY`  project API key (`phc_...`)
 *  - `VITE_POSTHOG_HOST` optional override; defaults to the first-party
 *    `/ingest` reverse proxy configured in vercel.json
 */

type PostHogClient = import('posthog-js').PostHogInterface;
type EventProperties = Record<string, unknown>;

import type { CaptureResult } from 'posthog-js';

const KEY = import.meta.env.VITE_POSTHOG_KEY as string | undefined;
const HOST = (import.meta.env.VITE_POSTHOG_HOST as string | undefined) || '/ingest';

/**
 * Analytics only runs on the real shop. localhost, preview deploys and the
 * prerender step all use the same project key, so without this guard dev
 * clicks and Playwright runs land in the production project and skew every
 * funnel. Set `VITE_POSTHOG_ALLOW_ANY_HOST=true` to capture elsewhere on
 * purpose (e.g. a staging deploy you want to measure).
 */
const PROD_HOSTS = ['gingerbrosshop.com', 'www.gingerbrosshop.com'];
const ALLOW_ANY_HOST = import.meta.env.VITE_POSTHOG_ALLOW_ANY_HOST === 'true';

let client: PostHogClient | null = null;
let loading: Promise<PostHogClient | null> | null = null;
let ready = false;
/** Set by the first real interaction, before or after the SDK finishes loading. */
let interacted = false;
let interactionArmed = false;
/**
 * True on hosts that must never write to the production project. Evaluated
 * once at import time so nothing is even queued on localhost/preview.
 */
const suppressed = shouldSuppress();
// Arm before the lazy SDK import: someone can click during the load window,
// and that interaction must still be the trigger for session replay.
armInteraction();
function shouldSuppress(): boolean {
  if (ALLOW_ANY_HOST) return false;
  if (!isBrowser()) return true;
  return !PROD_HOSTS.includes(window.location.hostname);
}

const INTERNAL_KEY = 'gbros-internal';

/**
 * Our own traffic: automated browsers (Playwright, test agents: `navigator.webdriver`)
 * and anyone who opened the site once with `?internal=1` (`?internal=0` undoes it).
 * Every event from them carries `is_internal: true`, and the PostHog project's
 * "filter out internal and test users" setting excludes that property, so QA
 * runs never show up in funnels. Client-only; never call during render.
 */
export function isInternalVisitor(): boolean {
  if (!isBrowser()) return false;
  try {
    const flag = new URL(window.location.href).searchParams.get('internal');
    if (flag === '1') localStorage.setItem(INTERNAL_KEY, '1');
    if (flag === '0') localStorage.removeItem(INTERNAL_KEY);
    if (localStorage.getItem(INTERNAL_KEY) === '1') return true;
  } catch {
    // storage unavailable: fall through to the automation check
  }
  return typeof navigator !== 'undefined' && navigator.webdriver === true;
}

/** Events captured before the SDK finishes loading. */
const pending: Array<{ event: string; properties: EventProperties }> = [];
/** Identify calls captured before the SDK finishes loading. */
let pendingIdentify: { distinctId: string; properties: EventProperties } | null = null;

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

/**
 * Remember whether the visitor has interacted yet. Session replay starts on
 * the first interaction instead of on load: rrweb is the single most expensive
 * thing posthog-js does, and replaying a page nobody touched is wasted CPU.
 */
function armInteraction(): void {
  if (interactionArmed || !isBrowser()) return;
  interactionArmed = true;
  const mark = () => {
    interacted = true;
  };
  for (const event of ['pointerdown', 'keydown', 'touchstart'] as const) {
    window.addEventListener(event, mark, { once: true, passive: true });
  }
}

/** True once the SDK is initialised and able to accept events. */
export function isPostHogReady(): boolean {
  return ready;
}

/**
 * Browser/WebView noise that is not an application error. Reported by Android
 * WebViews and cross-origin scripts, unfixable from this codebase, and noisy
 * enough to hide real exceptions in Error Tracking.
 *
 * The big offender is Meta's in-app browser: its own JS bridge throws
 * `Error invoking postMessage: Java object is gone` from
 * `iabjs://navigation_performance_logger_android` on Facebook/Instagram
 * Android. That is inside Meta's WebView, not this bundle, and it fired on
 * 144 of 180 exception events — tripping the "> 10 errors a day" alert daily.
 *
 * Exported so the filter has a regression test; nothing else should call it.
 */
export function isBrowserNoise(message: string): boolean {
  return (
    /Java object is gone/i.test(message) ||
    /iabjs:/i.test(message) ||
    /navigation_performance_logger/i.test(message) ||
    /Error invoking postMessage/i.test(message) ||
    // The Facebook/Instagram iOS in-app browser instruments itself through
    // `window.webkit.messageHandlers` and throws from its own LCP reporter when
    // that bridge isn't there. 208 of these arrived in 14 days from 136 people —
    // enough on its own to trip the "more than 25 errors a day" alert every day,
    // drowning the real ones.
    /webkit\.messageHandlers/i.test(message) ||
    /undefined is not an object \(evaluating 'window\.webkit'/i.test(message) ||
    /^Script error\.?$/i.test(message.trim()) ||
    /ResizeObserver loop (limit exceeded|completed with undelivered notifications)/i.test(message)
  );
}

/**
 * Initialise PostHog once. Safe to call from module scope on the client; does
 * nothing in SSR, when the key is missing, or when the visitor sends DNT.
 */
export function initPostHog(): void {
  if (suppressed || !isBrowser() || ready || loading) return;
  if (!KEY || KEY.includes('phc_your')) return;
  armInteraction();

  loading = import('posthog-js')
    .then(({ default: posthog }) => {
      posthog.init(KEY, {
        api_host: HOST,
        // Where to deep-link people from PostHog (toolbar, replays).
        ui_host: 'https://us.posthog.com',
        // Route changes are captured manually (see PageViewTracker) so the
        // SPA doesn't double-count the initial load.
        capture_pageview: false,
        capture_pageleave: true,
        autocapture: true,
        person_profiles: 'identified_only',
        persistence: 'localStorage+cookie',
        // GA4 and Meta already ignore DNT on this site; matching that keeps the
        // numbers consistent (and Chrome profiles with DNT on still report).
        respect_dnt: false,
        // Error tracking: uncaught client errors plus console output in replays.
        capture_exceptions: true,
        // In-app WebViews (LINE, Instagram, TikTok) throw errors we cannot fix
        // and that drown the real ones: every `postMessage` into a dead Android
        // Java object reported "Java object is gone", which tripped the error
        // spike alert daily and hid actual application errors.
        before_send: (event: CaptureResult | null) => {
          const list = event?.properties?.$exception_list;
          if (Array.isArray(list) && list.length > 0) {
            const noise = list.every((e) =>
              isBrowserNoise(String((e as { value?: string; type?: string })?.value ?? (e as { type?: string })?.type ?? '')),
            );
            if (noise) return null;
          }
          const message = String(event?.properties?.$exception_message ?? '');
          if (message && isBrowserNoise(message)) return null;
          return event;
        },
        enable_recording_console_log: true,
        // Session replay, with form fields and anything marked [data-ph-mask]
        // redacted. Card data never touches this site (Stripe Checkout is a
        // redirect), but emails/names still get masked. Recording starts on the
        // first interaction (see armInteraction) so a passive page load costs
        // nothing; that is the difference between a 100 and ~80 on mobile TBT.
        disable_session_recording: true,
        session_recording: {
          maskAllInputs: true,
          maskTextSelector: '[data-ph-mask], .ph-mask',
        },
        // Heatmaps and surveys are off: both add main-thread work on every
        // pageview and neither is used. Session replay stays on deliberately.
        enable_heatmaps: false,
        disable_surveys: true,
        loaded: (ph) => {
          // Before anything is flushed, so even the first pageview is tagged.
          if (isInternalVisitor()) ph.register({ is_internal: true });
          else ph.unregister('is_internal'); // ?internal=0 must untag a visitor
          client = ph;
          ready = true;
          if (pendingIdentify) {
            ph.identify(pendingIdentify.distinctId, pendingIdentify.properties);
            pendingIdentify = null;
          }
          for (const item of pending.splice(0)) ph.capture(item.event, item.properties);
          let replayStarted = false;
          const startReplay = () => {
            if (replayStarted) return;
            replayStarted = true;
            ph.startSessionRecording();
          };
          if (interacted) startReplay();
          else {
            for (const event of ['pointerdown', 'keydown', 'touchstart'] as const) {
              window.addEventListener(event, startReplay, { once: true, passive: true });
            }
          }
        },
      });
      return posthog as PostHogClient;
    })
    .catch(() => null);

  // If the chunk fails to load (offline, blocked), stop retrying for this page.
  void loading.then((ph) => {
    if (!ph) loading = null;
  });
}

/**
 * Start session replay for this page even if the visitor never interacts.
 *
 * Replay normally waits for the first tap (see `armInteraction`) so a passive
 * page load costs nothing. That is exactly backwards for a product page: 94% of
 * paid visitors never tap anything, so the sessions worth watching were the
 * ones that were never recorded.
 */
export function startSessionReplay(): void {
  if (suppressed || !isBrowser()) return;
  if (client && ready) {
    client.startSessionRecording();
    return;
  }
  whenPostHogReady(() => client?.startSessionRecording());
}

/** Capture a custom event. No-ops outside the browser or without a key. */
export function checkoutAnalytics() {
  if (!client || suppressed) return {};
  try {
    return { browserId: client.get_distinct_id(), browserSession: client.get_session_id() };
  } catch {
    return {};
  }
}

export function captureEvent(event: string, properties: EventProperties = {}): void {
  if (suppressed || !isBrowser() || !KEY) return;
  if (client && ready) {
    client.capture(event, properties);
    return;
  }
  pending.push({ event, properties });
  initPostHog();
}

/**
 * Capture a `$pageview`. Deduplicated by the caller: only fires on route
 * changes, never during render.
 */
export function capturePageView(path: string, href?: string): void {
  if (!isBrowser()) return;
  const url = href ?? window.location.href;
  captureEvent('$pageview', {
    $current_url: url,
    path,
    // PostHog uses these to resolve the previous page for funnels/paths.
    $host: window.location.host,
  });
}

/** Associate subsequent events with a person. */
export function identifyUser(distinctId: string, properties: EventProperties = {}): void {
  if (suppressed || !isBrowser() || !KEY || !distinctId) return;
  if (client && ready) {
    client.identify(distinctId, properties);
    return;
  }
  pendingIdentify = { distinctId, properties };
  initPostHog();
}

/** Clear the current person (e.g. after logout). */
export function resetUser(): void {
  if (client && ready) client.reset();
  pendingIdentify = null;
}

/** Payload attached to a feature flag, or undefined when the flag is off. */
export function getFeatureFlagPayload(key: string): unknown {
  if (!client || !ready) return undefined;
  return client.getFeatureFlagPayload(key);
}

/**
 * Run a callback once the SDK is ready (flags included). Returns a cancel
 * function. No-ops without a browser or a key, so SSR stays untouched.
 */
export function whenPostHogReady(cb: () => void): () => void {
  if (suppressed || !isBrowser() || !KEY) return () => {};
  let cancelled = false;
  const tick = (attempt: number): void => {
    if (cancelled) return;
    if (client && ready) {
      cb();
      return;
    }
    if (attempt > 40) return; // ~10s, then give up quietly
    window.setTimeout(() => tick(attempt + 1), 250);
  };
  initPostHog();
  tick(0);
  return () => {
    cancelled = true;
  };
}
