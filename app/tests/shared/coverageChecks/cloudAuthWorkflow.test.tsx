import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const state = vi.hoisted(() => ({
  auth: {
    isAuthenticated: true,
    isLoading: false,
    user: {
      access_token: 'access',
      profile: { name: 'Verified Learner', picture: 'https://images.example.test/portrait' },
    },
    removeUser: vi.fn(),
    signinRedirect: vi.fn(),
    error: null,
  },
  currentStaff: vi.fn(),
}));
vi.mock('react-oidc-context', () => ({
  useAuth: () => state.auth,
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('../../../src/CognitoPassword', () => ({
  default: () => <p>Password sign in</p>,
  readPasswordSession: () => null,
  clearPasswordSession: vi.fn(),
  refreshPasswordSession: vi.fn(),
  revokePasswordSession: vi.fn(),
}));
vi.mock('../../../src/api/sadhanaClient', () => ({
  createSadhanaApi: () => ({ currentStaff: state.currentStaff }),
}));
vi.mock('../../../src/App', () => ({
  default: ({ cloud }: { cloud: import('../../../src/CloudAuth').CloudSession }) => (
    <div>
      <p>{cloud.staff.displayName}</p>
      <p>{cloud.staff.photoUrl}</p>
      <button onClick={() => void cloud.beginPhoneChange('+447700900123')}>Change phone</button>
      <button onClick={() => void cloud.verifyPhoneChange('123456')}>Verify phone</button>
    </div>
  ),
}));
async function load(configured = true) {
  vi.stubEnv(
    'VITE_SADHANA_COGNITO_ISSUER',
    configured ? 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Example' : '',
  );
  vi.stubEnv('VITE_SADHANA_COGNITO_CLIENT_ID', configured ? 'client' : '');
  vi.stubEnv(
    'VITE_SADHANA_COGNITO_DOMAIN',
    configured ? 'https://example.auth.us-east-1.amazoncognito.com' : '',
  );
  vi.stubEnv('VITE_SADHANA_API_URL', configured ? 'https://api.example.test' : '');
  vi.resetModules();
  return (await import('../../../src/CloudAuth')).default;
}
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

test('configured login waits for API authorization and supports verified phone changes', async () => {
  state.currentStaff.mockResolvedValue({
    role: 'learner',
    displayName: 'Student / Family',
    institutions: ['sruti'],
  });
  const fetcher = vi.fn(async () => Response.json({}));
  vi.stubGlobal('fetch', fetcher);
  const Page = await load();
  render(<Page />);
  await screen.findByText('Verified Learner');
  expect(screen.getByText('https://images.example.test/portrait')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Change phone' }));
  fireEvent.click(screen.getByRole('button', { name: 'Verify phone' }));
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
    AccessToken: 'access',
    UserAttributes: [{ Name: 'phone_number', Value: '+447700900123' }],
  });
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
    AccessToken: 'access',
    AttributeName: 'phone_number',
    Code: '123456',
  });
});

test('a failed permission check prevents entry to the workspace', async () => {
  state.currentStaff.mockRejectedValue(new Error('Access denied'));
  const Page = await load();
  render(<Page />);
  await screen.findByRole('heading', { name: 'Permission check failed' });
  expect(screen.getByRole('alert').textContent).toContain('Access denied');
  expect(screen.queryByRole('button', { name: 'Change phone' })).toBeNull();
});

test('an unsigned user sees the password screen or the signed-out state', async () => {
  state.auth.isAuthenticated = false;
  const Page = await load();
  const view = render(<Page />);
  expect(screen.getByText('Password sign in')).toBeTruthy();
  view.unmount();
  sessionStorage.setItem('sadhana_signed_out', '1');
  render(<Page />);
  expect(screen.getByRole('heading', { name: 'Signed out' })).toBeTruthy();
  state.auth.isAuthenticated = true;
});

test('partial configuration gives an actionable warning', async () => {
  await load(false);
  vi.stubEnv('VITE_SADHANA_COGNITO_CLIENT_ID', 'client');
  vi.resetModules();
  const Page = (await import('../../../src/CloudAuth')).default;
  render(<Page />);
  expect(screen.getByRole('heading', { name: 'Complete Sadhana configuration' })).toBeTruthy();
});
