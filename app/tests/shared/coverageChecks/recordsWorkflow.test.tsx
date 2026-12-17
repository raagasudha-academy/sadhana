import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ClassTab, CommsPage, StudentTab } from '../../../src/app/AppRecords';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test('keeps student RSVP and marked attendance separate, including missing records', () => {
  const item = { id: 's1', institution: 'sruti', status: 'Active', notes: [] };
  const activity = [
    {
      sessionId: 'a',
      date: '2026-12-15',
      startTime: '10:00',
      className: 'Chanting',
      rsvp: 'attending',
      attendance: 'present',
    },
    { sessionId: 'b', date: 'bad', rsvp: 'not_attending' },
    { sessionId: 'c', rsvp: 'unknown', attendance: 'late_arrival' },
    { sessionId: 'd' },
  ];
  const view = render(<StudentTab item={item} tab="Attendance" sessionActivity={activity} />);
  expect(within(screen.getByRole('row', { name: /Chanting/ })).getByText('Attending')).toBeTruthy();
  expect(screen.getByText('Not attending')).toBeTruthy();
  expect(screen.getByText('Not sure yet')).toBeTruthy();
  expect(screen.getByText('No response')).toBeTruthy();
  expect(screen.getByText('late arrival')).toBeTruthy();
  view.rerender(<StudentTab item={item} tab="Attendance" activityBusy />);
  expect(screen.getByRole('status').textContent).toContain('Loading');
  view.rerender(<StudentTab item={item} tab="Attendance" activityError="History unavailable" />);
  expect(screen.getByRole('alert').textContent).toBe('History unavailable');
  view.rerender(<StudentTab item={item} tab="Attendance" />);
  expect(screen.getByText(/No RSVP or attendance records/)).toBeTruthy();
});

test('class roster is scoped and session RSVP is independent of attendance', () => {
  const item = {
    id: 'CLASS-1',
    institution: 'sruti',
    teacher: 'Teacher',
    mode: 'Online',
    venue: 'Online',
    day: 2,
    time: '10:00',
    duration: 60,
  };
  const enrolments = [
    { studentId: 's1', classId: 'CLASS-1', institution: 'sruti', startDate: '2020-01-01' },
    { studentId: 's2', classId: 'CLASS-1', institution: 'raaga', startDate: '2020-01-01' },
    {
      studentId: 's3',
      classId: 'CLASS-1',
      institution: 'sruti',
      startDate: '2020-01-01',
      archived: true,
    },
  ];
  const members = [
    { id: 's1', name: 'Test Learner' },
    { id: 's2', name: 'Other Learner' },
  ];
  const enrol = vi.fn();
  const view = render(
    <ClassTab
      item={item}
      tab="Students"
      enrolments={enrolments}
      members={members}
      onEnrolFromClass={enrol}
    />,
  );
  expect(screen.getByText('Test Learner')).toBeTruthy();
  expect(screen.queryByText('Other Learner')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Enrol existing student/ }));
  expect(enrol).toHaveBeenCalledWith('CLASS-1');
  view.rerender(<ClassTab item={item} tab="Students" isTeacher useLiveRoster rosterBusy />);
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('Loading');
  view.rerender(
    <ClassTab
      item={{ ...item, id: 'session-1' }}
      tab="Attendance"
      useLiveRoster
      liveRoster={[{ id: 's1', name: 'Test Learner', rollNumber: 'SR-1' }]}
      sessionRsvps={[{ sessionId: 'session-1', studentId: 's1', intention: 'not_attending' }]}
      sessionAttendance={[{ sessionId: 'session-1', studentId: 's1', status: 'Absent' }]}
    />,
  );
  expect(screen.getByText('Not attending')).toBeTruthy();
  expect(screen.getByText('Absent')).toBeTruthy();
});

test('filters WhatsApp delivery history and refreshes failures without exposing other academies', async () => {
  const now = new Date().toISOString();
  const cloud = {
    staff: { institutions: ['sruti', 'raaga'] },
    api: {
      listSwaraMitraNotificationHistory: vi.fn(async (institution: string) => ({
        records: [
          {
            institution,
            requestId: institution,
            resourceId: 'session-1',
            className: 'CLASS-123',
            message: institution + ' reminder',
            status: institution === 'sruti' ? 'partial' : 'sent',
            sentCount: 2,
            failedCount: institution === 'sruti' ? 1 : 0,
            recipientCount: 3,
            createdAt: now,
            countsMayBePartial: institution === 'sruti',
          },
        ],
      })),
      listSchedule: vi.fn().mockResolvedValue({
        records: [
          { id: 'session-1', recordType: 'class-session', classId: 'class-1', date: '2026-12-15' },
          { id: 'class-1', recordType: 'class', name: 'Chanting' },
        ],
      }),
    },
  };
  render(<CommsPage workspace="combined" cloud={cloud} />);
  await screen.findByText('sruti reminder');
  expect(screen.getAllByText('Chanting')).toHaveLength(2);
  fireEvent.change(screen.getByLabelText('Filter by send status'), {
    target: { value: 'partial' },
  });
  expect(screen.queryByText('raaga reminder')).toBeNull();
  expect(screen.getByText(/counts may be partial/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Filter by academy'), { target: { value: 'raaga' } });
  expect(screen.getByText('No updates match these filters.')).toBeTruthy();
  cloud.api.listSwaraMitraNotificationHistory.mockRejectedValueOnce(
    new Error('History unavailable'),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect((await screen.findByRole('alert')).textContent).toBe('History unavailable');
});
