import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import RegistrationModule from '../../../src/RegistrationModule';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
});
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const change = (name: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const header =
  'Student,Location,Student WhatsApp,Family ID,Parent / Guardian,Parent WhatsApp,Independent Student';
function upload(text: string) {
  const file = new File([text], 'students.csv', { type: 'text/csv' });
  Object.defineProperty(file, 'text', { value: async () => text });
  fireEvent.change(screen.getByLabelText('Choose CSV file'), { target: { files: [file] } });
}
function fixture() {
  const api = {
    createOperation: vi.fn(async (kind: string) => ({
      record: { id: kind === 'family' ? 'new-family' : 'new-student' },
    })),
    updateOperation: vi.fn(async () => ({})),
    deleteEnrolment: vi.fn(async () => ({})),
    getStudentDetails: vi.fn(async () => ({
      dateOfBirth: '2000-01-01',
      email: 'student@example.test',
    })),
    getFamilyContact: vi.fn(async () => ({})),
    listOperations: vi.fn(async () => ({ records: [] })),
    listSchedule: vi.fn(async () => ({ records: [] })),
    listClassHomework: vi.fn(async () => ({ records: [] })),
  };
  const props = {
    workspace: 'sruti',
    initialView: 'list',
    families: [
      {
        id: 'f1',
        familyNumber: '001',
        parentName: 'Parent One',
        phone: '+447700900123',
        version: 3,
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
      {
        id: 's2',
        name: 'Adult Student',
        createdIn: 'sruti',
        rollNumber: 'SR-002',
        version: 1,
        phone: '+447700900456',
        adultConfirmed: true,
      },
    ],
    enrolments: [],
    classes: [],
    operationsApi: api,
    reload: vi.fn(async () => {}),
  };
  return { api, props };
}
test('imports siblings into one new family and keeps independent learners separate', async () => {
  const { api, props } = fixture();
  render(<RegistrationModule {...props} />);
  click('Import CSV');
  upload(
    header +
      '\nChild One,Durham,,,New Parent,+447700900789,No\nChild Two,Durham,,,New Parent,+447700900789,No\nAdult Two,Durham,+447700900987,,,,Yes',
  );
  await screen.findByText('3 students ready for review');
  click('Confirm import (3)');
  await screen.findByText('CSV students imported and saved.');
  expect(api.createOperation.mock.calls.filter(([kind]) => kind === 'family')).toHaveLength(1);
  expect(api.createOperation).toHaveBeenCalledWith(
    'student',
    'sruti',
    expect.objectContaining({ name: 'Child Two', familyId: 'new-family', adultConfirmed: false }),
  );
  expect(api.createOperation).toHaveBeenCalledWith(
    'student',
    'sruti',
    expect.objectContaining({
      name: 'Adult Two',
      familyId: '',
      adultConfirmed: true,
      location: 'Durham',
    }),
  );
  expect(props.reload).toHaveBeenCalledOnce();
}, 30000);
test('converts an individual while retaining the original student identifier', async () => {
  const { api, props } = fixture();
  render(<RegistrationModule {...props} initialStudent="s2" />);
  click('Convert to family');
  change('Parent / guardian name *', 'New Guardian');
  change('Town / City', 'Durham');
  click('Create family & link student');
  await screen.findByText(/Family created and existing student linked/);
  expect(api.createOperation).toHaveBeenCalledWith('family', 'sruti', {
    parentName: 'New Guardian',
    phone: '+447700900456',
    location: 'Durham',
    existingStudentId: 's2',
  });
}, 30000);
test('exports expanded student fields after loading the private details', async () => {
  const { api, props } = fixture();
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const anchor = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  render(<RegistrationModule {...props} />);
  click('Export all student fields');
  await waitFor(() => expect(anchor).toHaveBeenCalledOnce());
  expect(api.getStudentDetails).toHaveBeenCalledWith('sruti', 's1');
  expect(api.getStudentDetails).toHaveBeenCalledWith('sruti', 's2');
  expect((create.mock.calls[0][0] as Blob).size).toBeGreaterThan(100);
}, 30000);
