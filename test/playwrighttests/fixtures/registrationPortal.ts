import { expect, type Page } from '@playwright/test';

export async function openFamiliesAndStudents(page: Page) {
  const peopleAccess = page.getByRole('button', { name: 'People & access', exact: true });
  const viewportWidth = await page.evaluate(() => document.documentElement.clientWidth);
  if (viewportWidth <= 1024 || !(await peopleAccess.isVisible()))
    await page.getByRole('button', { name: 'Toggle menu' }).click();
  if ((await peopleAccess.getAttribute('aria-expanded')) !== 'true') await peopleAccess.click();
  const navigation = page.getByRole('navigation', { name: 'People & access navigation' });
  await navigation.getByRole('button', { name: 'Families', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Families' })).toBeVisible();
}
