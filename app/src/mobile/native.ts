import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { KeychainAccess, SecureStorage } from '@aparajita/capacitor-secure-storage';
import type { CognitoRequest, MobileStorage, TokenRequest } from './auth';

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

// Capacitor's native HTTP bridge accepts binary bodies as base64 with dataType=file.
function blobBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error || new Error('Could not read the upload.'));
    reader.readAsDataURL(blob);
  });
}

export const nativeApiFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const headers = Object.fromEntries(new Headers(init?.headers).entries());
  const requestBody = init?.body;
  let data: string | undefined;
  let dataType: 'file' | undefined;
  if (requestBody instanceof Blob) {
    data = await blobBase64(requestBody);
    dataType = 'file';
    if (!headers['content-type'])
      headers['content-type'] = requestBody.type || 'application/octet-stream';
  } else if (requestBody instanceof ArrayBuffer || ArrayBuffer.isView(requestBody)) {
    data = await blobBase64(new Blob([requestBody as BlobPart]));
    dataType = 'file';
    if (!headers['content-type']) headers['content-type'] = 'application/octet-stream';
  } else if (typeof requestBody === 'string') {
    data = requestBody;
  } else if (requestBody != null) {
    throw new Error('This upload type is not supported.');
  }
  // The native bridge uses the canonical header spelling to select body encoding.
  if (headers['content-type']) {
    headers['Content-Type'] = headers['content-type'];
    delete headers['content-type'];
  }
  const result = await CapacitorHttp.request({
    url,
    method: init?.method || 'GET',
    headers,
    disableRedirects: true,
    data,
    dataType,
    responseType: 'text',
  });
  const body = typeof result.data === 'string' ? result.data : JSON.stringify(result.data);
  return new Response([204, 205, 304].includes(result.status) ? null : body, {
    status: result.status,
    headers: result.headers,
  });
};

export function createCognitoRequest(issuer: string): CognitoRequest {
  const region = issuer.match(
    /^https:\/\/cognito-idp\.([a-z0-9-]+)\.amazonaws\.com\/[a-z0-9-]+_[A-Za-z0-9]+$/,
  )?.[1];
  if (!region) throw new Error('Cognito configuration is invalid.');
  return async (action, body) => {
    const response = await nativeApiFetch(`https://cognito-idp.${region}.amazonaws.com/`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-amz-json-1.1',
        'X-Amz-Target': `AWSCognitoIdentityProviderService.${action}`,
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json().catch(() => null) };
  };
}
