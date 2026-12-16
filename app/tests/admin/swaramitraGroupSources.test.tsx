// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SwaraMitraGroupSources from '../../src/SwaraMitraGroupSources';
import type { CloudSession } from '../../src/CloudAuth';

const cloud = { getAccessToken: () => 'test-token' } as CloudSession;
const registry = {
  version: 'v1',
  groups: [
    {
      groupId: 'choti',
      name: 'Choti Diwali',
      institution: 'shared',
      adminContact: '',
      includePublic: true,
      sources: [
        {
          row: 2,
          title: 'Programme',
          kind: 'live-doc',
          sourceId: 'abcdefghijklmnopqrst',
          range: '',
        },
      ],
    },
  ],
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test('reviews a group edit before publishing and reloads the registry', async () => {
  vi.stubEnv('VITE_SWARAMITRA_PAIRING_API_URL', 'https://example.test');
  const fetchMock = vi.fn(async (_url: string, options?: RequestInit) =>
    Response.json(options?.method === 'PUT' ? { saved: true } : registry),
  );
  vi.stubGlobal('fetch', fetchMock);
  render(<SwaraMitraGroupSources cloud={cloud} />);
  await screen.findByText('Choti Diwali');
  fireEvent.click(screen.getByRole('button', { name: 'Edit Choti Diwali' }));
  fireEvent.click(screen.getByLabelText('Allow public information from both academy websites'));
  fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
  expect(screen.getByText('Disabled')).toBeTruthy();
  expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'PUT')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm and publish' }));
  await screen.findByText('Group sources saved.');
  await waitFor(() =>
    expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'PUT')).toBe(true),
  );
  const put = fetchMock.mock.calls.find(([, options]) => options?.method === 'PUT')!;
  expect(JSON.parse(String(put[1]?.body)).group.includePublic).toBe(false);
});

test('removing a group requires a confirmation', async () => {
  vi.stubEnv('VITE_SWARAMITRA_PAIRING_API_URL', 'https://example.test');
  const fetchMock = vi.fn(async () => Response.json(registry));
  vi.stubGlobal('fetch', fetchMock);
  render(<SwaraMitraGroupSources cloud={cloud} />);
  await screen.findByText('Choti Diwali');
  fireEvent.click(screen.getByRole('button', { name: 'Remove Choti Diwali' }));
  expect(screen.getByText('Review group removal')).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
