/**
 * Taps before the app is interactive.
 *
 * Prerendered product pages show "Add to cart" / "Buy now" long before the
 * JavaScript that makes them work has run (about 9 s on slow 3G), and a tap in
 * that window used to do nothing. This tiny script loads first. A tap on an
 * element with data-early-action that React hasn't wired up yet is remembered,
 * a spinner shows, and the same button is clicked again as soon as React has
 * attached its handlers. Generic: it needs nothing from the page beyond the
 * attribute. External, not inline, so the CSP needs no 'unsafe-inline'.
 */
(function () {
  var SELECTOR = '[data-early-action]';
  var pending = null;
  var timer = 0;

  // React stores a node's props on it as __reactProps$<random>.
  function live(el) {
    var keys = Object.keys(el);
    for (var i = 0; i < keys.length; i++) if (keys[i].indexOf('__reactProps$') === 0) return true;
    return false;
  }

  function done() {
    clearInterval(timer);
    timer = 0;
    pending = null;
    document.documentElement.classList.remove('gb-early-pending');
  }

  function poll() {
    if (!pending) return done();
    if (Date.now() - pending.at > 60000 || location.pathname !== pending.path) return done();
    var target = document.querySelectorAll(SELECTOR)[pending.index];
    if (!target || !live(target)) return;
    done();
    if (!target.disabled) target.click();
  }

  document.addEventListener(
    'click',
    function (e) {
      var el = e.target && e.target.closest ? e.target.closest(SELECTOR) : null;
      if (!el || el.disabled || live(el)) return;
      e.preventDefault();
      e.stopPropagation();
      var all = document.querySelectorAll(SELECTOR);
      pending = { index: Array.prototype.indexOf.call(all, el), path: location.pathname, at: Date.now() };
      document.documentElement.classList.add('gb-early-pending');
      if (!timer) timer = setInterval(poll, 120);
    },
    true,
  );
})();
