import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import AdminStudentWork from '../../../src/AdminStudentWork';
import type { CloudSession } from '../../../src/CloudAuth';

vi.mock('../../../src/PracticeReview', () => ({
  default: () => <div>Practice review controls</div>,
}));
vi.mock('../../../src/TeacherWorkspace', () => ({ default: () => <div>Homework management</div> }));

beforeEach(() => vi.setSystemTime(new Date('2026-12-16T12:00:00Z')));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function fixture(linked = true) {
  const classes = [
    {
      id: 'CLASS-ONE',
      name: 'Chanting',
      institution: 'sruti',
      recordType: 'class',
      teacherId: 'TEACHER-ONE',
    },
    {
      id: 'CLASS-TWO',
      name: 'Piano',
      institution: 'sruti',
      recordType: 'class',
      teacherId: 'TEACHER-TWO',
    },
    {
      id: 'CLASS-OLD',
      name: 'Archived',
      institution: 'sruti',
      recordType: 'class',
      lifecycleStatus: 'archived',
    },
    { id: 'SESSION-ONE', name: 'Session', recordType: 'class-session' },
  ];
  const api = {
    listSchedule: vi.fn().mockResolvedValue({ records: classes }),
    myTeacherClasses: vi.fn().mockResolvedValue({
      records: linked ? classes.filter((record) => record.teacherId === 'TEACHER-ONE') : [],
    }),
    listOperations: vi.fn(async (kind: string) => ({
      records:
        (
          {
            student: [
              { id: 'S1', name: 'Asha', rollNumber: 'SR-1' },
              { id: 'S2', name: 'Bala' },
              { id: 'S3', name: 'Chitra' },
            ],
            enrolment: [
              {
                studentId: 'S1',
                classId: 'CLASS-ONE',
                startDate: '2026-01-01',
                institution: 'sruti',
              },
              {
                studentId: 'S2',
                classId: 'CLASS-ONE',
                startDate: '2026-01-01',
                institution: 'sruti',
              },
              {
                studentId: 'S3',
                classId: 'CLASS-TWO',
                startDate: '2026-01-01',
                institution: 'sruti',
              },
            ],
            practice: [
              { id: 'P1', studentId: 'S1', classId: 'CLASS-ONE', date: '2026-12-16', minutes: 20 },
              { id: 'P2', studentId: 'S3', classId: 'CLASS-TWO', date: '2026-12-16', minutes: 30 },
              {
                id: 'P3',
                studentId: 'S2',
                classId: 'CLASS-ONE',
                date: '2026-12-16',
                minutes: 50,
                status: 'Voided',
              },
            ],
          } as Record<string, unknown[]>
        )[kind] || [],
    })),
    myTeacherIdentity: vi
      .fn()
      .mockResolvedValue({ linked, teacherId: linked ? 'TEACHER-ONE' : '' }),
    listClassHomework: vi.fn(async (_inst: string, id: string) => ({
      records: [
        {
          id: 'HW-' + id,
          title: id === 'CLASS-ONE' ? 'Chant exercise' : 'Piano exercise',
          createdAt: '2026-12-14T10:00:00Z',
          dueDate: '2026-12-20',
          instructions: 'Read the score',
        },
      ],
    })),
    teacherHomeworkSubmissions: vi.fn(async (_inst: string, id: string) => ({
      records: [
        {
          studentId: id === 'CLASS-ONE' ? 'S1' : 'S3',
          submittedAt: '2026-12-16T10:00:00Z',
          text: 'Completed',
          attachmentIds: ['file-1'],
          feedback: 'Well done',
          reviewedAt: '2026-12-16T09:00:00Z',
        },
      ],
    })),
    teacherHomeworkEvidenceLinks: vi.fn().mockResolvedValue({
      records: [
        { id: 'file-1', mime: 'audio/mpeg', url: 'https://example.test/audio' },
        { id: 'file-2', mime: 'image/png', url: 'https://example.test/image' },
        { id: 'file-3', mime: 'application/pdf', url: 'https://example.test/file' },
      ],
    }),
    teacherPracticeMedia: vi.fn().mockResolvedValue({ records: [] }),
    teacherPracticeComments: vi.fn().mockResolvedValue({ records: [] }),
  };
  return { api, cloud: { api } as unknown as CloudSession };
}

it('shows reviewed homework and media to an administrator and filters by class and search', async () => {
  const { cloud, api } = fixture();
  render(<AdminStudentWork cloud={cloud} institution="sruti" />);
  await screen.findByRole('heading', { name: 'Asha' });
  await screen.findByLabelText('Audio submission from Asha');
  expect(screen.getByText('Read-only review')).toBeTruthy();
  expect(screen.getAllByText('Reviewed')).toHaveLength(2);
  expect(screen.getAllByText('Well done')).toHaveLength(2);
  expect(screen.queryByRole('heading', { name: 'Bala' })).toBeNull();
  expect(screen.getByLabelText('Open image submission from Asha')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Class'), { target: { value: 'CLASS-ONE' } });
  expect(screen.queryByRole('heading', { name: 'Chitra' })).toBeNull();
  fireEvent.change(screen.getByLabelText('Search student'), { target: { value: 'nobody' } });
  expect(screen.getByText('No student work matches these filters.')).toBeTruthy();
  expect(api.listClassHomework).toHaveBeenCalledTimes(2);
});

it('limits teachers to their own class and shows awaiting submissions', async () => {
  const { cloud, api } = fixture();
  render(<AdminStudentWork cloud={cloud} institution="sruti" teacherMode />);
  await screen.findByText('Practice review controls');
  expect(await screen.findByText('20 min')).toBeTruthy();
  expect(screen.queryByText('30 min')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'Homework' }));
  await screen.findByRole('heading', { name: 'Bala' });
  expect(screen.getByText('Awaiting submission')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Chitra' })).toBeNull();
  expect(api.listClassHomework).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText('Class'), { target: { value: 'CLASS-ONE' } });
  expect(screen.getByText('Homework management')).toBeTruthy();
});

it('blocks unverified teacher access and displays load failures', async () => {
  const { cloud, api } = fixture(false);
  render(<AdminStudentWork cloud={cloud} institution="sruti" teacherMode />);
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Verified teacher profile required',
  );
  expect(api.listClassHomework).not.toHaveBeenCalled();
});
