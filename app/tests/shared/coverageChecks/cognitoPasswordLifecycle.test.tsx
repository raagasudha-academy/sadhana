import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import CognitoPassword, {
  clearPasswordSession,
  readPasswordSession,
  refreshPasswordSession,
  revokePasswordSession,
} from '../../../src/CognitoPassword';

const response = (body: unknown, ok = true) => ({
  ok,
  json: async () => body,
});
const result = (access = 'access') => ({
  AuthenticationResult: {
    AccessToken: access,
    IdToken: 'id',
    RefreshToken: 'refresh',
    ExpiresIn: 3600,
  },
});
const renderLogin = (proxy = false) => {
  const authenticated = vi.fn();
  const managed = vi.fn();
  render(
    <CognitoPassword
      region="eu-west-2"
      clientId="client"
      apiUrl="https://example.test"
      emailLoginProxy={proxy}
      onAuthenticated={authenticated}
      onManagedLogin={managed}
    />,
  );
  return { authenticated, managed };
};
const fill = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const fetchMock = () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  return fetch;
};
afterEach(() => {
  cleanup();
  clearPasswordSession();
  vi.unstubAllGlobals();
});

test('completes a first sign-in with the required international phone number', async () => {
  const fetch = fetchMock();
  fetch
    .mockResolvedValueOnce(
      response({
        ChallengeName: 'NEW_PASSWORD_REQUIRED',
        Session: 'session',
        ChallengeParameters: {
          USERNAME: 'canonical',
          requiredAttributes: '["userAttributes.phone_number"]',
        },
      }),
    )
    .mockResolvedValueOnce(response(result()));
  const { authenticated } = renderLogin();
  fill(/email address or username/i, ' Learner@Example.com ');
  fill('Password', 'temporary');
  press('Sign in');
  await screen.findByText('Choose a new password');
  fill('New password', 'new-password');
  fill(/mobile number/i, '07700900123');
  press('Continue');
  expect((await screen.findByRole('alert')).textContent).toContain(
    'valid international phone number',
  );
  expect(fetch).toHaveBeenCalledTimes(1);
  fill(/mobile number/i, '+447700900123');
  press('Continue');
  await waitFor(() => expect(authenticated).toHaveBeenCalledOnce());
  const body = JSON.parse(fetch.mock.calls[1][1].body);
  expect(body).toMatchObject({
    ChallengeName: 'NEW_PASSWORD_REQUIRED',
    Session: 'session',
    ChallengeResponses: {
      USERNAME: 'canonical',
      NEW_PASSWORD: 'new-password',
      'userAttributes.phone_number': '+447700900123',
    },
  });
  expect(readPasswordSession()).toMatchObject({ username: 'canonical', accessToken: 'access' });
}, 30000);

test('completes email OTP through Cognito and supports the managed sign-in fallback', async () => {
  const fetch = fetchMock();
  fetch
    .mockResolvedValueOnce(response({ ChallengeName: 'EMAIL_OTP', Session: 'otp-session' }))
    .mockResolvedValueOnce(response(result()));
  const { authenticated, managed } = renderLogin();
  fill(/email address or username/i, 'student@example.com');
  fill('Password', 'password');
  press('Sign in');
  await screen.findByText('Enter the verification code sent to you');
  const code = screen.getByRole('textbox');
  fireEvent.change(code, { target: { value: ' 123456 ' } });
  press('Continue');
  await waitFor(() => expect(authenticated).toHaveBeenCalledOnce());
  expect(JSON.parse(fetch.mock.calls[1][1].body).ChallengeResponses).toEqual({
    USERNAME: 'student@example.com',
    EMAIL_OTP_CODE: '123456',
  });
  press('Other sign-in options');
  expect(managed).toHaveBeenCalledOnce();
}, 30000);

test('recovers a password and reports the successful reset', async () => {
  const fetch = fetchMock();
  fetch.mockResolvedValueOnce(response({})).mockResolvedValueOnce(response({}));
  renderLogin();
  press('Forgot password?');
  fill(/email address or username/i, 'Student@Example.com');
  press('Send reset code');
  await screen.findByLabelText('Verification code');
  fill('Verification code', ' 123456 ');
  fill('New password', 'new-password');
  press('Reset password');
  expect((await screen.findByRole('status')).textContent).toContain('Password updated');
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
    ClientId: 'client',
    Username: 'student@example.com',
    ConfirmationCode: '123456',
    Password: 'new-password',
  });
}, 30000);

test('refreshes expired sessions and tolerates revocation failures', async () => {
  const fetch = fetchMock();
  const session = {
    accessToken: 'old',
    idToken: 'id',
    refreshToken: 'refresh',
    expiresAt: Date.now() - 1,
    username: 'student',
  };
  fetch
    .mockResolvedValueOnce(
      response({ AuthenticationResult: { AccessToken: 'new', IdToken: 'new-id' } }),
    )
    .mockRejectedValueOnce(Error('offline'));
  const refreshed = await refreshPasswordSession('eu-west-2', 'client', session);
  expect(refreshed).toMatchObject({ accessToken: 'new', refreshToken: 'refresh' });
  expect(await refreshPasswordSession('eu-west-2', 'client', refreshed)).toBe(refreshed);
  await expect(revokePasswordSession('eu-west-2', 'client', refreshed)).resolves.toBeUndefined();
  clearPasswordSession();
  expect(readPasswordSession()).toBeNull();
}, 30000);

test('shows proxy login errors and accepts a subsequent successful login', async () => {
  const fetch = fetchMock();
  fetch
    .mockResolvedValueOnce(response({ error: 'Incorrect credentials' }, false))
    .mockResolvedValueOnce(response(result()));
  const { authenticated } = renderLogin(true);
  fill('Email address', 'student@example.com');
  fill('Password', 'password');
  press('Sign in');
  expect((await screen.findByRole('alert')).textContent).toContain('Incorrect credentials');
  press('Sign in');
  await waitFor(() => expect(authenticated).toHaveBeenCalledOnce());
  expect(fetch.mock.calls[0][0]).toBe('https://example.test/auth/login');
}, 30000);
