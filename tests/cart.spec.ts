import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
});

test('add to cart from shop opens drawer and shows item', async ({ page }) => {
  const addBtn = page.getByTestId('add-to-cart');
  await addBtn.scrollIntoViewIfNeeded();
  await addBtn.click();

  await expect(page.getByTestId('cart-drawer')).toBeVisible();
  await expect(page.getByTestId('cart-items')).toContainText('Ginger Fizz');
  await expect(page.getByTestId('cart-checkout')).toBeVisible();
});

test('add to cart from product page opens global drawer', async ({ page }) => {
  await page.goto('/product/ginger-fizz');
  await expect(page.locator('h1')).toContainText('Ginger Fizz');

  await page.getByRole('button', { name: /add to cart/i }).first().click();

  await expect(page.getByTestId('cart-drawer')).toBeVisible({ timeout: 5_000 });
  await expect(page.getByTestId('cart-items')).toContainText('Ginger Fizz');
});

test('cart can be opened and closed via nav button and overlay or close button', async ({ page }) => {
  await page.getByTestId('add-to-cart').click();
  await expect(page.getByTestId('cart-drawer')).toBeVisible();

  // On desktop the drawer only covers the right edge, so the overlay is
  // clickable. Below sm it is full-width and covers the overlay entirely.
  const viewport = page.viewportSize();
  if ((viewport?.width ?? 1280) >= 640) {
    await page.getByTestId('cart-overlay').click();
  } else {
    await page.getByTestId('cart-close').click();
  }
  await expect(page.getByTestId('cart-drawer')).not.toBeVisible();

  // Reopen via nav
  await page.getByTestId('cart-button').click();
  await expect(page.getByTestId('cart-drawer')).toBeVisible();

  // Close via close button
  await page.getByTestId('cart-close').click();
  await expect(page.getByTestId('cart-drawer')).not.toBeVisible();
});

test('cart persists after reload', async ({ page }) => {
  await page.getByTestId('add-to-cart').click();
  await expect(page.getByTestId('cart-items')).toContainText('Ginger Fizz');

  await page.reload();
  await page.getByTestId('cart-button').click();
  await expect(page.getByTestId('cart-items')).toContainText('Ginger Fizz');
});

test('cart quantity can be increased and decreased', async ({ page }) => {
  await page.getByTestId('add-to-cart').click();

  const item = page.getByTestId(/^cart-item-/).first();
  const increase = item.getByRole('button', { name: /increase quantity/i });
  const decrease = item.getByRole('button', { name: /decrease quantity/i });

  await expect(page.getByTestId('cart-count')).toHaveText('1');

  await increase.click();
  await expect(page.getByTestId('cart-count')).toHaveText('2');

  await decrease.click();
  await expect(page.getByTestId('cart-count')).toHaveText('1');
});

test('removing the last item shows empty cart', async ({ page }) => {
  await page.getByTestId('add-to-cart').click();

  const item = page.getByTestId(/^cart-item-/).first();
  await item.getByRole('button', { name: /remove .* from cart/i }).click();

  await expect(page.getByTestId('cart-items')).not.toBeAttached();
  await expect(page.getByText(/your cart is empty/i)).toBeVisible();
});

test('cart drawer does not show payment method selector', async ({ page }) => {
  await page.getByTestId('add-to-cart').click();
  await expect(page.getByTestId('cart-drawer')).toBeVisible();
  await expect(page.getByText(/Card \/ PromptPay/i)).not.toBeVisible();
  await expect(page.getByText(/Cash on Delivery/i)).not.toBeVisible();
});

test('cart closes when navigating to a product page', async ({ page }) => {
  await page.getByTestId('add-to-cart').click();
  await expect(page.getByTestId('cart-drawer')).toBeVisible();

  // Click the product image in the cart to navigate via client-side routing
  await page.getByTestId(/^cart-item-/).first().locator('img').first().click();

  await expect(page).toHaveURL(/\/product\//);
  await expect(page.locator('h1')).toContainText('Ginger Fizz');
  // Viewing a product intentionally dismisses the drawer so the PDP is usable.
  await expect(page.getByTestId('cart-drawer')).toBeHidden();
  await expect(page.getByTestId('cart-overlay')).toBeHidden();
});

test('mobile viewport: add to cart and view drawer', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/');
  await page.getByTestId('add-to-cart').click();
  await expect(page.getByTestId('cart-drawer')).toBeVisible();
  await expect(page.getByTestId('cart-checkout')).toBeVisible();
});

test('small phone cart keeps quantity controls usable without horizontal scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.getByTestId('add-to-cart').click();
  const drawer = page.getByTestId('cart-drawer');
  await expect(drawer).toBeVisible();
  const increase = drawer.getByRole('button', { name: /increase quantity/i }).first();
  await increase.click();
  await drawer.getByRole('button', { name: /decrease quantity/i }).first().click();
  await expect(increase).toBeEnabled();
  expect(await drawer.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await drawer.getByTestId('cart-checkout').scrollIntoViewIfNeeded();
  await expect(drawer.getByTestId('cart-checkout')).toBeInViewport();
});
