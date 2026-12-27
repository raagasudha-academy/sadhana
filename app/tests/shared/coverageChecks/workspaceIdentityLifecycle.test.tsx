import { useEffect } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '../../../src/App';
import type { CloudSession } from '../../../src/CloudAuth';

vi.mock('../../../src/LiveDashboard', () => ({ default: () => <h1>Staff dashboard</h1> }));
vi.mock('../../../src/MessagesWidget', () => ({ default: () => null }));
vi.mock('../../../src/PersistentRegistration', () => ({
  default: () => <h1>Registration directory</h1>,
}));
vi.mock('../../../src/StudentHome', () => ({
  default: ({
    selectedStudentId,
    initialInstitution,
    onStudentChange,
    onNavigate,
    onEnrollmentStateChange,
  }: any) => {
    useEffect(() => {
      onEnrollmentStateChange(selectedStudentId !== 's-empty');
    }, [selectedStudentId]);
    return (
      <section>
        <h1>
          {selectedStudentId} at {initialInstitution}
        </h1>
        <button onClick={() => onStudentChange('s-unknown')}>Choose unknown</button>
        <button onClick={() => onNavigate('homework')}>Open learning</button>
      </section>
    );
  },
}));
vi.mock('../../../src/TeacherWorkspace', () => ({
  default: ({ initialArea }: any) => <h1>Teaching {initialArea}</h1>,
}));
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  vi.unstubAllGlobals();
});
function fixture() {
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
  const api = {
    getMyProfile: vi.fn(async () => ({ hasGuardianProfile: false, phoneSyncRequired: false })),
    myLinkedStudents: vi.fn(async (institution: string) => ({
      records:
        institution === 'raaga'
          ? [{ id: 's1', name: 'Learner One', rollNumber: 'R-001', kind: 'student' }]
          : [
              { id: 's2', name: 'Learner Two', rollNumber: 'S-002', kind: 'guardian' },
              { id: 's-empty', name: 'Unenrolled Learner', rollNumber: 'S-003', kind: 'guardian' },
            ],
    })),
    list: vi.fn(async () => ({ records: [] })),
    listSchedule: vi.fn(async () => ({ records: [] })),
    listMessageThreads: vi.fn(async () => ({ records: [] })),
    listLearnerNotifications: vi.fn(async () => ({ records: [] })),
    listWebsiteRegistrations: vi.fn(async () => ({
      data: { records: [{ status: 'pending' }, { status: 'approved' }] },
      more: true,
    })),
  };
  const cloud = {
    api,
    staff: {
      role: 'admin',
      subject: 'admin-sub',
      displayName: 'Admin User',
      institutions: ['raaga', 'sruti'],
      adminInstitutions: ['raaga', 'sruti'],
      teacherInstitutions: ['raaga'],
      isSuperAdmin: true,
    },
    signOut: vi.fn(async () => {}),
  } as unknown as CloudSession;
  return { api, cloud };
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
test('switches among verified learner, academy and staff views without retaining another learner', async () => {
  const { cloud, api } = fixture();
  render(<App cloud={cloud} />);
  await screen.findByRole('heading', { name: 'Staff dashboard' }, { timeout: 10000 });
  fireEvent.click(await screen.findByRole('radio', { name: 'Learner Two' }));
  await screen.findByRole('heading', { name: 's2 at sruti' });
  expect(sessionStorage.getItem('sadhana:selected-student')).toBe('s2');
  click('Choose unknown');
  expect(sessionStorage.getItem('sadhana:selected-student')).toBe('s2');
  click('Open learning');
  await waitFor(() => expect(sessionStorage.getItem('sadhana:v095:page')).toBe('My learning'));
  click('Choose workspace');
  fireEvent.click(
    within(screen.getByRole('group', { name: 'Select an institution' })).getByRole('button', {
      name: /Raagasudha/,
    }),
  );
  await screen.findByRole('heading', { name: 's1 at raaga' });
  expect(sessionStorage.getItem('sadhana:selected-student')).toBe('s1');
  click('Choose workspace');
  fireEvent.click(
    within(screen.getByRole('group', { name: 'Select an institution' })).getByRole('button', {
      name: /Śruti/,
    }),
  );
  fireEvent.click(await screen.findByRole('radio', { name: 'Unenrolled Learner' }));
  await screen.findByRole('heading', { name: 's-empty at sruti' });
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'My learning' }) as HTMLButtonElement).disabled,
    ).toBe(true),
  );
  expect(sessionStorage.getItem('sadhana:v095:page')).toBe('Dashboard');
  fireEvent.click(screen.getByRole('radio', { name: 'Teacher' }));
  await screen.findByRole('heading', { name: 'Staff dashboard' }, { timeout: 10000 });
  click('My Students');
  await screen.findByRole('heading', { name: 'Teaching students' });
  expect(screen.queryByRole('button', { name: 'Systems' })).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: 'Administrator' }));
  await screen.findByRole('heading', { name: 'Registration directory' });
  click('Dashboard');
  await screen.findByRole('heading', { name: 'Staff dashboard' }, { timeout: 10000 });
  expect(api.myLinkedStudents).toHaveBeenCalledWith('raaga');
  expect(api.myLinkedStudents).toHaveBeenCalledWith('sruti');
}, 30000);
test('keeps verified family choices when one academy lookup fails and retries', async () => {
  const { cloud, api } = fixture();
  const original = api.myLinkedStudents.getMockImplementation()!;
  let fail = false;
  api.myLinkedStudents.mockImplementation((inst) =>
    fail && inst === 'sruti' ? Promise.reject(Error('offline')) : original(inst),
  );
  const view = render(<App cloud={cloud} />);
  await screen.findByRole('radio', { name: 'Learner Two' });
  fireEvent.click(screen.getByRole('radio', { name: 'Learner Two' }));
  await screen.findByRole('heading', { name: 's2 at sruti' });
  fail = true;
  // Reconnect the API to simulate a refreshed session while one academy is offline.
  view.rerender(<App cloud={{ ...cloud, api: { ...api } }} />);
  click('Choose workspace');
  const warning = await screen.findByRole('alert');
  expect(warning.textContent).toContain('Śruti Vedam');
  expect(screen.getByRole('radio', { name: 'Learner Two' })).toBeTruthy();
  fail = false;
  fireEvent.click(within(warning).getByRole('button', { name: 'Retry verification' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
}, 30000);
