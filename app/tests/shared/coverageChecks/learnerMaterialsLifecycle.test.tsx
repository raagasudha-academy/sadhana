import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SyllabusLibrary from '../../../src/features/learning/SyllabusLibrary';
import { StudentPractice } from '../../../src/features/learning/StudentPractice';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
test('learner sees published entry stages and cannot open future curriculum or drafts', async () => {
  const api = {
    listLearningResources: vi.fn(async () => ({
      records: [
        {
          id: 'r1',
          title: 'Entry chants',
          category: 'syllabus',
          programme: 'Vedic',
          stage: 'Praveśa',
          levelNumber: 0,
          status: 'published',
          objective: 'Learn sounds',
          url: 'https://example.test/entry',
        },
        {
          id: 'r2',
          title: 'Future chants',
          category: 'syllabus',
          programme: 'Vedic',
          stage: 'Level One',
          levelNumber: 1,
          status: 'published',
        },
        {
          id: 'r3',
          title: 'Draft chants',
          category: 'syllabus',
          programme: 'Vedic',
          stage: 'Praveśa',
          levelNumber: 0,
          status: 'draft',
        },
      ],
      folders: [],
      stages: [
        { programme: 'Vedic', stage: 'Praveśa', levelNumber: 0, published: true },
        { programme: 'Vedic', stage: 'Level One', levelNumber: 1, published: true },
        { programme: 'Vocal', stage: 'Entry', levelNumber: 0, published: false },
      ],
    })),
    listLearningResourceClasses: vi.fn(async () => ({ records: [] })),
  };
  render(<SyllabusLibrary cloud={{ api } as any} institution="sruti" studentId="s1" />);
  await screen.findByText('Entry chants');
  expect(screen.getByText('Learn sounds')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Open resource' }).getAttribute('href')).toBe(
    'https://example.test/entry',
  );
  expect(screen.getByLabelText('Level One, not available yet')).toBeTruthy();
  expect(screen.queryByText('Future chants')).toBeNull();
  expect(screen.queryByText('Draft chants')).toBeNull();
  expect(screen.queryByRole('button', { name: /Edit/ })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'Resources' }));
  expect(screen.getByText('No resources shared yet')).toBeTruthy();
  expect(api.listLearningResources).toHaveBeenCalledWith('sruti', 's1');
}, 30000);
test('syllabus refresh recovers from a failed request', async () => {
  const api = {
    listLearningResources: vi
      .fn()
      .mockRejectedValueOnce(Error('Offline'))
      .mockResolvedValue({ records: [], folders: [], stages: [] }),
    listLearningResourceClasses: vi.fn(async () => ({ records: [] })),
  };
  render(<SyllabusLibrary cloud={{ api } as any} institution="sruti" canEditSyllabus />);
  await screen.findByRole('alert');
  click('Refresh');
  await screen.findByText('No resources shared yet');
  expect(screen.queryByRole('alert')).toBeNull();
}, 30000);
test('practice attachments validate files, allow removal, and protect reviewed entries', async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const setError = vi.fn(),
    add = vi.fn(),
    remove = vi.fn(),
    removeExisting = vi.fn(),
    upload = vi.fn();
  const context = {
    uploadBusy: false,
    deletingPractice: false,
    removingPracticeMediaId: '',
    detail: {
      classes: [{ classId: 'c1', className: 'Chanting' }],
      practice: [
        {
          id: 'p1',
          classId: 'c1',
          date: '2099-01-01',
          minutes: 20,
          topic: 'Scale',
          comments: 'Steady',
        },
        {
          id: 'p2',
          classId: 'c1',
          date: '2020-01-01',
          minutes: 10,
          topic: 'Rhythm',
          teacherReviewed: true,
          teacherComments: [
            { id: 'f1', comment: 'Well done', audioUrl: 'https://example.test/feedback' },
          ],
        },
      ],
    },
    edit: { id: 'p1', version: 1 },
    todayUK: () => '2026-12-18',
    classId: 'c1',
    date: '2099-01-01',
    minutes: 20,
    topic: 'Scale',
    notes: '',
    setEdit: vi.fn(),
    setClassId: vi.fn(),
    setDate: vi.fn(),
    setMinutes: vi.fn(),
    setTopic: vi.fn(),
    setNotes: vi.fn(),
    savePractice: vi.fn(),
    deletePractice: vi.fn(),
    practiceMediaFiles: [],
    addPracticeMediaFiles: add,
    removePracticeMediaFile: remove,
    pendingPracticeMediaId: '',
    setError,
    media: [
      {
        id: 'm1',
        purpose: 'practice',
        practiceId: 'p1',
        mime: 'image/png',
        url: 'https://example.test/image',
      },
    ],
    removePracticeMedia: removeExisting,
    uploadEvidence: upload,
  };
  render(<StudentPractice context={context as any} />);
  const picker = screen.getByLabelText('Add attachments to practice');
  fireEvent.change(picker, {
    target: { files: [new File(['x'], 'bad.exe', { type: 'application/octet-stream' })] },
  });
  expect(setError).toHaveBeenCalledWith(expect.stringContaining('supported image'));
  const file = new File(['image'], 'notes.png', { type: 'image/png' });
  fireEvent.change(picker, { target: { files: [file] } });
  expect(add).toHaveBeenCalledWith([file]);
  const many = Array.from({ length: 4 }, () => file);
  fireEvent.change(picker, { target: { files: many } });
  expect(setError).toHaveBeenCalledWith(expect.stringContaining('four attachments'));
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'Delete existing practice attachment' }));
  expect(removeExisting).toHaveBeenCalledWith('m1');
  expect(screen.getByText('Well done')).toBeTruthy();
  const editButtons = screen.getAllByRole('button', {
    name: 'Edit submission',
  }) as HTMLButtonElement[];
  expect(editButtons.some((b) => b.disabled)).toBe(true);
  const audioInputs = screen.getAllByLabelText(
    'Choose practice audio attachment',
  ) as HTMLInputElement[];
  expect(audioInputs.some((input) => input.disabled)).toBe(true);
  fireEvent.change(
    audioInputs.find((input) => !input.disabled)!,
    { target: { files: [new File(['audio'], 'take.mp3', { type: 'audio/mpeg' })] } },
  );
  expect(upload).toHaveBeenCalledWith(expect.any(File), 'practice', 'p1');
}, 30000);
