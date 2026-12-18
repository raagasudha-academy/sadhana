import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Timetable } from '../../../src/app/AppTimetable';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const master = {
  id: 'CLASS-ONE',
  recordType: 'class',
  institution: 'sruti',
  name: 'Chanting',
  programme: 'Vedam',
  teacher: 'Anita Rao',
  teacherId: 'TEACHER-ONE',
  mode: 'Online',
  location: 'Online',
  startTime: '10:00',
  endTime: '11:00',
  version: 3,
  lifecycleStatus: 'active',
  recurrence: { frequency: 'weekly', interval: 1, weekdays: [1] },
};
const other = { ...master, id: 'CLASS-TWO', name: 'Vocal', teacherId: 'TEACHER-TWO' };
const event = {
  id: 'EVENT-ONE',
  recordType: 'special-event',
  institution: 'sruti',
  name: 'Concert',
  date: '2099-01-05',
  endDate: '2099-01-05',
  startTime: '16:00',
  endTime: '18:00',
  status: 'confirmed',
  mode: 'Online',
  location: 'Online',
  version: 1,
};
function fixture() {
  const api = {
    listSchedule: vi.fn(async () => ({ records: [master, other, event] })),
    myTeacherIdentity: vi.fn(async () => ({ linked: true, teacherId: 'TEACHER-ONE' })),
    listOperations: vi.fn(async (kind: string) => ({
      records:
        kind === 'enrolment'
          ? [
              { id: 'e1', classId: 'CLASS-ONE', studentId: 's1' },
              { id: 'e2', classId: 'CLASS-ONE', studentId: 's2', archived: true },
              { id: 'e3', classId: 'CLASS-TWO', studentId: 's3' },
            ]
          : [
              { id: 's1', name: 'Student One', rollNumber: 'SR-001' },
              { id: 's2', name: 'Archived Student' },
            ],
    })),
    listSwaraMitraPreferences: vi.fn(async () => ({
      records: [{ studentId: 's1', whatsappAllowed: false }],
    })),
    updateSwaraMitraPreference: vi.fn(async (_i, _c, studentId, data) => ({
      record: { studentId, ...data },
    })),
    listTeachers: vi.fn(async () => ({
      records: [
        { id: 'TEACHER-ONE', displayName: 'Anita Rao', active: true, institutions: ['sruti'] },
      ],
    })),
    createSchedule: vi.fn(async () => ({})),
    setMasterLifecycle: vi.fn(async () => ({})),
    updateScheduleSeries: vi.fn(async () => ({})),
  };
  const props = {
    workspace: 'sruti',
    isTeacher: false,
    initialSection: 'classes',
    showSectionTabs: false,
    classView: 'list',
    setClassView: vi.fn(),
    onSession: vi.fn(),
    cloud: { staff: { institutions: ['sruti'], subject: 'teacher-sub' }, api },
    venues: [],
  };
  return { api, props };
}
const button = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
test('class roster is scoped and notification preference saves for the selected learner', async () => {
  const f = fixture();
  render(<Timetable {...f.props} />);
  fireEvent.click(await screen.findByRole('button', { name: /Chanting/ }));
  fireEvent.click(await screen.findByRole('tab', { name: /Student roster/ }));
  const toggle = await screen.findByRole('checkbox', {
    name: 'SwaraMitra notifications for Student One',
  });
  await waitFor(() => expect((toggle as HTMLInputElement).disabled).toBe(false));
  expect(screen.queryByText('Archived Student')).toBeNull();
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(f.api.updateSwaraMitraPreference).toHaveBeenCalledWith('sruti', 'CLASS-ONE', 's1', {
      whatsappAllowed: true,
    }),
  );
  await waitFor(() => expect((toggle as HTMLInputElement).checked).toBe(true));
  fireEvent.change(screen.getByLabelText('Search class roster'), { target: { value: 'no match' } });
  expect(screen.queryByText('Student One')).toBeNull();
}, 30000);
test('administrator confirms pause and retries a failed lifecycle update', async () => {
  const f = fixture();
  f.api.setMasterLifecycle.mockRejectedValueOnce(Error('Version changed'));
  render(<Timetable {...f.props} />);
  fireEvent.click(await screen.findByRole('button', { name: /Chanting/ }));
  button('Edit class');
  button('Pause class');
  expect(screen.getByText('Pause this class?')).toBeTruthy();
  button('Go back');
  expect(f.api.setMasterLifecycle).not.toHaveBeenCalled();
  button('Pause class');
  button('Confirm pause');
  expect((await screen.findByRole('alert')).textContent).toContain('Version changed');
  button('Confirm pause');
  await waitFor(() =>
    expect(f.api.setMasterLifecycle).toHaveBeenLastCalledWith('sruti', 'CLASS-ONE', 'paused', 3),
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}, 30000);
test('verified teachers add a session to their own class only', async () => {
  const f = fixture();
  render(<Timetable {...f.props} isTeacher initialSection="calendar" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Add session' }));
  const select = await screen.findByLabelText('Assigned class');
  expect(within(select).queryByText('Vocal')).toBeNull();
  fireEvent.change(select, { target: { value: 'CLASS-ONE' } });
  fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2099-01-05' } });
  fireEvent.change(screen.getByLabelText('End'), { target: { value: '09:00' } });
  button('Create session');
  expect((await screen.findByRole('alert')).textContent).toContain('valid start/end');
  fireEvent.change(screen.getByLabelText('End'), { target: { value: '11:00' } });
  button('Create session');
  await waitFor(() =>
    expect(f.api.createSchedule).toHaveBeenCalledWith(
      'sruti',
      expect.objectContaining({
        classId: 'CLASS-ONE',
        date: '2099-01-05',
        startTime: '10:00',
        endTime: '11:00',
      }),
    ),
  );
}, 30000);
test('calendar and master filters include events and lifecycle status', async () => {
  const f = fixture();
  const view = render(<Timetable {...f.props} />);
  await screen.findByRole('button', { name: /Chanting/ });
  fireEvent.change(screen.getByLabelText('Filter master classes by status'), {
    target: { value: 'paused' },
  });
  expect(screen.queryByRole('button', { name: /Chanting/ })).toBeNull();
  fireEvent.change(screen.getByLabelText('Filter master classes by status'), {
    target: { value: 'all' },
  });
  fireEvent.change(screen.getByLabelText('Search classes'), { target: { value: 'Vocal' } });
  expect(screen.getByRole('button', { name: /Vocal/ })).toBeTruthy();
  view.rerender(<Timetable {...f.props} initialSection="calendar" />);
  const filter = await screen.findByLabelText('Filter calendar by class');
  expect(within(filter).getByText('Concert')).toBeTruthy();
  fireEvent.change(filter, { target: { value: 'event:sruti:EVENT-ONE' } });
}, 30000);
