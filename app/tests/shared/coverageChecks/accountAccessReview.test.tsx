import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import AccountAccess from '../../../src/AccountAccess';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function fixture(institution: 'raaga' | 'sruti', canonical = true) {
  const row = {
    studentId: 'student-1',
    subject: 'guardian-sub',
    kind: 'guardian',
    status: 'pending',
    version: 2,
  };
  const api = {
    listAccessRequests: vi.fn(async () => ({
      source: canonical ? 'final' : 'legacy',
      records: [row],
      identities: {
        'guardian-sub': { name: 'Parent One', email: 'parent@example.test', verified: true },
      },
    })),
    listOperations: vi.fn(async () => ({
      records: [
        {
          id: 'student-1',
          name: 'Child One',
          rollNumber: '001',
          classification: 'child',
          createdIn: 'raaga',
        },
        { id: 'student-2', name: 'Child Two', classification: 'child' },
        { id: 'adult-1', name: 'Adult One', classification: 'adult' },
      ],
    })),
    listGuardianCandidates: vi.fn(async () => ({
      records: [
        {
          studentId: 'student-2',
          subject: 'parent-2',
          name: 'Parent Two',
          email: 'two@example.test',
        },
      ],
    })),
    requestGuardianLinkForAccount: vi.fn(async () => ({})),
    srutiGuardianCandidates: vi.fn(async () => ({
      records: [
        { studentId: 'student-1', subject: 'guardian-sub' },
        { studentId: 'student-2', subject: 'parent-2' },
      ],
    })),
    requestSrutiGuardian: vi.fn(async () => ({})),
    decideStudentLink: vi.fn(async () => ({})),
  };
  render(<AccountAccess cloud={{ api } as any} institution={institution} />);
  return { api, row };
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const change = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });

test('requires independent review and evidence before approving a canonical guardian link', async () => {
  const { api } = fixture('raaga');
  await screen.findByText('Parent One');
  expect((screen.getByLabelText('Child') as HTMLSelectElement).textContent).not.toContain(
    'Adult One',
  );
  click('Review request');
  const dialog = screen.getByRole('dialog');
  const approve = within(dialog).getByRole('button', {
    name: 'Approve access',
  }) as HTMLButtonElement;
  expect(approve.disabled).toBe(true);
  fireEvent.change(within(dialog).getByLabelText(/How did you verify/), {
    target: { value: 'Confirmed registration 16 Dec' },
  });
  expect(approve.disabled).toBe(true);
  fireEvent.click(within(dialog).getByRole('checkbox'));
  expect(approve.disabled).toBe(false);
  fireEvent.click(approve);
  await screen.findByText(/Access approved/);
  expect(api.decideStudentLink).toHaveBeenCalledWith(
    'raaga',
    'guardian-sub',
    'student-1',
    'approved',
    2,
    true,
    'Confirmed registration 16 Dec',
    undefined,
  );
}, 30000);

test('queues only a verified cross-academy guardian and handles failed requests', async () => {
  const { api } = fixture('sruti');
  await screen.findByText('Parent One');
  const select = screen.getByLabelText('Student and guardian') as HTMLSelectElement;
  await waitFor(() => expect(select.options.length).toBe(2));
  fireEvent.change(select, { target: { value: 'student-2|parent-2' } });
  api.requestSrutiGuardian.mockRejectedValueOnce(new Error('Please retry'));
  const create = within(
    screen.getByRole('region', { name: 'Cross-academy guardian requests' }),
  ).getByRole('button', { name: 'Create pending request' });
  fireEvent.click(create);
  expect((await screen.findByRole('alert')).textContent).toContain('Please retry');
  fireEvent.click(create);
  await screen.findByText(/Pending Sruti request created/);
  expect(api.requestSrutiGuardian).toHaveBeenCalledWith('student-2', 'parent-2');
}, 30000);

test('legacy requests can be created only for the chosen child’s verified parent', async () => {
  const { api } = fixture('raaga', false);
  await screen.findByText('Parent One');
  change('Child', 'student-2');
  await waitFor(() =>
    expect(api.listGuardianCandidates).toHaveBeenCalledWith('raaga', 'student-2'),
  );
  change('Parent / guardian account', 'parent-2');
  click('Create pending request');
  await screen.findByText(/Guardian request recorded/);
  expect(api.requestGuardianLinkForAccount).toHaveBeenCalledWith('raaga', 'student-2', 'parent-2');
}, 30000);
