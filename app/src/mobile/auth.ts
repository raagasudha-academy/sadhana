import { sha256 } from '@noble/hashes/sha2.js';
import { MOBILE_CALLBACK, MOBILE_LOGOUT, type MobileConfig } from './config';

export type MobileSession = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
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
  ) {}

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
      this.refreshInFlight = this.exchange(
        new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: this.config.clientId,
          refresh_token: session.refreshToken,
        }),
        session.refreshToken,
      ).finally(() => {
        this.refreshInFlight = null;
      });
    }
    return this.refreshInFlight;
  }

  async accessToken(): Promise<string> {
    const session = await this.session();
    if (!session) throw new Error('Please sign in to Sadhana.');
    return session.accessToken;
  }

  async signOut(): Promise<{ logoutUrl: string; revoked: boolean }> {
    this.generation++;
    const session = parse<MobileSession>(await this.storage.get(SESSION));
    await Promise.all([this.storage.remove(SESSION), this.storage.remove(PENDING)]);
    let revoked = !session?.refreshToken;
    if (session?.refreshToken) {
      try {
        const result = await this.request(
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
    return { logoutUrl: url.toString(), revoked };
  }
}
