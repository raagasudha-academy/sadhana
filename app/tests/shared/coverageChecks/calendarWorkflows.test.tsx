import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ManagedEvents } from '../../../src/app/AppManagedEvents';

afterEach(cleanup);
test('additional sessions inherit the selected master class and use the next weekly date', async () => {
  const master = {
    id: 'CLASS-ONE1',
    recordType: 'class',
    name: 'Vedic Chanting',
    programme: 'Vedic Chanting',
    teacher: 'Anita Rao',
    teacherId: 't1',
    mode: 'Online',
    location: 'Online',
    startTime: '10:00',
    endTime: '11:00',
    recurrence: { frequency: 'weekly', interval: 1, weekdays: [2] },
  };
  const api = {
    listSchedule: vi.fn(async () => ({
      records: [
        master,
        {
          id: 's1',
          recordType: 'class-session',
          classId: master.id,
          date: '2027-03-02',
          status: 'confirmed',
        },
      ],
    })),
    listTeachers: vi.fn(async () => ({
      records: [{ id: 't1', active: true, institutions: ['sruti'] }],
    })),
    list: vi.fn(async () => ({ records: [] })),
    createAdditionalSessions: vi.fn(async () => ({})),
  };
  const onChanged = vi.fn(async () => {});
  const onClose = vi.fn();
  const openRequest = { eventKind: 'additional', classId: master.id, institution: 'sruti' };
  render(
    <ManagedEvents
      cloud={{ api, staff: { institutions: ['sruti'] } }}
      workspace="sruti"
      isTeacher={false}
      venues={[]}
      onChanged={onChanged}
      openRequest={openRequest}
      onClose={onClose}
      onAddVenue={vi.fn()}
    />,
  );
  await screen.findByText('Anita Rao');
  expect(screen.getAllByText('Vedic Chanting').length).toBeGreaterThan(0);
  const date = screen.getByLabelText('Additional session 1 date') as HTMLInputElement;
  expect(date.value).toBe('2027-03-09');
  fireEvent.click(screen.getByRole('button', { name: '+ Next consecutive session' }));
  fireEvent.click(screen.getByRole('button', { name: 'Review 2 sessions' }));
  await screen.findByText('Review before creating');
  fireEvent.click(screen.getByRole('button', { name: 'Confirm & create 2 sessions' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(api.createAdditionalSessions).toHaveBeenCalledWith('sruti', {
    classId: master.id,
    sessions: [
      { date: '2027-03-09', startTime: '10:00', endTime: '11:00' },
      { date: '2027-03-09', startTime: '11:00', endTime: '12:00' },
    ],
  });
  expect(onChanged).toHaveBeenCalledOnce();
});
