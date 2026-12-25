import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '../../../src/App';
import type { CloudSession } from '../../../src/CloudAuth';

vi.mock('../../../src/LiveDashboard', () => ({ default: () => <h1>Live dashboard</h1> }));
vi.mock('../../../src/MessagesWidget', () => ({ default: () => null }));
vi.mock('../../../src/MessagesPage', () => ({
  default: ({ initialThread }: any) => (
    <h1>Messages for {initialThread?.peerName || 'everyone'}</h1>
  ),
}));
vi.mock('../../../src/StudentHome', () => ({
  default: ({ selectedStudentId, initialInstitution, onNavigate }: any) => (
    <section>
      <h1>
        Learner {selectedStudentId} at {initialInstitution}
      </h1>
      <button onClick={() => onNavigate('homework')}>Open homework</button>
    </section>
  ),
}));
vi.mock('../../../src/TeacherWorkspace', () => ({
  default: ({ initialArea }: any) => <h1>Teacher workspace {initialArea}</h1>,
}));

function fixture() {
  const venues = [
    { id: 'v1', name: 'Main Hall', location: 'Durham', address: '1 Main Street', version: 1 },
    { id: 'v2', name: 'Studio', location: 'Durham', address: '2 Main Street', version: 3 },
  ];
  const threads = [
    {
      threadId: 't1',
      peerId: 'teacher1',
      peerName: 'Teacher One',
      peerRole: 'teacher',
      classId: 'c1',
      className: 'Chanting',
      lastMessage: 'See you',
      lastAt: '2026-12-15T12:00:00Z',
      unreadCount: 2,
    },
  ];
  const api = {
    getMyProfile: vi.fn(async () => ({ hasGuardianProfile: false, phoneSyncRequired: false })),
    myLinkedStudents: vi.fn(async (inst: string) => ({
      records:
        inst === 'sruti'
          ? [
              { id: 'student_1', name: 'Student One', rollNumber: 'SR-001', kind: 'guardian' },
              { id: 'student_2', name: 'Student Two', rollNumber: 'SR-002', kind: 'guardian' },
            ]
          : [],
    })),
    list: vi.fn(async () => ({ records: venues })),
    listSchedule: vi.fn(async (inst: string) => ({
      records:
        inst === 'sruti'
          ? [
              { institution: inst, venueId: 'v1', recordType: 'class' },
              { institution: inst, venueId: 'v1', recordType: 'class-session' },
              { institution: 'raaga', venueId: 'v2', recordType: 'class' },
            ]
          : inst === 'shared'
            ? [{ institution: inst, venueId: 'v1', recordType: 'special-event' }]
            : [],
    })),
    listMessageThreads: vi.fn(async () => ({ records: threads })),
    listLearnerNotifications: vi.fn(async () => ({ records: [] })),
    listWebsiteRegistrations: vi.fn(async () => ({
      data: {
        records: [{ status: 'pending' }, { status: 'approved' }, { reviewStatus: 'pending' }],
      },
      more: true,
    })),
    markMessageThreadRead: vi.fn(async () => ({ updated: 2 })),
    markLearnerNotificationRead: vi.fn(async () => ({})),
    create: vi.fn(async (_type, _inst, data) => ({ record: { ...data, id: 'v3', version: 1 } })),
    update: vi.fn(async (_type, id, _inst, data, version) => ({
      record: { ...venues.find((v) => v.id === id), ...data, version: version + 1 },
    })),
    deleteVenue: vi.fn(async () => ({ deleted: true })),
  };
  const cloud = {
    staff: {
      role: 'admin',
      subject: 'admin-sub',
      displayName: 'Admin User',
      institutions: ['sruti'],
      adminInstitutions: ['sruti'],
      teacherInstitutions: ['sruti'],
      isSuperAdmin: true,
    },
    api,
    signOut: vi.fn(async () => {}),
  } as unknown as CloudSession;
  return { cloud, api };
}
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  vi.unstubAllGlobals();
});
function setup() {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
  const data = fixture();
  render(<App cloud={data.cloud} />);
  return data;
}

test('admin can switch to the verified teacher and individual learner views', async () => {
  const { api } = setup();
  await screen.findByRole('heading', { name: 'Live dashboard' }, { timeout: 10000 });
  await screen.findByRole('radio', { name: 'Student Two' });
  fireEvent.click(screen.getByRole('radio', { name: 'Teacher' }));
  expect(screen.getByRole('button', { name: 'My Teaching' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Systems' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'My Students' }));
  await screen.findByRole('heading', { name: 'Teacher workspace students' });
  fireEvent.click(screen.getByRole('radio', { name: 'Student Two' }));
  await screen.findByRole('heading', { name: 'Learner student_2 at sruti' });
  expect(sessionStorage.getItem('sadhana:selected-student')).toBe('student_2');
  fireEvent.click(screen.getByRole('button', { name: 'Open homework' }));
  expect(screen.getByRole('button', { name: 'My learning' })).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: 'Administrator' }));
  await screen.findByRole('heading', { name: 'Live dashboard' });
  expect(api.myLinkedStudents).toHaveBeenCalledWith('sruti');
}, 30000);

test('notification selection opens the correct conversation and marks it read', async () => {
  const { api } = setup();
  await screen.findByRole('button', { name: 'Messages, 2 unread' });
  fireEvent.click(screen.getByRole('button', { name: 'Open notifications' }));
  fireEvent.click(await screen.findByRole('button', { name: /New message from Teacher One/ }));
  await screen.findByRole('heading', { name: 'Messages for Teacher One' });
  expect(api.markMessageThreadRead).toHaveBeenCalledWith(
    'sruti',
    't1',
    'teacher1',
    'c1',
    undefined,
  );
  expect(screen.queryByRole('button', { name: 'Messages, 2 unread' })).toBeNull();
}, 30000);

test('mark-all handles partial failures and retry without marking failed notifications', async () => {
  const { api } = setup();
  api.markMessageThreadRead.mockRejectedValueOnce(Error('offline'));
  await screen.findByRole('button', { name: 'Messages, 2 unread' });
  fireEvent.click(screen.getByRole('button', { name: 'Open notifications' }));
  fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
  await screen.findByText('Marked 0 of 1. Try again for the rest.');
  fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
  await screen.findByText('0 unread');
  expect(api.markMessageThreadRead).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
}, 30000);

test('venue actions use the selected academy, linked counts and record versions', async () => {
  const { api } = setup();
  await screen.findByRole('heading', { name: 'Live dashboard' });
  fireEvent.click(screen.getByRole('button', { name: 'Venues' }));
  await screen.findByText('Main Hall');
  expect(screen.getByText(/1 master class · 1 dated session · 1 event/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Delete Main Hall' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Archive Main Hall' }));
  let dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: /Archive venue/ }));
  await waitFor(() =>
    expect(api.update).toHaveBeenCalledWith('venues', 'v1', 'sruti', { status: 'archived' }, 1),
  );
  await screen.findByRole('button', { name: 'Restore Main Hall' });
  fireEvent.click(screen.getByRole('button', { name: 'Restore Main Hall' }));
  dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: /Restore venue/ }));
  await screen.findByRole('button', { name: 'Archive Main Hall' });
  fireEvent.click(screen.getByRole('button', { name: 'Delete Studio' }));
  dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: /Delete venue/ }));
  await waitFor(() => expect(api.deleteVenue).toHaveBeenCalledWith('sruti', 'v2', 3));
  await waitFor(() => expect(screen.queryByText('Studio')).toBeNull());
}, 30000);

test('sync reports failures and retries without hiding the existing workspace', async () => {
  const { api } = setup();
  await screen.findByRole('heading', { name: 'Live dashboard' });
  api.listSchedule.mockRejectedValueOnce(Error('Network unavailable'));
  fireEvent.click(screen.getByRole('button', { name: 'Sync live data' }));
  await screen.findByText('Network unavailable');
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss sync message' }));
  fireEvent.click(screen.getByRole('button', { name: 'Sync live data' }));
  await screen.findByText(/Live data updated at/);
  expect(screen.getByRole('heading', { name: 'Live dashboard' })).toBeTruthy();
}, 30000);
