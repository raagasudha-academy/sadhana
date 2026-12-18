import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StudentRecord } from '../../../src/features/registration/registrationStudents';
import { FamilyDetail } from '../../../src/features/registration/registrationFamilies';
import { ukISODate } from '../../../src/registry';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const today = ukISODate();
const person = {
  id: 's1',
  name: 'Student One',
  familyId: 'f1',
  rollNumber: 'SR-001',
  phone: '+447700900123',
  dateOfBirth: '2010-01-01',
  contactAddress: { city: 'Durham' },
  preferredClassId: 'c1',
  proposedStartDate: '2027-01-01',
  sourceWebsiteRegistrationId: 'reg1',
  contactPreferences: { emailSource: 'parent', phoneSource: 'parent', addressSource: 'student' },
  foodAllergies: {
    status: 'yes',
    allergens: ['Peanuts'],
    reactionDetails: 'Avoid peanuts',
    emergencyInstructions: 'Contact parent',
    carriesEmergencyMedication: true,
  },
};
const family = {
  id: 'f1',
  familyNumber: '001',
  parentName: 'Parent One',
  phone: '+447700900123',
  email: 'parent@example.test',
};
const enrolments = [
  { id: 'e1', studentId: 's1', classId: 'c1', institution: 'sruti', startDate: '2020-01-01' },
];
const classes = [{ id: 'c1', name: 'Chanting', institution: 'sruti' }];
const api = {
  getStudentDetails: vi.fn(async () => ({ familyContact: {} })),
  getFamilyContact: vi.fn(async () => ({
    email: 'parent@example.test',
    phone: '+447700900123',
    address: { city: 'Durham', street: 'Main Street' },
  })),
  listOperations: vi.fn(async (kind: string) => ({
    records:
      kind === 'rsvp'
        ? [
            { studentId: 's1', sessionId: 'session1', intention: 'attending' },
            { studentId: 's2', sessionId: 'other' },
          ]
        : kind === 'attendance'
          ? [{ studentId: 's1', sessionId: 'session1', status: 'present' }]
          : [
              {
                id: 'p1',
                studentId: 's1',
                institution: 'sruti',
                date: today,
                didPractice: true,
                minutes: 20,
                comments: 'Good',
              },
            ],
  })),
  listSchedule: vi.fn(async () => ({
    records: [
      { id: 'c1', recordType: 'class', name: 'Chanting' },
      {
        id: 'session1',
        recordType: 'class-session',
        classId: 'c1',
        date: today,
        startTime: '10:00',
      },
    ],
  })),
  listClassHomework: vi.fn(async () => ({
    records: [{ id: 'h1', title: 'Verse one', createdAt: today, dueDate: today }],
  })),
  teacherHomeworkSubmissions: vi.fn(async () => ({
    records: [{ studentId: 's1', homeworkId: 'h1', submittedAt: today, text: 'Completed' }],
  })),
};
const callbacks = () => ({
  onBack: vi.fn(),
  onEnrol: vi.fn(),
  onEditName: vi.fn(),
  onConvert: vi.fn(),
  onRemove: vi.fn(),
  onRestore: vi.fn(),
  onEditEnrol: vi.fn(),
  onRemoveEnrol: vi.fn(),
  onAddChild: vi.fn(),
  onUpdate: vi.fn(),
  onArchive: vi.fn(),
  onOpenStudent: vi.fn(),
  onEditStudent: vi.fn(),
  onArchiveStudent: vi.fn(),
  onRestoreStudent: vi.fn(),
});
test('student profile shows live attendance, homework and practice in the selected academy', async () => {
  render(
    <StudentRecord
      person={person}
      family={family}
      enrollments={enrolments}
      workspace="sruti"
      classes={classes}
      operationsApi={api}
      {...callbacks()}
    />,
  );
  await screen.findAllByText('100%');
  expect(screen.getByText(/Reported allergies.*Peanuts/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Learning date range'), { target: { value: '12weeks' } });
  click('Attendance');
  await screen.findByText('Attending');
  expect(screen.getByText('present')).toBeTruthy();
  click('Homework');
  await screen.findByText('Verse one · Submitted');
  expect(screen.getByText('Completed')).toBeTruthy();
  click('Practice');
  await screen.findByText(/Yes · 20 min/);
  expect(screen.getByText(/Good · Submitted/)).toBeTruthy();
  click('Classes');
  expect(screen.getByText('Chanting')).toBeTruthy();
  click('Notes');
  expect(screen.getByText('No teacher notes')).toBeTruthy();
}, 30000);
test('family details show shared contact and preserve student-specific actions', async () => {
  const actions = callbacks();
  const view = render(
    <FamilyDetail
      family={family}
      operationsApi={api}
      members={[person]}
      enrolments={enrolments}
      workspace="sruti"
      classes={classes}
      {...actions}
    />,
  );
  await screen.findByText('Durham, Main Street');
  click('Student One');
  expect(actions.onOpenStudent).toHaveBeenCalledWith('s1');
  fireEvent.click(screen.getByRole('button', { name: 'Edit profile for Student One' }));
  expect(actions.onEditStudent).toHaveBeenCalledWith('s1');
  api.getFamilyContact.mockRejectedValueOnce(Error('Offline'));
  view.rerender(
    <FamilyDetail
      family={{ ...family, version: 2 }}
      operationsApi={api}
      members={[person]}
      enrolments={enrolments}
      workspace="sruti"
      classes={classes}
      {...actions}
    />,
  );
  await screen.findByText(/Parent contact details are unavailable/);
  expect(actions.onUpdate).not.toHaveBeenCalled();
  click('Edit family details');
  expect(actions.onUpdate).toHaveBeenCalledOnce();
}, 30000);
test('student history reports a lookup failure and can reload when the range changes', async () => {
  let offline = true;
  const failed = {
    ...api,
    listOperations: vi.fn((kind: string) =>
      kind === 'rsvp' && offline
        ? Promise.reject(Error('History offline'))
        : api.listOperations(kind),
    ),
  };
  render(
    <StudentRecord
      person={person}
      family={family}
      enrollments={enrolments}
      workspace="sruti"
      classes={classes}
      operationsApi={failed}
      {...callbacks()}
    />,
  );
  click('Attendance');
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('History offline'));
  offline = false;
  click('Overview');
  fireEvent.change(screen.getByLabelText('Learning date range'), { target: { value: 'year' } });
  click('Attendance');
  await screen.findByText('Attending');
}, 30000);
