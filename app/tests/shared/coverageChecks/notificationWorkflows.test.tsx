import { useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NotificationDrawer } from '../../../src/app/AppDrawers';

afterEach(cleanup);

const initial = [
  {
    id: 's1',
    institution: 'sruti',
    read: false,
    unreadCount: 2,
    title: 'Class update',
    detail: 'Time changed',
    age: 'Today',
    category: 'Class',
  },
  {
    id: 'r1',
    institution: 'raaga',
    read: false,
    unreadCount: 1,
    title: 'Homework',
    detail: 'New task',
    age: 'Today',
    category: 'Learning',
  },
  {
    id: 's2',
    institution: 'sruti',
    read: true,
    unreadCount: 1,
    title: 'Resource',
    detail: 'Published',
    age: 'Yesterday',
    category: 'Learning',
  },
];

test('marking a filtered academy as read preserves the other academy notifications', async () => {
  const mark = vi.fn();
  function Harness() {
    const [filter, setFilter] = useState('all');
    const [notifications, setNotifications] = useState(initial);
    return (
      <NotificationDrawer
        notifications={notifications}
        allowed={['sruti', 'raaga']}
        filter={filter}
        setFilter={setFilter}
        onClose={() => {}}
        onSelect={() => {}}
        onMarkAllRead={async (items: typeof initial) => {
          mark(items.map((item) => item.id));
          setNotifications((current) =>
            current.map((item) =>
              items.some((selected) => selected.id === item.id) ? { ...item, read: true } : item,
            ),
          );
          return { succeeded: items.length, failed: 0 };
        }}
      />
    );
  }
  render(<Harness />);
  expect(screen.getByText('3 unread')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Śruti Vedam' }));
  expect(screen.getByText('2 unread')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
  await screen.findByText('0 unread');
  expect(mark).toHaveBeenCalledWith(['s1']);
  expect(
    (screen.getByRole('button', { name: 'Mark all as read' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  expect(screen.getByText('1 unread')).toBeTruthy();
});

test('partial notification failures remain visible and can be retried', async () => {
  const mark = vi.fn().mockResolvedValue({ succeeded: 1, failed: 1 });
  render(
    <NotificationDrawer
      notifications={initial}
      allowed={['sruti', 'raaga']}
      filter="all"
      setFilter={() => {}}
      onClose={() => {}}
      onSelect={() => {}}
      onMarkAllRead={mark}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
  await screen.findByText('Marked 1 of 2. Try again for the rest.');
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'Mark all as read' }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  expect(mark).toHaveBeenCalledWith([initial[0], initial[1]]);
});
