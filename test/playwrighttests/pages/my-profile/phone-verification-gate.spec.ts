import { expect, test } from '@playwright/test';
import { openRoleSession } from '../../fixtures/rolePage';

test('student must verify their phone before using Sadhana', async ({ page }) => {
  await openRoleSession(page, 'student', 'phone-unverified');

  await expect(
    page.getByRole('heading', { name: 'Verify your phone number to continue' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Verify your mobile number' })).toBeVisible();
  await expect(page.getByLabel('Mobile number')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send SMS code' })).toBeVisible();
  await expect(page).toHaveScreenshot('student-phone-verification-gate.png', {
    animations: 'disabled',
    fullPage: true,
  });
});
