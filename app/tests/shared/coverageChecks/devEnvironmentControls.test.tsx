import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CloudSession } from '../../../src/CloudAuth';

const cloud = { getAccessToken: () => 'test-token' } as CloudSession;
const initial = {
  worker: { state: 'stopped' },
  intake: { state: 'disabled', waf: false, switchInstalled: true },
  operation: null,
};
async function loadControls() {
  vi.stubEnv('VITE_DEV_ENVIRONMENT_API_URL', 'https://control.example.test/');
  vi.resetModules();
  return (await import('../../../src/DevEnvironmentControls')).default;
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test('shows paused resources and confirms before starting Dev', async () => {
  const Controls = await loadControls();
  let started = false;
  const fetcher = vi.fn(async (_url: string, options: RequestInit) => {
    if (options.method === 'POST') {
      started = true;
      return Response.json({ id: 'operation-1' }, { status: 202 });
    }
    return Response.json(
      started
        ? {
            ...initial,
            operation: { id: 'operation-1', status: 'running', message: 'Starting worker…' },
          }
        : initial,
    );
  });
  vi.stubGlobal('fetch', fetcher);
  const onWorkerState = vi.fn();
  render(<Controls cloud={cloud} onWorkerState={onWorkerState} />);
  const all = await screen.findByRole('switch', { name: 'All Dev testing resources' });
  await waitFor(() => expect((all as HTMLButtonElement).disabled).toBe(false));
  expect(screen.getByText('Paused')).toBeTruthy();
  expect(onWorkerState).toHaveBeenCalledWith('stopped');
  fireEvent.click(all);
  expect(screen.getByRole('dialog')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(fetcher.mock.calls.some(([, options]) => options.method === 'POST')).toBe(false);
  fireEvent.click(all);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      'https://control.example.test/api/ops/dev-environment',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ component: 'all', enabled: true }),
        headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
      }),
    ),
  );
  await screen.findByText('Starting worker…');
  expect((all as HTMLButtonElement).disabled).toBe(true);
});

test('prevents intake control when the switch is unavailable', async () => {
  const Controls = await loadControls();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        ...initial,
        intake: { ...initial.intake, switchInstalled: false },
      }),
    ),
  );
  render(<Controls cloud={cloud} onWorkerState={() => {}} />);
  await screen.findByText(/Dev intake switch is unavailable/);
  expect(
    (screen.getByRole('switch', { name: 'Śruti public intake and WAF' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    (screen.getByRole('switch', { name: 'SwaraMitra WhatsApp worker' }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
});

test('shows a failed status request and keeps switches disabled', async () => {
  const Controls = await loadControls();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ error: 'Access denied' }, { status: 403 })),
  );
  render(<Controls cloud={cloud} onWorkerState={() => {}} />);
  await screen.findByText(/Access denied/);
  expect(
    (screen.getByRole('switch', { name: 'All Dev testing resources' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
});
