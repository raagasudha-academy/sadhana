import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useStudentPortalController } from '../../../src/features/learning/useStudentPortalController';
import type { CloudSession } from '../../../src/CloudAuth';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const event = () => ({ preventDefault: vi.fn() }) as unknown as React.FormEvent;
function fixture() {
  const dashboard = {
    student: { id: 's1', name: 'Student One' },
    classes: [{ classId: 'c1', className: 'Chanting' }],
    nextSessions: [],
    calendarSessions: [],
    practice: [],
    attendance: { marks: [], byClass: [], attended: 0, counted: 0, percent: null },
  };
  const submission = { text: 'Draft', attachmentIds: [], version: 3, status: 'draft' };
  const api = {
    myLinkedStudents: vi.fn(async () => ({
      records: [{ id: 's1', name: 'Student One', rollNumber: 'SR-001', kind: 'student' }],
    })),
    learnerDashboard: vi.fn(async () => dashboard),
    learnerHomework: vi.fn(async () => ({ records: [] })),
    learnerExtras: vi.fn(async () => ({
      profile: { preferredName: 'Student One', phone: '', about: '', version: 1 },
    })),
    listLearnerMedia: vi.fn(async () => ({ records: [] })),
    getHomeworkSubmission: vi.fn(async () => ({ record: submission, editable: true })),
    homeworkEvidenceLinks: vi.fn(async () => ({ records: [] })),
    saveHomeworkSubmission: vi.fn(async (_i, _s, _h, data) => ({
      record: { ...submission, ...data, version: 5 },
    })),
    beginHomeworkEvidence: vi.fn(async () => ({
      uploadUrl: 'https://example.test/upload',
      key: 'key',
    })),
    finishHomeworkEvidence: vi.fn(async () => ({ attachmentId: 'a1' })),
    saveLearnerRsvp: vi.fn(async () => ({})),
    saveLearnerPractice: vi.fn(async () => ({ record: { id: 'p1' } })),
    deleteLearnerPractice: vi.fn(async () => ({ cleanupPending: true })),
    deleteLearnerPracticeMedia: vi.fn(async () => ({ version: 4, cleanupPending: false })),
    requestStudentLinkByRoll: vi.fn(async () => ({ status: 'pending', submitted: true })),
  };
  return {
    api,
    dashboard,
    submission,
    cloud: { api, staff: { role: 'learner', institutions: ['sruti'] } } as unknown as CloudSession,
  };
}
async function open() {
  const f = fixture();
  const hook = renderHook(() => useStudentPortalController({ cloud: f.cloud }));
  await waitFor(() => expect(hook.result.current.extras).not.toBeNull());
  return { ...f, ...hook };
}

test('retries a stale homework version with the latest version and preserves edits', async () => {
  const { result, api, submission } = await open();
  await act(async () => {
    await result.current.openAssignment('hw1');
  });
  api.getHomeworkSubmission.mockResolvedValueOnce({
    record: { ...submission, version: 4 },
    editable: true,
  });
  api.saveHomeworkSubmission.mockRejectedValueOnce(
    new Error('Submission changed. Refresh and try again.'),
  );
  act(() => {
    result.current.setHomeworkText('Revised answer');
    result.current.setConfirmHomework({ studentId: 's1', homeworkId: 'hw1' });
  });
  await act(async () => {
    expect(await result.current.saveAssignment()).toBe(true);
  });
  expect(api.saveHomeworkSubmission).toHaveBeenLastCalledWith('sruti', 's1', 'hw1', {
    text: 'Revised answer',
    status: 'submitted',
    expectedVersion: 4,
    attachmentIds: [],
  });
});

test('stops a retry if the teacher has made the assignment read-only', async () => {
  const { result, api, submission } = await open();
  await act(async () => {
    await result.current.openAssignment('hw1');
  });
  api.getHomeworkSubmission.mockResolvedValueOnce({
    record: { ...submission, version: 4 },
    editable: false,
  });
  api.saveHomeworkSubmission.mockRejectedValueOnce(new Error('Submission changed. Refresh'));
  act(() => result.current.setConfirmHomework({ studentId: 's1', homeworkId: 'hw1' }));
  await act(async () => {
    expect(await result.current.saveAssignment()).toBe(false);
  });
  expect(api.saveHomeworkSubmission).toHaveBeenCalledOnce();
  expect(result.current.submissionEditable).toBe(false);
  expect(result.current.message).toMatch(/read-only/);
});

test('uploads homework evidence privately and rejects unsupported files', async () => {
  const { result, api } = await open();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true })),
  );
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: vi.fn(() => 'blob:fixture'),
      revokeObjectURL: vi.fn(),
    }),
  );
  await act(async () => {
    await result.current.openAssignment('hw1');
  });
  await act(async () => {
    await result.current.uploadHomeworkFiles([
      new File(['x'], 'bad.exe', { type: 'application/octet-stream' }),
    ]);
  });
  expect(result.current.error).toMatch(/supported/);
  expect(api.beginHomeworkEvidence).not.toHaveBeenCalled();
  await act(async () => {
    await result.current.uploadHomeworkFiles([
      new File(['image'], 'work.png', { type: 'image/png' }),
    ]);
  });
  expect(result.current.submission?.attachmentIds).toEqual(['a1']);
  expect(api.finishHomeworkEvidence).toHaveBeenCalledWith('sruti', 's1', 'hw1', 'key');
});

test('refreshes stale RSVPs and reports the session is no longer available', async () => {
  const { result, api } = await open();
  api.saveLearnerRsvp.mockRejectedValueOnce(new Error('Only upcoming classes may be changed'));
  await act(async () => {
    await result.current.changeRsvp('session1', 'attending');
  });
  expect(result.current.error).toMatch(/no longer available/);
  expect(api.learnerDashboard).toHaveBeenCalledTimes(2);
});

test('prevents duplicate practice and reports attachment cleanup after deletion', async () => {
  const { result, api, dashboard } = await open();
  const date = result.current.date;
  api.learnerDashboard.mockResolvedValueOnce({
    ...dashboard,
    practice: [{ id: 'p1', classId: 'c1', date, version: 2 }],
  } as any);
  await act(async () => {
    await result.current.loadDetail('s1');
  });
  await act(async () => {
    await result.current.savePractice(event());
  });
  expect(result.current.error).toMatch(/already exists/);
  expect(api.saveLearnerPractice).not.toHaveBeenCalled();
  act(() => result.current.setEdit({ id: 'p1', version: 2 }));
  await act(async () => {
    await result.current.deletePractice();
  });
  expect(api.deleteLearnerPractice).toHaveBeenCalledWith('sruti', 's1', { id: 'p1', version: 2 });
  expect(result.current.message).toMatch(/attachments still need cleanup/);
});

test('requests linked access without granting access before approval', async () => {
  const { result, api } = await open();
  act(() => {
    result.current.setRollNumber('SR-002');
    result.current.setAccessModalOpen(true);
  });
  await act(async () => {
    await result.current.submit(event());
  });
  expect(api.requestStudentLinkByRoll).toHaveBeenCalledWith('sruti', 'SR-002', 'guardian');
  expect(result.current.message).toMatch(/Access has not been granted/);
  expect(result.current.activeId).toBe('s1');
});
