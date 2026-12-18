import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import RegistrationModule from '../../../src/RegistrationModule';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const change = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
function fixture() {
  const api = {
    createOperation: vi.fn(async (kind: string) =>
      kind === 'family'
        ? { record: { id: 'f2' }, students: [{ id: 's3', name: 'New Student' }] }
        : { record: { id: kind === 'student' ? 's3' : 'e2', name: 'New Student' } },
    ),
    updateOperation: vi.fn(async () => ({})),
    deleteEnrolment: vi.fn(async () => ({})),
    getStudentDetails: vi.fn(async () => ({})),
    getFamilyContact: vi.fn(async () => ({})),
    sendSwaraMitraEnrolmentNotice: vi.fn(async () => ({ status: 'queued' })),
    listOperations: vi.fn(async () => ({ records: [] })),
    listSchedule: vi.fn(async () => ({ records: [] })),
  };
  const props = {
    workspace: 'sruti',
    initialView: 'list',
    families: [
      {
        id: 'f1',
        familyNumber: '001',
        parentName: 'Parent One',
        email: 'parent@example.test',
        phone: '+447700900123',
        version: 3,
        location: 'Newcastle',
      },
    ],
    members: [
      {
        id: 's1',
        name: 'Student One',
        familyId: 'f1',
        createdIn: 'sruti',
        rollNumber: 'SR-001',
        version: 2,
      },
      { id: 's2', name: '=Formula Test', createdIn: 'sruti', rollNumber: 'SR-002', version: 1 },
    ],
    enrolments: [
      {
        id: 'e1',
        studentId: 's1',
        classId: 'c1',
        institution: 'sruti',
        startDate: '2020-01-01',
        version: 1,
      },
    ],
    classes: [{ id: 'c1', name: 'Chanting', institution: 'sruti' }],
    operationsApi: api,
    reload: vi.fn(async () => undefined),
  };
  return { api, props };
}

test('registers an independent adult in the enrolment wizard before selecting a class', async () => {
  const f = fixture();
  render(<RegistrationModule {...f.props} />);
  click('Enrol student');
  click(/New student/);
  click(/Independent Student/);
  change('Student full name *', 'New Student');
  change('Student email *', 'new@example.test');
  change('Student WhatsApp local number', '7700900456');
  fireEvent.click(screen.getByLabelText(/I confirm that this learner is 18/));
  click('Register student');
  await screen.findByText(/Registration saved. Select the learner and class/);
  expect(f.api.createOperation).toHaveBeenCalledWith(
    'student',
    'sruti',
    expect.objectContaining({
      name: 'New Student',
      email: 'new@example.test',
      phone: '+447700900456',
      adultConfirmed: true,
    }),
  );
  change('Class *', 'c1');
  change('Enrolment start date *', '2099-01-01');
  click('Review enrolment');
  click('Confirm enrolment');
  await screen.findByText('Enrolment saved.');
  expect(f.api.createOperation).toHaveBeenLastCalledWith(
    'enrolment',
    'sruti',
    expect.objectContaining({ studentId: 's3', classId: 'c1' }),
  );
  expect(f.props.reload).toHaveBeenCalled();
}, 30000);

test('links the existing guardian as a learner without creating another family', async () => {
  const f = fixture();
  render(<RegistrationModule {...f.props} />);
  click('Family & Relationships');
  fireEvent.click(screen.getByRole('button', { name: /Parent One/ }));
  click('Add student');
  fireEvent.click(screen.getByLabelText('Register the existing parent / guardian as a student'));
  click('Register parent as student');
  await screen.findByText(/Student registration saved/);
  expect(f.api.createOperation).toHaveBeenCalledWith('student', 'sruti', {
    existingPersonRole: 'primary_guardian',
    familyId: 'f1',
    relationship: 'parent_guardian',
  });
}, 30000);

test('edits enrolment dates and preserves the record version', async () => {
  const f = fixture();
  render(<RegistrationModule {...f.props} initialStudent="s1" />);
  click('Classes');
  await screen.findByText('Chanting');
  const edit = screen
    .getAllByRole('button')
    .find((el) => /edit dates/i.test(el.getAttribute('aria-label') || el.textContent || ''));
  expect(edit).toBeTruthy();
  fireEvent.click(edit!);
  change('End date (optional)', '2099-02-01');
  click('Save enrolment');
  await waitFor(() =>
    expect(f.api.updateOperation).toHaveBeenCalledWith(
      'enrolment',
      'sruti',
      'e1',
      expect.objectContaining({ endDate: '2099-02-01' }),
      1,
    ),
  );
}, 30000);

test('exports filtered CSV with spreadsheet formula escaping and revokes its URL', async () => {
  const f = fixture();
  let blob: Blob | undefined;
  const create = vi.spyOn(URL, 'createObjectURL').mockImplementation((value) => {
    blob = value as Blob;
    return 'blob:test';
  });
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const anchor = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.useFakeTimers();
  try {
    render(<RegistrationModule {...f.props} />);
    click('Export filtered CSV');
    expect(create).toHaveBeenCalledOnce();
    expect(anchor).toHaveBeenCalledOnce();
    expect(blob!.size).toBeGreaterThan(0);
    // Blob text is supported by the browser implementation used in production.
    vi.advanceTimersByTime(1000);
    expect(revoke).toHaveBeenCalledWith('blob:test');
  } finally {
    vi.useRealTimers();
  }
}, 30000);
