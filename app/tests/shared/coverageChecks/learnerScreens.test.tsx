import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StudentPortalView } from '../../../src/features/learning/StudentPortalView';
import { useStudentPortalController } from '../../../src/features/learning/useStudentPortalController';
import { ApprovedAcademiesStaffDirectory } from '../../../src/features/learning/StudentAcademy';
import {
  StudentCalendar,
  shiftMonth,
  shiftWeek,
  weekLabel,
} from '../../../src/features/learning/StudentTimetable';
import type { CloudSession } from '../../../src/CloudAuth';
import type { LearnerPage } from '../../../src/StudentHome';

vi.mock('../../../src/MessagesPage', () => ({ default: () => <p>Student messages</p> }));
vi.mock('../../../src/features/learning/SyllabusLibrary', () => ({
  default: () => <p>Student syllabus</p>,
}));

const session = {
  sessionId: 'session1',
  classId: 'c1',
  className: 'Chanting',
  date: '2099-01-05',
  startTime: '10:00',
  intention: 'unknown',
};
function fixture() {
  const detail = {
    student: { id: 's1', name: 'Student One', rollNumber: 'SR-001' },
    classes: [{ classId: 'c1', className: 'Chanting', startDate: '2026-01-01' }],
    calendarSessions: [session],
    nextSessions: [session],
    practice: [
      {
        id: 'p1',
        classId: 'c1',
        date: '2099-01-05',
        minutes: 20,
        topic: 'Scale',
        comments: 'Steady tempo',
        version: 2,
      },
      {
        id: 'p2',
        classId: 'c1',
        date: '2020-01-01',
        minutes: 10,
        topic: 'Rhythm',
        teacherReviewed: true,
        teacherComments: [
          { id: 'f1', comment: 'Good rhythm', audioUrl: 'https://example.test/audio' },
        ],
      },
    ],
    attendance: {
      marks: [
        { sessionId: 'session1', className: 'Chanting', date: '2026-01-01', status: 'present' },
      ],
      byClass: [{ classId: 'c1', className: 'Chanting', attended: 1, counted: 2, percent: 50 }],
      attended: 1,
      counted: 2,
      percent: 50,
    },
  };
  const api = {
    myLinkedStudents: vi.fn(async () => ({
      records: [
        {
          id: 's1',
          name: 'Student One',
          rollNumber: 'SR-001',
          kind: 'student',
          relationship: 'self',
        },
      ],
    })),
    learnerDashboard: vi.fn(async () => detail),
    learnerHomework: vi.fn(async () => ({
      records: [
        {
          id: 'hw1',
          classId: 'c1',
          title: 'Scale exercise',
          instructions: 'Sing slowly',
          dueDate: '2099-01-06',
          completed: false,
        },
      ],
    })),
    learnerExtras: vi.fn(async () => ({
      profile: { preferredName: 'Student One', phone: '', about: '', version: 1 },
      classes: [{ classId: 'c1', teacher: 'Teacher One', venue: 'Hall' }],
    })),
    listLearnerMedia: vi.fn(async () => ({ records: [] })),
    getHomeworkSubmission: vi.fn(async () => ({
      record: { text: 'Draft', attachmentIds: [], version: 1, status: 'draft' },
      editable: true,
    })),
    homeworkEvidenceLinks: vi.fn(async () => ({ records: [] })),
    learnerHomeworkMaterialLinks: vi.fn(async () => ({ records: [] })),
    saveHomeworkSubmission: vi.fn(async (_i, _s, _h, data) => ({
      record: { ...data, version: 2 },
    })),
    saveLearnerRsvp: vi.fn(async () => ({})),
    saveLearnerPractice: vi.fn(async () => ({ record: { id: 'p3' } })),
    deleteLearnerPractice: vi.fn(async () => ({ cleanupPending: false })),
    saveLearnerProfile: vi.fn(async () => ({})),
    listLearnerClassNotes: vi.fn(async () => ({
      records: [
        {
          id: 'n1',
          classId: 'c1',
          className: 'Chanting',
          date: '2026-01-01',
          note: 'Keep a steady beat',
        },
      ],
    })),
    learnerAcademyDirectory: vi.fn(async () => ({
      teachers: [{ name: 'Teacher One' }],
      administrators: [],
      venues: [{ name: 'Hall', location: 'Durham' }],
    })),
    getMyProfile: vi.fn(async () => ({ phone: '+447700900123', phoneVerified: true })),
    syncMyVerifiedPhone: vi.fn(async () => ({
      eligible: true,
      updatedPeople: 2,
      profile: { phone: '+447700900124', phoneVerified: true },
    })),
    requestStudentLinkByRoll: vi.fn(async () => ({ status: 'pending', submitted: true })),
  };
  const cloud = {
    api,
    staff: {
      role: 'learner',
      institutions: ['sruti'],
      displayName: 'Student One',
      subject: 'sub1',
    },
    signOut: vi.fn(),
    beginPhoneChange: vi.fn(async () => {}),
    verifyPhoneChange: vi.fn(async () => {}),
  } as unknown as CloudSession;
  return { api, cloud, detail };
}
function Harness({ cloud }: { cloud: CloudSession }) {
  const context = useStudentPortalController({ cloud });
  return (
    <>
      <div>
        {(
          [
            'overview',
            'classes',
            'calendar',
            'attendance',
            'venues',
            'homework',
            'practice',
            'classNotes',
            'teachers',
            'resources',
            'profile',
            'privacy',
            'messages',
          ] as LearnerPage[]
        ).map((page) => (
          <button key={page} onClick={() => context.navigateTo(page)}>
            Go {page}
          </button>
        ))}
      </div>
      <StudentPortalView context={context} />
    </>
  );
}
async function open() {
  const f = fixture();
  render(<Harness cloud={f.cloud} />);
  await screen.findByText('Quick actions');
  return f;
}
function go(page: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Go ' + page }));
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('learner navigation displays classes, attendance, calendar and class notes', async () => {
  vi.stubGlobal('scrollTo', vi.fn());
  const { api } = await open();
  fireEvent.click(screen.getByRole('button', { name: 'Attending' }));
  await waitFor(() =>
    expect(api.saveLearnerRsvp).toHaveBeenCalledWith('sruti', 's1', 'session1', 'attending'),
  );
  go('classes');
  expect(await screen.findByText('Active Registrations')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('RSVP for Chanting on 2099-01-05'), {
    target: { value: 'not_attending' },
  });
  await waitFor(() =>
    expect(api.saveLearnerRsvp).toHaveBeenCalledWith('sruti', 's1', 'session1', 'not_attending'),
  );
  go('attendance');
  expect(screen.getByText('1 of 2 sessions attended')).toBeTruthy();
  go('calendar');
  fireEvent.click(screen.getByRole('button', { name: 'Month' }));
  expect(screen.getByRole('grid')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Next month'));
  fireEvent.click(screen.getByLabelText('Previous month'));
  fireEvent.click(screen.getByRole('button', { name: 'List' }));
  expect(screen.getAllByText('Chanting').length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: 'Week' }));
  fireEvent.click(screen.getByLabelText('Next week'));
  fireEvent.click(screen.getByLabelText('Previous week'));
  fireEvent.click(screen.getByRole('button', { name: 'Today' }));
  go('classNotes');
  expect(await screen.findByText('Keep a steady beat')).toBeTruthy();
  expect(api.listLearnerClassNotes).toHaveBeenCalledWith('sruti', 's1');
  go('resources');
  expect(screen.getByText('Student syllabus')).toBeTruthy();
  go('messages');
  expect(screen.getByText('Student messages')).toBeTruthy();
  go('privacy');
  expect(screen.getByText(/does not collect, change, or assume consent/)).toBeTruthy();
}, 30000);

test('learner submits homework and corrects a practice entry', async () => {
  const { api } = await open();
  go('homework');
  fireEvent.click(await screen.findByRole('button', { name: /Scale exercise/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Homework details' });
  const answer = await within(dialog).findByPlaceholderText('Write your response here…');
  fireEvent.change(answer, { target: { value: 'Completed the scale' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Submit homework' }));
  const confirm = screen.getByRole('dialog', { name: 'Submit homework?' });
  fireEvent.click(within(confirm).getByRole('button', { name: 'Confirm submission' }));
  await waitFor(() =>
    expect(api.saveHomeworkSubmission).toHaveBeenCalledWith('sruti', 's1', 'hw1', {
      text: 'Completed the scale',
      status: 'submitted',
      expectedVersion: 1,
      attachmentIds: [],
    }),
  );
  fireEvent.click(within(dialog).getByLabelText('Close homework details'));
  go('practice');
  expect(screen.getByText('Good rhythm')).toBeTruthy();
  const edits = screen.getAllByRole('button', { name: 'Edit submission' });
  expect(edits.some((button) => (button as HTMLButtonElement).disabled)).toBe(true);
  fireEvent.click(edits.find((button) => !(button as HTMLButtonElement).disabled)!);
  expect(screen.getByDisplayValue('Scale')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel correction' }));
  fireEvent.change(screen.getByLabelText('Topic'), { target: { value: 'New topic' } });
  fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '20' } });
  fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-17' } });
  fireEvent.click(screen.getByRole('button', { name: 'Record practice' }));
  await waitFor(() => expect(api.saveLearnerPractice).toHaveBeenCalled());
}, 30000);

test('profile verifies the self phone and reports linked contact updates', async () => {
  const { cloud, api } = await open();
  go('profile');
  expect(await screen.findByText('+447700900123 · Verified')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('New phone number'), {
    target: { value: '+44 7700 900124' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send verification code' }));
  await screen.findByText('Code sent to the new number.');
  expect(cloud.beginPhoneChange).toHaveBeenCalledWith('+447700900124');
  fireEvent.change(screen.getByLabelText('SMS verification code'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify number' }));
  await screen.findByText(/updated across 2 Sadhana contact records/);
  expect(api.syncMyVerifiedPhone).toHaveBeenCalledOnce();
  fireEvent.change(screen.getByLabelText('Preferred display name'), {
    target: { value: 'New name' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save profile preferences' }));
  await waitFor(() =>
    expect(api.saveLearnerProfile).toHaveBeenCalledWith(
      'sruti',
      's1',
      expect.objectContaining({ preferredName: 'New name', expectedVersion: 1 }),
    ),
  );
}, 30000);

test('academy directory merges shared staff and filters by role, academy and name', () => {
  render(
    <ApprovedAcademiesStaffDirectory
      busy={false}
      error=""
      academies={[
        {
          institution: 'sruti',
          teachers: [{ name: 'Teacher One', publicId: 'p1', subjects: ['Voice'] }],
          administrators: [{ name: 'Director One' }],
        },
        {
          institution: 'raaga',
          teachers: [{ name: 'Teacher One', publicId: 'p1', subjects: ['Veena'] }],
          administrators: [],
        },
      ]}
    />,
  );
  expect(screen.getByText('Voice · Veena')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Academy'), { target: { value: 'raaga' } });
  fireEvent.change(screen.getByLabelText('Find a person'), { target: { value: 'missing' } });
  expect(screen.getByText(/No teachers match/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Find a person'), { target: { value: '' } });
  fireEvent.click(screen.getByRole('tab', { name: 'Directors / Admin' }));
  expect(screen.getByText(/No directors \/ admin match/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Academy'), { target: { value: 'sruti' } });
  expect(screen.getByText('Director One')).toBeTruthy();
});

test('calendar handles year boundaries, cancelled and invalid sessions', () => {
  expect(shiftMonth('2026-12', 1)).toBe('2027-01');
  expect(shiftWeek('2026-12-28', 1)).toBe('2027-01-04');
  expect(weekLabel('2027-01-01')).toContain('2027');
  const { rerender } = render(
    <StudentCalendar
      mode="list"
      anchor="2027-01"
      weekAnchor="2027-01-01"
      sessions={[
        { sessionId: 'bad', date: 'invalid', className: 'Invalid' },
        {
          sessionId: 'good',
          date: '2027-01-01',
          className: 'Extra',
          additionalSession: true,
          status: 'cancelled',
          intention: 'not_attending',
        },
      ]}
    />,
  );
  expect(screen.getByText(/Extra · Additional class · Cancelled/)).toBeTruthy();
  expect(screen.queryByText('Invalid')).toBeNull();
  rerender(<StudentCalendar mode="week" anchor="2027-01" weekAnchor="2027-01-11" sessions={[]} />);
  expect(screen.getByText(/No sessions in this view/)).toBeTruthy();
});
