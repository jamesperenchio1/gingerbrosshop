import { describe, it, expect } from 'vitest';
import { isBrowserNoise } from '../../src/lib/posthog';

/**
 * The filter runs in `before_send`, so anything it misses reaches Error
 * Tracking and the "> 25 errors a day" alert. These cases come from real
 * PostHog events, not invented strings: Meta's Android in-app browser throws
 * its own bridge errors on nearly every visit from a paid ad.
 */
describe('isBrowserNoise', () => {
  it('drops Meta in-app-browser (iabjs) bridge errors', () => {
    expect(isBrowserNoise('iabjs://navigation_performance_logger_android')).toBe(true);
    expect(
      isBrowserNoise(
        'Error invoking postMessage: Java object is gone: Error invoking postMessage: Java object is gone',
      ),
    ).toBe(true);
    expect(isBrowserNoise('Java object is gone')).toBe(true);
    expect(isBrowserNoise('navigation_performance_logger_ios')).toBe(true);
  });

  it('drops the classic opaque cross-origin errors', () => {
    expect(isBrowserNoise('Script error.')).toBe(true);
    expect(isBrowserNoise('Script error')).toBe(true);
    expect(isBrowserNoise('ResizeObserver loop limit exceeded')).toBe(true);
    expect(
      isBrowserNoise('ResizeObserver loop completed with undelivered notifications.'),
    ).toBe(true);
  });

  it('keeps real application errors', () => {
    expect(isBrowserNoise("Cannot read properties of undefined (reading 'price')")).toBe(false);
    expect(isBrowserNoise('Minified React error #418')).toBe(false);
    expect(isBrowserNoise('Failed to fetch')).toBe(false);
    expect(isBrowserNoise('TypeError: req.body.email.toLowerCase is not a function')).toBe(false);
    // A message that merely mentions the WebView bridge is still ours to fix.
    expect(isBrowserNoise('[checkout] Stripe session create failed')).toBe(false);
  });
});
