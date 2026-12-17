import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import WebsiteRegistrations from '../../../src/WebsiteRegistrations';
import type { CloudSession } from '../../../src/CloudAuth';

afterEach(cleanup);
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
function fixture() {
  const record: any = {
    registrationId: 'RS-TEST-01',
    reviewStatus: 'approved',
    primaryContactPersonId: 'p1',
    people: [
      { personId: 'p1', fullName: 'Parent One', email: 'parent@example.test' },
      { personId: 'p2', fullName: 'Learner One', dateOfBirth: '2015-01-01' },
    ],
    students: [{ personId: 'p2' }],
  };
  const api = {
    listWebsiteRegistrations: vi.fn(async () => ({ records: [record] })),
    getWebsiteRegistration: vi.fn(async () => ({ registration: record })),
    getParentAccessStatus: vi.fn(async () => ({
      registrationId: record.registrationId,
      imported: false,
      status: 'NOT_INVITED',
      updatedAt: null,
    })),
    importWebsiteRegistration: vi.fn(async (_id, options) => {
      if (options.preview)
        return {
          requiresFamilyConfirmation: true,
          candidate: {
            familyId: 'f1',
            familyNumber: '001',
            parentName: 'Parent One',
            phone: '•••• 0123',
          },
        };
      record.sadhanaImport = { status: 'imported' };
      return { familyNumber: '001', studentRollNumbers: { p2: 'RS-001' }, websiteSynced: true };
    }),
    linkExistingParentAccount: vi.fn(async () => ({ message: 'Verified account linked.' })),
    previewWebsiteRevocation: vi.fn(async () => ({
      registrationId: record.registrationId,
      canRevoke: false,
      familyId: 'f1',
      students: [{ id: 's1', name: 'Learner One', rollNumber: 'RS-001', owned: true }],
      blockers: ['Student has learning history'],
      examinedRecords: 2,
    })),
    retryParentProvisioning: vi.fn(async () => ({ disabled: true })),
  };
  return { record, api, cloud: { api } as unknown as CloudSession };
}
async function openRecord(f: ReturnType<typeof fixture>) {
  render(<WebsiteRegistrations cloud={f.cloud} />);
  fireEvent.click(await screen.findByRole('button', { name: /Parent One/ }));
  await screen.findByRole('heading', { name: 'Parent One' });
}

test('requires confirmation before linking a matching family on import', async () => {
  const f = fixture();
  await openRecord(f);
  const button = await screen.findByRole('button', { name: 'Import to Sadhana' });
  await vi.waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button);
  const dialog = await screen.findByRole('alertdialog', { name: 'Confirm existing family' });
  expect(f.api.importWebsiteRegistration).toHaveBeenCalledOnce();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm & activate' }));
  await screen.findByRole('button', { name: '✓ Imported to Sadhana' });
  expect(f.api.importWebsiteRegistration).toHaveBeenLastCalledWith('RS-TEST-01', {
    preview: false,
    linkFamilyId: 'f1',
    identityCorrection: undefined,
  });
  expect(f.api.linkExistingParentAccount).not.toHaveBeenCalled();
});

test('links a verified parent only after confirmation and reports failures', async () => {
  const f = fixture();
  f.record.sadhanaImport = { status: 'imported' };
  f.api.getParentAccessStatus.mockResolvedValue({
    registrationId: f.record.registrationId,
    imported: true,
    status: 'NOT_INVITED',
    updatedAt: null,
  });
  f.api.linkExistingParentAccount.mockRejectedValueOnce(new Error('No unique verified account'));
  await openRecord(f);
  const link = await screen.findByRole('button', { name: 'Link existing verified account' });
  await vi.waitFor(() => expect((link as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(link);
  expect(f.api.linkExistingParentAccount).not.toHaveBeenCalled();
  fireEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Confirm link' }),
  );
  await screen.findByRole('alert');
  expect(f.api.linkExistingParentAccount).toHaveBeenCalledWith('RS-TEST-01');
  fireEvent.click(link);
  fireEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Confirm link' }),
  );
  await screen.findByText('Verified account linked.');
});

test('blocks revocation when the safety preview finds learning history', async () => {
  const f = fixture();
  f.record.sadhanaImport = { status: 'imported' };
  await openRecord(f);
  click('Review revocation');
  const dialog = await screen.findByRole('dialog', { name: 'Review revocation' });
  expect(within(dialog).getByText('Student has learning history')).toBeTruthy();
  expect(
    (within(dialog).getByRole('button', { name: 'Continue to confirmation' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close review' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});
