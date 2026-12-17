import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ManagedEvents } from '../../../src/app/AppManagedEvents';

beforeEach(() => vi.setSystemTime(new Date('2026-12-16T12:00:00Z')));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup(openRequest: Record<string, unknown> = { eventKind: 'event' }, isTeacher = false) {
  const api = {
    listSchedule: vi.fn().mockResolvedValue({
      records: [
        {
          id: 'CLASS-ONE',
          recordType: 'class',
          name: 'Chanting',
          programme: 'Vedam',
          teacherId: 'T1',
          teacher: 'Teacher One',
          mode: 'Online',
          startTime: '10:00',
          endTime: '11:00',
          recurrence: { frequency: 'weekly', interval: 1, weekdays: [2] },
        },
        {
          id: 'SESSION-ONE',
          recordType: 'class-session',
          classId: 'CLASS-ONE',
          date: '2026-12-15',
        },
        {
          id: 'CLASS-ARCHIVED',
          recordType: 'class',
          name: 'Archived',
          lifecycleStatus: 'archived',
        },
      ],
    }),
    listTeachers: vi.fn().mockResolvedValue({
      records: [
        { id: 'T1', name: 'Teacher One', active: true, institutions: ['sruti'] },
        { id: 'T2', name: 'Other teacher', active: true, institutions: ['raaga'] },
      ],
    }),
    list: vi.fn().mockResolvedValue({ records: [{ id: 'V1', name: 'Glasshouse' }] }),
    myTeacherIdentity: vi.fn().mockResolvedValue({ linked: true, teacherId: 'T1' }),
    createAdditionalSessions: vi.fn().mockResolvedValue({}),
    createSharedEvent: vi.fn().mockResolvedValue({}),
    updateSharedEvent: vi.fn().mockResolvedValue({}),
    cancelSharedEvent: vi.fn().mockResolvedValue({}),
    createManagedEvent: vi.fn().mockResolvedValue({}),
    updateManagedEvent: vi.fn().mockResolvedValue({}),
    cancelManagedEvent: vi.fn().mockResolvedValue({}),
    previewRecurringClass: vi.fn().mockResolvedValue({}),
    createRecurringClass: vi.fn().mockResolvedValue({}),
  };
  const onChanged = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  const onAddVenue = vi.fn();
  render(
    <ManagedEvents
      cloud={{ api, staff: { institutions: ['sruti', 'raaga'], subject: 'test' } }}
      workspace="sruti"
      isTeacher={isTeacher}
      openRequest={openRequest}
      onChanged={onChanged}
      onClose={onClose}
      onAddVenue={onAddVenue}
      venues={[]}
    />,
  );
  if (openRequest.eventKind === 'event' && !openRequest.record) {
    const type = screen.getByLabelText('Calendar entry type');
    fireEvent.change(type, { target: { value: 'class' } });
    fireEvent.change(type, { target: { value: 'event' } });
  }
  return { api, onChanged, onClose, onAddVenue };
}

it('creates a shared event with its selected venue', async () => {
  const { api, onClose, onChanged } = setup();
  await screen.findByRole('option', { name: 'Glasshouse' });
  fireEvent.change(screen.getByLabelText(/Event \/ class name/), {
    target: { value: 'Community concert' },
  });
  fireEvent.change(screen.getByLabelText('Venue'), { target: { value: 'V1' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Save calendar entry' }).closest('form')!);
  await waitFor(() =>
    expect(api.createSharedEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Community concert',
        programme: 'Event',
        location: 'Glasshouse',
        venueId: 'V1',
      }),
    ),
  );
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(onChanged).toHaveBeenCalled();
});

it('opens the venue modal and uses the newly created venue', async () => {
  const { api, onAddVenue } = setup();
  await screen.findByRole('option', { name: 'Glasshouse' });
  fireEvent.change(screen.getByLabelText('Venue'), { target: { value: '__add_new_venue__' } });
  expect(onAddVenue).toHaveBeenCalled();
  onAddVenue.mock.calls[0]![0]({ id: 'V1', name: 'Glasshouse' });
  fireEvent.change(screen.getByLabelText(/Event \/ class name/), { target: { value: 'Concert' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Save calendar entry' }).closest('form')!);
  await waitFor(() =>
    expect(api.createSharedEvent).toHaveBeenCalledWith(expect.objectContaining({ venueId: 'V1' })),
  );
});

it('reviews and creates additional sessions from the last scheduled date', async () => {
  const { api, onClose } = setup({ eventKind: 'additional', classId: 'CLASS-ONE' });
  await screen.findByText('Teacher One');
  expect(screen.queryByRole('option', { name: 'Archived' })).toBeNull();
  expect((screen.getByLabelText('Date') as HTMLInputElement).value).toBe('2026-12-22');
  fireEvent.click(screen.getByRole('button', { name: '+ Next consecutive session' }));
  fireEvent.click(screen.getByRole('button', { name: 'Review 2 sessions' }));
  expect(await screen.findByText('Review before creating')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '← Edit session dates' }));
  fireEvent.click(screen.getByRole('button', { name: 'Review 2 sessions' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm & create 2 sessions' }));
  await waitFor(() =>
    expect(api.createAdditionalSessions).toHaveBeenCalledWith('sruti', {
      classId: 'CLASS-ONE',
      sessions: [
        { date: '2026-12-22', startTime: '10:00', endTime: '11:00' },
        { date: '2026-12-22', startTime: '11:00', endTime: '12:00' },
      ],
    }),
  );
  await waitFor(() => expect(onClose).toHaveBeenCalled());
});

it('rejects duplicate additional dates and allows weekly generation', async () => {
  const { api } = setup({ eventKind: 'additional', classId: 'CLASS-ONE' }, true);
  await screen.findByText('Teacher One');
  fireEvent.click(screen.getByRole('button', { name: '+ Add another date' }));
  fireEvent.click(screen.getByRole('button', { name: 'Review 2 sessions' }));
  expect((await screen.findByRole('alert')).textContent).toContain('duplicates');
  expect(api.createAdditionalSessions).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]!);
  fireEvent.change(screen.getByLabelText('Number of additional weeks'), { target: { value: '2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Generate dates' }));
  fireEvent.click(screen.getByRole('button', { name: 'Review 3 sessions' }));
  expect(await screen.findByText('Review before creating')).toBeTruthy();
});

it('edits and cancels an existing shared event, preserving its version', async () => {
  const { api } = setup({
    record: {
      id: 'E1',
      name: 'Concert',
      eventKind: 'event',
      sharedEvent: true,
      institution: 'sruti',
      location: 'Glasshouse',
      date: '2027-01-24',
      version: 3,
    },
  });
  await screen.findByRole('option', { name: 'Glasshouse' });
  fireEvent.change(screen.getByLabelText(/Event \/ class name/), {
    target: { value: 'Concert updated' },
  });
  fireEvent.submit(screen.getByRole('button', { name: 'Save calendar entry' }).closest('form')!);
  await waitFor(() =>
    expect(api.updateSharedEvent).toHaveBeenCalledWith(
      'E1',
      expect.objectContaining({ name: 'Concert updated' }),
      3,
    ),
  );
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel event' }));
  await waitFor(() => expect(api.cancelSharedEvent).toHaveBeenCalledWith('E1', 3));
});
