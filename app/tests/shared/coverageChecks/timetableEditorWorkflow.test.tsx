import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Timetable } from '../../../src/app/AppTimetable';
import { SessionDrawer, sadhanaConfirmDialog } from '../../../src/app/AppDrawers';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const master = {
  id: 'CLASS-1',
  recordType: 'class',
  institution: 'sruti',
  name: 'Chanting',
  programme: 'Vedic',
  teacher: 'Anita Rao',
  teacherId: 't1',
  mode: 'Online',
  location: 'Online',
  startTime: '10:00',
  endTime: '11:00',
  version: 3,
  lifecycleStatus: 'active',
  recurrence: { frequency: 'weekly', interval: 1, weekdays: [2] },
};
const session = {
  id: 'SESSION-1',
  recordId: 'SESSION-1',
  recordType: 'class-session',
  classId: master.id,
  institution: 'sruti',
  name: master.name,
  programme: master.programme,
  teacher: master.teacher,
  mode: master.mode,
  venue: master.location,
  dateISO: '2099-12-15',
  date: new Date('2099-12-15T12:00:00Z'),
  time: '10:00',
  endTime: '11:00',
  status: 'Scheduled',
  sadhana: true,
  expectedVersion: 2,
  seriesMasterVersion: 3,
  seriesRecurrence: master.recurrence,
  original: {
    ...master,
    recordType: 'class-session',
    date: '2099-12-15',
    endDate: '2099-12-15',
    status: 'confirmed',
  },
};
function cloud() {
  return {
    staff: { institutions: ['sruti'], subject: 'admin' },
    api: {
      listSchedule: vi
        .fn()
        .mockResolvedValue({
          records: [master, { ...session.original, id: 'SESSION-1', classId: master.id }],
        }),
      listTeachers: vi.fn().mockResolvedValue({
        records: [
          { id: 't1', displayName: 'Anita Rao', active: true, institutions: ['sruti'] },
          { id: 't2', displayName: 'Meera Rao', active: true, institutions: ['sruti'] },
          { id: 't3', displayName: 'Other Teacher', active: true, institutions: ['raaga'] },
        ],
      }),
      listTeacherLinks: vi.fn().mockResolvedValue({ rows: [] }),
      listOperations: vi.fn().mockResolvedValue({ records: [] }),
      listSwaraMitraPreferences: vi.fn().mockResolvedValue({ records: [] }),
      updateSchedule: vi.fn().mockResolvedValue({}),
      updateScheduleSeries: vi.fn().mockResolvedValue({}),
      previewScheduleSeries: vi
        .fn()
        .mockResolvedValue({
          changedCount: 2,
          totalSessions: 2,
          protectedCount: 0,
          protectedSessionIds: [],
          overlappingRules: [],
        }),
      setMasterLifecycle: vi.fn().mockResolvedValue({}),
      previewDeleteMasterClass: vi
        .fn()
        .mockResolvedValue({
          name: 'Chanting',
          sessionCount: 2,
          ruleCount: 1,
          dates: ['2099-12-15'],
          signature: 'signed',
        }),
      deleteMasterClass: vi.fn().mockResolvedValue({}),
    },
  };
}
test('edits a master weekday and teacher using only academy-eligible teachers', async () => {
  const service = cloud();
  render(
    <Timetable
      workspace="sruti"
      isTeacher={false}
      initialSection="classes"
      showSectionTabs={false}
      classView="week"
      setClassView={vi.fn()}
      onSession={vi.fn()}
      cloud={service}
      venues={[]}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: /Chanting/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit class' }));
  const teacher = await screen.findByLabelText('Assigned registered teacher');
  await waitFor(() => expect(within(teacher).getByText('Meera Rao')).toBeTruthy());
  expect(within(teacher).queryByText('Other Teacher')).toBeNull();
  fireEvent.change(teacher, { target: { value: 't2' } });
  fireEvent.change(screen.getByLabelText('Weekly class day'), { target: { value: '0' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    expect(service.api.updateScheduleSeries).toHaveBeenCalledWith(
      'sruti',
      'CLASS-1',
      expect.objectContaining({ teacher: 'Meera Rao', teacherId: 't2', weekday: '0' }),
      expect.any(String),
      3,
    ),
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

test('previews and confirms deletion of a master class', async () => {
  const service = cloud();
  render(
    <Timetable
      workspace="sruti"
      isTeacher={false}
      initialSection="classes"
      showSectionTabs={false}
      classView="week"
      setClassView={vi.fn()}
      onSession={vi.fn()}
      cloud={service}
      venues={[]}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: /Chanting/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit class' }));
  fireEvent.click(screen.getByRole('button', { name: /Delete master class/ }));
  const dialog = await screen.findByRole('alertdialog');
  expect(within(dialog).getByText('Scheduled sessions')).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Keep class' }));
  expect(service.api.deleteMasterClass).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /Delete master class/ }));
  fireEvent.click(await screen.findByRole('button', { name: /Delete class & sessions/ }));
  await waitFor(() =>
    expect(service.api.deleteMasterClass).toHaveBeenCalledWith('sruti', 'CLASS-1', 3, 'signed'),
  );
});

test('single-session edits preserve other sessions and surface save failures', async () => {
  const service = cloud();
  service.api.updateSchedule.mockRejectedValueOnce(new Error('Version changed'));
  const onSaved = vi.fn();
  const add = vi.fn();
  render(
    <SessionDrawer
      session={session}
      cloud={service}
      canEdit
      canDelete
      onSaved={onSaved}
      onClose={vi.fn()}
      onClass={vi.fn()}
      onAddSessions={add}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Edit this session' }));
  fireEvent.change(screen.getByLabelText(/End time/), { target: { value: '12:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save session' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Version changed');
  fireEvent.click(screen.getByRole('button', { name: 'Save session' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(service.api.updateSchedule).toHaveBeenLastCalledWith(
    'sruti',
    'SESSION-1',
    { endTime: '12:00' },
    2,
  );
  fireEvent.change(screen.getByLabelText('Apply this change to'), {
    target: { value: 'additional' },
  });
  expect(add).toHaveBeenCalledWith(session);
});

test('previews future changes before saving the series', async () => {
  const service = cloud();
  const onSaved = vi.fn();
  render(
    <SessionDrawer
      session={session}
      cloud={service}
      canEdit
      canDelete
      onSaved={onSaved}
      onClose={vi.fn()}
      onClass={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Edit this session' }));
  fireEvent.change(screen.getByLabelText('Apply this change to'), {
    target: { value: 'following' },
  });
  fireEvent.change(screen.getByLabelText(/Start time/), { target: { value: '09:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Preview future changes' }));
  await screen.findByText(/2 of 2 stored sessions/);
  expect(service.api.updateScheduleSeries).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm recurring change' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(service.api.updateScheduleSeries).toHaveBeenCalledWith(
    'sruti',
    'CLASS-1',
    { startTime: '09:00' },
    '2099-12-15',
    3,
    undefined,
  );
});

test('permanent deletion confirmation supports cancel and keyboard dismissal', async () => {
  const first = sadhanaConfirmDialog('Delete test?');
  fireEvent.keyDown(document, { key: 'Escape' });
  await expect(first).resolves.toBe(false);
  const second = sadhanaConfirmDialog('Delete test?');
  fireEvent.click(screen.getByRole('button', { name: 'Delete sessions' }));
  await expect(second).resolves.toBe(true);
  expect(screen.queryByRole('alertdialog')).toBeNull();
});
