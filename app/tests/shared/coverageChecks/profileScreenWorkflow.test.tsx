import { useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ProfileScreen } from '../../../src/app/AppRecords';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const student = {
  id: 's1',
  name: 'Test Learner',
  institution: 'sruti',
  status: 'Active',
  notes: [],
};
const cls = {
  recordType: 'class',
  id: 'CLASS-1',
  name: 'Chanting',
  institution: 'sruti',
  teacher: 'Teacher',
  day: 2,
  time: '10:00',
};
function makeCloud() {
  return {
    api: {
      listOperations: vi.fn(async (kind: string) => ({
        records:
          kind === 'student'
            ? [
                { id: 's1', name: 'Test Learner', rollNumber: 'SR-1' },
                { id: 's2', name: 'Other Learner' },
              ]
            : kind === 'enrolment'
              ? [
                  { id: 'e1', classId: 'CLASS-1', studentId: 's1', startDate: '2020-01-01' },
                  { id: 'e2', classId: 'OTHER', studentId: 's2', startDate: '2020-01-01' },
                ]
              : kind === 'rsvp'
                ? [
                    { studentId: 's1', sessionId: 'session-1', intention: 'attending' },
                    { studentId: 's2', sessionId: 'session-2', intention: 'not_attending' },
                  ]
                : [{ studentId: 's1', sessionId: 'session-1', status: 'present' }],
      })),
      listSchedule: vi.fn().mockResolvedValue({
        records: [
          cls,
          {
            id: 'session-1',
            recordType: 'class-session',
            classId: 'CLASS-1',
            date: '2026-12-15',
            startTime: '10:00',
          },
        ],
      }),
    },
  };
}
function Harness({ cloud, classItem = false }: { cloud: any; classItem?: boolean }) {
  const [tab, setTab] = useState(classItem ? 'Students' : 'Attendance');
  return (
    <ProfileScreen
      {...(classItem ? { classItem: cls } : { student })}
      activeTab={tab}
      setTab={setTab}
      cloud={cloud}
      onBack={vi.fn()}
      onEditClass={vi.fn()}
      onDeleteClass={vi.fn()}
      onEnrolFromClass={vi.fn()}
      enrolments={[]}
      members={[]}
    />
  );
}
test('student attendance joins only the selected learner’s sessions', async () => {
  const cloud = makeCloud();
  render(<Harness cloud={cloud} />);
  await screen.findByText('Chanting');
  expect(screen.getByText('Attending')).toBeTruthy();
  expect(screen.getByText('present')).toBeTruthy();
  expect(screen.queryByText('Not attending')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'Notes' }));
  expect(screen.getByText('No notes')).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: 'Practice' }));
  expect(screen.getByText('Practice history')).toBeTruthy();
});
test('class profile loads the live roster and handles unavailable history', async () => {
  const cloud = makeCloud();
  cloud.api.listOperations.mockImplementation(async (kind: string) => {
    if (kind === 'rsvp') throw new Error('RSVP offline');
    if (kind === 'student')
      return { records: [{ id: 's1', name: 'Test Learner', rollNumber: 'SR-1' }] };
    return {
      records: [{ id: 'e1', classId: 'CLASS-1', studentId: 's1', startDate: '2020-01-01' }],
    };
  });
  render(<Harness cloud={cloud} classItem />);
  await screen.findByText('Test Learner');
  fireEvent.click(screen.getByRole('tab', { name: 'RSVPs' }));
  expect((await screen.findByRole('alert')).textContent).toBe('RSVP offline');
  fireEvent.click(screen.getByRole('tab', { name: 'Schedule' }));
  expect(screen.getByText(/Tuesday at 10:00 AM/)).toBeTruthy();
  await waitFor(() => expect(cloud.api.listOperations).toHaveBeenCalledWith('enrolment', 'sruti'));
});
