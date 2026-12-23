import { expect, test } from '@playwright/test';

test('Thai pack links preserve the new pack, plan and campaign on reload', async ({ page }) => {
  await page.goto('/th/product/ginger-fizz-3pack?utm_content=test');
  await page.getByTestId('plan-weekly').click();
  await page.getByRole('radio').last().click();
  await expect(page).toHaveURL(/ginger-fizz-6pack\?utm_content=test&plan=weekly/);
  const selected = await page.getByTestId('product-price').innerText();
  await page.reload();
  await expect(page.getByTestId('plan-weekly')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('product-price')).toHaveText(selected);
});

for (const prefix of ['', '/th']) {
  test('mobile actions and gallery on ' + (prefix || 'English'), async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(prefix + '/product/ginger-fizz-3pack');
    await expect(page.getByTestId('sticky-buy-now')).toBeInViewport();
    await expect(page.getByTestId('sticky-add-to-cart')).toBeInViewport();
    await page.locator('button.cursor-zoom-in').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('img')).toHaveCount(1);
    await page.keyboard.press('ArrowRight');
    await expect(dialog.locator('img')).toHaveAttribute('alt', /photo 2/);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
}

test('mixed cart explains both payments before checkout', async ({ page }) => {
  await page.goto('/product/ginger-fizz');
  const add = page.getByRole('button', { name: /add to cart/i }).first();
  await add.click();
  await page.getByTestId('cart-close').click();
  await page.getByTestId('plan-weekly').click();
  await add.click();
  const summary = page.getByTestId('split-summary');
  await expect(summary).toContainText('฿140');
  await expect(summary).toContainText('฿119');
  await expect(page.getByTestId('cart-checkout')).toHaveText('Pay for one-time items');
});

test('the cart sends one checkout request on activation, without a speculative request', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
  const requests: boolean[] = [];
  await page.route('**/api/checkout*', async route => {
    requests.push(!!route.request().postDataJSON().prefetch);
    await route.fulfill({ status: 400, json: { code: 'ITEM_UNAVAILABLE', error: 'Test' } });
  });
  await page.goto('/product/ginger-fizz');
  await page.getByRole('button', { name: /add to cart/i }).first().click();
  await page.getByTestId('cart-checkout').click();
  await expect(page.getByTestId('cart-drawer').getByRole('alert')).toContainText('no longer available');
  expect(requests).toEqual([false]);
});

test('a shorter pack gallery opens safely after viewing the last six-pack photo', async ({ page }) => {
  await page.goto('/product/ginger-fizz-6pack');
  await page.getByRole('button', { name: /photo 9$/i }).click();
  await page.getByRole('radio').filter({ hasText: /×3/ }).click();
  await expect(page).toHaveURL(/ginger-fizz-3pack/);
  await page.locator('button.cursor-zoom-in').click();
  await expect(page.getByRole('dialog').locator('img')).toHaveAttribute('alt', /photo 1$/);
});
