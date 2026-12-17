import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import LiveDashboard from '../../../src/LiveDashboard';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const master = { id: 'CLASS-1', recordType: 'class', name: 'Chanting', teacherId: 't1' };
const session = {
  id: 'SESSION-1',
  recordType: 'class-session',
  classId: 'CLASS-1',
  name: 'Chanting',
  date: '2099-12-15',
  startTime: '10:00',
  endTime: '11:00',
  mode: 'online',
  version: 4,
  status: 'confirmed',
};
function makeCloud() {
  return {
    staff: { institutions: ['sruti'] },
    api: {
      listOperations: vi.fn(async (kind: string) => ({
        records:
          kind === 'student'
            ? [{ id: 's1' }]
            : kind === 'enrolment'
              ? [
                  {
                    studentId: 's1',
                    classId: 'CLASS-1',
                    institution: 'sruti',
                    startDate: '2020-01-01',
                  },
                ]
              : [],
      })),
      listSchedule: vi.fn().mockResolvedValue({ records: [master, session] }),
      listSrutiWebsiteRegistrations: vi.fn().mockResolvedValue({
        records: [
          { institutionId: 'sruti', registrationId: 'r1', reviewStatus: 'pending' },
          { institutionId: 'sruti', registrationId: 'r2', reviewStatus: 'approved' },
        ],
      }),
      listClassHomework: vi.fn().mockResolvedValue({ records: [] }),
      myTeacherIdentity: vi.fn().mockResolvedValue({ linked: true, teacherId: 't1' }),
      respondToTeacherSession: vi.fn().mockResolvedValue({}),
      updateSchedule: vi.fn().mockResolvedValue({}),
      listSwaraMitraPreferences: vi.fn().mockResolvedValue({ records: [] }),
      sendSwaraMitraScheduleUpdate: vi.fn().mockResolvedValue({ eligible: 1, queued: 1 }),
    },
  };
}
test('admin dashboard loads scoped metrics, switches periods and navigates', async () => {
  const cloud = makeCloud();
  const navigate = vi.fn();
  render(
    <LiveDashboard
      cloud={cloud as any}
      workspace="sruti"
      teacherMode={false}
      onChangePage={navigate}
    />,
  );
  await screen.findByText('Academy snapshot');
  await waitFor(() => expect(cloud.api.listSrutiWebsiteRegistrations).toHaveBeenCalled());
  expect(cloud.api.listOperations).toHaveBeenCalledWith('student', 'sruti');
  fireEvent.click(screen.getByRole('button', { name: 'Past month' }));
  expect(screen.getByRole('button', { name: 'Past month' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Timetable' }));
  expect(navigate).toHaveBeenCalledWith('Classes & Timetable');
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(cloud.api.listSchedule).toHaveBeenCalledTimes(2));
});

test('teacher can confirm, rearrange and cancel only their linked next session', async () => {
  const cloud = makeCloud();
  const navigate = vi.fn();
  render(
    <LiveDashboard cloud={cloud as any} workspace="sruti" teacherMode onChangePage={navigate} />,
  );
  await screen.findByRole('heading', { name: 'Chanting' });
  fireEvent.click(screen.getByRole('button', { name: 'Attend' }));
  await waitFor(() =>
    expect(cloud.api.respondToTeacherSession).toHaveBeenCalledWith('sruti', 'SESSION-1', 4),
  );
  await screen.findByRole('button', { name: 'Rearrange' });
  fireEvent.click(screen.getByRole('button', { name: 'Rearrange' }));
  fireEvent.change(screen.getByLabelText('Start'), { target: { value: '09:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save new time' }));
  await waitFor(() =>
    expect(cloud.api.updateSchedule).toHaveBeenCalledWith(
      'sruti',
      'SESSION-1',
      { date: '2099-12-15', endDate: '2099-12-15', startTime: '09:00', endTime: '11:00' },
      4,
    ),
  );
  await screen.findByRole('button', { name: 'Cancel class' });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel class' }));
  const dialog = screen.getByRole('alertdialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Keep class' }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel class' }));
  fireEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel class' }),
  );
  await waitFor(() =>
    expect(cloud.api.updateSchedule).toHaveBeenLastCalledWith(
      'sruti',
      'SESSION-1',
      { status: 'cancelled' },
      4,
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'My Students' }));
  expect(navigate).toHaveBeenCalledWith('My Students');
});

test('unlinked teachers cannot act on another teacher’s session', async () => {
  const cloud = makeCloud();
  cloud.api.myTeacherIdentity.mockResolvedValue({ linked: false });
  render(
    <LiveDashboard cloud={cloud as any} workspace="sruti" teacherMode onChangePage={vi.fn()} />,
  );
  expect(await screen.findByText('No upcoming assigned classes.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Attend' })).toBeNull();
});
test('dashboard reports a failed load and can retry', async () => {
  const cloud = makeCloud();
  cloud.api.listSchedule.mockRejectedValueOnce(new Error('Schedule offline'));
  render(
    <LiveDashboard
      cloud={cloud as any}
      workspace="sruti"
      teacherMode={false}
      onChangePage={vi.fn()}
    />,
  );
  expect((await screen.findByRole('alert')).textContent).toBe('Schedule offline');
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByText('Academy snapshot');
});
