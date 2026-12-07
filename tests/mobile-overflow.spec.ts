import { test, expect, devices } from '@playwright/test';

// Most visitors arrive from Meta ads on Android phones. In Dec 2026 the Thai
// Ginger Fizz pages rendered 900px wide on a 412px phone (the gallery's
// thumbnail strip stretched an unconstrained grid column), cutting the photo,
// price and buy button off the right edge. No page may be wider than the screen.
const ROUTES = [
  '/',
  '/shop',
  '/th/shop',
  '/product/ginger-fizz',
  '/product/ginger-fizz-6pack',
  '/th/product/ginger-fizz',
  '/th/product/ginger-fizz-6pack',
  '/th/product/ginger-tea',
  '/th/product/fizz-tea-duo',
];

for (const device of ['Pixel 7', 'iPhone 13'] as const) {
  test.describe(`no horizontal overflow on ${device}`, () => {
    test.use({ viewport: devices[device].viewport, isMobile: true, hasTouch: true });

    for (const route of ROUTES) {
      test(route, async ({ page }) => {
        await page.goto(route);
        await page.waitForLoadState('networkidle');
        const { scrollWidth, clientWidth } = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        expect(scrollWidth, `${route} is ${scrollWidth}px wide on a ${clientWidth}px screen`).toBeLessThanOrEqual(clientWidth);
      });
    }
  });
}
