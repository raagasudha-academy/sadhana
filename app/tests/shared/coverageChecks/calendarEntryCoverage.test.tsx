import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ManagedEvents } from '../../../src/app/AppManagedEvents';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function setup(isTeacher = false) {
  const api = {
    listSchedule: vi.fn().mockResolvedValue({ records: [] }),
    listTeachers: vi.fn().mockResolvedValue({
      records: [
        { id: 't1', displayName: 'Anita Rao', active: true, institutions: ['sruti'] },
        { id: 't2', displayName: 'Other Teacher', active: true, institutions: ['raaga'] },
      ],
    }),
    list: vi.fn().mockResolvedValue({ records: [{ id: 'v1', name: 'Main Hall' }] }),
    myTeacherIdentity: vi.fn().mockResolvedValue({ linked: true, teacherId: 't1' }),
    previewRecurringClass: vi
      .fn()
      .mockResolvedValue({ count: 3, dates: ['2099-01-05', '2099-01-12', '2099-01-19'] }),
    createRecurringClass: vi.fn().mockResolvedValue({}),
    createManagedEvent: vi.fn().mockResolvedValue({}),
  };
  const changed = vi.fn().mockResolvedValue(undefined),
    close = vi.fn();
  render(
    <ManagedEvents
      cloud={{ api, staff: { institutions: ['sruti', 'raaga'], subject: 'u1' } }}
      workspace="sruti"
      isTeacher={isTeacher}
      openRequest={{ eventKind: 'recurring' }}
      onChanged={changed}
      onClose={close}
      venues={[]}
    />,
  );
  return { api, changed, close };
}
function selectTeacher() {
  fireEvent.click(screen.getByRole('button', { name: /Teacher/ }));
  const list = screen.getByRole('listbox');
  expect(within(list).queryByText('Other Teacher')).toBeNull();
  fireEvent.click(within(list).getByRole('option', { name: 'Anita Rao' }));
}
test('recurring class preview is invalidated by edits and confirmed only after review', async () => {
  const { api, changed, close } = setup();
  await waitFor(() => expect(api.listTeachers).toHaveBeenCalled());
  fireEvent.change(screen.getByLabelText(/Event \/ class name/), { target: { value: 'Chanting' } });
  fireEvent.change(screen.getByLabelText('First class date'), { target: { value: '2099-01-05' } });
  fireEvent.change(screen.getByLabelText('Delivery'), { target: { value: 'Online' } });
  fireEvent.change(screen.getByLabelText('Recurrence ends'), { target: { value: 'count' } });
  fireEvent.change(screen.getByLabelText(/Number of sessions/), { target: { value: '3' } });
  selectTeacher();
  fireEvent.click(screen.getByRole('button', { name: 'Preview class dates' }));
  await screen.findByText('Review class schedule');
  expect(api.createRecurringClass).not.toHaveBeenCalled();
  expect(api.previewRecurringClass).toHaveBeenCalledWith(
    'sruti',
    expect.objectContaining({
      name: 'Chanting',
      teacherId: 't1',
      mode: 'Online',
      recurrence: expect.objectContaining({ count: 3, frequency: 'weekly' }),
    }),
  );
  fireEvent.change(screen.getByLabelText(/End time/), { target: { value: '12:00' } });
  expect(screen.queryByText('Review class schedule')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Preview class dates' }));
  await screen.findByText('Review class schedule');
  fireEvent.click(screen.getByRole('button', { name: 'Confirm & create class' }));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(changed).toHaveBeenCalledOnce();
  expect(api.createRecurringClass).toHaveBeenCalledWith(
    'sruti',
    expect.objectContaining({ endTime: '12:00' }),
  );
}, 30000);
test('duplicate recurring dates block confirmation and teacher identity is verified', async () => {
  const { api } = setup(true);
  api.previewRecurringClass.mockResolvedValue({
    count: 1,
    dates: ['2099-01-05'],
    duplicateNames: [{ name: 'Existing class' }],
  });
  await waitFor(() => expect(api.myTeacherIdentity).toHaveBeenCalled());
  fireEvent.change(screen.getByLabelText(/Event \/ class name/), { target: { value: 'Chanting' } });
  fireEvent.change(screen.getByLabelText('Delivery'), { target: { value: 'Online' } });
  fireEvent.change(screen.getByLabelText('Recurrence ends'), { target: { value: 'count' } });
  fireEvent.click(screen.getByRole('button', { name: 'Preview class dates' }));
  await screen.findByText('Review class schedule');
  expect(
    (screen.getByRole('button', { name: 'Confirm & create class' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(api.createRecurringClass).not.toHaveBeenCalled();
}, 30000);
