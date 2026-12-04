import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  openRoleSession,
  rolePageButton,
  type PortalRole,
  waitForEnrolledLearner,
} from '../fixtures/rolePage';

const adminGroups = {
  'People & access': ['Families', 'Registrations', 'Access'],
  'Run classes': [
    'Calendar',
    'Master classes',
    'Class reminders',
    'Communications',
    'Student Work',
  ],
  'Academy setup': ['Teachers', 'Administrators', 'Venues', 'Syllabus & Resources', 'Messages'],
} as const;

const roleNavigation: Record<PortalRole, string[]> = {
  admin: ['Dashboard', 'People & access', 'Run classes', 'Academy setup', 'My Profile'],
  teacher: [
    'Dashboard',
    'My Classes',
    'My Students',
    'Student Work',
    'Syllabus & Resources',
    'Messages',
    'Teachers',
    'Administrators',
    'Venues',
    'My Profile',
  ],
  student: [
    'Dashboard',
    'My classes',
    'My learning',
    'My Syllabus',
    'Messages',
    'My academy',
    'My profile',
  ],
  guardian: [
    'Dashboard',
    'My classes',
    'My learning',
    'My Syllabus',
    'Messages',
    'My academy',
    'My profile',
  ],
};

const slug = (value: string) =>
  value
    .toLocaleLowerCase('en-GB')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

async function waitForPage(page: Page) {
  await expect(page.getByText('Loading section…')).toBeHidden();
  await expect(page.locator('main').last()).toBeVisible();
}

async function capture(page: Page, name: string) {
  await waitForPage(page);
  const snapshotName = slug(name);
  // These teacher attendance views have a small, repeatable
  // rasterization difference between local macOS 27 and the macOS 15 runner.
  // Keep the extra tolerance scoped to the two cross-academy attendance shots.
  const platformPixelTolerance =
    /^teacher-(?:sruti|raagasudha)-my-(?:students-my-students-sections-attendance|profile)$/.test(
      snapshotName,
    )
      ? 0.021
      : undefined;
  await expect(page).toHaveScreenshot(`${snapshotName}.png`, {
    animations: 'disabled',
    ...(platformPixelTolerance === undefined ? {} : { maxDiffPixelRatio: platformPixelTolerance }),
  });
}

async function captureAndVisitTabs(
  page: Page,
  role: PortalRole,
  workspace: string,
  pageName: string,
  tabScope: Locator = page.locator('main'),
) {
  await capture(page, `${role}-${workspace}-${pageName}`);

  // Cover both ARIA tabs and the existing button-based tabs used in the
  // registration and operations screens. Admin's group tabs are handled by
  // the primary-navigation matrix below because they change the page itself.
  const tabs = tabScope.locator(
    [
      '[role="tablist"]:not(.admin-page-tabs) [role="tab"]',
      '.reg-tabs > button',
      '.ops-tabs > button',
      '.tw-tabs > button',
    ].join(', '),
  );
  const count = await tabs.count();

  for (let index = 0; index < count; index++) {
    const tab = tabs.nth(index);
    if (!(await tab.isVisible())) continue;

    const label = (await tab.innerText()).replace(/\s+/g, ' ').trim();
    if (!label) continue;

    await tab.click();
    if ((await tab.getAttribute('role')) === 'tab')
      await expect(tab).toHaveAttribute('aria-selected', 'true');
    else await expect(tab).toHaveClass(/active/);

    const tablist = tab.locator(
      'xpath=ancestor::*[@role="tablist" or contains(@class,"reg-tabs") or contains(@class,"ops-tabs") or contains(@class,"tw-tabs")][1]',
    );
    const tablistName =
      (await tablist.getAttribute('aria-label')) ||
      (await tablist.getAttribute('class')) ||
      'section';
    await capture(page, `${role}-${workspace}-${pageName}-${tablistName}-${label}`);
  }
}

async function navButton(page: Page, label: string) {
  const button = page.getByRole('button', { name: label, exact: true });
  await expect(button, `Primary navigation should include ${label}`).toBeVisible();
  return button;
}

async function assertNavigationLabels(page: Page, role: PortalRole, expected: string[]) {
  for (const label of expected) {
    await expect(
      await rolePageButton(page, role, label),
      `${role} navigation should include ${label}`,
    ).toBeVisible();
  }
}

async function visitAdminGroup(page: Page, workspace: string, group: keyof typeof adminGroups) {
  const button = await navButton(page, group);
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  const labels = [
    ...adminGroups[group],
    ...(group === 'Academy setup' && workspace === 'raagasudha' ? ['Fees'] : []),
  ];
  const navigation = page.getByRole('navigation', { name: `${group} navigation` });
  const links = navigation.getByRole('button');
  await expect(links).toHaveCount(labels.length);

  for (const label of labels) {
    const link = navigation.getByRole('button', { name: label, exact: true });
    await link.click();
    await expect(link).toHaveClass(/active|nav-active/);
    await captureAndVisitTabs(page, 'admin', workspace, label);
  }
}

async function visitDirectPage(page: Page, role: PortalRole, workspace: string, label: string) {
  const button =
    role === 'admin' ? await navButton(page, label) : await rolePageButton(page, role, label);
  await button.click();
  await captureAndVisitTabs(page, role, workspace, label);
}

async function selectAcademy(page: Page, institution: 'raaga' | 'sruti') {
  await page.getByRole('button', { name: 'Choose workspace' }).click();
  const label = institution === 'raaga' ? 'Raagasudha' : 'Śruti Vedam';
  await page
    .getByRole('group', { name: 'Select an institution' })
    .getByRole('button')
    .filter({ hasText: label })
    .click();
  await expect(page.getByRole('button', { name: 'Choose workspace' })).toContainText(label);
}

async function visitRoleNavigation(page: Page, role: PortalRole, workspace: string) {
  if (role === 'admin') {
    await visitDirectPage(page, role, workspace, 'Dashboard');
    await visitAdminGroup(page, workspace, 'People & access');
    await visitAdminGroup(page, workspace, 'Run classes');
    await visitAdminGroup(page, workspace, 'Academy setup');
    await expect(page.getByRole('button', { name: 'Systems', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'WhatsApp pairing', exact: true })).toHaveCount(
      0,
    );
    await visitDirectPage(page, role, workspace, 'My Profile');
    return;
  }

  await assertNavigationLabels(page, role, roleNavigation[role]);
  for (const label of roleNavigation[role]) await visitDirectPage(page, role, workspace, label);
}

test.describe('complete role navigation and tab visual regression', () => {
  test('Śruti-only administrator can open every page and tab', async ({ page }) => {
    test.setTimeout(180_000);
    await openRoleSession(page, 'admin', undefined, 'sruti');
    await visitRoleNavigation(page, 'admin', 'sruti');
  });

  test('Raagasudha-only administrator can open every page and tab', async ({ page }) => {
    test.setTimeout(180_000);
    await openRoleSession(page, 'admin', undefined, 'raaga');
    await visitRoleNavigation(page, 'admin', 'raagasudha');
  });

  test('dual-academy administrator can open every page and tab in both workspaces', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await openRoleSession(page, 'admin', undefined, 'both');
    await visitDirectPage(page, 'admin', 'combined', 'Dashboard');
    await selectAcademy(page, 'sruti');
    await visitRoleNavigation(page, 'admin', 'sruti');
    await selectAcademy(page, 'raaga');
    await visitRoleNavigation(page, 'admin', 'raagasudha');
  });

  test('data-backed student and class detail tabs are reachable', async ({ page }) => {
    test.setTimeout(90_000);
    await openRoleSession(page, 'admin', 'detail-tabs');
    await selectAcademy(page, 'sruti');

    const people = await navButton(page, 'People & access');
    if ((await people.getAttribute('aria-expanded')) !== 'true') await people.click();
    await page
      .getByRole('navigation', { name: 'People & access navigation' })
      .getByRole('button', { name: 'Families', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Open student profile: Visual Fixture Student' })
      .click();
    await expect(page.locator('main .reg-tabs')).toBeVisible();
    await captureAndVisitTabs(page, 'admin', 'sruti', 'student-detail');

    await (await navButton(page, 'Master classes')).click();
    const classTile = page.getByRole('button', { name: /Visual Fixture Class/ });
    await expect(classTile).toBeVisible();
    await classTile.click();
    await expect(page.getByRole('tablist', { name: 'Class details sections' })).toBeVisible();
    await captureAndVisitTabs(
      page,
      'admin',
      'sruti',
      'class-detail',
      page.locator('.sadhana-master-editor'),
    );
  });

  for (const role of ['teacher', 'student'] as const) {
    test(`${role} with both academies can open every page and tab in Śruti then Raagasudha`, async ({
      page,
    }) => {
      test.setTimeout(300_000);
      await openRoleSession(page, role, undefined, 'both');
      await waitForEnrolledLearner(page, role);
      await selectAcademy(page, 'sruti');
      await visitRoleNavigation(page, role, 'sruti');
      await selectAcademy(page, 'raaga');
      await visitRoleNavigation(page, role, 'raagasudha');
    });
  }
});
