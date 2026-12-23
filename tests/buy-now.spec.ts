import { test, expect } from '@playwright/test';

for (const prefix of ['', '/th']) {
  test(`Buy Now waits for activation and recovers after failure on ${prefix || 'English'}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    let requests = 0;
    await page.route('**/api/checkout*', async route => {
      requests++;
      await route.fulfill({ status: 400, json: { error: 'Test checkout unavailable', code: 'ITEM_UNAVAILABLE' } });
    });
    await page.goto(prefix + '/product/ginger-fizz-3pack');
    const buy = page.getByTestId('buy-now');
    await buy.hover();
    await buy.focus();
    await expect(buy).toBeFocused();
    expect(requests).toBe(0);
    await buy.press('Enter');
    await expect.poll(() => requests).toBe(1);
    await expect(buy).toBeEnabled();
    await buy.click();
    await expect.poll(() => requests).toBe(2);
    await expect(buy).toBeEnabled();
  });
}
