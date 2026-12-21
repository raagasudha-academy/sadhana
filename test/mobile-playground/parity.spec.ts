import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-18T12:00:00Z'));
});

const url = (role: string) =>
  '/e2e-fixtures/roles.html?scenario=mobile-parity&scope=sruti&role=' + role;

test('administrator manages linked and unused venues', async ({ page }) => {
  await page.goto(url('admin'));
  await page.getByRole('button', { name: 'Toggle menu' }).click();
  await page.getByRole('button', { name: 'Academy setup' }).click();
  await page.getByRole('button', { name: 'Venues', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Teaching venues' })).toBeVisible();
  await expect(page.getByText('Fixture Hall')).toBeVisible();
  await expect(page).toHaveScreenshot('shared-admin-venues.png');
  await expect(page.getByRole('button', { name: 'Archive Fixture Hall' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete Fixture Hall' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit Fixture Hall' }).click();
  await page.getByPlaceholder('e.g. Community Hall').fill('Updated Hall');
  await page.getByRole('button', { name: /save venue/i }).click();
  await expect(page.getByText('Updated Hall')).toBeVisible();
  await page.getByRole('button', { name: 'Archive Updated Hall' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /archive/i })
    .last()
    .click();
  await page.getByRole('button', { name: 'Restore Updated Hall' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /restore/i })
    .last()
    .click();
  await page.getByRole('button', { name: 'Delete Unused Hall' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /delete/i })
    .last()
    .click();
  await expect(page.getByText('Unused Hall')).toHaveCount(0);
  await page.getByRole('button', { name: 'Add venue' }).click();
  await page.getByPlaceholder('e.g. Community Hall').fill('New Hall');
  await page.getByPlaceholder('e.g. Durham').fill('Durham');
  await page.getByPlaceholder(/Full address/).fill('3 Test Street');
  await page
    .getByRole('dialog', { name: 'Add a venue' })
    .getByRole('button', { name: 'Add venue' })
    .click();
  await expect(page.getByText('New Hall')).toBeVisible();
});

test('teacher can see venues without administrative write controls', async ({ page }) => {
  await page.goto(url('teacher'));
  await page.getByRole('button', { name: 'Toggle menu' }).click();
  await page.getByRole('button', { name: 'My Academy' }).click();
  await page.getByRole('button', { name: 'Venues', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Teaching venues' })).toBeVisible();
  await expect(page.getByText('Fixture Hall')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add venue' })).toHaveCount(0);
});

for (const role of ['student', 'guardian']) {
  test(role + ' can navigate the full learner portal', async ({ page }) => {
    await page.goto(url(role));
    await page.getByRole('button', { name: 'Toggle menu' }).click();
    await page.getByRole('button', { name: 'Learning', exact: true }).click();
    await expect(page.getByRole('button', { name: 'My classes', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'My learning', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'My Syllabus', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'My Syllabus', exact: true }).click();
    await expect(page.getByRole('heading', { name: /syllabus|resources/i }).first()).toBeVisible();
  });
}

for (const width of [320, 390, 616]) {
  test(`learner homework and section tabs stay in view at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    await page.goto(url('student'));
    await page.getByRole('button', { name: 'Toggle menu' }).click();
    const learning = page.getByRole('button', { name: 'Learning', exact: true });
    if ((await learning.getAttribute('aria-expanded')) !== 'true') await learning.click();
    await page.getByRole('button', { name: 'My learning', exact: true }).click();
    await expect(page.getByText('Sarali Varisai — Week 1')).toBeVisible();
    const checkLayout = async () => {
      const layout = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        viewport: window.innerWidth,
        scrollX: window.scrollX,
        headingLeft: document.querySelector('.sv1277-page-heading')?.getBoundingClientRect().left,
        contentLeft: document.querySelector('.learner-workspace')?.getBoundingClientRect().left,
        cards: Array.from(document.querySelectorAll('.sv1278-assignment')).map((card) => {
          const { left, right } = card.getBoundingClientRect();
          return { left, right };
        }),
      }));
      expect(layout.scrollWidth).toBeLessThanOrEqual(layout.viewport);
      expect(layout.scrollX).toBe(0);
      expect(layout.headingLeft).toBeGreaterThanOrEqual(0);
      expect(layout.contentLeft).toBeGreaterThanOrEqual(0);
      for (const card of layout.cards) {
        expect(card.left).toBeGreaterThanOrEqual(0);
        expect(card.right).toBeLessThanOrEqual(layout.viewport);
      }
    };
    await checkLayout();
    for (const tab of ['Practice & feedback', 'Class Notes', 'Homework']) {
      await page.getByRole('button', { name: tab, exact: true }).click();
      await checkLayout();
    }
    await expect(page.getByText('Slow practice exercise')).toBeVisible();
  });
}

for (const width of [320, 390, 616]) {
  test(`homework opens as a full screen and submits at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    await page.goto(url('student'));
    await page.getByRole('button', { name: 'Toggle menu' }).click();
    const learning = page.getByRole('button', { name: 'Learning', exact: true });
    if ((await learning.getAttribute('aria-expanded')) !== 'true') await learning.click();
    await page.getByRole('button', { name: 'My learning', exact: true }).click();
    await page.getByRole('button', { name: /Slow practice exercise/ }).click();
    const screen = page.getByRole('dialog', { name: 'Homework details' });
    await expect(screen).toBeVisible();
    await expect(screen.getByRole('button', { name: 'Back' })).toBeFocused();
    const box = await screen.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBe(0);
    expect(box!.width).toBe(width);
    expect(box!.height).toBe(780);
    await expect(screen.getByText("Teacher's instructions")).toBeVisible();
    await expect(screen.getByRole('button', { name: 'Submit homework' })).toBeDisabled();
    await screen.getByLabel('Written answer').fill('My practice response');
    await expect(screen.getByRole('button', { name: 'Submit homework' })).toBeInViewport();
    await screen.getByRole('button', { name: 'Submit homework' }).click();
    await page.getByRole('button', { name: 'Confirm submission' }).click();
    await expect(screen.locator('.sv1291-homework-status')).toHaveText('Submitted');
    await screen.getByRole('button', { name: 'Back' }).click();
    await expect(screen).toHaveCount(0);
  });
}

test.describe('desktop homework', () => {
  test.use({ isMobile: false, hasTouch: false, viewport: { width: 1200, height: 800 } });
  test('retains the side panel', async ({ page }) => {
    await page.goto(url('student'));
    await page.getByRole('button', { name: 'My learning', exact: true }).click();
    await page.getByRole('button', { name: /Slow practice exercise/ }).click();
    const screen = page.getByRole('dialog', { name: 'Homework details' });
    await expect(screen).toBeVisible();
    const box = await screen.boundingBox();
    expect(box!.width).toBeLessThan(1200);
    await expect(screen.getByRole('button', { name: 'Back' })).toBeHidden();
    await screen.getByRole('button', { name: 'Close homework details' }).click();
    await expect(screen).toHaveCount(0);
  });
});

test('administrator navigation includes all authorised workspace sections', async ({ page }) => {
  await page.goto(url('admin') + '&superAdmin=true');
  await page.getByRole('button', { name: 'Toggle menu' }).click();
  for (const [group, items] of [
    ['People & access', ['Families', 'Registrations', 'Access']],
    [
      'Run classes',
      ['Calendar', 'Master classes', 'Class reminders', 'Communications', 'Student Work'],
    ],
    ['Academy setup', ['Teachers', 'Administrators', 'Venues', 'Syllabus & Resources', 'Messages']],
    ['Systems', ['WhatsApp pairing', 'WhatsApp Group Sources']],
  ] as const) {
    const toggle = page.getByRole('button', { name: group, exact: true });
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
    for (const item of items)
      await expect(page.getByRole('button', { name: item, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('button', { name: 'Fees', exact: true })).toHaveCount(0);
});

test('teacher navigation exposes teaching and academy sections', async ({ page }) => {
  await page.goto(url('teacher'));
  await page.getByRole('button', { name: 'Toggle menu' }).click();
  for (const [group, items] of [
    ['My Teaching', ['My Classes', 'My Students', 'Student Work', 'Syllabus & Resources']],
    ['My Academy', ['Teachers', 'Administrators', 'Venues']],
    ['Connect', ['Messages']],
  ] as const) {
    const toggle = page.getByRole('button', { name: group, exact: true });
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
    for (const item of items)
      await expect(
        page
          .getByRole('navigation', { name: group + ' navigation' })
          .getByRole('button', { name: item, exact: true }),
      ).toBeVisible();
  }
});

test('Raaga administrators can access Fees', async ({ page }) => {
  await page.goto('/e2e-fixtures/roles.html?scenario=mobile-parity&scope=raaga&role=admin');
  await page.getByRole('button', { name: 'Toggle menu' }).click();
  await page.getByRole('button', { name: 'Academy setup' }).click();
  await expect(page.getByRole('button', { name: 'Fees', exact: true })).toBeVisible();
});

test('key administrator pages fit a narrow phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto(url('admin'));
  for (const [group, item] of [
    ['People & access', 'Families'],
    ['People & access', 'Registrations'],
    ['Run classes', 'Calendar'],
    ['Run classes', 'Master classes'],
    ['Academy setup', 'Venues'],
    ['Academy setup', 'Syllabus & Resources'],
  ] as const) {
    await page.getByRole('button', { name: 'Toggle menu' }).click();
    const toggle = page.getByRole('button', { name: group, exact: true });
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
    await page.getByRole('button', { name: item, exact: true }).first().click();
    await expect(page.locator('.app-main')).toBeVisible();
    const size = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
    }));
    expect(size.width, item + ' should fit the viewport').toBeLessThanOrEqual(size.viewport);
  }
});
