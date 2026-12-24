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

test('reviews and publishes per-group Charu context', async () => {
  const withContext = {
    ...registry,
    groups: [{ ...registry.groups[0]!, groupContext: 'Parent volunteers coordinate arrivals.' }],
  };
  const fetchMock = vi.fn(async (_url: string, options?: RequestInit) =>
    Response.json(options?.method === 'PUT' ? { saved: true } : withContext),
  );
  vi.stubGlobal('fetch', fetchMock);
  render(<SwaraMitraGroupSources cloud={cloud} apiBaseUrl="https://example.test" />);
  await screen.findByText('Choti Diwali');
  fireEvent.click(screen.getByRole('button', { name: 'Edit Choti Diwali' }));
  const context = screen.getByLabelText(/Charu group context/) as HTMLTextAreaElement;
  expect(context.value).toBe('Parent volunteers coordinate arrivals.');
  fireEvent.change(context, {
    target: { value: 'Help parents find arrival times.\nKeep replies brief.' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
  expect(screen.getByText('Help parents find arrival times. Keep replies brief.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm and publish' }));
  await screen.findByText('Group sources saved.');
  const put = fetchMock.mock.calls.find(([, options]) => options?.method === 'PUT')!;
  expect(JSON.parse(String(put[1]?.body)).group.groupContext).toBe(
    'Help parents find arrival times.\nKeep replies brief.',
  );
});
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

test('validates and publishes a new sheet source only after confirmation', async () => {
  vi.stubEnv('VITE_SWARAMITRA_PAIRING_API_URL', 'https://example.test');
  const fetchMock = vi.fn(async (_url: string, options?: RequestInit) =>
    Response.json(options?.method === 'PUT' ? { saved: true } : registry),
  );
  vi.stubGlobal('fetch', fetchMock);
  render(<SwaraMitraGroupSources cloud={cloud} />);
  await screen.findByText('Choti Diwali');
  fireEvent.click(screen.getByRole('button', { name: 'Add group' }));
  fireEvent.change(screen.getByLabelText('WhatsApp group name'), { target: { value: 'Singers' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add source' }));
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Schedule' } });
  fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'live-sheet' } });
  fireEvent.change(screen.getByLabelText('Google editor link or file ID'), {
    target: { value: 'abcdefghijklmnopqrst' },
  });
  fireEvent.change(screen.getByLabelText(/Sheet tab name/), { target: { value: 'Schedule' } });
  fireEvent.change(screen.getByLabelText(/Cell range/), { target: { value: 'A1:D10' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
  expect(screen.getByText('Schedule · Schedule!A1:D10')).toBeTruthy();
  expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'PUT')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm and publish' }));
  await screen.findByText('Group sources saved.');
  const put = fetchMock.mock.calls.find(([, options]) => options?.method === 'PUT')!;
  expect(JSON.parse(String(put[1]?.body)).group.sources).toEqual([
    {
      title: 'Schedule',
      kind: 'live-sheet',
      sourceId: 'abcdefghijklmnopqrst',
      range: 'Schedule!A1:D10',
      sheetTab: 'Schedule',
      sheetCells: 'A1:D10',
    },
  ]);
});

test('keeps the draft open when publishing fails', async () => {
  vi.stubEnv('VITE_SWARAMITRA_PAIRING_API_URL', 'https://example.test');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, options?: RequestInit) =>
      options?.method === 'PUT'
        ? Response.json({ error: 'The registry changed. Refresh before saving.' }, { status: 409 })
        : Response.json(registry),
    ),
  );
  render(<SwaraMitraGroupSources cloud={cloud} />);
  await screen.findByText('Choti Diwali');
  fireEvent.click(screen.getByRole('button', { name: 'Edit Choti Diwali' }));
  fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm and publish' }));
  expect((await screen.findByRole('alert')).textContent).toContain('The registry changed');
  expect(screen.getByRole('heading', { name: 'Review changes' })).toBeTruthy();
});

test('edits existing sheet ranges as separate fields and publishes Google A1 notation', async () => {
  const sheetRegistry = {
    ...registry,
    groups: [
      {
        ...registry.groups[0]!,
        sources: [
          {
            row: 2,
            title: 'Schedule',
            kind: 'live-sheet',
            sourceId: 'abcdefghijklmnopqrst',
            range: "'Arrival Schedule'!A1:C20",
          },
        ],
      },
    ],
  };
  const fetchMock = vi.fn(async (_url: string, options?: RequestInit) =>
    Response.json(options?.method === 'PUT' ? { saved: true } : sheetRegistry),
  );
  vi.stubGlobal('fetch', fetchMock);
  render(<SwaraMitraGroupSources cloud={cloud} apiBaseUrl="https://example.test" />);
  await screen.findByText('Choti Diwali');
  fireEvent.click(screen.getByRole('button', { name: 'Edit Choti Diwali' }));
  expect((screen.getByLabelText(/Sheet tab name/) as HTMLInputElement).value).toBe(
    'Arrival Schedule',
  );
  expect((screen.getByLabelText(/Cell range/) as HTMLInputElement).value).toBe('A1:C20');
  fireEvent.change(screen.getByLabelText(/Sheet tab name/), {
    target: { value: "Teacher's Schedule" },
  });
  fireEvent.change(screen.getByLabelText(/Cell range/), { target: { value: 'A2:D11' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
  expect(screen.getByText(/Schedule · 'Teacher''s Schedule'!A2:D11/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm and publish' }));
  await screen.findByText('Group sources saved.');
  const put = fetchMock.mock.calls.find(([, options]) => options?.method === 'PUT')!;
  const source = JSON.parse(String(put[1]?.body)).group.sources[0];
  expect(source.range).toBe("'Teacher''s Schedule'!A2:D11");
  expect(source.sheetTab).toBe("Teacher's Schedule");
  expect(source.sheetCells).toBe('A2:D11');
});
