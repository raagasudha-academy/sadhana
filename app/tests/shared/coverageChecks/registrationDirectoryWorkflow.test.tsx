import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import RegistrationModule from '../../../src/RegistrationModule';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const change = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const fixture = () => {
  const api = {
    createOperation: vi.fn().mockResolvedValue({ record: { id: 'e2' } }),
    updateOperation: vi.fn().mockResolvedValue({}),
    deleteEnrolment: vi.fn().mockResolvedValue({}),
    sendSwaraMitraEnrolmentNotice: vi.fn().mockResolvedValue({ status: 'queued' }),
    getFamilyContact: vi.fn().mockResolvedValue({ phone: '+447700900123' }),
    getStudentDetails: vi.fn().mockResolvedValue({}),
    listOperations: vi.fn().mockResolvedValue({ records: [] }),
    listSchedule: vi.fn().mockResolvedValue({ records: [] }),
  };
  return {
    api,
    props: {
      workspace: 'sruti',
      families: [
        {
          id: 'f1',
          familyNumber: '001',
          parentName: 'Parent One',
          email: 'parent@example.test',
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
          name: 'Student Two',
          familyId: 'f1',
          createdIn: 'sruti',
          rollNumber: 'SR-002',
          version: 1,
        },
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
      classes: [
        { id: 'c1', name: 'Chanting', institution: 'sruti' },
        { id: 'c2', name: 'Vocal', institution: 'sruti' },
      ],
      operationsApi: api,
      reload: vi.fn().mockResolvedValue(undefined),
    },
  };
};

test('registers a family through the directory and refreshes after saving', async () => {
  const { api, props } = fixture();
  render(<RegistrationModule {...props} initialView="list" />);
  click('Register family');
  change('Parent / guardian name *', 'Parent Two');
  change('WhatsApp local number', '7700900456');
  change('Parent / guardian email *', 'parent2@example.test');
  change('Full name *', 'New Learner');
  click('Create family & learners');
  await screen.findByText(/Family and selected learners saved together/);
  expect(api.createOperation).toHaveBeenCalledWith(
    'family',
    'sruti',
    expect.objectContaining({
      parentName: 'Parent Two',
      phone: '+447700900456',
      members: [expect.objectContaining({ name: 'New Learner', relationship: 'child' })],
    }),
  );
  expect(props.reload).toHaveBeenCalledOnce();
});

test('enrols an existing student and reports notification failure without losing the save', async () => {
  const { api, props } = fixture();
  api.sendSwaraMitraEnrolmentNotice.mockRejectedValueOnce(new Error('Queue unavailable'));
  render(<RegistrationModule {...props} initialView="list" />);
  click('Enrol Student Two in class');
  change('Class *', 'c2');
  change('Enrolment start date *', '2099-01-01');
  click('Review enrolment');
  fireEvent.click(screen.getByRole('switch', { name: 'Send WhatsApp notification' }));
  click('Confirm enrolment');
  await screen.findByText(/Enrolment saved, but the WhatsApp notification could not be queued/);
  expect(api.createOperation).toHaveBeenCalledWith('enrolment', 'sruti', {
    studentId: 's2',
    classId: 'c2',
    startDate: '2099-01-01',
    endDate: '',
  });
  expect(api.sendSwaraMitraEnrolmentNotice).toHaveBeenCalledWith('sruti', 'e2');
});

test('keeps the edit open on a failed write and saves a minimal family phone patch on retry', async () => {
  const { api, props } = fixture();
  api.updateOperation.mockRejectedValueOnce(new Error('Record changed. Refresh and try again.'));
  render(<RegistrationModule {...props} initialView="list" />);
  click('Family & Relationships');
  fireEvent.click(screen.getByRole('button', { name: /Parent One/ }));
  click('Edit family details');
  change('Parent / guardian WhatsApp local number', '7700900456');
  click('Save changes');
  await screen.findByRole('alert');
  expect(screen.getByRole('dialog', { name: 'Update family' })).toBeTruthy();
  click('Save changes');
  await waitFor(() => expect(api.updateOperation).toHaveBeenCalledTimes(2));
  expect(api.updateOperation).toHaveBeenLastCalledWith(
    'family',
    'sruti',
    'f1',
    { phone: '+447700900456' },
    3,
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

test('archives and restores a student using only the versioned archive flag', async () => {
  const { api, props } = fixture();
  render(<RegistrationModule {...props} initialView="list" />);
  click('Archive student Student Two');
  const dialog = screen.getByRole('dialog', { name: 'Remove student' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm archive' }));
  await screen.findByText(/Record archived/);
  expect(api.updateOperation).toHaveBeenCalledWith('student', 'sruti', 's2', { archived: true }, 1);
  cleanup();
  render(
    <RegistrationModule
      {...props}
      members={props.members.map((m) => (m.id === 's2' ? { ...m, archived: true } : m))}
    />,
  );
  click('Restore student Student Two');
  click('Restore record');
  await screen.findByText('Record restored.');
  expect(api.updateOperation).toHaveBeenLastCalledWith(
    'student',
    'sruti',
    's2',
    { archived: false },
    1,
  );
});

test('un-enrols a learner and queues an optional notice after the write', async () => {
  const { api, props } = fixture();
  render(<RegistrationModule {...props} initialStudent="s1" />);
  click('Classes');
  await screen.findByText('Chanting');
  const remove = screen
    .getAllByRole('button')
    .find((el) =>
      /un-enrol|remove enrolment/i.test(el.getAttribute('aria-label') || el.textContent || ''),
    );
  expect(remove).toBeTruthy();
  fireEvent.click(remove!);
  fireEvent.click(screen.getByRole('switch', { name: 'Send WhatsApp notification' }));
  click('Yes, un-enrol');
  await screen.findByText(/Enrolment ended. WhatsApp notification queued/);
  expect(api.deleteEnrolment).toHaveBeenCalledWith('sruti', 'e1', 1);
});

const csvHeader =
  'Student,Location,Student WhatsApp,Family ID,Parent / Guardian,Parent WhatsApp,Independent Student';
function uploadCSV(contents: string) {
  const file = new File([contents], 'students.csv', { type: 'text/csv' });
  Object.defineProperty(file, 'text', { value: async () => contents });
  fireEvent.change(screen.getByLabelText('Choose CSV file'), { target: { files: [file] } });
}

test('validates CSV before importing students into existing families', async () => {
  const { api, props } = fixture();
  render(<RegistrationModule {...props} initialView="list" />);
  click('Import CSV');
  uploadCSV('Student,Name\nBad,Row');
  await screen.findByText(/required column headings/);
  expect(
    (screen.getByRole('button', { name: /Confirm import/ }) as HTMLButtonElement).disabled,
  ).toBe(true);
  uploadCSV(csvHeader + '\n"New, Learner",Newcastle,,001,,,No');
  await screen.findByText('1 students ready for review');
  click('Confirm import (1)');
  await screen.findByText('CSV students imported and saved.');
  expect(api.createOperation).toHaveBeenCalledWith('student', 'sruti', {
    name: 'New, Learner',
    phone: '',
    location: '',
    familyId: 'f1',
    adultConfirmed: false,
  });
});

test('warns about duplicate CSV rows and reports partial import failure', async () => {
  const { api, props } = fixture();
  render(<RegistrationModule {...props} initialView="list" />);
  click('Import CSV');
  uploadCSV(csvHeader + '\nStudent One,,,+001,,,No');
  await screen.findByText(/family number not found/);
  uploadCSV(csvHeader + '\nStudent One,,,001,,,No');
  await screen.findByText(/potential duplicate student/);
  api.createOperation.mockRejectedValueOnce(new Error('Network unavailable'));
  uploadCSV(csvHeader + '\nNew Learner,,,001,,,No');
  await screen.findByText('1 students ready for review');
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'Confirm import (1)' }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  click('Confirm import (1)');
  await screen.findByText(/Import stopped: Network unavailable/);
  expect(props.reload).toHaveBeenCalledOnce();
});

test('loads detailed directory fields and surfaces partial lookup errors', async () => {
  const { api, props } = fixture();
  api.getStudentDetails.mockRejectedValueOnce(new Error('Lookup unavailable'));
  render(<RegistrationModule {...props} initialView="list" />);
  fireEvent.click(screen.getByLabelText('Show all fields'));
  await screen.findByText(/Some detailed fields could not be loaded: Lookup unavailable/);
  expect(api.getStudentDetails).toHaveBeenCalledWith('sruti', expect.any(String));
});
