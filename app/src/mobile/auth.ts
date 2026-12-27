import { sha256 } from '@noble/hashes/sha2.js';
import { MOBILE_CALLBACK, MOBILE_LOGOUT, type MobileConfig } from './config';

export type MobileSession = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  method?: 'password';
};
export type CognitoRequest = (
  action: string,
  body: Record<string, unknown>,
) => Promise<{ status: number; data: unknown }>;
export type PasswordChallenge = {
  name: string;
  session: string;
  username: string;
  parameters: Record<string, string>;
};
export type PasswordResult = { session: MobileSession } | { challenge: PasswordChallenge };
export type ChallengeAnswer = {
  password?: string;
  newPassword?: string;
  code?: string;
  phone?: string;
};
type PendingLogin = { state: string; verifier: string; createdAt: number };
export interface MobileStorage {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}
export type TokenRequest = (
  url: string,
  body: string,
) => Promise<{ status: number; data: unknown }>;

const base64url = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const randomString = () => {
  const bytes = new Uint8Array(32);
  if (!globalThis.crypto?.getRandomValues) throw new Error('Secure randomness is unavailable.');
  globalThis.crypto.getRandomValues(bytes);
  return base64url(bytes);
};
export const pkceChallenge = (verifier: string) =>
  base64url(sha256(new TextEncoder().encode(verifier)));

const SESSION = 'mobile-session-v1';
const PENDING = 'mobile-login-v1';
const MAX_LOGIN_AGE = 10 * 60 * 1000;

function parse<T>(value: string | null): T | null {
  try {
    return value ? (JSON.parse(value) as T) : null;
  } catch {
    return null;
  }
}

export class MobileAuth {
  private refreshInFlight: Promise<MobileSession> | null = null;
  private generation = 0;
  constructor(
    private config: MobileConfig,
    private storage: MobileStorage,
    private request: TokenRequest,
    private now: () => number = Date.now,
    private cognito?: CognitoRequest,
  ) {}

  private async cognitoCall(action: string, body: Record<string, unknown>) {
    if (!this.cognito) throw new Error('The sign-in service is unavailable.');
    const result = await this.cognito(action, body);
    if (result.status < 200 || result.status >= 300) {
      if (result.status >= 500)
        throw new Error('The sign-in service is unavailable. Please try again.');
      throw new Error('Sign-in could not be completed. Check your details and try again.');
    }
    return (result.data || {}) as Record<string, any>;
  }

  private async acceptPasswordResult(
    data: Record<string, any>,
    username: string,
    generation: number,
    previousRefresh = '',
  ): Promise<PasswordResult> {
    if (generation !== this.generation) throw new Error('Sign-in was cancelled.');
    const tokens = data.AuthenticationResult;
    if (tokens) {
      const refreshToken = tokens.RefreshToken || previousRefresh;
      if (
        typeof tokens.AccessToken !== 'string' ||
        !tokens.AccessToken ||
        typeof refreshToken !== 'string' ||
        !refreshToken ||
        !Number.isFinite(Number(tokens.ExpiresIn)) ||
        Number(tokens.ExpiresIn) <= 0
      )
        throw new Error('The sign-in service returned an incomplete session.');
      const session: MobileSession = {
        accessToken: tokens.AccessToken,
        refreshToken,
        expiresAt: this.now() + Number(tokens.ExpiresIn) * 1000,
        method: 'password',
      };
      await this.storage.set(SESSION, JSON.stringify(session));
      return { session };
    }
    const name = String(data.ChallengeName || '');
    if (
      ![
        'NEW_PASSWORD_REQUIRED',
        'SMS_MFA',
        'SOFTWARE_TOKEN_MFA',
        'EMAIL_OTP',
        'SMS_OTP',
        'SELECT_CHALLENGE',
        'PASSWORD',
      ].includes(name) ||
      !data.Session
    )
      throw new Error(
        'This sign-in challenge is not supported. Please contact your administrator.',
      );
    const parameters = (data.ChallengeParameters || {}) as Record<string, string>;
    return {
      challenge: {
        name,
        session: String(data.Session),
        parameters,
        username: parameters.USER_ID_FOR_SRP || parameters.USERNAME || username,
      },
    };
  }

  async passwordLogin(username: string, password: string): Promise<PasswordResult> {
    const generation = this.generation;
    const user = username.trim().toLowerCase();
    if (!user || !password) throw new Error('Enter your email or username and password.');
    const data = await this.cognitoCall('InitiateAuth', {
      AuthFlow: 'USER_AUTH',
      ClientId: this.config.clientId,
      AuthParameters: { USERNAME: user, PASSWORD: password, PREFERRED_CHALLENGE: 'PASSWORD' },
    });
    return this.acceptPasswordResult(data, user, generation);
  }

  async answerPasswordChallenge(
    challenge: PasswordChallenge,
    answer: ChallengeAnswer,
  ): Promise<PasswordResult> {
    const generation = this.generation;
    const responses: Record<string, string> = { USERNAME: challenge.username };
    switch (challenge.name) {
      case 'SELECT_CHALLENGE':
        if (!answer.password) throw new Error('Enter your password to continue.');
        Object.assign(responses, { ANSWER: 'PASSWORD', PASSWORD: answer.password });
        break;
      case 'PASSWORD':
        if (!answer.password) throw new Error('Enter your password to continue.');
        responses.PASSWORD = answer.password;
        break;
      case 'NEW_PASSWORD_REQUIRED': {
        if (!answer.newPassword) throw new Error('Enter a new password.');
        responses.NEW_PASSWORD = answer.newPassword;
        let required: string[] = [];
        try {
          required = JSON.parse(challenge.parameters.requiredAttributes || '[]');
        } catch {
          /* invalid attributes are rejected by Cognito */
        }
        if (
          Array.isArray(required) &&
          required.some(
            (field) => field === 'phone_number' || field === 'userAttributes.phone_number',
          )
        ) {
          if (!/^\+[1-9]\d{7,14}$/.test(answer.phone || ''))
            throw new Error('Enter a valid international phone number.');
          responses['userAttributes.phone_number'] = answer.phone!;
        }
        break;
      }
      case 'SMS_MFA':
      case 'SOFTWARE_TOKEN_MFA':
      case 'EMAIL_OTP':
      case 'SMS_OTP': {
        if (!answer.code?.trim()) throw new Error('Enter your verification code.');
        const keys: Record<string, string> = {
          SMS_MFA: 'SMS_MFA_CODE',
          SOFTWARE_TOKEN_MFA: 'SOFTWARE_TOKEN_MFA_CODE',
          EMAIL_OTP: 'EMAIL_OTP_CODE',
          SMS_OTP: 'SMS_OTP_CODE',
        };
        const key = keys[challenge.name];
        responses[key] = answer.code.trim();
        break;
      }
      default:
        throw new Error('Unsupported sign-in challenge.');
    }
    const data = await this.cognitoCall('RespondToAuthChallenge', {
      ClientId: this.config.clientId,
      ChallengeName: challenge.name,
      Session: challenge.session,
      ChallengeResponses: responses,
    });
    return this.acceptPasswordResult(data, challenge.username, generation);
  }

  async forgotPassword(username: string) {
    await this.cognitoCall('ForgotPassword', {
      ClientId: this.config.clientId,
      Username: username.trim().toLowerCase(),
    });
  }

  async confirmForgotPassword(username: string, code: string, password: string) {
    await this.cognitoCall('ConfirmForgotPassword', {
      ClientId: this.config.clientId,
      Username: username.trim().toLowerCase(),
      ConfirmationCode: code.trim(),
      Password: password,
    });
  }

  async startLogin(): Promise<string> {
    const pending = { state: randomString(), verifier: randomString(), createdAt: this.now() };
    await this.storage.set(PENDING, JSON.stringify(pending));
    const url = new URL('/oauth2/authorize', this.config.domain);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: this.config.clientId,
      redirect_uri: MOBILE_CALLBACK,
      scope: 'openid email phone aws.cognito.signin.user.admin',
      state: pending.state,
      code_challenge: pkceChallenge(pending.verifier),
      code_challenge_method: 'S256',
    }).toString();
    return url.toString();
  }

  async finishLogin(callback: string): Promise<MobileSession> {
    const url = new URL(callback);
    if (`${url.protocol}//${url.host}${url.pathname}` !== MOBILE_CALLBACK || url.hash)
      throw new Error('Unrecognised sign-in callback.');
    const pending = parse<PendingLogin>(await this.storage.get(PENDING));
    if (
      !pending ||
      !pending.state ||
      !pending.verifier ||
      !Number.isFinite(pending.createdAt) ||
      url.searchParams.getAll('state').length !== 1 ||
      url.searchParams.getAll('code').length > 1 ||
      this.now() - pending.createdAt > MAX_LOGIN_AGE ||
      this.now() < pending.createdAt ||
      url.searchParams.get('state') !== pending.state
    ) {
      throw new Error('Sign-in expired or could not be verified. Please try again.');
    }
    await this.storage.remove(PENDING);
    const code = url.searchParams.get('code');
    if (!code || url.searchParams.has('error')) throw new Error('Sign-in was cancelled or denied.');
    return this.exchange(
      new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: this.config.clientId,
        redirect_uri: MOBILE_CALLBACK,
        code,
        code_verifier: pending.verifier,
      }),
    );
  }

  private async exchange(params: URLSearchParams, previousRefresh = ''): Promise<MobileSession> {
    const generation = this.generation;
    const result = await this.request(
      new URL('/oauth2/token', this.config.domain).toString(),
      params.toString(),
    );
    if (result.status < 200 || result.status >= 300) {
      if (result.status === 400 || result.status === 401) {
        await this.storage.remove(SESSION);
        throw new Error('Your sign-in has expired. Please sign in again.');
      }
      throw new Error('The sign-in service is unavailable. Please try again.');
    }
    const data = result.data as Record<string, unknown>;
    if (
      !data ||
      typeof data.access_token !== 'string' ||
      !data.access_token ||
      !Number.isFinite(Number(data.expires_in)) ||
      Number(data.expires_in) <= 0
    )
      throw new Error('The sign-in service returned an incomplete session.');
    const refreshToken =
      typeof data.refresh_token === 'string' ? data.refresh_token : previousRefresh;
    if (!refreshToken) throw new Error('The sign-in service did not return a refresh token.');
    const session = {
      accessToken: data.access_token,
      refreshToken,
      expiresAt: this.now() + Number(data.expires_in) * 1000,
    };
    if (generation !== this.generation) throw new Error('Sign-in was cancelled.');
    await this.storage.set(SESSION, JSON.stringify(session));
    return session;
  }

  async session(): Promise<MobileSession | null> {
    const session = parse<MobileSession>(await this.storage.get(SESSION));
    if (!session?.accessToken || !session.refreshToken || !Number.isFinite(session.expiresAt))
      return null;
    if (session.expiresAt > this.now() + 60_000) return session;
    if (!this.refreshInFlight) {
      this.refreshInFlight = (
        session.method === 'password'
          ? this.refreshPasswordSession(session)
          : this.exchange(
              new URLSearchParams({
                grant_type: 'refresh_token',
                client_id: this.config.clientId,
                refresh_token: session.refreshToken,
              }),
              session.refreshToken,
            )
      ).finally(() => {
        this.refreshInFlight = null;
      });
    }
    return this.refreshInFlight;
  }

  private async refreshPasswordSession(session: MobileSession): Promise<MobileSession> {
    if (!this.cognito) throw new Error('The sign-in service is unavailable.');
    const generation = this.generation;
    const result = await this.cognito('InitiateAuth', {
      AuthFlow: 'REFRESH_TOKEN_AUTH',
      ClientId: this.config.clientId,
      AuthParameters: { REFRESH_TOKEN: session.refreshToken },
    });
    if (result.status === 400 || result.status === 401) {
      await this.storage.remove(SESSION);
      throw new Error('Your sign-in has expired. Please sign in again.');
    }
    if (result.status < 200 || result.status >= 300)
      throw new Error('The sign-in service is unavailable. Please try again.');
    const accepted = await this.acceptPasswordResult(
      (result.data || {}) as Record<string, any>,
      '',
      generation,
      session.refreshToken,
    );
    if (!('session' in accepted))
      throw new Error('The sign-in service returned an incomplete session.');
    return accepted.session;
  }

  async accessToken(): Promise<string> {
    const session = await this.session();
    if (!session) throw new Error('Please sign in to Sadhana.');
    return session.accessToken;
  }

  async signOut(): Promise<{ logoutUrl: string; revoked: boolean; passwordSession: boolean }> {
    this.generation++;
    const session = parse<MobileSession>(await this.storage.get(SESSION));
    await Promise.all([this.storage.remove(SESSION), this.storage.remove(PENDING)]);
    let revoked = !session?.refreshToken;
    if (session?.refreshToken) {
      try {
        const result =
          session.method === 'password' && this.cognito
            ? await this.cognito('RevokeToken', {
                ClientId: this.config.clientId,
                Token: session.refreshToken,
              })
            : await this.request(
                new URL('/oauth2/revoke', this.config.domain).toString(),
                new URLSearchParams({
                  client_id: this.config.clientId,
                  token: session.refreshToken,
                }).toString(),
              );
        revoked = result.status >= 200 && result.status < 300;
      } catch {
        /* Local sign-out still succeeds while offline. */
      }
    }
    const url = new URL('/logout', this.config.domain);
    url.search = new URLSearchParams({
      client_id: this.config.clientId,
      logout_uri: MOBILE_LOGOUT,
    }).toString();
    return { logoutUrl: url.toString(), revoked, passwordSession: session?.method === 'password' };
  }
}
