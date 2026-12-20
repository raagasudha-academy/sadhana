import { expect, test } from '@playwright/test';

for (const width of [320, 390, 430, 760]) {
  test(`sign-in stays stable on a ${width}px phone`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/e2e-fixtures/auth-layout.html');
    await expect(page.getByRole('heading', { name: 'Sign in to Sadhana' })).toBeVisible();
    const header = page.locator('.auth-brand-panel');
    const initial = await header.boundingBox();
    expect(initial).not.toBeNull();
    expect(initial!.x).toBe(0);
    expect(initial!.width).toBe(width);
    await expect(header).toHaveCSS('background-color', 'rgb(19, 43, 77)');
    await expect(header).toHaveCSS('background-image', 'none');
    const email = page.getByLabel(/email address or username/i);
    const password = page.getByLabel('Password', { exact: true });
    await expect(email).toHaveCSS('font-size', '16px');
    await expect(password).toHaveCSS('font-size', '16px');
    await email.focus();
    await page.setViewportSize({ width, height: 480 });
    await password.focus();
    const layout = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
      scrollX: window.scrollX,
      headerHeight: document.querySelector('.auth-brand-panel')!.getBoundingClientRect().height,
    }));
    expect(layout.width).toBeLessThanOrEqual(layout.viewport);
    expect(layout.scrollX).toBe(0);
    expect(layout.headerHeight).toBe(initial!.height);
    await expect(page.getByRole('button', { name: /^Sign in$/ })).toBeVisible();
  });
}
