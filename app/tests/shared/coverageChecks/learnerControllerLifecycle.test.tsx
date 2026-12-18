import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useStudentPortalController } from '../../../src/features/learning/useStudentPortalController';
import type { CloudSession } from '../../../src/CloudAuth';

const event = () => ({ preventDefault: vi.fn() }) as unknown as React.FormEvent;
const dashboard = {
  student: { id: 's1', name: 'Learner One' },
  classes: [{ classId: 'c1', className: 'Chanting' }],
  nextSessions: [],
  calendarSessions: [],
  practice: [{ id: 'p1', classId: 'c1', date: '2026-12-01', version: 2 }],
  attendance: { marks: [], byClass: [], attended: 0, counted: 0, percent: null },
};
function fixture() {
  const api = {
    myLinkedStudents: vi.fn(async () => ({
      records: [
        { id: 's1', name: 'Learner One', rollNumber: 'SR-001', kind: 'guardian' },
        { id: 's2', name: 'Learner Two', rollNumber: 'SR-002', kind: 'guardian' },
      ],
    })),
    learnerDashboard: vi.fn(async (_inst: string, id: string) => ({
      ...dashboard,
      student: { id, name: id },
    })),
    learnerHomework: vi.fn(async () => ({ records: [] })),
    learnerExtras: vi.fn(async () => ({
      profile: { preferredName: 'Learner', phone: '', about: '', version: 1 },
    })),
    listLearnerMedia: vi.fn(async () => ({ records: [] })),
    getHomeworkSubmission: vi.fn(async () => ({
      record: { text: '', status: 'draft', version: 2, attachmentIds: [] },
      editable: true,
    })),
    homeworkEvidenceLinks: vi.fn(async () => ({ records: [] })),
    beginHomeworkEvidence: vi.fn(async () => ({
      uploadUrl: 'https://example.test/put',
      key: 'key1',
      headers: {},
    })),
    finishHomeworkEvidence: vi.fn(async () => ({ attachmentId: 'a1' })),
    saveHomeworkSubmission: vi.fn(async (_i, _s, _h, data) => ({
      record: { ...data, version: 3 },
    })),
    beginLearnerMedia: vi.fn(async () => ({
      uploadUrl: 'https://example.test/put',
      key: 'media1',
    })),
    finishLearnerMedia: vi.fn(async () => ({})),
    saveLearnerPractice: vi.fn(async () => ({ record: { id: 'p2' } })),
    deleteLearnerPractice: vi.fn(async () => ({ cleanupPending: false })),
    deleteLearnerPracticeMedia: vi.fn(async () => ({ version: 3, cleanupPending: false })),
    saveLearnerRsvp: vi.fn(async () => ({})),
    requestStudentLinkByRoll: vi.fn(async () => ({ status: 'pending', submitted: true })),
    learnerAcademyDirectory: vi.fn(async () => ({ teachers: [], administrators: [], venues: [] })),
  };
  const cloud = {
    api,
    staff: { subject: 'subject', role: 'learner', institutions: ['sruti'] },
  } as unknown as CloudSession;
  return { api, cloud };
}
async function open(options: Record<string, any> = {}) {
  const f = fixture();
  const hook = renderHook(() => useStudentPortalController({ cloud: f.cloud, ...options }));
  await waitFor(() => expect(hook.result.current.extras).not.toBeNull());
  return { ...f, ...hook };
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('uploads private homework evidence, submits it and releases preview URLs', async () => {
  const fetchMock = vi.fn(async () => ({ ok: true }));
  vi.stubGlobal('fetch', fetchMock);
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:homework');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const { result, api, unmount } = await open();
  await act(async () => {
    await result.current.openAssignment('hw1');
  });
  const file = new File(['image'], 'answer.png', { type: 'image/png' });
  await act(async () => {
    await result.current.uploadHomeworkFiles([file]);
  });
  expect(api.beginHomeworkEvidence).toHaveBeenCalledWith(
    'sruti',
    's1',
    'hw1',
    'image/png',
    file.size,
  );
  expect(api.finishHomeworkEvidence).toHaveBeenCalledWith('sruti', 's1', 'hw1', 'key1');
  expect(result.current.submission?.attachmentIds).toEqual(['a1']);
  expect(create).toHaveBeenCalledWith(file);
  act(() => {
    result.current.setHomeworkText('Answer');
    result.current.setConfirmHomework({ studentId: 's1', homeworkId: 'hw1' });
  });
  await act(async () => {
    expect(await result.current.saveAssignment()).toBe(true);
  });
  expect(api.saveHomeworkSubmission).toHaveBeenCalledWith(
    'sruti',
    's1',
    'hw1',
    expect.objectContaining({ text: 'Answer', attachmentIds: ['a1'], expectedVersion: 2 }),
  );
  unmount();
  expect(revoke).toHaveBeenCalledWith('blob:homework');
}, 30000);

test('validates attachments and preserves a saved practice when media upload fails, then retries', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce({ ok: false, status: 503 })
    .mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', fetchMock);
  const { result, api } = await open();
  const bad = new File(['x'], 'bad.exe', { type: 'application/octet-stream' });
  await act(async () => {
    await result.current.openAssignment('hw1');
  });
  await act(async () => {
    await result.current.uploadHomeworkFiles([bad]);
  });
  expect(result.current.error).toContain('supported');
  const media = new File(['audio'], 'practice.webm', { type: 'audio/webm' });
  act(() => {
    result.current.setDate('2026-12-02');
    result.current.addPracticeMediaFiles([media]);
  });
  await act(async () => {
    await result.current.savePractice(event());
  });
  expect(result.current.pendingPracticeMediaId).toBe('p2');
  expect(result.current.message).toContain('Retry');
  expect(api.finishLearnerMedia).not.toHaveBeenCalled();
  await act(async () => {
    await result.current.savePractice(event());
  });
  expect(api.saveLearnerPractice).toHaveBeenCalledOnce();
  expect(api.finishLearnerMedia).toHaveBeenCalledWith('sruti', 's1', 'media1', 'practice');
  expect(result.current.message).toBe('Practice saved.');
  expect(result.current.practiceMediaFiles).toHaveLength(0);
}, 30000);

test('switching linked learners clears drafts and handles permission and request states', async () => {
  const { result, api } = await open();
  act(() => {
    result.current.setEdit({ id: 'p1', version: 2 });
    result.current.setNotes('unsaved');
  });
  await act(async () => {
    await result.current.loadDetail('s2');
  });
  expect(result.current.activeId).toBe('s2');
  expect(result.current.edit).toBeNull();
  expect(result.current.notes).toBe('');
  expect(result.current.message).toContain('Student changed');
  act(() => result.current.setRollNumber('SR-002'));
  await act(async () => {
    await result.current.submit(event());
  });
  expect(api.requestStudentLinkByRoll).not.toHaveBeenCalled();
  act(() => {
    result.current.setRollNumber('SR-003');
    result.current.setKind('student');
  });
  await act(async () => {
    await result.current.submit(event());
  });
  expect(api.requestStudentLinkByRoll).toHaveBeenCalledWith('sruti', 'SR-003', 'student');
  expect(result.current.message).toContain('independent administrator verification');
  api.saveLearnerRsvp.mockRejectedValueOnce(Error('upcoming classes only'));
  await act(async () => {
    await result.current.changeRsvp('session1', 'attending');
  });
  expect(result.current.error).toContain('no longer available');
  expect(api.learnerDashboard).toHaveBeenCalledWith('sruti', 's2');
}, 30000);

test('removes practice media and handles deletion cleanup and directory failures', async () => {
  const { result, api } = await open();
  act(() => result.current.setEdit({ id: 'p1', version: 2 }));
  await act(async () => {
    await result.current.removePracticeMedia('m1');
  });
  expect(api.deleteLearnerPracticeMedia).toHaveBeenCalledWith('sruti', 's1', 'p1', 'm1', 2);
  expect(result.current.edit?.version).toBe(3);
  api.deleteLearnerPractice.mockResolvedValueOnce({ cleanupPending: true });
  await act(async () => {
    await result.current.deletePractice();
  });
  expect(result.current.message).toContain('cleanup');
  api.learnerAcademyDirectory.mockRejectedValueOnce(Error('Directory offline'));
  act(() => result.current.navigateTo('venues'));
  await waitFor(() => expect(result.current.directoryError).toBe('Directory offline'));
}, 30000);
