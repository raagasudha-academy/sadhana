import { expect, test } from '@playwright/test';
import { openRoleSession } from '../../fixtures/rolePage';

test('admin navigation omits the redundant Academy Settings page', async ({ page }) => {
  await openRoleSession(page, 'admin', undefined, 'both');
  await expect(page.getByRole('button', { name: 'Academy setup', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Academy setup', exact: true }).click();
  const academyNavigation = page.getByRole('navigation', { name: 'Academy setup navigation' });
  await expect(
    academyNavigation.getByRole('button', { name: 'Settings', exact: true }),
  ).toHaveCount(0);
});
