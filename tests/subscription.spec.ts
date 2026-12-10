import { test, expect, type Page } from '@playwright/test';

/**
 * Buying flow regression suite.
 *
 * The Nov 2026 incident: a Thai shopper asked for a weekly subscription, but
 * the Thai product page sold only a one-time 6-pack and the plan URL was
 * ignored. Every case here is a step that shopper took, plus the failure modes
 * the December audit found (plan kept in the URL after choosing one-time, two
 * plans stacking in the cart).
 *
 * No checkout is started: the pay button is never clicked, so no Stripe
 * session is created by these tests.
 */

async function freshVisitor(page: Page) {
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('gingerbros-locale', 'en');
  });
}

const hydrateErrors = (page: Page) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (message.type() === 'error' && /Minified React error #418|Hydration failed/i.test(text)) {
      errors.push(text);
    }
  });
  return errors;
};

test('a plan URL shows the plan price and marks the plan selected', async ({ page }) => {
  const errors = hydrateErrors(page);
  await freshVisitor(page);

  await page.goto('/product/ginger-fizz?plan=weekly');
  await expect(page.getByTestId('product-price')).toHaveText('฿119');
  await expect(page.getByTestId('plan-weekly')).toHaveAttribute('aria-pressed', 'true');

  expect(errors, errors.join('\n')).toEqual([]);
});

test('the Thai product page sells the same plans as the English one', async ({ page }) => {
  const errors = hydrateErrors(page);
  await freshVisitor(page);

  await page.goto('/th/product/ginger-fizz?plan=weekly');
  await expect(page.getByTestId('product-price')).toHaveText('฿119');
  await expect(page.getByTestId('plan-weekly')).toContainText('ทุกสัปดาห์');
  await expect(page.getByTestId('plan-monthly')).toContainText('ทุกเดือน');

  expect(errors, errors.join('\n')).toEqual([]);
});

test('choosing a plan writes it to the URL, and one-time removes it', async ({ page }) => {
  await freshVisitor(page);
  await page.goto('/th/product/ginger-fizz');

  await page.getByTestId('plan-monthly').click();
  await expect(page.getByTestId('product-price')).toHaveText('฿133');
  await expect(page).toHaveURL(/plan=monthly/);

  await page.getByTestId('plan-one-time').click();
  await expect(page.getByTestId('product-price')).toHaveText('฿140');
  await expect(page).not.toHaveURL(/plan=/);
});

test('switching to a one-time 6-pack never re-subscribes the shopper', async ({ page }) => {
  await freshVisitor(page);
  await page.goto('/th/product/ginger-fizz?plan=weekly');

  await page.getByTestId('plan-one-time').click();
  await expect(page.getByTestId('product-price')).toHaveText('฿140');
  await expect(page).not.toHaveURL(/plan=/);

  // The pack picker is radio cards; the last one is the 6-pack.
  const packs = page.getByRole('radio');
  await packs.last().click();

  await expect(page.getByTestId('product-price')).toHaveText('฿780');
  await expect(page.getByTestId('plan-one-time')).toHaveAttribute('aria-pressed', 'true');
});

test('a second plan replaces the first instead of stacking a dead cart', async ({ page }) => {
  await freshVisitor(page);
  await page.goto('/th/product/ginger-fizz?plan=weekly');

  await page.getByRole('button', { name: 'ใส่ตะกร้า' }).click();
  await expect(page.getByTestId('cart-drawer')).toBeVisible();
  await expect(page.getByTestId('cart-items')).toContainText('ทุกสัปดาห์');

  await page.getByTestId('cart-close').click();
  await page.getByTestId('plan-monthly').click();
  await expect(page.getByTestId('product-price')).toHaveText('฿133');
  await page.getByRole('button', { name: 'ใส่ตะกร้า' }).click();

  const items = page.getByTestId('cart-items');
  await expect(items).toContainText('ทุกเดือน');
  await expect(items).not.toContainText('ทุกสัปดาห์');
  await expect(items.locator('[data-testid^="cart-item-"]')).toHaveCount(1);
});

test('a subscribed cart shows delivery as free, not a shipping nudge', async ({ page }) => {
  await freshVisitor(page);
  await page.goto('/product/ginger-fizz?plan=weekly');

  await page.getByRole('button', { name: /add to cart/i }).first().click();
  await expect(page.getByTestId('cart-drawer')).toBeVisible();

  await expect(page.getByTestId('cart-items')).toContainText('Per week');
  await expect(page.getByTestId('cart-drawer')).not.toContainText(/away from free shipping|Add .* more/i);
});

test('switching pack keeps the plan and does not rebuild the gallery', async ({ page }) => {
  await freshVisitor(page);
  await page.goto('/product/ginger-fizz-3pack');
  // Fail in 10s with a readable message if the catalogue has no subscription
  // prices for this pack (a stale scripts/catalog.snapshot.json does exactly
  // that, and a bare click() only ever reports a 60s timeout on CI).
  await expect(page.getByTestId('plan-weekly')).toBeVisible();
  await page.getByTestId('plan-weekly').click();
  await expect(page).toHaveURL(/plan=weekly/);
  await page.evaluate(() => {
    (window as unknown as { __gallery: Element | null }).__gallery = document.querySelector('main img');
  });
  await page.locator('button').filter({ hasText: /^×6/ }).first().click();
  await expect(page).toHaveURL(/\/product\/ginger-fizz-6pack\?plan=weekly/);
  const same = await page.evaluate(
    () => document.querySelector('main img') === (window as unknown as { __gallery: Element | null }).__gallery,
  );
  expect(same).toBe(true);
  await expect(page.getByTestId('plan-weekly')).toBeVisible();
});
