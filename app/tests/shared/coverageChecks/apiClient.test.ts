import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSadhanaApi } from '../../../src/api/sadhanaClient';

const client = () =>
  createSadhanaApi({ baseUrl: 'https://api.example.test/', getAccessToken: () => 'token' });
const reply = (status: number, data: unknown) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Sadhana API transport', () => {
  it('rejects insecure URLs and missing tokens before making a request', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    expect(() =>
      createSadhanaApi({ baseUrl: 'http://example.test', getAccessToken: () => 'token' }),
    ).toThrow('HTTPS');
    expect(() =>
      createSadhanaApi({ baseUrl: 'https://example.test', getAccessToken: undefined as never }),
    ).toThrow('access-token');
    const local = createSadhanaApi({ baseUrl: '/__sadhana_api', getAccessToken: () => null });
    await expect(local.listAdminAuditHistory('sruti')).rejects.toThrow('sign in');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('encodes identifiers, scopes requests to an academy and sends the bearer token', async () => {
    const fetcher = vi.fn().mockResolvedValue(reply(200, { folders: [] }));
    vi.stubGlobal('fetch', fetcher);
    await expect(client().listLearningResourceFolders('sruti', 'STUDENT A/1')).resolves.toEqual({
      folders: [],
    });
    expect(fetcher).toHaveBeenCalledWith(
      'https://api.example.test/learning-resources/folders?studentId=STUDENT+A%2F1&institution=sruti',
      expect.objectContaining({
        method: 'GET',
        cache: 'no-store',
        headers: { Authorization: 'Bearer token' },
      }),
    );
    await client().deleteLearningResourceFolder('sruti', 'FOLDER/1', 4);
    expect(fetcher).toHaveBeenLastCalledWith(
      'https://api.example.test/learning-resources/folders/FOLDER%2F1?institution=sruti',
      expect.objectContaining({
        method: 'DELETE',
        body: '{"expectedVersion":4}',
        headers: {
          Authorization: 'Bearer token',
          'Content-Type': 'application/json',
        },
      }),
    );
  });

  it('retries transient reads and network errors, then returns the response', async () => {
    vi.useFakeTimers();
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(reply(503, { error: 'temporarily busy' }))
      .mockResolvedValueOnce(reply(200, { records: [] }));
    vi.stubGlobal('fetch', fetcher);
    const result = client().listAdminAuditHistory('raaga');
    await vi.runAllTimersAsync();
    await expect(result).resolves.toEqual({ records: [] });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('does not retry disabled services, authorization failures or writes', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(reply(503, { error: 'Intake disabled' }))
      .mockResolvedValueOnce(reply(403, { error: 'Forbidden' }))
      .mockResolvedValueOnce(reply(503, { error: 'Unavailable' }))
      .mockRejectedValueOnce(new TypeError('offline'));
    vi.stubGlobal('fetch', fetcher);
    await expect(client().listAdminAuditHistory('sruti')).rejects.toThrow('Intake disabled');
    await expect(client().listAdminAuditHistory('sruti')).rejects.toThrow('Forbidden');
    await expect(
      client().createLearningResourceFolder('sruti', { name: 'Chants', classIds: [] }),
    ).rejects.toThrow('Unavailable');
    await expect(client().deleteLearningResourceFolder('sruti', 'folder', 1)).rejects.toThrow(
      'offline',
    );
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('limits simultaneous reads and releases slots after failures', async () => {
    const pending: Array<(value: Response) => void> = [];
    const fetcher = vi.fn(() => new Promise<Response>((resolve) => pending.push(resolve)));
    vi.stubGlobal('fetch', fetcher);
    const api = client();
    const reads = Array.from({ length: 5 }, () => api.listAdminAuditHistory('sruti'));
    const settled = Promise.allSettled(reads);
    await Promise.resolve();
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(3);
    pending[0](reply(403, { error: 'Forbidden' }));
    pending[1](reply(200, { records: [] }));
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(5));
    for (const resolve of pending.slice(2)) resolve(reply(200, { records: [] }));
    const results = await settled;
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });
});
