import { expect, test, type Page } from '@playwright/test';

async function openTeacherPage(page: Page, name: string) {
  await page.goto('/e2e-fixtures/roles.html?scenario=mobile-parity&scope=sruti&role=teacher');
  await page.getByRole('button', { name: 'Toggle menu' }).click();
  const group = page.getByRole('button', { name: 'My Teaching', exact: true });
  if ((await group.getAttribute('aria-expanded')) !== 'true') await group.click();
  await page
    .getByRole('navigation', { name: 'My Teaching navigation' })
    .getByRole('button', { name, exact: true })
    .click();
}

async function expectInsideParent(page: Page, selector: string) {
  const measurements = await page.locator(selector).evaluateAll((elements) =>
    elements.map((element) => {
      const bounds = element.getBoundingClientRect();
      const parent = element.parentElement!.getBoundingClientRect();
      return {
        left: bounds.left,
        right: bounds.right,
        parentLeft: parent.left,
        parentRight: parent.right,
      };
    }),
  );
  expect(measurements.length).toBeGreaterThan(0);
  for (const box of measurements) {
    expect(box.left).toBeGreaterThanOrEqual(box.parentLeft - 1);
    expect(box.right).toBeLessThanOrEqual(box.parentRight + 1);
  }
}

for (const width of [320, 390, 616]) {
  test(`teacher forms and calendar fit a ${width}px phone`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openTeacherPage(page, 'My Students');
    const tabs = page.getByRole('navigation', { name: 'My Students sections' });
    await expect(tabs).toBeVisible();
    for (const name of ['My Students', 'Attendance', 'Class Notes', 'Assign Homework', 'History']) {
      await expect(tabs.getByRole('button', { name, exact: true })).toBeInViewport();
    }
    await tabs.getByRole('button', { name: 'Class Notes' }).click();
    await expect(page.getByLabel('Date', { exact: true })).toBeVisible();
    await expectInsideParent(page, '.tw-class-note-form input[type="date"]');
    await tabs.getByRole('button', { name: 'Assign Homework' }).click();
    await expect(page.getByLabel('Due date')).toBeVisible();
    await expectInsideParent(page, '.sv1276-hw-form input[type="date"]');
    await expectInsideParent(page, '.teacher-workspace .tw-tabs > button');
    await expect(page.getByRole('button', { name: 'Publish homework' })).toBeVisible();

    await page.getByRole('button', { name: 'Toggle menu' }).click();
    const group = page.getByRole('button', { name: 'My Teaching', exact: true });
    if ((await group.getAttribute('aria-expanded')) !== 'true') await group.click();
    await page
      .getByRole('navigation', { name: 'My Teaching navigation' })
      .getByRole('button', { name: 'My Classes', exact: true })
      .click();
    const calendarTabs = page.getByRole('tablist', { name: 'My Classes sections' });
    await expect(calendarTabs).toBeVisible();
    for (const tab of await calendarTabs.getByRole('tab').all()) await expect(tab).toBeInViewport();
    await expect(page.locator('.calendar-surface .week-col')).toHaveCount(7);
    await expectInsideParent(page, '.calendar-surface .week-col');
    const layout = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
    }));
    expect(layout.width).toBeLessThanOrEqual(layout.viewport);
  });
}
