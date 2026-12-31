import { expect, test } from '@playwright/test';

for (const [name, width, height] of [['wide', 1500, 1049], ['laptop', 1280, 720], ['narrow', 1000, 700]] as const)
  test(`login panel fits a ${name} screen`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/login');
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await page.waitForTimeout(2500); // entrance animation
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `test-results/shots/login-${name}.png` });
  });
