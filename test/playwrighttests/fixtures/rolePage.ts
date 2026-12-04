import { expect, type Page } from '@playwright/test';

export type PortalRole = 'admin' | 'teacher' | 'student' | 'guardian';

export async function openRoleSession(
  page: Page,
  role: PortalRole,
  scenario?: string,
  academyScope?: 'raaga' | 'sruti' | 'both',
  superAdmin = false,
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
  const superAdminQuery = superAdmin ? '&superAdmin=true' : '';
  await page.goto(
    `/e2e-fixtures/roles.html?role=${role}${scenarioQuery}${scopeQuery}${superAdminQuery}`,
  );
}

export async function waitForEnrolledLearner(page: Page, role: PortalRole) {
  if (role !== 'student' && role !== 'guardian') return;
  await expect(
    page.getByRole('heading', { name: /^(My Learning Dashboard|Family Dashboard)$/ }),
  ).toBeVisible();
}

const rolePageGroup: Record<Exclude<PortalRole, 'admin'>, Record<string, string>> = {
  teacher: {
    Dashboard: 'Overview',
    'My Classes': 'My Teaching',
    'My Students': 'My Teaching',
    'Student Work': 'My Teaching',
    'Syllabus & Resources': 'My Teaching',
    Teachers: 'My Academy',
    Administrators: 'My Academy',
    Venues: 'My Academy',
    Messages: 'Connect',
  },
  student: {
    Dashboard: 'Home',
    'My classes': 'Learning',
    'My learning': 'Learning',
    'My Syllabus': 'Learning',
    Messages: 'Connect',
    'My academy': 'Connect',
    'My profile': 'Account',
  },
  guardian: {
    Dashboard: 'Home',
    'My classes': 'Learning',
    'My learning': 'Learning',
    'My Syllabus': 'Learning',
    Messages: 'Connect',
    'My academy': 'Connect',
    'My profile': 'Account',
  },
};

export async function rolePageButton(page: Page, role: PortalRole, label: string) {
  if (role === 'admin')
    return page
      .getByRole('navigation', { name: 'Primary navigation' })
      .getByRole('button', { name: label, exact: true });

  const group = rolePageGroup[role][label];
  if (!group) return page.getByRole('button', { name: label, exact: true });

  if (group === 'Home' || group === 'Overview' || group === 'Account')
    return page
      .getByRole('navigation', { name: `${group} navigation` })
      .getByRole('button', { name: label, exact: true });

  const heading = page.getByRole('button', { name: group, exact: true });
  await expect(heading, `${role} navigation should include ${group}`).toBeVisible();
  if ((await heading.getAttribute('aria-expanded')) !== 'true') await heading.click();
  return page
    .getByRole('navigation', { name: `${group} navigation` })
    .getByRole('button', { name: label, exact: true });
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
          : ['Families', 'Registrations', 'Access'].includes(label)
            ? 'People & access'
            : [
                  'Calendar',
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
    link = await rolePageButton(page, role, label);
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
  const platformPixelTolerance = /^(?:admin|teacher)-my-profile\.png$/.test(screenshotName)
    ? 0.021
    : undefined;
  await expect(page).toHaveScreenshot(screenshotName, {
    animations: 'disabled',
    ...(platformPixelTolerance === undefined ? {} : { maxDiffPixelRatio: platformPixelTolerance }),
  });
  expect(runtimeErrors, `${role} ${label} should not throw browser errors`).toEqual([]);
}
