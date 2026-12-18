import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-18T12:00:00Z'));
});

test('administrator switches academy using the mobile sheet', async ({ page }) => {
  await page.goto('/?preview=admin-multi');
  await expect(page.getByRole('heading', { name: 'Hello, Mohana Kamanooru' })).toBeVisible();
  const picker = page.getByRole('button', { name: /Academy Raaga Sudha/ });
  await expect(page).toHaveScreenshot('admin-academy-closed.png');
  await picker.click();
  const sheet = page.getByRole('dialog', { name: 'Select academy' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Raaga Sudha' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page).toHaveScreenshot('admin-academy-open.png');
  await sheet.getByRole('button', { name: 'Śruti' }).click();
  await expect(page.getByRole('button', { name: /Academy Śruti/ })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Śruti · Carnatic Vocal — Online Beginners' }),
  ).toBeVisible();
});

test('single academy shows a label and teacher navigation works', async ({ page }) => {
  await page.goto('/?preview=teacher');
  await expect(page.getByRole('heading', { name: 'Hello, Ananya Rao' })).toBeVisible();
  await expect(page.getByText('Raaga Sudha', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Academy/ })).toHaveCount(0);
  await expect(page).toHaveScreenshot('teacher-home.png');
  for (const [tab, heading] of [
    ['Classes', 'My classes'],
    ['Students', 'My students'],
    ['Work', 'Homework'],
  ]) {
    await page.getByRole('button', { name: tab, exact: true }).click();
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: /Practise the opening phrase/ }).click();
  await expect(page.getByText('Practised the opening phrase.')).toBeVisible();
});

test('student chooses academy before a linked profile', async ({ page }) => {
  await page.goto('/?preview=student-multi');
  await expect(page.getByRole('heading', { name: 'Hello, Mohana' })).toBeVisible();
  await page.getByRole('button', { name: /Academy Raaga Sudha/ }).click();
  await page
    .getByRole('dialog', { name: 'Select academy' })
    .getByRole('button', { name: 'Śruti' })
    .click();
  await expect(page.getByRole('button', { name: /Academy Śruti/ })).toBeVisible();
  await expect(page.getByLabel('Viewing profile')).toContainText('Śruti');
  await expect(page.getByLabel('Viewing profile')).not.toContainText('Raaga Sudha');
});

test('authentication screens and sign-out confirmation', async ({ page }) => {
  await page.goto('/?preview=signin');
  await expect(page.getByRole('heading', { name: 'Sign in to Sadhana' })).toBeVisible();
  await expect(page).toHaveScreenshot('sign-in.png');
  await page.getByRole('button', { name: /Continue to sign in/ }).click();
  await expect(page.getByRole('heading', { name: 'Hello, Ananya Rao' })).toBeVisible();
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign out of Sadhana?' })).toBeVisible();
  await expect(page).toHaveScreenshot('sign-out.png');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to Sadhana' })).toBeVisible();
});
