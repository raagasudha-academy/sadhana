import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '../../../src/App';
import type { CloudSession } from '../../../src/CloudAuth';

const empty = { records: [], more: false, source: 'fixture' };
function cloud(role: 'admin' | 'viewer' | 'learner' = 'admin', profile?: () => Promise<any>) {
  const api = new Proxy(
    {
      getMyProfile:
        profile ||
        (async () => ({
          name: 'Fixture',
          hasGuardianProfile: false,
          phoneSyncRequired: false,
          phoneVerificationRequired: false,
        })),
      myLinkedStudents: async () => empty,
      list: async () => empty,
      listSchedule: async () => empty,
      listOperations: async () => empty,
      listMessageThreads: async () => empty,
      listLearnerNotifications: async () => empty,
      listSrutiWebsiteRegistrations: async () => empty,
      listWebsiteRegistrations: async () => empty,
    },
    {
      get: (target, key) =>
        key === 'then' ? undefined : Reflect.get(target, key) || (async () => empty),
    },
  );
  return {
    staff: {
      subject: 'fixture-' + role,
      role,
      displayName: 'Fixture User',
      institutions: ['sruti'],
      ...(role === 'admin'
        ? { adminInstitutions: ['sruti'], teacherInstitutions: ['sruti'], isSuperAdmin: true }
        : {}),
    },
    api,
    signOut: vi.fn(async () => {}),
    beginPhoneChange: vi.fn(),
    verifyPhoneChange: vi.fn(),
  } as unknown as CloudSession;
}
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  vi.unstubAllGlobals();
});
function matchMedia() {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation(() => ({
      matches: false,
      media: '',
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}
test('administrator navigation and workspace selection stay inside the assigned academy', async () => {
  matchMedia();
  render(<App cloud={cloud()} />);
  await screen.findByRole('button', { name: 'Choose workspace' });
  fireEvent.click(screen.getByRole('button', { name: 'Choose workspace' }));
  expect(screen.getByRole('group', { name: 'Select an institution' }).textContent).toContain(
    'Śruti',
  );
  expect(screen.queryByRole('button', { name: 'Raagasudha' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Choose workspace' }));
  fireEvent.click(screen.getByRole('button', { name: 'People & access' }));
  expect(screen.queryByRole('navigation', { name: 'People & access navigation' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'People & access' }));
  fireEvent.click(screen.getByRole('button', { name: 'Families' }));
  // The registration section is lazy-loaded and can take several seconds on CI.
  await within(screen.getByRole('main')).findByRole(
    'heading',
    { name: 'Families' },
    { timeout: 15000, interval: 200 },
  );
  expect(sessionStorage.getItem('sadhana:v095:page')).toBe('Families & Students');
  fireEvent.click(screen.getByRole('button', { name: 'Run classes' }));
  expect(screen.queryByRole('navigation', { name: 'Run classes navigation' })).toBeNull();
}, 30000);

test('failed account checks block access and can be retried', async () => {
  matchMedia();
  const profile = vi.fn().mockRejectedValueOnce(Error('offline')).mockResolvedValue({
    name: 'Fixture',
    hasGuardianProfile: false,
    phoneSyncRequired: false,
    phoneVerificationRequired: false,
  });
  render(<App cloud={cloud('admin', profile)} />);
  await screen.findByRole('heading', { name: /couldn’t check your phone/ });
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByRole('button', { name: 'Choose workspace' });
  expect(profile).toHaveBeenCalledTimes(2);
});

test('teacher navigation omits administrator-only systems', async () => {
  matchMedia();
  render(<App cloud={cloud('viewer')} />);
  await screen.findByRole('button', { name: 'Choose workspace' });
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Systems' })).toBeNull());
  expect(screen.queryByRole('navigation', { name: 'Systems navigation' })).toBeNull();
});
