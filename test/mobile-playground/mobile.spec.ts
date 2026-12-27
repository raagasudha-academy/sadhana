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
  await page.getByRole('textbox', { name: 'Email address or username' }).fill('demo@example.com');
  await page.getByLabel('Password').fill('preview-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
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

test('keeps content, cards and navigation inside the viewport at responsive widths', async ({
  page,
}) => {
  for (const width of [320, 390, 768, 1024]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/?preview=admin-multi');
    await expect(page.getByRole('heading', { name: 'Hello, Mohana Kamanooru' })).toBeVisible();
    await page.getByRole('button', { name: 'People' }).click();
    const card = page.locator('.mobile-card.mobile-list-row').first();
    await expect(card).toBeVisible();
    const measurements = await card.evaluate((element) => {
      const card = element.getBoundingClientRect();
      const heading = element.querySelector('h2')!.getBoundingClientRect();
      const content = element.closest('.mobile-content')!.getBoundingClientRect();
      return {
        cardLeft: card.left,
        cardRight: card.right,
        textInset: heading.left - card.left,
        contentLeft: content.left,
        contentRight: content.right,
        pageWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
      };
    });
    expect(measurements.pageWidth).toBeLessThanOrEqual(measurements.viewportWidth);
    expect(measurements.cardLeft - measurements.contentLeft).toBeGreaterThanOrEqual(16);
    expect(measurements.contentRight - measurements.cardRight).toBeGreaterThanOrEqual(16);
    expect(measurements.textInset).toBeGreaterThanOrEqual(16);
  }
});

test('admin reviews registrations and sees RSVP details on mobile', async ({ page }) => {
  await page.goto('/?preview=admin-multi');
  await page.getByRole('button', { name: 'Manage', exact: true }).click();
  await page.getByRole('button', { name: /Registrations/ }).click();
  await page.getByRole('button', { name: /Kavya Rao/ }).click();
  await expect(page.getByRole('heading', { name: 'Kavya Rao' })).toBeVisible();
  await expect(page).toHaveScreenshot('admin-registration-review.png');
  await page.getByRole('button', { name: 'Approve application' }).click();
  await expect(page.getByRole('alertdialog', { name: 'Approve application?' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm approval' }).click();
  await expect(page.getByRole('status')).toContainText('Application approved');
  await page.getByRole('button', { name: /Back to Manage/ }).click();
  await page.getByRole('button', { name: /RSVPs/ }).click();
  await expect(page.getByText('Asha Rao')).toBeVisible();
  await expect(page.getByText('RSVP · Attending')).toBeVisible();
  await expect(page.getByText('Note · Joining online')).toBeVisible();
  await expect(page).toHaveScreenshot('admin-rsvp-details.png');
  await page.getByRole('combobox', { name: 'Response', exact: true }).selectOption('not_attending');
  await expect(page.getByText('Ravi Menon')).toBeVisible();
  await expect(page.getByText('Asha Rao')).toHaveCount(0);
});
