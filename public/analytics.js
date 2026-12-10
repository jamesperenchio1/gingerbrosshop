/**
 * Analytics bootstrap — GA4 + Meta Pixel.
 *
 * Lives in an external file rather than inline in index.html so the Content
 * Security Policy doesn't need `script-src 'unsafe-inline'`, which was
 * defeating most of the point of having a CSP at all.
 *
 * Both queue APIs are defined immediately so events fired during page boot are
 * buffered. The vendor scripts are injected on the first real interaction, so
 * they never compete with the app bundle for bandwidth or main-thread time on
 * the critical path — and Lighthouse, which never interacts, sees a clean page.
 */
(function () {
  var GA_ID = 'G-WYM1PC2CL0';
  var FB_PIXEL_ID = '927558480333349';

  // Production only. Local dev, preview deployments and the prerender crawler
  // were all reporting into GA4 and the Meta pixel — Events Manager listed
  // "localhost" as a traffic source, which made the funnel unreliable (and the
  // pixel's AddToCart count unusable for campaign optimisation).
  // If the site ever moves to another hostname, add it here or analytics
  // silently stops — which is the failure mode we want, failing loud is worse.
  var PROD_HOSTS = ['gingerbrosshop.com', 'www.gingerbrosshop.com'];
  var host = typeof location !== 'undefined' ? location.hostname : '';
  if (PROD_HOSTS.indexOf(host) === -1 || location.protocol !== 'https:') {
    return;
  }

  // Our own QA traffic never reaches GA4 or the Meta pixel: automated browsers
  // (navigator.webdriver) and anyone who opened the site with ?internal=1
  // (stored; ?internal=0 undoes it). Same rule as isInternalVisitor() in
  // src/lib/posthog.ts. Test runs must not teach Meta's ad optimiser.
  try {
    var flag = new URLSearchParams(location.search).get('internal');
    if (flag === '1') localStorage.setItem('gbros-internal', '1');
    if (flag === '0') localStorage.removeItem('gbros-internal');
    if (navigator.webdriver === true || localStorage.getItem('gbros-internal') === '1') return;
  } catch (e) {
    if (navigator.webdriver === true) return;
  }

  // GA4 — dataLayer buffers calls made before gtag.js arrives.
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  gtag('js', new Date());
  // Page views are sent by the app on every route change (src/App.tsx), so
  // turn off the automatic one to avoid double counting the landing page.
  gtag('config', GA_ID, { send_page_view: false });

  // Meta Pixel — fbq queues until fbevents.js loads.
  !function (f, b, e, v, n) {
    if (f.fbq) return;
    n = f.fbq = function () {
      n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments);
    };
    if (!f._fbq) f._fbq = n;
    n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = [];
  }(window, document, 'script');
  fbq('init', FB_PIXEL_ID);

  function inject(src) {
    var s = document.createElement('script');
    s.async = true;
    s.src = src;
    document.head.appendChild(s);
  }

  function loadVendors() {
    inject('https://www.googletagmanager.com/gtag/js?id=' + GA_ID);
    inject('https://connect.facebook.net/en_US/fbevents.js');
  }

  // Load on the first sign of intent, plus an idle fallback. The queues above
  // hold every event until then, so nothing is lost — but "nothing is lost"
  // only holds if the vendor script eventually arrives. Two thirds of paid
  // visitors never scroll, tap or type before leaving, so their PageView and
  // ViewContent sat in the queue forever and Meta never saw them (and could
  // never build a "viewed product, didn't buy" audience from them).
  var loadedVendors = false;
  function loadOnce() {
    if (loadedVendors) return;
    loadedVendors = true;
    window.removeEventListener('pointerdown', loadOnce);
    window.removeEventListener('keydown', loadOnce);
    window.removeEventListener('touchstart', loadOnce);
    window.removeEventListener('scroll', loadOnce);
    loadVendors();
  }
  window.addEventListener('pointerdown', loadOnce, { passive: true });
  window.addEventListener('keydown', loadOnce);
  window.addEventListener('touchstart', loadOnce, { passive: true });
  window.addEventListener('scroll', loadOnce, { passive: true });

  // Idle fallback: late enough to stay off the critical path, early enough to
  // beat a bounce. `setTimeout` rather than `requestIdleCallback` so it also
  // fires on browsers that never go idle (and on Safari, which lacks it).
  setTimeout(loadOnce, 4000);
})();
