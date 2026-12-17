import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import AdminManagement from '../../../src/AdminManagement';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const record = {
  sub: 'other-sub',
  username: 'admin-one',
  displayName: 'Alex Teacher',
  firstName: 'Alex',
  lastName: 'Teacher',
  email: 'alex@example.test',
  institution: 'sruti',
  enabled: true,
  status: 'CONFIRMED',
};
function makeCloud(canManage = true) {
  return {
    staff: { role: 'admin', subject: 'owner-sub', adminInstitutions: ['sruti', 'raaga'] },
    api: {
      listAdministrators: vi.fn(async (institution: string) => ({
        records: institution === 'sruti' ? [record] : [],
        canManage,
      })),
      changeAdministratorAccess: vi.fn().mockResolvedValue({}),
      updateAdministratorProfile: vi.fn().mockResolvedValue({}),
      inviteAdministrator: vi.fn().mockResolvedValue({}),
    },
  } as any;
}
const change = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

test('loads a scoped directory and invites an administrator', async () => {
  const cloud = makeCloud();
  render(<AdminManagement cloud={cloud} workspace="sruti" />);
  await screen.findByText('Alex Teacher');
  expect(cloud.api.listAdministrators).toHaveBeenCalledWith('sruti');
  expect(cloud.api.listAdministrators).not.toHaveBeenCalledWith('raaga');
  fireEvent.click(screen.getByRole('button', { name: 'Invite New Administrator' }));
  change('Title', 'Mrs');
  change('Full name (without title)', 'Sam Example');
  change('Email address', 'sam@example.test');
  fireEvent.click(screen.getByRole('button', { name: 'Send Invitation' }));
  await screen.findByText(/Cognito invitation requested/);
  expect(cloud.api.inviteAdministrator).toHaveBeenCalledWith(
    'Mrs Sam Example',
    'sam@example.test',
    'sruti',
  );
});

test('checks both institutions before changing access and saves names separately', async () => {
  const cloud = makeCloud();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<AdminManagement cloud={cloud} workspace="sruti" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit profile for Alex Teacher' }));
  const grant = await screen.findByRole('button', {
    name: /Grant Raagasudha administrator access/,
  });
  fireEvent.click(grant);
  await screen.findByText(/Raagasudha administrator access granted/);
  expect(cloud.api.changeAdministratorAccess).toHaveBeenCalledWith('admin-one', 'raaga', true);
  change('First name', 'Alexandra');
  fireEvent.click(screen.getByRole('button', { name: 'Save Profile' }));
  await screen.findByText(/name and title saved/);
  expect(cloud.api.updateAdministratorProfile).toHaveBeenCalledWith(
    'admin-one',
    'Alexandra',
    'Teacher',
    '',
  );
});

test('does not expose management actions to non-managers and reports load errors', async () => {
  const cloud = makeCloud(false);
  const view = render(<AdminManagement cloud={cloud} workspace="sruti" />);
  await screen.findByText('Alex Teacher');
  expect(screen.queryByRole('button', { name: 'Invite New Administrator' })).toBeNull();
  cloud.api.listAdministrators.mockRejectedValueOnce(new Error('Directory unavailable'));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Directory unavailable');
  view.unmount();
  render(
    <AdminManagement
      cloud={{ ...cloud, staff: { ...cloud.staff, role: 'teacher' } }}
      workspace="sruti"
    />,
  );
  expect(await screen.findByText(/No administrators found/)).toBeTruthy();
});
