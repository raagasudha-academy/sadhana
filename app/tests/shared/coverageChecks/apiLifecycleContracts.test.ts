import { afterEach, expect, test, vi } from 'vitest';
import { createSadhanaApi, type SadhanaApiClient } from '../../../src/api/sadhanaClient';

type Contract = [
  string,
  (api: SadhanaApiClient) => Promise<unknown>,
  string,
  string,
  unknown?,
  Record<string, string>?,
];
const contracts: Contract[] = [
  ['profile', (a) => a.getMyProfile(), 'GET', '/me/profile'],
  [
    'name update',
    (a) => a.updateMyProfile({ name: 'A B', givenName: 'A', familyName: 'B' }),
    'PATCH',
    '/me/profile',
    { name: 'A B', givenName: 'A', familyName: 'B' },
  ],
  ['phone sync', (a) => a.syncMyVerifiedPhone(), 'POST', '/me/profile/phone-sync'],
  ['my photo', (a) => a.uploadMyPhoto('abc'), 'POST', '/photos/me', { base64: 'abc' }],
  [
    'teacher photo',
    (a) => a.uploadTeacherPhoto('t/1', 'abc'),
    'POST',
    '/photos/teacher',
    { teacherId: 't/1', base64: 'abc' },
  ],
  [
    'admin photo',
    (a) => a.uploadAdministratorPhoto('u1', 'abc'),
    'POST',
    '/photos/administrator',
    { username: 'u1', base64: 'abc' },
  ],
  [
    'admin invite',
    (a) => a.inviteAdministrator('A B', 'a@example.test', 'sruti'),
    'POST',
    '/administrators/invite',
    { displayName: 'A B', email: 'a@example.test', institution: 'sruti' },
  ],
  [
    'admin access',
    (a) => a.changeAdministratorAccess('u1', 'sruti', false),
    'POST',
    '/administrators/access',
    { username: 'u1', institution: 'sruti', grant: false },
  ],
  [
    'teacher link',
    (a) =>
      a.linkTeacherAccount('sruti', 't1', {
        cognitoSub: 'sub',
        expectedVersion: 2,
        confirmTeacherName: 'A B',
        identityVerified: true,
      }),
    'POST',
    '/teachers/t1/account-link',
    { cognitoSub: 'sub', expectedVersion: 2, confirmTeacherName: 'A B', identityVerified: true },
  ],
  [
    'teacher lifecycle',
    (a) => a.updateTeacherLifecycle('sruti', 't1', false, 2),
    'PATCH',
    '/teachers/t1/lifecycle',
    { active: false, expectedVersion: 2 },
  ],
  [
    'identity link',
    (a) =>
      a.linkTeacherIdentity('sruti', 'c1', {
        teacherId: 't1',
        expectedVersion: 3,
        effectiveFrom: '2099-01-01',
      }),
    'PATCH',
    '/schedule/teacher-links/c1',
    { teacherId: 't1', expectedVersion: 3, effectiveFrom: '2099-01-01' },
  ],
  [
    'guardian request',
    (a) => a.requestGuardianLinkForAccount('sruti', 's1', 'sub'),
    'POST',
    '/family-access/request',
    { studentId: 's1', kind: 'guardian', beneficiarySubject: 'sub' },
  ],
  [
    'review guardian',
    (a) =>
      a.decideStudentLink(
        'sruti',
        'sub',
        's1',
        'approved',
        3,
        true,
        'proof',
        'approved-raaga-link',
      ),
    'POST',
    '/family-access/decide',
    {
      subject: 'sub',
      studentId: 's1',
      decision: 'approved',
      expectedVersion: 3,
      relationshipVerified: true,
      evidenceReference: 'proof',
      verificationSource: 'approved-raaga-link',
    },
  ],
  [
    'resource folder edit',
    (a) =>
      a.updateLearningResourceFolder('sruti', 'f1', {
        name: 'Notes',
        classIds: ['c1'],
        expectedVersion: 2,
      }),
    'PUT',
    '/learning-resources/folders/f1',
    { name: 'Notes', classIds: ['c1'], expectedVersion: 2 },
  ],
  [
    'resource removal',
    (a) => a.deleteLearningResource('sruti', 'r1', 2),
    'DELETE',
    '/learning-resources/r1',
    { expectedVersion: 2 },
  ],
  [
    'message contacts',
    (a) => a.listMessageContacts('sruti', 's1'),
    'GET',
    '/messages/contacts',
    undefined,
    { studentId: 's1' },
  ],
  [
    'message thread',
    (a) => a.getMessageThread('sruti', 'th1', 't1', 'c1', 's1'),
    'GET',
    '/messages/threads/th1',
    undefined,
    { peerId: 't1', classId: 'c1', studentId: 's1' },
  ],
  [
    'new message',
    (a) => a.sendMessage('sruti', { peerId: 't1', classId: 'c1', text: 'Hello' }),
    'POST',
    '/messages',
    { peerId: 't1', classId: 'c1', text: 'Hello' },
  ],
  [
    'notification read',
    (a) => a.markLearnerNotificationRead('sruti', 'n1', 's1'),
    'POST',
    '/messages/notifications/n1/read',
    {},
    { studentId: 's1' },
  ],
  [
    'practice audio start',
    (a) => a.beginTeacherPracticeFeedbackAudio('sruti', 'p1', 'audio/mpeg', 123),
    'POST',
    '/teacher-practice/p1/feedback-audio/start',
    { mime: 'audio/mpeg', size: 123 },
  ],
  [
    'practice comment',
    (a) => a.addTeacherPracticeComment('sruti', 'p1', 'Good', 'a1'),
    'POST',
    '/teacher-practice/p1/comments',
    { comment: 'Good', audioId: 'a1' },
  ],
  [
    'homework materials',
    (a) => a.setTeacherHomeworkMaterials('sruti', 'c1', 'h1', ['m1'], 2),
    'POST',
    '/homework/c1/materials/h1/selection',
    { ids: ['m1'], expectedVersion: 2 },
  ],
  [
    'homework material link',
    (a) => a.learnerHomeworkMaterialLinks('sruti', 's1', 'h1'),
    'GET',
    '/learner/s1/homework/h1/materials',
  ],
  [
    'homework audio',
    (a) => a.finishTeacherHomeworkFeedbackAudio('sruti', 'c1', 'h1', 's1', 'key'),
    'POST',
    '/homework/c1/feedback-audio/h1/s1/finish',
    { key: 'key' },
  ],
  [
    'learner profile',
    (a) =>
      a.saveLearnerProfile('sruti', 's1', {
        preferredName: 'A',
        phone: '',
        about: '',
        expectedVersion: 1,
      }),
    'PATCH',
    '/learner/s1/profile',
    { preferredName: 'A', phone: '', about: '', expectedVersion: 1 },
  ],
  [
    'learner media finish',
    (a) => a.finishLearnerMedia('sruti', 's1', 'key', 'profile'),
    'POST',
    '/learner/s1/media/finish',
    { key: 'key', purpose: 'profile' },
  ],
  [
    'series preview',
    (a) => a.previewDeleteSeries('sruti', 'c1', '2099-01-01', '2099-01-31', 2),
    'POST',
    '/schedule/series/c1/delete-preview',
    { effectiveFrom: '2099-01-01', effectiveUntil: '2099-01-31', expectedVersion: 2 },
  ],
  [
    'event create',
    (a) => a.createSharedEvent({ name: 'Concert' }),
    'POST',
    '/events/shared',
    { name: 'Concert' },
  ],
  [
    'event cancel',
    (a) => a.cancelSharedEvent('e1', 2),
    'DELETE',
    '/events/shared/e1',
    { expectedVersion: 2 },
  ],
  [
    'additional sessions',
    (a) =>
      a.createAdditionalSessions('sruti', {
        classId: 'c1',
        sessions: [{ date: '2099-01-01', startTime: '10:00', endTime: '11:00' }],
      }),
    'POST',
    '/additional-sessions',
    { classId: 'c1', sessions: [{ date: '2099-01-01', startTime: '10:00', endTime: '11:00' }] },
  ],
  [
    'Sruti approval',
    (a) => a.reviewSrutiWebsiteRegistration('web_1', 'approved', 2),
    'PATCH',
    '/website-registrations/web_1',
    { reviewStatus: 'approved', expectedVersion: 2 },
    { institution: 'sruti' },
  ],
  [
    'Sruti import preview',
    (a) => a.previewSrutiNewFamilyImport('web_1'),
    'POST',
    '/website-registrations/web_1/import-preview',
    { mode: 'new-family' },
    { institution: 'sruti' },
  ],
  [
    'Sruti import confirm',
    (a) => a.executeSrutiNewFamilyImport('web_1', 'web_1'),
    'POST',
    '/website-registrations/web_1/import-execute',
    { mode: 'new-family', confirmReference: 'web_1' },
    { institution: 'sruti' },
  ],
  [
    'Sruti parent invitation',
    (a) => a.requestSrutiParentInvitation('web_1'),
    'POST',
    '/website-registrations/web_1/provision-parent',
    { confirmReference: 'web_1' },
    { institution: 'sruti' },
  ],
  [
    'Sruti resend invitation',
    (a) => a.resendSrutiParentInvitation('web_1'),
    'POST',
    '/website-registrations/web_1/resend-parent-invitation',
    { confirmReference: 'web_1' },
    { institution: 'sruti' },
  ],
  [
    'reminder history',
    (a) => a.listSwaraMitraNotificationHistory('sruti', 5),
    'GET',
    '/integrations/swaramitra/preferences/history',
    undefined,
    { limit: '5' },
  ],
];
afterEach(() => vi.unstubAllGlobals());
test.each(contracts)('%s', async (_name, call, method, path, body, query) => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ ok: true })));
  vi.stubGlobal('fetch', fetcher);
  const api = createSadhanaApi({
    baseUrl: 'https://api.example.test',
    getAccessToken: () => 'test-token',
  });
  expect(await call(api)).toEqual({ ok: true });
  const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
  const parsed = new URL(url);
  expect(parsed.pathname).toBe(path);
  const noInstitution = [
    '/me/profile',
    '/me/profile/phone-sync',
    '/photos/me',
    '/photos/teacher',
    '/photos/administrator',
    '/administrators/invite',
    '/administrators/access',
    '/events/shared',
    '/events/shared/e1',
  ].includes(path);
  expect(Object.fromEntries(parsed.searchParams)).toEqual({
    ...(noInstitution ? {} : { institution: 'sruti' }),
    ...query,
  });
  expect(options.method).toBe(method);
  expect(options.body ? JSON.parse(String(options.body)) : undefined).toEqual(body);
  expect(options.headers).toEqual({
    Authorization: 'Bearer test-token',
    ...(body ? { 'Content-Type': 'application/json' } : {}),
  });
});
