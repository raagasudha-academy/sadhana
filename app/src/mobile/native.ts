import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { KeychainAccess, SecureStorage } from '@aparajita/capacitor-secure-storage';
import type { MobileStorage, TokenRequest } from './auth';

export const isNativeMobile = () => Capacitor.isNativePlatform();
export const nativeStorage: MobileStorage = {
  async get(key) {
    if (!isNativeMobile()) throw new Error('Native secure storage is required.');
    const value = await SecureStorage.get(key, false, false);
    return typeof value === 'string' ? value : null;
  },
  async set(key, value) {
    if (!isNativeMobile()) throw new Error('Native secure storage is required.');
    await SecureStorage.set(key, value, false, false, KeychainAccess.whenUnlockedThisDeviceOnly);
  },
  async remove(key) {
    if (!isNativeMobile()) throw new Error('Native secure storage is required.');
    await SecureStorage.remove(key, false);
  },
};
export const tokenRequest: TokenRequest = async (url, body) => {
  const response = await CapacitorHttp.post({
    url,
    data: body,
    disableRedirects: true,
    connectTimeout: 10000,
    readTimeout: 10000,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    responseType: 'text',
  });
  let data: unknown = response.data;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      data = null;
    }
  }
  return { status: response.status, data };
};

export const nativeApiFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const headers = Object.fromEntries(new Headers(init?.headers).entries());
  const result = await CapacitorHttp.request({
    url,
    method: init?.method || 'GET',
    headers,
    disableRedirects: true,
    data: typeof init?.body === 'string' ? init.body : undefined,
    responseType: 'text',
  });
  const body = typeof result.data === 'string' ? result.data : JSON.stringify(result.data);
  return new Response([204, 205, 304].includes(result.status) ? null : body, {
    status: result.status,
    headers: result.headers,
  });
};
