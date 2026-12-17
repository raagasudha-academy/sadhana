import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import AcademyOperations from '../../../src/AcademyOperations';
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function cloud() {
  return {
    staff: { role: 'admin' },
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
                  {
                    id: 'e1',
                    studentId: 's1',
                    classId: 'CLASS-1',
                    startDate: '2020-01-01',
                    version: 2,
                  },
                ]
              : kind === 'rsvp'
                ? [{ id: 'r1', studentId: 's1', sessionId: 'session-1', intention: 'attending' }]
                : [],
      })),
      listSchedule: vi.fn().mockResolvedValue({
        records: [
          { id: 'CLASS-1', recordType: 'class', name: 'Chanting' },
          {
            id: 'session-1',
            recordType: 'class-session',
            classId: 'CLASS-1',
            name: 'Chanting',
            date: '2026-12-15',
            startTime: '10:00',
          },
        ],
      }),
      createOperation: vi.fn().mockResolvedValue({}),
      updateOperation: vi.fn().mockResolvedValue({}),
      deleteEnrolment: vi.fn().mockResolvedValue({}),
    },
  };
}
test('filters records to a class and records a scoped RSVP', async () => {
  const service = cloud();
  render(
    <AcademyOperations
      cloud={service as any}
      workspace="sruti"
      teacherMode={false}
      initialArea="rsvp"
    />,
  );
  await screen.findByText(/Chanting · 2026-12-15/);
  fireEvent.change(screen.getByLabelText('Filter by class'), { target: { value: 'CLASS-1' } });
  expect(screen.getByText('1 active student')).toBeTruthy();
  expect(screen.queryByText('Other Learner')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Add rsvps' }));
  fireEvent.change(screen.getByLabelText(/Dated session/), { target: { value: 'session-1' } });
  fireEvent.change(screen.getByLabelText(/Student/), { target: { value: 's1' } });
  fireEvent.change(screen.getByLabelText(/Attendance intention/), {
    target: { value: 'not_attending' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    expect(service.api.createOperation).toHaveBeenCalledWith(
      'rsvp',
      'sruti',
      expect.objectContaining({
        studentId: 's1',
        sessionId: 'session-1',
        intention: 'not_attending',
      }),
    ),
  );
  await screen.findByText(/saved\./);
});
test('keeps the form open after a failed save and allows retry', async () => {
  const service = cloud();
  service.api.createOperation.mockRejectedValueOnce(new Error('Save unavailable'));
  render(
    <AcademyOperations
      cloud={service as any}
      workspace="sruti"
      teacherMode={false}
      initialArea="rsvp"
    />,
  );
  await screen.findByText(/Chanting · 2026-12-15/);
  fireEvent.click(screen.getByRole('button', { name: 'Add rsvps' }));
  fireEvent.change(screen.getByLabelText(/Dated session/), { target: { value: 'session-1' } });
  fireEvent.change(screen.getByLabelText(/Student/), { target: { value: 's1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Save unavailable');
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await screen.findByText(/RSVP saved/i);
  expect(service.api.createOperation).toHaveBeenCalledTimes(2);
});
