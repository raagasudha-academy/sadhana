import { expect, test } from '@playwright/test';

for (const width of [320, 390]) {
  test(`account controls remain tappable below the safe area at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/e2e-fixtures/roles.html?scenario=mobile-parity&scope=sruti&role=admin');
    const workspace = page.locator('.mobile-parity-workspace');
    await workspace.evaluate((element) =>
      (element as HTMLElement).style.setProperty('--mobile-safe-area-top', '60px'),
    );
    for (const name of [
      'Toggle menu',
      'Open My Profile',
      'Open notifications',
      'Sync live data',
      'Sign out of Sadhana',
    ]) {
      const button = page.getByRole('button', { name, exact: true });
      await expect(button).toBeVisible();
      const hit = await button.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return {
          top: rect.top,
          right: rect.right,
          viewport: window.innerWidth,
          clickable: !!target && element.contains(target),
        };
      });
      expect(hit.top).toBeGreaterThanOrEqual(60);
      expect(hit.right).toBeLessThanOrEqual(hit.viewport);
      expect(hit.clickable).toBe(true);
    }
    await page.getByRole('button', { name: 'Sign out of Sadhana' }).click();
    await expect(page.getByRole('alertdialog', { name: 'Sign out of Sadhana?' })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Open notifications' }).click();
    await expect(page.getByText('Notifications', { exact: true }).last()).toBeVisible();
  });
}
