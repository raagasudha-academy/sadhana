import { expect, test } from '@playwright/test';

for (const width of [1280, 390]) {
  test('group sources layout at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/e2e-fixtures/group-sources.html');
    await expect(page.getByRole('heading', { name: 'SwaraMitra group sources' })).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveCount(3);
    await expect(page.getByText('Google Sheet', { exact: true })).toBeVisible();
    const hasOverflow = () =>
      page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(await hasOverflow()).toBe(false);
    await page.getByRole('button', { name: 'Edit Choti Diwali' }).click();
    await expect(page.getByRole('heading', { name: 'Edit group' })).toBeVisible();
    await expect(page.getByLabel('WhatsApp group name')).toHaveValue('Choti Diwali');
    expect(await hasOverflow()).toBe(false);
  });
}
