import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ManagedEvents } from '../../../src/app/AppManagedEvents';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const change = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
function setup(request: any, overrides: any = {}) {
  const api = {
    listSchedule: vi.fn(async () => ({
      records: [
        {
          id: 'CLASS-1',
          recordType: 'class',
          name: 'Chanting',
          teacherId: 't1',
          teacher: 'Anita',
          programme: 'Vedam',
          mode: 'Online',
          startTime: '10:00',
          endTime: '11:00',
        },
      ],
    })),
    listTeachers: vi.fn(async () => ({
      records: [{ id: 't1', displayName: 'Anita', active: true, institutions: ['sruti'] }],
    })),
    list: vi.fn(async () => ({
      records: [
        { id: 'v1', name: 'Main Hall' },
        { id: 'v2', name: 'Old Hall', archived: true },
      ],
    })),
    createSharedEvent: vi.fn(async () => ({})),
    updateSharedEvent: vi.fn(async () => ({})),
    cancelSharedEvent: vi.fn(async () => ({})),
    createManagedEvent: vi.fn(async () => ({})),
    updateManagedEvent: vi.fn(async () => ({})),
    cancelManagedEvent: vi.fn(async () => ({})),
    createAdditionalSessions: vi.fn(async () => ({})),
  };
  const onChanged = vi.fn(async () => {}),
    onClose = vi.fn(),
    onAddVenue = vi.fn();
  render(
    <ManagedEvents
      cloud={{ api, staff: { institutions: ['sruti', 'raaga'], subject: 'admin' } }}
      workspace="sruti"
      isTeacher={false}
      openRequest={request}
      venues={[]}
      onChanged={onChanged}
      onClose={onClose}
      onAddVenue={onAddVenue}
      {...overrides}
    />,
  );
  return { api, onChanged, onClose, onAddVenue };
}
test('creates a shared event using a directory venue and retries a failed save', async () => {
  const { api, onChanged, onClose, onAddVenue } = setup({});
  change('Calendar entry type', 'event');
  api.createSharedEvent.mockRejectedValueOnce(new Error('Save unavailable'));
  await waitFor(() => expect(api.list).toHaveBeenCalled());
  const venue = screen.getByLabelText('Venue') as HTMLSelectElement;
  await waitFor(() => expect(venue.options.length).toBe(3));
  expect(screen.queryByText('Old Hall')).toBeNull();
  change('Venue', '__add_new_venue__');
  expect(onAddVenue).toHaveBeenCalledOnce();
  onAddVenue.mock.calls[0][0]({ id: 'v3', name: 'New Hall' });
  change('Venue', 'v1');
  change(/Event \/ class name/, 'Community concert');
  change(/Start time/, '14:00');
  change(/End time/, '16:00');
  click('Save calendar entry');
  expect((await screen.findByRole('alert')).textContent).toBe('Save unavailable');
  click('Save calendar entry');
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(onChanged).toHaveBeenCalledOnce();
  expect(api.createSharedEvent).toHaveBeenLastCalledWith(
    expect.objectContaining({
      name: 'Community concert',
      programme: 'Event',
      eventKind: 'event',
      venueId: 'v1',
      location: 'Main Hall',
      startTime: '14:00',
      endTime: '16:00',
    }),
  );
}, 30000);
test('updates and cancels a shared event with its version after confirmation', async () => {
  const record = {
    id: 'EV-1',
    name: 'Concert',
    eventKind: 'event',
    programme: 'Event',
    sharedEvent: true,
    institution: 'sruti',
    date: '2099-01-05',
    startTime: '14:00',
    endTime: '16:00',
    location: 'Legacy Hall',
    version: 4,
  };
  const { api, onClose } = setup({ eventKind: 'event', record });
  await screen.findByText('Legacy Hall (not in venue directory)');
  change(/Event \/ class name/, 'Updated concert');
  click('Save calendar entry');
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(api.updateSharedEvent).toHaveBeenCalledWith(
    'EV-1',
    expect.objectContaining({ name: 'Updated concert', location: 'Legacy Hall' }),
    4,
  );
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  click('Cancel event');
  expect(api.cancelSharedEvent).not.toHaveBeenCalled();
  click('Cancel event');
  await waitFor(() => expect(api.cancelSharedEvent).toHaveBeenCalledWith('EV-1', 4));
  expect(confirm).toHaveBeenCalledTimes(2);
}, 30000);
test('reviews extra sessions before creating them and catches duplicate times', async () => {
  const { api, onClose } = setup({ eventKind: 'additional', classId: 'CLASS-1' });
  await waitFor(() =>
    expect((screen.getByLabelText('Existing master class *') as HTMLSelectElement).value).toBe(
      'CLASS-1',
    ),
  );
  change('Additional session 1 date', '2099-01-05');
  click('+ Add another date');
  click('Review 2 sessions');
  expect((await screen.findByRole('alert')).textContent).toContain('duplicates');
  change('Additional session 2 date', '2099-01-06');
  click('Review 2 sessions');
  await screen.findByText('Review before creating');
  expect(api.createAdditionalSessions).not.toHaveBeenCalled();
  click(/Edit session dates/);
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove' }).at(-1)!);
  click('+ Next consecutive session');
  expect((screen.getByLabelText('Additional session 2 start') as HTMLInputElement).value).toBe(
    '11:00',
  );
  click('Review 2 sessions');
  click('Confirm & create 2 sessions');
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(api.createAdditionalSessions).toHaveBeenCalledWith('sruti', {
    classId: 'CLASS-1',
    sessions: [
      { date: '2099-01-05', startTime: '10:00', endTime: '11:00' },
      { date: '2099-01-05', startTime: '11:00', endTime: '12:00' },
    ],
  });
}, 30000);
test('shared events cannot be saved by an academy-only administrator', async () => {
  const { api } = setup(
    { eventKind: 'event' },
    {
      cloud: {
        staff: { institutions: ['sruti'] },
        api: {
          listSchedule: async () => ({ records: [] }),
          listTeachers: async () => ({ records: [] }),
          list: async () => ({ records: [] }),
        },
      },
    },
  );
  expect(
    (screen.getByRole('button', { name: 'Save calendar entry' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(api.createSharedEvent).not.toHaveBeenCalled();
}, 30000);
