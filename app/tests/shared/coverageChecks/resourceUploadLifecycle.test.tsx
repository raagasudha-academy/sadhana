import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SyllabusLibrary from '../../../src/features/learning/SyllabusLibrary';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
test('retries a resource file upload before publishing and reports a failed notification', async () => {
  const folder = {
    id: 'f1',
    name: 'Scripts',
    classIds: ['c1'],
    status: 'active',
    version: 1,
    resourceCount: 0,
  };
  const api = {
    listLearningResources: vi.fn(async () => ({ records: [], folders: [folder], stages: [] })),
    listLearningResourceClasses: vi.fn(async () => ({
      records: [{ classId: 'c1', name: 'Chanting' }],
    })),
    listSwaraMitraPreferences: vi.fn(async () => ({
      records: [
        { studentId: 's1', displayName: 'Learner', whatsappAllowed: true, whatsappReady: true },
      ],
    })),
    beginLearningResourceUpload: vi.fn(async () => ({
      uploadUrl: 'https://example.test/upload',
      key: 'k1',
      headers: {},
    })),
    createLearningResource: vi.fn(async () => ({ record: { id: 'r1' } })),
    sendSwaraMitraScheduleUpdate: vi.fn(async () => {
      throw Error('Queue offline');
    }),
  };
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce({ ok: false })
    .mockResolvedValueOnce({ ok: true });
  vi.stubGlobal('fetch', fetchMock);
  render(<SyllabusLibrary cloud={{ api } as any} institution="sruti" canManageResources />);
  fireEvent.click(await screen.findByRole('tab', { name: 'Resources' }));
  click('Add resource');
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Practice script' } });
  fireEvent.change(screen.getByLabelText(/Description/), {
    target: { value: 'Read the first verse' },
  });
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'practice' } });
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'published' } });
  const file = new File(['script'], 'script.pdf', { type: 'application/pdf' });
  fireEvent.change(screen.getByLabelText(/Upload a file/), { target: { files: [file] } });
  const toggle = await screen.findByRole('switch', { name: 'WhatsApp notification' });
  await waitFor(() => expect((toggle as HTMLInputElement).disabled).toBe(false));
  fireEvent.click(toggle);
  click('Save content');
  expect(
    (await screen.findAllByText('The file upload did not complete. Try again.')).length,
  ).toBeGreaterThan(0);
  expect(api.createLearningResource).not.toHaveBeenCalled();
  click('Save content');
  await screen.findByText(/Resource saved, but WhatsApp was not fully queued/);
  expect(api.createLearningResource).toHaveBeenCalledWith(
    'sruti',
    expect.objectContaining({
      title: 'Practice script',
      folderId: 'f1',
      classIds: ['c1'],
      status: 'published',
      mediaKey: 'k1',
      fileName: 'script.pdf',
      mimeType: 'application/pdf',
    }),
  );
  expect(api.sendSwaraMitraScheduleUpdate).toHaveBeenCalledWith(
    'sruti',
    'c1',
    expect.objectContaining({ resourceId: 'r1' }),
  );
  expect(fetchMock).toHaveBeenCalledTimes(2);
}, 30000);
