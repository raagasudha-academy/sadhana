import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CloudSession } from '../../../src/CloudAuth';

const cloud = { getAccessToken: () => 'test-token' } as CloudSession;
async function loadPage(url: string) {
  vi.stubEnv('VITE_SWARAMITRA_PAIRING_API_URL', url);
  vi.resetModules();
  return (await import('../../../src/SwaramitraPairing')).default;
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test('unconfigured environments explain why pairing and restart are unavailable', async () => {
  const Page = await loadPage('');
  render(<Page cloud={cloud} />);
  expect(screen.getByText('Pairing page needs its API address.')).toBeTruthy();
  expect(
    (screen.getByRole('button', { name: 'Restart worker' }) as HTMLButtonElement).disabled,
  ).toBe(true);
});

test('shows a scan code and restarts the worker only after confirmation', async () => {
  const Page = await loadPage('https://worker.example.test/');
  const fetcher = vi.fn(async (url: string, options: RequestInit) => {
    if (url.endsWith('/pairing'))
      return Response.json({
        status: 'waiting-for-scan',
        qrDataUrl: 'data:image/png;base64,AA',
        updatedAt: null,
      });
    if (options.method === 'POST') return Response.json({ commandId: 'cmd1', status: 'Pending' });
    return Response.json({ commandId: 'cmd1', status: 'Success' });
  });
  vi.stubGlobal('fetch', fetcher);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<Page cloud={cloud} />);
  await screen.findByRole('img', { name: 'WhatsApp device-linking QR code' });
  fireEvent.click(screen.getByRole('button', { name: 'Restart worker' }));
  expect(fetcher).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Restart worker' }));
  await screen.findByText('Worker restart completed.');
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(fetcher).toHaveBeenCalledWith(
    'https://worker.example.test/api/ops/whatsapp/worker/restart',
    {
      method: 'POST',
      headers: { Authorization: 'Bearer test-token' },
    },
  );
  expect(fetcher).toHaveBeenCalledWith(
    'https://worker.example.test/api/ops/whatsapp/worker/restart?commandId=cmd1',
    expect.objectContaining({ cache: 'no-store' }),
  );
});

test('reports pairing and restart failures without claiming a connection', async () => {
  const Page = await loadPage('https://worker.example.test');
  const fetcher = vi.fn(async (_url: string, options: RequestInit) =>
    Response.json(
      { error: options.method === 'POST' ? 'Restart denied' : 'Status unavailable' },
      { status: 403 },
    ),
  );
  vi.stubGlobal('fetch', fetcher);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<Page cloud={cloud} />);
  await screen.findByText('Status unavailable');
  fireEvent.click(screen.getByRole('button', { name: 'Restart worker' }));
  await screen.findByText('Restart denied');
  await waitFor(() => expect(screen.queryByText('Phone linked successfully')).toBeNull());
});
