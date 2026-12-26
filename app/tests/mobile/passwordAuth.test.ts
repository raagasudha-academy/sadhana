import { describe, expect, it, vi } from 'vitest';
import {
  MobileAuth,
  type CognitoRequest,
  type MobileStorage,
  type TokenRequest,
} from '../../src/mobile/auth';

const config = {
  stage: 'dev' as const,
  issuer: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Example',
  clientId: 'client123',
  domain: 'https://example.auth.us-east-1.amazoncognito.com',
  apiUrl: 'https://example.execute-api.us-east-1.amazonaws.com/dev/api',
};
const success = {
  status: 200,
  data: {
    AuthenticationResult: { AccessToken: 'access', RefreshToken: 'refresh', ExpiresIn: 3600 },
  },
};
function setup() {
  const values = new Map<string, string>();
  const storage: MobileStorage = {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => {
      values.set(key, value);
    },
    remove: async (key) => {
      values.delete(key);
    },
  };
  const cognito = vi.fn<CognitoRequest>();
  const oauth = vi.fn<TokenRequest>();
  let now = 1000;
  const auth = new MobileAuth(config, storage, oauth, () => now, cognito);
  return {
    auth,
    cognito,
    oauth,
    values,
    advance: () => {
      now += 3600000;
    },
  };
}

describe('mobile password sign-in', () => {
  it('stores only session tokens, refreshes through Cognito and revokes on sign-out', async () => {
    const { auth, cognito, oauth, values, advance } = setup();
    cognito
      .mockResolvedValueOnce(success)
      .mockResolvedValueOnce({
        status: 200,
        data: { AuthenticationResult: { AccessToken: 'new', ExpiresIn: 3600 } },
      })
      .mockResolvedValueOnce({ status: 200, data: {} });
    const result = await auth.passwordLogin(' Person@Example.com ', 'private-password');
    expect(result).toHaveProperty('session.accessToken', 'access');
    expect(cognito).toHaveBeenNthCalledWith(1, 'InitiateAuth', {
      AuthFlow: 'USER_AUTH',
      ClientId: 'client123',
      AuthParameters: {
        USERNAME: 'person@example.com',
        PASSWORD: 'private-password',
        PREFERRED_CHALLENGE: 'PASSWORD',
      },
    });
    expect([...values.values()].join()).not.toContain('private-password');
    advance();
    expect(await auth.accessToken()).toBe('new');
    expect(cognito.mock.calls[1][1]).toMatchObject({ AuthFlow: 'REFRESH_TOKEN_AUTH' });
    expect(await auth.signOut()).toMatchObject({ revoked: true, passwordSession: true });
    expect(cognito.mock.calls[2]).toEqual([
      'RevokeToken',
      { ClientId: 'client123', Token: 'refresh' },
    ]);
    expect(values.size).toBe(0);
    expect(oauth).not.toHaveBeenCalled();
  });

  it('handles MFA and required password challenges without saving the challenge or password', async () => {
    const { auth, cognito, values } = setup();
    cognito
      .mockResolvedValueOnce({
        status: 200,
        data: {
          ChallengeName: 'NEW_PASSWORD_REQUIRED',
          Session: 'challenge-1',
          ChallengeParameters: { USERNAME: 'canonical', requiredAttributes: '["phone_number"]' },
        },
      })
      .mockResolvedValueOnce({
        status: 200,
        data: { ChallengeName: 'SMS_MFA', Session: 'challenge-2' },
      })
      .mockResolvedValueOnce(success);
    const first = await auth.passwordLogin('user', 'temporary');
    expect(values.size).toBe(0);
    if (!('challenge' in first)) throw new Error('Expected challenge');
    await expect(
      auth.answerPasswordChallenge(first.challenge, { newPassword: 'new' }),
    ).rejects.toThrow('phone');
    const second = await auth.answerPasswordChallenge(first.challenge, {
      newPassword: 'new',
      phone: '+447700900123',
    });
    expect(cognito.mock.calls[1][1]).toMatchObject({
      ChallengeResponses: {
        USERNAME: 'canonical',
        NEW_PASSWORD: 'new',
        'userAttributes.phone_number': '+447700900123',
      },
    });
    if (!('challenge' in second)) throw new Error('Expected MFA');
    expect(await auth.answerPasswordChallenge(second.challenge, { code: '123456' })).toHaveProperty(
      'session',
    );
    expect(cognito.mock.calls[2][1]).toMatchObject({
      ChallengeName: 'SMS_MFA',
      ChallengeResponses: { SMS_MFA_CODE: '123456' },
    });
  });

  it('requests and confirms password reset and rejects unsuccessful sign-in', async () => {
    const { auth, cognito, values } = setup();
    cognito
      .mockResolvedValueOnce({ status: 400, data: { message: 'User not found' } })
      .mockResolvedValueOnce({ status: 200, data: {} })
      .mockResolvedValueOnce({ status: 200, data: {} });
    await expect(auth.passwordLogin('unknown', 'bad')).rejects.toThrow('Check your details');
    await auth.forgotPassword(' USER@example.com ');
    await auth.confirmForgotPassword('user@example.com', ' 123456 ', 'new-password');
    expect(cognito.mock.calls[1]).toEqual([
      'ForgotPassword',
      { ClientId: 'client123', Username: 'user@example.com' },
    ]);
    expect(cognito.mock.calls[2][1]).toMatchObject({
      ConfirmationCode: '123456',
      Password: 'new-password',
    });
    expect(values.size).toBe(0);
  });
});
