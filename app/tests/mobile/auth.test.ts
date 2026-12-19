import { describe, expect, it, vi } from 'vitest';
import {
  MobileAuth,
  pkceChallenge,
  type MobileStorage,
  type TokenRequest,
} from '../../src/mobile/auth';
import { MOBILE_CALLBACK, MOBILE_LOGOUT, mobileConfig } from '../../src/mobile/config';

const config = {
  stage: 'dev' as const,
  issuer: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Example',
  clientId: 'client123',
  domain: 'https://example.auth.us-east-1.amazoncognito.com',
  apiUrl: 'https://example.execute-api.us-east-1.amazonaws.com/dev/api',
};
function storage() {
  const values = new Map<string, string>();
  const store: MobileStorage = {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => {
      values.set(key, value);
    },
    remove: async (key) => {
      values.delete(key);
    },
  };
  return { values, store };
}
const token = {
  status: 200,
  data: { access_token: 'access', refresh_token: 'refresh', expires_in: 3600 },
};
async function login(auth: MobileAuth) {
  const url = new URL(await auth.startLogin());
  const callback = new URL(MOBILE_CALLBACK);
  callback.search = new URLSearchParams({
    state: url.searchParams.get('state')!,
    code: 'code',
  }).toString();
  return { url, callback: callback.toString() };
}

describe('mobile configuration', () => {
  it('requires an explicit stage, HTTPS endpoints and a public client ID', () => {
    const env = {
      VITE_MOBILE_STAGE: 'dev',
      VITE_MOBILE_COGNITO_ISSUER: config.issuer,
      VITE_MOBILE_COGNITO_CLIENT_ID: config.clientId,
      VITE_MOBILE_COGNITO_DOMAIN: config.domain,
      VITE_MOBILE_API_URL: config.apiUrl,
    };
    expect(mobileConfig(env)).toEqual(config);
    expect(mobileConfig({ ...env, VITE_MOBILE_API_URL: 'http://example.com' })).toBeNull();
    expect(mobileConfig({ ...env, VITE_MOBILE_STAGE: '' })).toBeNull();
    expect(mobileConfig({ ...env, VITE_MOBILE_COGNITO_CLIENT_ID: 'secret:bad' })).toBeNull();
  });
  it('matches the RFC 7636 S256 example', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });
});

describe('mobile authentication', () => {
  it('uses PKCE and consumes a verified callback once', async () => {
    const { store, values } = storage();
    const request = vi.fn<TokenRequest>().mockResolvedValue(token);
    const auth = new MobileAuth(config, store, request, () => 1000);
    const { url, callback } = await login(auth);
    const pending = JSON.parse(values.get('mobile-login-v1')!);
    expect(url.searchParams.get('code_challenge')).toBe(pkceChallenge(pending.verifier));
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('redirect_uri')).toBe(MOBILE_CALLBACK);
    expect(url.searchParams.get('scope')?.split(' ')).toContain('aws.cognito.signin.user.admin');
    const session = await auth.finishLogin(callback);
    expect(session.accessToken).toBe('access');
    expect(new URLSearchParams(request.mock.calls[0][1]).get('code_verifier')).toBe(
      pending.verifier,
    );
    await expect(auth.finishLogin(callback)).rejects.toThrow('expired');
    expect(await auth.accessToken()).toBe('access');
  });
  it('rejects wrong state, callback, duplicate state and expired requests', async () => {
    const { store } = storage();
    let now = 1000;
    const request = vi.fn<TokenRequest>().mockResolvedValue(token);
    const auth = new MobileAuth(config, store, request, () => now);
    const { callback } = await login(auth);
    const wrong = new URL(callback);
    wrong.searchParams.set('state', 'wrong');
    await expect(auth.finishLogin(wrong.toString())).rejects.toThrow('verified');
    await expect(auth.finishLogin(callback.replace('/callback', '/other'))).rejects.toThrow(
      'Unrecognised',
    );
    await expect(auth.finishLogin(callback + '&state=extra')).rejects.toThrow('verified');
    now += 600001;
    await expect(auth.finishLogin(callback)).rejects.toThrow('expired');
    expect(request).not.toHaveBeenCalled();
  });
  it('refreshes once for concurrent requests and retains a non-rotated refresh token', async () => {
    const { store } = storage();
    let now = 1000;
    const request = vi
      .fn<TokenRequest>()
      .mockResolvedValueOnce(token)
      .mockResolvedValueOnce({ status: 200, data: { access_token: 'new', expires_in: 3600 } });
    const auth = new MobileAuth(config, store, request, () => now);
    await auth.finishLogin((await login(auth)).callback);
    now += 3600 * 1000;
    const results = await Promise.all([auth.session(), auth.session(), auth.session()]);
    expect(results.map((s) => s?.accessToken)).toEqual(['new', 'new', 'new']);
    expect(results[0]?.refreshToken).toBe('refresh');
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('clears invalid sessions, keeps sessions on service failures and signs out offline', async () => {
    const { store } = storage();
    let now = 1000;
    const request = vi
      .fn<TokenRequest>()
      .mockResolvedValueOnce(token)
      .mockResolvedValueOnce({ status: 503, data: null })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ status: 400, data: null });
    const auth = new MobileAuth(config, store, request, () => now);
    await auth.finishLogin((await login(auth)).callback);
    now += 3600 * 1000;
    await expect(auth.session()).rejects.toThrow('unavailable');
    await expect(auth.session()).rejects.toThrow('offline');
    await expect(auth.session()).rejects.toThrow('expired');
    expect(await auth.session()).toBeNull();
    const result = await auth.signOut();
    expect(new URL(result.logoutUrl).searchParams.get('logout_uri')).toBe(MOBILE_LOGOUT);
  });
  it('revokes the refresh token on sign-out and clears local storage even if revocation fails', async () => {
    const { store, values } = storage();
    const request = vi
      .fn<TokenRequest>()
      .mockResolvedValueOnce(token)
      .mockRejectedValueOnce(new Error('offline'));
    const auth = new MobileAuth(config, store, request);
    await auth.finishLogin((await login(auth)).callback);
    const result = await auth.signOut();
    expect(result.revoked).toBe(false);
    expect(values.size).toBe(0);
    expect(request.mock.calls[1][0]).toBe(config.domain + '/oauth2/revoke');
    expect(new URLSearchParams(request.mock.calls[1][1]).get('token')).toBe('refresh');
  });
});
