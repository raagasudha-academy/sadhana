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

test('Systems navigation is hidden from regular administrators', async ({ page }) => {
  await openRoleSession(page, 'admin', undefined, 'both');
  await expect(page.getByRole('button', { name: 'Systems', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'WhatsApp pairing', exact: true })).toHaveCount(0);
});

test('Systems navigation expands and collapses for super administrators', async ({ page }) => {
  await openRoleSession(page, 'admin', undefined, 'both', true);
  const systems = page.getByRole('button', { name: 'Systems', exact: true });
  await expect(systems).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('navigation', { name: 'Systems navigation' })).toBeVisible();

  await systems.click();
  await expect(systems).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('navigation', { name: 'Systems navigation' })).toHaveCount(0);

  await systems.click();
  await expect(systems).toHaveAttribute('aria-expanded', 'true');
  await expect(
    page.getByRole('navigation', { name: 'Systems navigation' }).getByRole('button', {
      name: 'WhatsApp pairing',
      exact: true,
    }),
  ).toBeVisible();
});
