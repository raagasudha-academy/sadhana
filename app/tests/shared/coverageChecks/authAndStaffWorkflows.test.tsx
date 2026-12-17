import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import CognitoPassword, {
  clearPasswordSession,
  readPasswordSession,
  refreshPasswordSession,
  revokePasswordSession,
} from '../../../src/CognitoPassword';
import TeacherManagement from '../../../src/TeacherManagement';
import AccountAccess from '../../../src/AccountAccess';
import type { CloudSession } from '../../../src/CloudAuth';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});
const change = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const response = (value: unknown) => Response.json(value);
const tokens = { AccessToken: 'access', IdToken: 'id', RefreshToken: 'refresh', ExpiresIn: 3600 };
function login(onAuthenticated = vi.fn()) {
  render(
    <CognitoPassword
      region="us-east-1"
      clientId="client"
      apiUrl="https://example.test"
      emailLoginProxy={false}
      onAuthenticated={onAuthenticated}
      onManagedLogin={vi.fn()}
    />,
  );
  return onAuthenticated;
}
function cloud(api: object, role = 'admin') {
  return { api, staff: { role, institutions: ['sruti'] } } as unknown as CloudSession;
}

test('sign in saves a complete session and refresh preserves the refresh token', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(response({ AuthenticationResult: tokens }))
    .mockResolvedValueOnce(
      response({
        AuthenticationResult: { AccessToken: 'new', IdToken: 'new-id', ExpiresIn: 3600 },
      }),
    )
    .mockResolvedValueOnce(response({}));
  vi.stubGlobal('fetch', fetcher);
  const authenticated = login();
  change('Email address or username', ' USER@EXAMPLE.ORG ');
  change('Password', 'test-password');
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  await waitFor(() => expect(authenticated).toHaveBeenCalledOnce());
  const session = readPasswordSession()!;
  expect(session.username).toBe('user@example.org');
  expect(JSON.parse(fetcher.mock.calls[0][1].body).AuthParameters.USERNAME).toBe(
    'user@example.org',
  );
  const refreshed = await refreshPasswordSession('us-east-1', 'client', {
    ...session,
    expiresAt: 0,
  });
  expect(refreshed).toMatchObject({ accessToken: 'new', refreshToken: 'refresh' });
  await revokePasswordSession('us-east-1', 'client', refreshed);
  expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({
    ClientId: 'client',
    Token: 'refresh',
  });
  clearPasswordSession();
  expect(readPasswordSession()).toBeNull();
});

test('new-password challenge collects required phone before authenticating', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      response({
        ChallengeName: 'NEW_PASSWORD_REQUIRED',
        Session: 'challenge',
        ChallengeParameters: { requiredAttributes: '["userAttributes.phone_number"]' },
      }),
    )
    .mockResolvedValueOnce(response({ AuthenticationResult: tokens }));
  vi.stubGlobal('fetch', fetcher);
  const authenticated = login();
  change('Email address or username', 'user@example.org');
  change('Password', 'old-password');
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  await screen.findByLabelText('New password');
  change('New password', 'new-password');
  change(/Mobile number/, '+447700900123');
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(authenticated).toHaveBeenCalledOnce());
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({
    ChallengeName: 'NEW_PASSWORD_REQUIRED',
    Session: 'challenge',
    ChallengeResponses: {
      NEW_PASSWORD: 'new-password',
      'userAttributes.phone_number': '+447700900123',
    },
  });
});

test('password recovery completes and returns to sign in', async () => {
  const fetcher = vi.fn().mockResolvedValue(response({}));
  vi.stubGlobal('fetch', fetcher);
  login();
  fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
  change('Email address or username', 'user@example.org');
  fireEvent.click(screen.getByRole('button', { name: 'Send reset code' }));
  await screen.findByLabelText('Verification code');
  change('Verification code', '123456');
  change('New password', 'new-password');
  fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
  await screen.findByText('Password updated. Sign in using your new password.');
  expect(fetcher.mock.calls.map((call) => call[1].headers['X-Amz-Target'])).toEqual([
    'AWSCognitoIdentityProviderService.ForgotPassword',
    'AWSCognitoIdentityProviderService.ConfirmForgotPassword',
  ]);
});

test('administrator registers, edits and archives a teacher with a linked login', async () => {
  let teachers: any[] = [];
  const api = {
    listTeachers: vi.fn(async () => ({ records: teachers })),
    createTeacher: vi.fn(async (_inst, data) => {
      teachers = [{ ...data, id: 'teacher1', version: 1 }];
    }),
    updateTeacher: vi.fn(async (_inst, _id, data) => {
      teachers = [{ ...teachers[0], ...data, version: 2 }];
    }),
    updateTeacherLifecycle: vi.fn(async (_inst, _id, active) => {
      teachers = [{ ...teachers[0], active, version: 3 }];
    }),
  };
  render(<TeacherManagement cloud={cloud(api)} workspace="sruti" />);
  await screen.findByText('No registered teachers yet.');
  fireEvent.click(screen.getByRole('button', { name: 'Register Teacher' }));
  change('Full Name (without title)', 'Anita Rao');
  change(/Link to existing Sadhana login/, 'test-sub');
  fireEvent.click(screen.getByRole('button', { name: 'Save Teacher' }));
  await screen.findByText('Teacher registered successfully.');
  expect(api.createTeacher).toHaveBeenCalledWith(
    'sruti',
    expect.objectContaining({
      displayName: 'Anita Rao',
      cognitoSub: 'test-sub',
      institutions: ['sruti'],
      subjects: ['Vedic Chanting'],
    }),
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Anita Rao' }));
  change('Full Name (without title)', 'Anita Kumar');
  fireEvent.click(screen.getByRole('button', { name: 'Save Teacher' }));
  await screen.findByText('Teacher profile updated.');
  expect(api.updateTeacher).toHaveBeenCalledWith(
    'sruti',
    'teacher1',
    expect.objectContaining({ displayName: 'Anita Kumar' }),
    1,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Archive Anita Kumar' }));
  const dialog = screen.getByRole('alertdialog');
  fireEvent.click(within(dialog).getByRole('button', { name: /Archive teacher/i }));
  await waitFor(() =>
    expect(api.updateTeacherLifecycle).toHaveBeenCalledWith('sruti', 'teacher1', false, 2),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Show Archived' }));
  await screen.findByRole('button', { name: 'Restore Anita Kumar' });
});

test('administrator independently reviews and approves a guardian request', async () => {
  let rows = [
    { studentId: 's1', subject: 'parent1', kind: 'guardian', status: 'pending', version: 2 },
  ];
  const api = {
    listAccessRequests: vi.fn(async () => ({
      source: 'final',
      records: rows,
      identities: { parent1: { name: 'Parent One', email: 'parent@example.org', verified: true } },
    })),
    listOperations: vi.fn(async () => ({
      records: [{ id: 's1', name: 'Child One', classification: 'child', rollNumber: 'RS-001' }],
    })),
    decideStudentLink: vi.fn(async () => {
      rows = [{ ...rows[0], status: 'approved', version: 3 }];
    }),
  };
  render(<AccountAccess cloud={cloud(api)} institution="raaga" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review request' }));
  const dialog = screen.getByRole('dialog');
  const approve = within(dialog).getByRole('button', {
    name: /Approve access/i,
  }) as HTMLButtonElement;
  expect(approve.disabled).toBe(true);
  fireEvent.change(within(dialog).getByLabelText(/How did you verify this relationship/), {
    target: { value: 'Confirmed registration on 17 Dec' },
  });
  fireEvent.click(within(dialog).getByRole('checkbox'));
  fireEvent.click(approve);
  await screen.findByText('Access approved for the selected account and student.');
  expect(api.decideStudentLink).toHaveBeenCalledWith(
    'raaga',
    'parent1',
    's1',
    'approved',
    2,
    true,
    'Confirmed registration on 17 Dec',
    undefined,
  );
});
