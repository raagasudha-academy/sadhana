import { expect, test } from '@playwright/test';
import { openRoleSession } from '../../fixtures/rolePage';

test('admin Fees are available only in the Raagasudha workspace', async ({ page }) => {
  await openRoleSession(page, 'admin');
  const academySetup = page.getByRole('button', { name: 'Academy setup', exact: true });
  await expect(academySetup).toBeVisible();
  if ((await academySetup.getAttribute('aria-expanded')) !== 'true') await academySetup.click();

  let navigation = page.getByRole('navigation', { name: 'Academy setup navigation' });
  await expect(navigation.getByRole('button', { name: 'Fees', exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Choose workspace' }).click();
  await page.getByRole('button', { name: 'Raagasudha' }).click();
  const raagaAcademySetup = page.getByRole('button', { name: 'Academy setup', exact: true });
  if ((await raagaAcademySetup.getAttribute('aria-expanded')) !== 'true')
    await raagaAcademySetup.click();
  navigation = page.getByRole('navigation', { name: 'Academy setup navigation' });
  const feesLink = navigation.getByRole('button', { name: 'Fees', exact: true });
  await expect(feesLink).toBeVisible();
  await feesLink.click();
  await expect(page.getByRole('heading', { name: 'Fees' })).toBeVisible();

  await page.getByRole('button', { name: 'Choose workspace' }).click();
  await page.getByRole('button', { name: 'Śruti Vedam' }).click();
  await expect(
    page
      .getByRole('navigation', { name: 'Academy setup navigation' })
      .getByRole('button', { name: 'Fees', exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
});
