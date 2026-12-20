import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Dashboard } from '../../../src/app/AppOverview';
import CloudInspector from '../../../src/CloudInspector';
import TeacherAdministrators from '../../../src/TeacherAdministrators';
import PracticeReview from '../../../src/PracticeReview';
import SrutiWebsiteRegistrations from '../../../src/SrutiWebsiteRegistrations';
import { ukISODate } from '../../../src/registry';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const button = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const change = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

test('overview scopes classes and navigation to the selected academy and reporting period', () => {
  const select = vi.fn(),
    navigate = vi.fn(),
    open = vi.fn();
  const props = {
    workspace: 'combined',
    isTeacher: false,
    onOpenStudent: open,
    onChangePage: navigate,
    onSelectInstitution: select,
    members: [{ id: 's1', name: 'Student One' }],
    practiceLogs: [],
    allClasses: [
      { id: 'c1', name: 'Chanting', institution: 'sruti', day: 1, time: '10:00', mode: 'Online' },
      {
        id: 'c2',
        name: 'Vocal',
        institution: 'raaga',
        day: 2,
        time: '11:00',
        mode: 'In person',
        venue: 'Hall',
      },
      { id: 'c3', name: 'Archived', institution: 'sruti', archived: true },
    ],
    enrolments: [{ studentId: 's1', classId: 'c1', institution: 'sruti', startDate: '2020-01-01' }],
  };
  const view = render(<Dashboard {...props} />);
  expect(screen.getByText('Both academies, one overview')).toBeTruthy();
  expect(screen.queryByText('Archived')).toBeNull();
  button(/Manage Śruti/);
  expect(select).toHaveBeenCalledWith('sruti');
  fireEvent.change(screen.getByRole('combobox', { name: 'Reporting period' }), {
    target: { value: '8' },
  });
  expect(
    (screen.getByRole('combobox', { name: 'Reporting period' }) as HTMLSelectElement).value,
  ).toBe('8');
  view.rerender(<Dashboard {...props} workspace="sruti" isTeacher />);
  expect(screen.getByText('Your teaching, at a glance')).toBeTruthy();
  expect(screen.queryByText('Vocal')).toBeNull();
  button(/View timetable/);
  expect(navigate).toHaveBeenCalledWith('My Classes');
  view.rerender(<Dashboard {...props} workspace="sruti" allClasses={[]} enrolments={[]} />);
  expect(screen.getByText('No practice information yet')).toBeTruthy();
  expect(screen.getByText('No class records yet')).toBeTruthy();
});

test('connection inspector reads only scoped counts and recovers from a failed refresh', async () => {
  const list = vi.fn().mockResolvedValue({ records: [1, 2], more: true });
  list.mockRejectedValueOnce(new Error('Connection unavailable'));
  const close = vi.fn();
  render(
    <CloudInspector
      cloud={{ staff: { institutions: ['sruti'] }, api: { list } } as any}
      onClose={close}
    />,
  );
  expect((await screen.findByRole('alert')).textContent).toContain('Connection unavailable');
  button('Refresh');
  await screen.findByText(/Some results are paginated/);
  expect(list).toHaveBeenCalledWith('students', 'sruti');
  expect(list).toHaveBeenCalledTimes(10);
  fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
  expect(close).toHaveBeenCalledOnce();
}, 30000);

test('teacher administrator directory loads, retries and shows account status', async () => {
  const list = vi
    .fn()
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValue({
      records: [
        {
          displayName: 'Admin One',
          email: 'admin@example.test',
          institution: 'sruti',
          enabled: false,
          status: 'RESET_REQUIRED',
        },
      ],
    });
  render(
    <TeacherAdministrators
      cloud={{ api: { listTeacherVisibleAdministrators: list } } as any}
      institution="sruti"
    />,
  );
  expect((await screen.findByRole('alert')).textContent).toContain('Unavailable');
  button('Refresh');
  expect(await screen.findByText('Admin One')).toBeTruthy();
  expect(screen.getByText('Account disabled')).toBeTruthy();
  expect(screen.getByText('reset required')).toBeTruthy();
  expect(list).toHaveBeenCalledWith('sruti');
}, 30000);

test('teacher reviews practice, filters entries, saves feedback and retries errors', async () => {
  const api = {
    teacherPracticeComments: vi.fn().mockResolvedValue({ records: [] }),
    teacherPracticeMedia: vi.fn().mockResolvedValue({
      records: [
        {
          id: 'm1',
          mime: 'image/png',
          url: 'https://example.test/image',
          createdAt: '2026-01-01',
        },
      ],
    }),
    addTeacherPracticeComment: vi
      .fn()
      .mockRejectedValueOnce(new Error('Save failed'))
      .mockResolvedValue({}),
  };
  const reload = vi.fn().mockResolvedValue(undefined);
  const today = ukISODate();
  render(
    <PracticeReview
      cloud={{ api } as any}
      workspace="sruti"
      onReload={reload}
      students={[
        { id: 's1', name: 'Learner One' },
        { id: 's2', name: 'Learner Two' },
      ]}
      entries={[
        {
          id: 'p1',
          studentId: 's1',
          date: today,
          topic: 'Scales',
          minutes: 25,
          comments: 'Warm-up',
        },
        {
          id: 'p2',
          studentId: 's2',
          date: today,
          topic: 'Chanting',
          minutes: 10,
          teacherReviewed: true,
        },
      ]}
    />,
  );
  button('All time');
  change('Student', 's1');
  expect(screen.queryByText('Chanting')).toBeNull();
  button(/Sort by Minutes/);
  button('Review');
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByText('No teacher comments yet.');
  expect(within(dialog).getByAltText(/Student practice image/)).toBeTruthy();
  fireEvent.change(within(dialog).getByLabelText(/Add comment/), {
    target: { value: 'Good practice' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save comment' }));
  expect((await within(dialog).findByRole('alert')).textContent).toContain('Save failed');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save comment' }));
  await within(dialog).findByText('Feedback saved.');
  expect(api.addTeacherPracticeComment).toHaveBeenLastCalledWith(
    'sruti',
    'p1',
    'Good practice',
    undefined,
  );
  expect(reload).toHaveBeenCalledOnce();
  await waitFor(() =>
    expect(
      (within(dialog).getByRole('button', { name: 'Close practice review' }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.keyDown(window, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  change('Student', 's2');
  button(/View reviewed practice/);
  expect(await screen.findByText(/reviewed and is read-only/)).toBeTruthy();
  expect(screen.queryByLabelText(/Add comment/)).toBeNull();
}, 30000);

test('Sruti review, import and parent invitation remain distinct confirmed steps', async () => {
  let record = {
    registrationId: 'SR-123',
    institutionId: 'sruti',
    primaryName: 'Parent One',
    reviewStatus: 'pending',
    importStatus: 'pending',
    version: 1,
    submission: {
      guardian: { firstName: 'Parent', lastName: 'One', email: 'parent@example.test' },
      students: [{ firstName: 'Child', lastName: 'One', allergies: 'none' }],
    },
  };
  const api = {
    listSrutiWebsiteRegistrations: vi.fn(async () => ({
      records: [record, { institutionId: 'raaga', registrationId: 'foreign' }],
    })),
    getSrutiWebsiteRegistration: vi.fn(async () => ({ record, reviewAvailable: true })),
    reviewSrutiWebsiteRegistration: vi.fn(async () => {
      record = { ...record, reviewStatus: 'approved', version: 2 };
      return record;
    }),
    previewSrutiNewFamilyImport: vi.fn(async () => ({
      registrationId: 'SR-123',
      readyForExecute: true,
      importWritesEnabled: true,
      studentCount: 1,
    })),
    executeSrutiNewFamilyImport: vi.fn(async () => {
      record = { ...record, importStatus: 'imported', version: 3 };
      return { imported: true, studentIds: ['s1'], familyNumber: '001' };
    }),
    getSrutiParentAccessStatus: vi.fn(async () => ({
      status: 'NOT_INVITED',
      email: 'parent@example.test',
    })),
    requestSrutiParentInvitation: vi.fn(async () => ({
      status: 'INVITATION_SENT',
      message: 'Invitation sent.',
    })),
    resendSrutiParentInvitation: vi.fn(async () => ({
      status: 'INVITATION_SENT',
      message: 'Invitation resent.',
    })),
  };
  render(<SrutiWebsiteRegistrations cloud={{ api } as any} />);
  fireEvent.click(await screen.findByRole('button', { name: /Parent One/ }));
  expect(await screen.findByText('No food allergies reported')).toBeTruthy();
  expect(screen.queryByText('foreign')).toBeNull();
  button('Approve application');
  button('Yes, approve');
  await screen.findByText(/Approved. You can now import/);
  await waitFor(() =>
    expect(api.getSrutiWebsiteRegistration.mock.calls.length).toBeGreaterThanOrEqual(2),
  );
  const importButton = await screen.findByRole('button', { name: 'Import to Sadhana' });
  await waitFor(() => expect((importButton as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(importButton);
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm import' }));
  await screen.findByText(/Imported into Sadhana/);
  await waitFor(() => expect(api.getSrutiParentAccessStatus).toHaveBeenCalled());
  fireEvent.click(await screen.findByRole('button', { name: 'Set up parent access' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Check account and continue' }));
  await screen.findByText('Invitation sent.');
  button('Resend invitation email');
  await screen.findByText('Invitation resent.');
  expect(api.reviewSrutiWebsiteRegistration).toHaveBeenCalledWith('SR-123', 'approved', 1);
  expect(api.executeSrutiNewFamilyImport).toHaveBeenCalledWith('SR-123', 'SR-123');
  expect(api.requestSrutiParentInvitation).toHaveBeenCalledWith('SR-123');
}, 30000);

test('Sruti review rejects mismatched academy details and supports discard confirmation', async () => {
  const record = {
    registrationId: 'SR-321',
    institutionId: 'sruti',
    primaryName: 'Parent Two',
    reviewStatus: 'pending',
    version: 1,
  };
  const api = {
    listSrutiWebsiteRegistrations: vi.fn(async () => ({ records: [record] })),
    getSrutiWebsiteRegistration: vi
      .fn()
      .mockResolvedValueOnce({ record: { ...record, institutionId: 'raaga' } })
      .mockResolvedValue({ record, reviewAvailable: true }),
    reviewSrutiWebsiteRegistration: vi.fn(async () => ({ reviewStatus: 'discarded' })),
  };
  render(<SrutiWebsiteRegistrations cloud={{ api } as any} />);
  fireEvent.click(await screen.findByRole('button', { name: /Parent Two/ }));
  expect((await screen.findByRole('alert')).textContent).toContain('Unexpected institution');
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'all' } });
  fireEvent.click(screen.getByRole('button', { name: /Parent Two/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Discard application' }));
  button('Cancel');
  button('Discard application');
  button('Yes, discard');
  await screen.findByText(/Registration rejected/);
  expect(api.reviewSrutiWebsiteRegistration).toHaveBeenCalledWith('SR-321', 'discarded', 1);
}, 30000);
