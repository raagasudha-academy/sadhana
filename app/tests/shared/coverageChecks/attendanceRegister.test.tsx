import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import SessionAttendanceRegister from '../../../src/SessionAttendanceRegister';

afterEach(cleanup);

test('attendance saves only the selected eligible roster and shows RSVP status', async () => {
  const createOperation = vi.fn().mockResolvedValue({});
  const onSaved = vi.fn().mockResolvedValue(undefined);
  const date = '2000-01-01';
  render(
    <SessionAttendanceRegister
      cloud={{ api: { createOperation, updateOperation: vi.fn() } } as any}
      workspace="sruti"
      schedule={[
        { id: 'c1', recordType: 'class', name: 'Test class' },
        { id: 's1', recordType: 'class-session', classId: 'c1', date },
      ]}
      students={[
        { id: 'a', name: 'Learner A', rollNumber: '001' },
        { id: 'b', name: 'Learner B' },
      ]}
      enrolments={[
        { id: 'e1', classId: 'c1', studentId: 'a', startDate: '1999-01-01' },
        { id: 'e2', classId: 'other', studentId: 'b' },
      ]}
      attendance={[]}
      rsvps={[{ studentId: 'a', sessionId: 's1', intention: 'attending' }]}
      onSaved={onSaved}
    />,
  );
  expect(screen.getByText('Attending')).toBeTruthy();
  expect(screen.queryByText('Learner B')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Mark all unrecorded present' }));
  fireEvent.click(screen.getByRole('button', { name: /Save register/ }));
  await screen.findByText('Saved 1 attendance marks.');
  expect(createOperation).toHaveBeenCalledWith('attendance', 'sruti', {
    studentId: 'a',
    sessionId: 's1',
    status: 'present',
    note: '',
  });
  expect(onSaved).toHaveBeenCalledOnce();
});
