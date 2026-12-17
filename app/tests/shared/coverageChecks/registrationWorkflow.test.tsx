import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import WebsiteRegistrations from '../../../src/WebsiteRegistrations';
import type { CloudSession } from '../../../src/CloudAuth';

afterEach(cleanup);
test('admin approves and imports an application without sending a parent invitation', async () => {
  let record: any = {
    registrationId: 'RS-2026-TEST',
    reviewStatus: 'pending',
    primaryContactPersonId: 'p1',
    people: [
      { personId: 'p1', fullName: 'Parent One', email: 'parent@example.org' },
      { personId: 'p2', fullName: 'Student One', dateOfBirth: '2015-01-01' },
    ],
    students: [{ personId: 'p2' }],
  };
  const api = {
    listWebsiteRegistrations: vi.fn(async () => ({ registrations: [record] })),
    getWebsiteRegistration: vi.fn(async () => ({ registration: record })),
    reviewWebsiteRegistration: vi.fn(async (_id, status) => {
      record = { ...record, reviewStatus: status };
    }),
    getParentAccessStatus: vi.fn(async () => ({ imported: false, status: 'NOT_INVITED' })),
    importWebsiteRegistration: vi.fn(async (_id, options) => {
      if (options.preview) return {};
      record = { ...record, sadhanaImport: { status: 'imported' } };
      return { familyNumber: '001', studentRollNumbers: { p2: 'RS-001' }, websiteSynced: true };
    }),
    retryParentAccess: vi.fn(),
  };
  render(<WebsiteRegistrations cloud={{ api } as unknown as CloudSession} />);
  fireEvent.click(await screen.findByRole('button', { name: /Parent One/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Approve application' }));
  fireEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Yes, approve' }),
  );
  await screen.findByRole('button', { name: '✓ Approved' });
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'Import to Sadhana' }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Import to Sadhana' }));
  fireEvent.click(
    await within(await screen.findByRole('alertdialog')).findByRole('button', { name: 'Activate' }),
  );
  await screen.findByRole('button', { name: '✓ Imported to Sadhana' });
  expect(api.reviewWebsiteRegistration).toHaveBeenCalledWith('RS-2026-TEST', 'approved');
  expect(api.importWebsiteRegistration).toHaveBeenNthCalledWith(2, 'RS-2026-TEST', {
    preview: false,
    confirmReference: 'RS-2026-TEST',
  });
  expect(api.retryParentAccess).not.toHaveBeenCalled();
}, 20000);
