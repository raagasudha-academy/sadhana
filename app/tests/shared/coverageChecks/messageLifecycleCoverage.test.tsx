import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MessagesPage from '../../../src/MessagesPage';
import MessagesWidget from '../../../src/MessagesWidget';
import type { CloudSession } from '../../../src/CloudAuth';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const teacher = {
  peerId: 'teacher-1',
  peerName: 'Anita Rao',
  peerRole: 'teacher',
  classId: 'class-1',
  className: 'Chanting',
  threadId: 'thread-1',
};
const admin = {
  peerId: 'admin-1',
  peerName: 'Academy Admin',
  peerRole: 'admin',
  classId: 'academy-sruti',
  className: 'Śruti',
  threadId: 'thread-2',
};
function fixture() {
  const threads = [
    { ...teacher, lastMessage: 'See you', lastAt: '2026-12-01T12:00:00Z', unreadCount: 1 },
  ];
  const messages = [
    {
      id: 'm1',
      senderId: teacher.peerId,
      recipientId: 'student-1',
      text: 'See you',
      createdAt: '2026-12-01T12:00:00Z',
      read: false,
    },
  ];
  const api = {
    listMessageContacts: vi.fn(async () => ({ records: [teacher, admin] })),
    listMessageThreads: vi.fn(async () => ({ records: threads })),
    getMessageThread: vi.fn(async () => ({ records: messages })),
    markMessageThreadRead: vi.fn(async () => ({ updated: 1 })),
    sendMessage: vi.fn(async () => ({})),
  };
  return { api, cloud: { api } as unknown as CloudSession };
}
test('opens a scoped thread, marks it read, sends and retries without losing the draft', async () => {
  const f = fixture();
  render(<MessagesPage cloud={f.cloud} workspace="sruti" studentId="student-1" />);
  await screen.findByRole('button', { name: /Anita Rao.*See you/ });
  fireEvent.click(screen.getByRole('button', { name: /Anita Rao.*See you/ }));
  await screen.findByRole('region', { name: 'Conversation with Anita Rao' });
  await waitFor(() =>
    expect(f.api.markMessageThreadRead).toHaveBeenCalledWith(
      'sruti',
      'thread-1',
      'teacher-1',
      'class-1',
      'student-1',
    ),
  );
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: ' Thank you ' } });
  f.api.sendMessage.mockRejectedValueOnce(new Error('Send failed'));
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await screen.findByRole('alert');
  expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe(' Thank you ');
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(f.api.sendMessage).toHaveBeenCalledTimes(2));
  expect(f.api.sendMessage).toHaveBeenLastCalledWith('sruti', {
    peerId: 'teacher-1',
    classId: 'class-1',
    text: 'Thank you',
    threadId: 'thread-1',
    studentId: 'student-1',
  });
  await waitFor(() =>
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe(''),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Back to conversations' }));
  fireEvent.change(screen.getByLabelText('New conversation'), {
    target: { value: 'admin-1|academy-sruti' },
  });
  await screen.findByRole('region', { name: 'Conversation with Academy Admin' });
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Question' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() =>
    expect(f.api.sendMessage).toHaveBeenLastCalledWith('sruti', {
      peerId: 'admin-1',
      classId: 'academy-sruti',
      text: 'Question',
      threadId: undefined,
      studentId: 'student-1',
    }),
  );
}, 30000);
test('widget switches academy and requires an approved learner before showing messages', async () => {
  const f = fixture();
  render(
    <MessagesWidget
      cloud={f.cloud}
      institutions={['sruti', 'raaga']}
      defaultInstitution="sruti"
      studentId="student-1"
      canChooseInstitution
      studentChoices={[
        { institution: 'sruti', id: 'student-1', name: 'First' },
        { institution: 'raaga', id: 'student-2', name: 'Second' },
        { institution: 'raaga', id: 'student-3', name: 'Third' },
      ]}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open messages' }));
  await screen.findByLabelText('New conversation');
  fireEvent.change(screen.getByLabelText('Messages academy'), { target: { value: 'raaga' } });
  await screen.findByText('Choose a student to view messages for this academy.');
  fireEvent.change(screen.getByLabelText('Messages student'), { target: { value: 'student-3' } });
  await waitFor(() => expect(f.api.listMessageContacts).toHaveBeenCalledWith('raaga', 'student-3'));
  fireEvent.click(screen.getByRole('button', { name: 'Minimize messages' }));
  fireEvent.click(screen.getByRole('button', { name: 'Restore messages' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close messages' }));
  expect(screen.queryByRole('dialog')).toBeNull();
}, 30000);
