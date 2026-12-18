import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import WebsiteRegistrations from '../../../src/WebsiteRegistrations';
import type { CloudSession } from '../../../src/CloudAuth';

afterEach(cleanup);
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
function fixture() {
  const record: any = {
    registrationId: 'RS-TEST-02',
    reviewStatus: 'pending',
    primaryContactPersonId: 'p1',
    people: [
      { personId: 'p1', fullName: 'Parent Test', email: 'parent@example.test' },
      { personId: 'p2', fullName: 'Learner Test', dateOfBirth: '2015-01-01' },
    ],
    students: [{ personId: 'p2', photo: { key: 'private' } }],
  };
  const api = {
    listWebsiteRegistrations: vi.fn(async () => ({ data: { records: [record] } })),
    getWebsiteRegistration: vi.fn(async () => ({ record })),
    reviewWebsiteRegistration: vi.fn(async (_id, status) => {
      record.reviewStatus = status;
    }),
    getParentAccessStatus: vi.fn(async () => ({
      registrationId: record.registrationId,
      imported: false,
      status: 'NOT_INVITED',
      updatedAt: null,
    })),
    importWebsiteRegistration: vi.fn(async (_id, options) =>
      options.preview
        ? {}
        : {
            familyNumber: '002',
            studentRollNumbers: { p2: 'RS-002' },
            websiteSynced: false,
            warning: 'Sync pending',
          },
    ),
    websiteRegistrationPhoto: vi.fn(async () => ({
      body: JSON.stringify({ photo: { signedUrl: 'https://example.test/photo' } }),
    })),
    retryParentProvisioning: vi.fn(async () => ({ disabled: true })),
    resendParentInvitation: vi.fn(async () => ({ message: 'Invitation resent.' })),
    previewWebsiteRevocation: vi.fn(async () => ({
      registrationId: record.registrationId,
      canRevoke: true,
      familyId: 'f2',
      students: [{ id: 's2', name: 'Learner Test', rollNumber: 'RS-002', owned: true }],
      blockers: [],
      examinedRecords: 3,
    })),
    revokeWebsiteRegistration: vi.fn(async () => ({ status: 'completed' })),
  };
  return { record, api, cloud: { api } as unknown as CloudSession };
}
async function open(f: ReturnType<typeof fixture>) {
  render(<WebsiteRegistrations cloud={f.cloud} />);
  fireEvent.click(await screen.findByRole('button', { name: /Parent Test/ }));
  await screen.findByRole('heading', { name: 'Parent Test' });
}

test('reviews an application, previews and imports it with a sync warning', async () => {
  const f = fixture();
  await open(f);
  click('View photo');
  const photo = await screen.findByRole('img', { name: 'Student submitted photograph' });
  expect(photo.getAttribute('src')).toBe('https://example.test/photo');
  fireEvent.error(photo);
  expect(screen.getByRole('alert').textContent).toMatch(/Unable to display/);
  click('Approve application');
  let dialog = screen.getByRole('alertdialog');
  fireEvent.click(within(dialog).getByRole('button', { name: /approve/i }));
  await vi.waitFor(() =>
    expect(f.api.reviewWebsiteRegistration).toHaveBeenCalledWith('RS-TEST-02', 'approved'),
  );
  const importButton = await screen.findByRole('button', { name: 'Import to Sadhana' });
  await vi.waitFor(() => expect((importButton as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(importButton);
  dialog = await screen.findByRole('alertdialog', { name: /Import approved learners/ });
  fireEvent.click(within(dialog).getByRole('button', { name: /Activate/ }));
  await vi.waitFor(() =>
    expect(f.api.importWebsiteRegistration).toHaveBeenCalledWith('RS-TEST-02', {
      preview: false,
      confirmReference: 'RS-TEST-02',
    }),
  );
  await screen.findByText(/Sync pending/);
}, 30000);

test('discards only after confirmation and preserves retry on a failed review', async () => {
  const f = fixture();
  f.api.reviewWebsiteRegistration.mockRejectedValueOnce(new Error('Review failed'));
  await open(f);
  click('Discard');
  let dialog = screen.getByRole('alertdialog');
  fireEvent.click(within(dialog).getByRole('button', { name: /discard/i }));
  await screen.findByText('Review failed');
  click('Discard');
  dialog = screen.getByRole('alertdialog');
  fireEvent.click(within(dialog).getByRole('button', { name: /discard/i }));
  await vi.waitFor(() => expect(f.record.reviewStatus).toBe('discarded'));
}, 30000);

test('reports disabled invitation and permits a resend only for a sent invitation', async () => {
  const f = fixture();
  f.record.reviewStatus = 'approved';
  f.record.sadhanaImport = { status: 'imported' };
  f.api.getParentAccessStatus.mockResolvedValue({
    registrationId: f.record.registrationId,
    imported: true,
    status: 'NOT_INVITED',
    updatedAt: null,
  });
  await open(f);
  const request = await screen.findByRole('button', { name: 'Request invitation' });
  await vi.waitFor(() => expect((request as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(request);
  await screen.findByText(/Parent provisioning is disabled/);
  f.api.getParentAccessStatus.mockResolvedValue({
    registrationId: f.record.registrationId,
    imported: true,
    status: 'INVITATION_SENT',
    updatedAt: null,
  });
  click('Refresh access');
  const resend = screen.getByRole('button', { name: 'Resend invitation' });
  await vi.waitFor(() => expect((resend as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(resend);
  await vi.waitFor(() => expect(f.api.resendParentInvitation).toHaveBeenCalledWith('RS-TEST-02'));
}, 30000);
