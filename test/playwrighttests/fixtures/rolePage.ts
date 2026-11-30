import { expect, type Page } from '@playwright/test';

export type PortalRole = 'admin' | 'teacher' | 'student' | 'guardian';

export async function openRoleSession(
  page: Page,
  role: PortalRole,
  scenario?: string,
  academyScope?: 'raaga' | 'sruti' | 'both',
) {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (
      url.hostname === '127.0.0.1' &&
      url.port === '4179' &&
      ['http:', 'ws:'].includes(url.protocol)
    )
      return route.continue();
    throw new Error(`E2E blocked unexpected network access: ${url.origin}`);
  });
  await page.clock.install({ time: new Date('2026-11-08T12:00:00Z') });
  const scenarioQuery = scenario ? `&scenario=${encodeURIComponent(scenario)}` : '';
  const scopeQuery = academyScope ? `&scope=${academyScope}` : '';
  await page.goto(`/e2e-fixtures/roles.html?role=${role}${scenarioQuery}${scopeQuery}`);
}

export async function waitForEnrolledLearner(page: Page, role: PortalRole) {
  if (role !== 'student' && role !== 'guardian') return;
  await expect(
    page.getByRole('heading', { name: /^(My Learning Dashboard|Family Dashboard)$/ }),
  ).toBeVisible();
}

export async function assertRolePage(page: Page, role: PortalRole, label: string) {
  const runtimeErrors: string[] = [];
  page.on('pageerror', (error) => runtimeErrors.push(error.message));
  await openRoleSession(page, role);
  await waitForEnrolledLearner(page, role);
  let link;
  if (role === 'admin') {
    const group =
      label === 'Dashboard'
        ? undefined
        : label === 'My Profile'
          ? 'My Profile'
          : ['Families & Students', 'Website Registrations', 'Account Access'].includes(label)
            ? 'Manage people'
            : [
                  'Calendar',
                  'Classes & Timetable',
                  'Master classes',
                  'Class reminders',
                  'Communications',
                  'Student Work',
                ].includes(label)
              ? 'Run classes'
              : [
                    'Teachers',
                    'Administrators',
                    'Venues',
                    'Syllabus & Resources',
                    'Messages',
                    'Settings',
                    'Fees',
                  ].includes(label)
                ? 'Academy setup'
                : undefined;
    if (group === 'My Profile') {
      link = page.getByRole('button', { name: 'My Profile', exact: true });
    } else if (group) {
      const groupButton = page.getByRole('button', { name: group, exact: true });
      await expect(groupButton, `${role} navigation should include ${group}`).toBeVisible();
      if ((await groupButton.getAttribute('aria-expanded')) !== 'true') await groupButton.click();
      link = page
        .getByRole('navigation', { name: `${group} navigation` })
        .getByRole('button', { name: label, exact: true });
    } else {
      link = page
        .getByRole('navigation', { name: 'Overview navigation' })
        .getByRole('button', { name: label, exact: true });
    }
  } else {
    link = page
      .getByRole('navigation', { name: 'Primary navigation' })
      .getByRole('button', { name: label, exact: true });
  }
  await expect(link, `${role} navigation or section tabs should include ${label}`).toBeVisible();
  await link.click();
  if ((await link.getAttribute('role')) === 'tab')
    await expect(link).toHaveAttribute('aria-selected', 'true');
  else await expect(link).toHaveClass(/active|nav-active/);
  await expect(page.getByText('Loading section…')).toBeHidden();
  await expect(page.locator('main').last()).toBeVisible();
  const screenshotName = `${role}-${label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')}.png`;
  await expect(page).toHaveScreenshot(screenshotName, { animations: 'disabled' });
  expect(runtimeErrors, `${role} ${label} should not throw browser errors`).toEqual([]);
}
