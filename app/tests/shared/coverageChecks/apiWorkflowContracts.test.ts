import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSadhanaApi, type SadhanaApiClient } from '../../../src/api/sadhanaClient';

type Case = {
  name: string;
  call: (api: SadhanaApiClient) => Promise<unknown>;
  method: string;
  path: string;
  body?: unknown;
  query?: Record<string, string>;
};
const practice = { classId: 'c1', date: '2026-12-15', minutes: 20, topic: 'Scale', comments: '' };
const cases: Case[] = [
  {
    name: 'list own homework',
    call: (a) => a.learnerHomework('sruti', 's/1'),
    method: 'GET',
    path: '/learner/s%2F1/homework',
  },
  {
    name: 'read submission',
    call: (a) => a.getHomeworkSubmission('sruti', 's1', 'h1'),
    method: 'GET',
    path: '/learner/s1/submission/h1',
  },
  {
    name: 'save draft',
    call: (a) =>
      a.saveHomeworkSubmission('sruti', 's1', 'h1', {
        text: 'Draft',
        status: 'draft',
        expectedVersion: 2,
        attachmentIds: [],
      }),
    method: 'PUT',
    path: '/learner/s1/submission/h1',
    body: { text: 'Draft', status: 'draft', expectedVersion: 2, attachmentIds: [] },
  },
  {
    name: 'submit homework with evidence',
    call: (a) =>
      a.saveHomeworkSubmission('sruti', 's1', 'h1', {
        text: 'Done',
        status: 'submitted',
        expectedVersion: 3,
        attachmentIds: ['a1'],
      }),
    method: 'PUT',
    path: '/learner/s1/submission/h1',
    body: { text: 'Done', status: 'submitted', expectedVersion: 3, attachmentIds: ['a1'] },
  },
  {
    name: 'start evidence upload',
    call: (a) => a.beginHomeworkEvidence('sruti', 's1', 'h1', 'audio/mpeg', 123),
    method: 'POST',
    path: '/learner/s1/submission/h1/evidence/start',
    body: { mime: 'audio/mpeg', size: 123 },
  },
  {
    name: 'finish evidence upload',
    call: (a) => a.finishHomeworkEvidence('sruti', 's1', 'h1', 'key'),
    method: 'POST',
    path: '/learner/s1/submission/h1/evidence/finish',
    body: { key: 'key' },
  },
  {
    name: 'learner evidence links',
    call: (a) => a.homeworkEvidenceLinks('sruti', 's1', 'h1'),
    method: 'GET',
    path: '/learner/s1/submission/h1/evidence',
  },
  {
    name: 'teacher evidence links',
    call: (a) => a.teacherHomeworkEvidenceLinks('sruti', 'c1', 'h1', 's1'),
    method: 'GET',
    path: '/homework/c1/evidence/h1/s1',
  },
  {
    name: 'publish homework',
    call: (a) => a.publishClassHomework('sruti', 'c1', 'Scale', 'Sing', '2026-12-18'),
    method: 'POST',
    path: '/homework/c1',
    body: { title: 'Scale', instructions: 'Sing', dueDate: '2026-12-18' },
  },
  {
    name: 'republish with version',
    call: (a) => a.republishClassHomework('sruti', 'c1', 'h1', 'Scale', 'Sing', '2026-12-19', 2),
    method: 'PUT',
    path: '/homework/c1/h1',
    body: { title: 'Scale', instructions: 'Sing', dueDate: '2026-12-19', expectedVersion: 2 },
  },
  {
    name: 'teacher feedback with audio',
    call: (a) => a.teacherHomeworkFeedback('sruti', 'c1', 'h1', 's1', 'Good', 3, 'audio1'),
    method: 'POST',
    path: '/homework/c1/feedback/h1/s1',
    body: { feedback: 'Good', expectedVersion: 3, feedbackAudioId: 'audio1' },
  },
  {
    name: 'teacher dashboard summary',
    call: (a) => a.teacherHomeworkDashboardSummary('sruti', ['c1', 'c2'], '2026-12'),
    method: 'GET',
    path: '/homework/dashboard-summary',
    query: { classIds: 'c1,c2', month: '2026-12' },
  },
  {
    name: 'RSVP',
    call: (a) => a.saveLearnerRsvp('sruti', 's1', 'session1', 'attending'),
    method: 'PUT',
    path: '/learner/s1/rsvp',
    body: { sessionId: 'session1', intention: 'attending' },
  },
  {
    name: 'log practice',
    call: (a) => a.saveLearnerPractice('sruti', 's1', practice),
    method: 'POST',
    path: '/learner/s1/practice',
    body: practice,
  },
  {
    name: 'edit practice',
    call: (a) => a.saveLearnerPractice('sruti', 's1', practice, { id: 'p1', version: 2 }),
    method: 'PATCH',
    path: '/learner/s1/practice/p1',
    body: { ...practice, expectedVersion: 2 },
  },
  {
    name: 'delete practice',
    call: (a) => a.deleteLearnerPractice('sruti', 's1', { id: 'p1', version: 2 }),
    method: 'DELETE',
    path: '/learner/s1/practice/p1',
    body: { expectedVersion: 2 },
  },
  {
    name: 'remove practice attachment',
    call: (a) => a.deleteLearnerPracticeMedia('sruti', 's1', 'p1', 'm1', 3),
    method: 'DELETE',
    path: '/learner/s1/practice/p1/media/m1',
    body: { expectedVersion: 3 },
  },
  {
    name: 'correct recorded practice',
    call: (a) => a.correctPractice('sruti', 's1', '2026-12-15', { minutes: 25 }, 2),
    method: 'PATCH',
    path: '/practice/s1/2026-12-15',
    body: { minutes: 25, expectedVersion: 2 },
  },
  {
    name: 'void recorded practice',
    call: (a) => a.voidPractice('sruti', 's1', '2026-12-15', 'Duplicate', 2),
    method: 'PATCH',
    path: '/practice/s1/2026-12-15',
    body: { action: 'void', reason: 'Duplicate', expectedVersion: 2 },
  },
  {
    name: 'list linked learners',
    call: (a) => a.myLinkedStudents('sruti'),
    method: 'GET',
    path: '/family-access/mine',
  },
  {
    name: 'family contact',
    call: (a) => a.getFamilyContact('sruti', 'f1'),
    method: 'GET',
    path: '/families/f1/contact',
  },
  {
    name: 'student details',
    call: (a) => a.getStudentDetails('sruti', 's1'),
    method: 'GET',
    path: '/students/s1/details',
  },
  {
    name: 'create family',
    call: (a) => a.create('families', 'sruti', { parentName: 'Example' }),
    method: 'POST',
    path: '/families',
    body: { parentName: 'Example' },
  },
  {
    name: 'update student with version',
    call: (a) => a.update('students', 's1', 'sruti', { name: 'Example' }, 4),
    method: 'PATCH',
    path: '/students/s1',
    body: { name: 'Example', expectedVersion: 4 },
  },
  {
    name: 'delete family with confirmation',
    call: (a) => a.deleteFamily('sruti', 'f1', 2),
    method: 'DELETE',
    path: '/operations/family/f1',
    body: { confirm: 'DELETE', expectedVersion: 2 },
  },
  {
    name: 'delete enrolment with confirmation',
    call: (a) => a.deleteEnrolment('sruti', 'e1', 3),
    method: 'DELETE',
    path: '/operations/enrolment/e1',
    body: { confirm: 'DELETE', expectedVersion: 3 },
  },
  {
    name: 'preview master deletion',
    call: (a) => a.previewDeleteMasterClass('sruti', 'c1', 2),
    method: 'POST',
    path: '/schedule/master/c1/delete-preview',
    body: { expectedVersion: 2 },
  },
  {
    name: 'confirm master deletion',
    call: (a) => a.deleteMasterClass('sruti', 'c1', 2, 'sig'),
    method: 'DELETE',
    path: '/schedule/master/c1',
    body: { expectedVersion: 2, signature: 'sig', confirm: true },
  },
  {
    name: 'pause master',
    call: (a) => a.setMasterLifecycle('sruti', 'c1', 'paused', 2),
    method: 'PATCH',
    path: '/schedule/master/c1/lifecycle',
    body: { lifecycleStatus: 'paused', expectedVersion: 2 },
  },
  {
    name: 'preview dated series change',
    call: (a) =>
      a.previewScheduleSeries('sruti', 'c1', { startTime: '11:00' }, '2026-12-15', 2, '2026-12-31'),
    method: 'POST',
    path: '/schedule/series/c1/preview',
    body: {
      changes: { startTime: '11:00' },
      effectiveFrom: '2026-12-15',
      effectiveUntil: '2026-12-31',
      expectedVersion: 2,
    },
  },
  {
    name: 'confirm dated series deletion',
    call: (a) => a.deleteSeriesSessions('sruti', 'c1', '2026-12-15', '2026-12-31', 2, 'sig'),
    method: 'DELETE',
    path: '/schedule/series/c1',
    body: {
      effectiveFrom: '2026-12-15',
      effectiveUntil: '2026-12-31',
      expectedVersion: 2,
      signature: 'sig',
      confirm: true,
    },
  },
  {
    name: 'teacher session response',
    call: (a) => a.respondToTeacherSession('sruti', 'session1', 2),
    method: 'PATCH',
    path: '/schedule/session1/teacher-response',
    body: { response: 'attending', expectedVersion: 2 },
  },
  {
    name: 'create managed event',
    call: (a) => a.createManagedEvent('sruti', { name: 'Concert', venueId: 'v1' }),
    method: 'POST',
    path: '/events',
    body: { name: 'Concert', venueId: 'v1' },
  },
  {
    name: 'cancel managed event',
    call: (a) => a.cancelManagedEvent('sruti', 'ev1', 2),
    method: 'DELETE',
    path: '/events/ev1',
    body: { expectedVersion: 2 },
  },
  {
    name: 'create resource folder',
    call: (a) => a.createLearningResourceFolder('sruti', { name: 'Practice', classIds: ['c1'] }),
    method: 'POST',
    path: '/learning-resources/folders',
    body: { name: 'Practice', classIds: ['c1'] },
  },
  {
    name: 'archive resource folder',
    call: (a) =>
      a.setLearningResourceFolderArchived('sruti', 'f1', { archived: true, expectedVersion: 2 }),
    method: 'PATCH',
    path: '/learning-resources/folders/f1',
    body: { archived: true, expectedVersion: 2 },
  },
  {
    name: 'delete resource folder',
    call: (a) => a.deleteLearningResourceFolder('sruti', 'f1', 2),
    method: 'DELETE',
    path: '/learning-resources/folders/f1',
    body: { expectedVersion: 2 },
  },
  {
    name: 'start resource upload',
    call: (a) =>
      a.beginLearningResourceUpload('sruti', {
        fileName: 'notes.pdf',
        mimeType: 'application/pdf',
        fileSize: 123,
        category: 'syllabus',
        classIds: ['c1'],
      }),
    method: 'POST',
    path: '/learning-resources/uploads',
    body: {
      fileName: 'notes.pdf',
      mimeType: 'application/pdf',
      fileSize: 123,
      category: 'syllabus',
      classIds: ['c1'],
    },
  },
  {
    name: 'message in existing thread',
    call: (a) =>
      a.sendMessage('sruti', {
        peerId: 't1',
        classId: 'c1',
        text: 'Hello',
        threadId: 'thread/1',
        studentId: 's1',
      }),
    method: 'POST',
    path: '/messages/threads/thread%2F1',
    body: { peerId: 't1', classId: 'c1', text: 'Hello', studentId: 's1' },
  },
  {
    name: 'mark thread read for learner',
    call: (a) => a.markMessageThreadRead('sruti', 'th1', 't1', 'c1', 's1'),
    method: 'POST',
    path: '/messages/threads/th1/read',
    body: { peerId: 't1', classId: 'c1', studentId: 's1' },
  },
  {
    name: 'send enrolment notice',
    call: (a) => a.sendSwaraMitraEnrolmentNotice('sruti', 'e1'),
    method: 'POST',
    path: '/integrations/swaramitra/preferences/enrolment-change',
    body: { enrolmentId: 'e1' },
  },
  {
    name: 'update messaging consent',
    call: (a) => a.updateSwaraMitraPreference('sruti', 'c1', 's1', { whatsappAllowed: false }),
    method: 'PATCH',
    path: '/integrations/swaramitra/preferences/s1',
    body: { classId: 'c1', whatsappAllowed: false },
  },
];
afterEach(() => vi.unstubAllGlobals());
describe('Sadhana workflow request contracts', () => {
  it.each(cases)('$name', async ({ call, method, path, body, query }) => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetcher);
    const api = createSadhanaApi({
      baseUrl: 'https://api.example.test/',
      getAccessToken: () => 'test-token',
    });
    expect(await call(api)).toEqual({ ok: true });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    const parsed = new URL(url);
    expect(parsed.pathname).toBe(path);
    expect(Object.fromEntries(parsed.searchParams)).toEqual({ ...query, institution: 'sruti' });
    expect(options.method).toBe(method);
    expect(options.cache).toBe('no-store');
    expect(options.headers).toEqual({
      Authorization: 'Bearer test-token',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    });
    expect(options.body === undefined ? undefined : JSON.parse(String(options.body))).toEqual(body);
  });
});
