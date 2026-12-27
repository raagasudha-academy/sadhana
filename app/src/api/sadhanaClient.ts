export type AnalyticsRange = 'today' | 'week' | 'month' | 'total';
export interface WebsiteAnalyticsReport {
  range: AnalyticsRange;
  checkedAt: string;
  properties: Array<{
    key: string;
    label: string;
    views: number | null;
    status: 'ok' | 'unavailable';
  }>;
}
import type { CascadeTarget, CascadePreview } from '../CascadeDeleteControl';
/** Typed client for the deployed Cognito-protected Sadhana API.
 * Requires a verified Cognito access token. Never embed AWS credentials in Vite.
 * The calendar is live; other CRUD screens remain browser-only for now.
 */
import type { InstitutionId } from '../types';

export type ResourceName =
  'families' | 'students' | 'classes' | 'venues' | 'enrolments' | 'practice';
export type ResourcePayload = Record<string, unknown>;
export type ScheduleInstitution = 'raaga' | 'sruti' | 'shared';
export interface ScheduleRecord {
  id: string;
  recordType: 'class' | 'class-session' | 'holiday' | 'special-event';
  institution: ScheduleInstitution;
  name: string;
  programme: string;
  teacher: string;
  mode: string;
  location: string;
  venueId?: string;
  date?: string;
  endDate?: string;
  startTime: string;
  endTime: string;
  teacherId?: string;
  allDay?: boolean;
  status?: 'confirmed' | 'tentative' | 'cancelled';
  classId?: string;
  sessionOverrideFields?: string[];
  teacherResponse?: 'attending';
  timezone: 'Europe/London' | 'Asia/Kolkata';
  version?: number;
  affectsClasses?: boolean;
  lifecycleStatus?: 'active' | 'paused' | 'archived';
}

export type ApiRecord = ResourcePayload & { id?: string; version?: number };
export interface ListResponse {
  records: ApiRecord[];
  more: boolean;
}
export interface SearchResponse {
  families: Array<{ id: string; parentName: string; phoneLast4: string }>;
  students: Array<{ id: string; name: string; familyId: string | null }>;
  more: boolean;
}
export interface TeacherRecord {
  id: string;
  displayName: string;
  institutions: InstitutionId[];
  subjects: string[];
  aliases: string[];
  cognitoSub?: string;
  active: boolean;
  version: number;
  photoUrl?: string;
  email?: string;
}
export interface TeacherLinkRow {
  classId: string;
  className: string;
  version: number;
  scope: 'master' | 'series';
  effectiveFrom: string;
  teacher: string;
  teacherId: string;
  suggestedIds: string[];
}
export interface TeacherLinkList {
  institution: InstitutionId;
  teachers: Array<Pick<TeacherRecord, 'id' | 'displayName' | 'subjects' | 'photoUrl'>>;
  rows: TeacherLinkRow[];
  more: boolean;
}
export interface AdministratorRecord {
  username: string;
  sub: string;
  displayName: string;
  title?: string;
  firstName: string;
  lastName: string;
  photo: string;
  email: string;
  enabled: boolean;
  institution: InstitutionId;
  status: string;
  photoUrl?: string;
}
export interface AdministratorListResponse {
  records: AdministratorRecord[];
  canManage: boolean;
}
export interface StaffResponse {
  isSuperAdmin?: boolean;
  subject: string;
  institutions: InstitutionId[];
  adminInstitutions?: InstitutionId[];
  teacherInstitutions?: InstitutionId[];
  role: 'admin' | 'viewer' | 'learner';
  displayName?: string;
  photoUrl?: string;
}
export interface SadhanaApiOptions {
  baseUrl: string;
  getAccessToken: () => Promise<string | null> | string | null;
  fetcher?: typeof fetch;
}
interface RequestOptions {
  institution?: InstitutionId;
  body?: ResourcePayload;
  params?: Record<string, string>;
}

// Share a small concurrency budget across every API client and component.
// AWS development account currently has a 10-execution Lambda limit.
const READ_LIMIT = 3;
let activeReads = 0;
const waitingReads: Array<() => void> = [];
async function limitRead<T>(work: () => Promise<T>): Promise<T> {
  if (activeReads >= READ_LIMIT) await new Promise<void>((resolve) => waitingReads.push(resolve));
  activeReads++;
  try {
    return await work();
  } finally {
    activeReads--;
    waitingReads.shift()?.();
  }
}
const retryDelay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createSadhanaApi({ baseUrl, getAccessToken, fetcher = fetch }: SadhanaApiOptions) {
  if (!/^https:\/\//.test(baseUrl) && baseUrl !== '/__sadhana_api')
    throw new Error('The API must use HTTPS or the local development proxy.');
  if (typeof getAccessToken !== 'function')
    throw new Error('Provide a Cognito access-token function.');
  const request = async <T>(
    method: string,
    path: string,
    { institution, body, params }: RequestOptions = {},
  ): Promise<T> => {
    const token = await getAccessToken();
    if (!token) throw new Error('Please sign in to Sadhana.');
    const query = new URLSearchParams(params || {});
    if (institution) query.set('institution', institution);
    const suffix = query.toString() ? `?${query}` : '';
    const fetchOptions = {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: 'no-store' as const,
    };
    const url = `${baseUrl.replace(/\/$/, '')}${path}${suffix}`;
    const perform = async (): Promise<T> => {
      // GET requests are safe to retry; never replay a create/update/delete.
      const attempts = method === 'GET' ? 3 : 1;
      for (let attempt = 0; attempt < attempts; attempt++) {
        let res: Response;
        try {
          res = await fetcher(url, fetchOptions);
        } catch (error) {
          if (attempt + 1 < attempts) {
            await retryDelay(300 * 2 ** attempt);
            continue;
          }
          throw error;
        }
        const payload: unknown = await res.json().catch(() => ({}));
        const apiError =
          typeof payload === 'object' && payload !== null && 'error' in payload
            ? String(payload.error)
            : '';
        const deliberatelyUnavailable =
          res.status === 503 &&
          /disabled|not enabled|not verified|not migrated|cutover/i.test(apiError);
        if (
          (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) &&
          attempt + 1 < attempts &&
          !deliberatelyUnavailable
        ) {
          await retryDelay(300 * 2 ** attempt);
          continue;
        }
        if (!res.ok) throw new Error(apiError || `Request failed (${res.status})`);
        return payload as T;
      }
      throw new Error('The request could not be completed.');
    };
    return method === 'GET' ? limitRead(perform) : perform();
  };
  return {
    recordPortalView: (academy: 'sruti' | 'raaga') =>
      request<{ ok: boolean }>('POST', '/me/usage-count', { body: { academy } }),
    portalUsage: (range: AnalyticsRange) =>
      request<{
        range: AnalyticsRange;
        checkedAt: string;
        counts: Array<{ academy: 'sruti' | 'raaga'; views: number }>;
      }>('GET', '/website-analytics/portal-usage', { params: { range } }),
    websiteAnalytics: (range: AnalyticsRange) =>
      request<WebsiteAnalyticsReport>('GET', '/website-analytics', { params: { range } }),
    listSwaraMitraPreferences: (institution: InstitutionId, classId: string) =>
      request<{
        records: Array<{
          studentId: string;
          displayName?: string;
          whatsappAllowed: boolean;
          whatsappReady: boolean;
          updatedAt: string | null;
        }>;
      }>('GET', '/integrations/swaramitra/preferences', {
        institution,
        params: { classId },
      }),
    listSwaraMitraPracticeReminders: (institution: InstitutionId) =>
      request<{
        records: Array<{
          reminderId: string;
          institution: InstitutionId;
          classId: string;
          className: string;
          enabled: boolean;
          attendanceEnabled: boolean;
          attendanceLeadHours: number;
          attendanceSendWhatsApp: boolean;
          attendanceMessage: string;
          daysOfWeek: number[];
          time: string;
          sendWhatsApp: boolean;
          message: string;
          nextRunAt?: string;
          updatedAt: string;
          version: number;
        }>;
      }>('GET', '/integrations/swaramitra/practice-reminders', { institution }),
    saveSwaraMitraPracticeReminder: (
      institution: InstitutionId,
      data: {
        classId: string;
        enabled: boolean;
        attendanceEnabled: boolean;
        attendanceLeadHours: number;
        attendanceSendWhatsApp: boolean;
        attendanceMessage: string;
        daysOfWeek: number[];
        time: string;
        sendWhatsApp: boolean;
        message: string;
        expectedVersion?: number;
      },
    ) =>
      request<{ record: any }>('PUT', '/integrations/swaramitra/practice-reminders', {
        institution,
        body: data,
      }),
    listSwaraMitraNotificationHistory: (institution: InstitutionId, limit = 20) =>
      request<{
        records: Array<{
          requestId: string;
          institution: InstitutionId;
          classId: string;
          className: string;
          resourceId: string;
          title: string;
          message: string;
          createdAt: string;
          updatedAt: string;
          recipientCount: number;
          sentCount: number;
          failedCount: number;
          queuedCount: number;
          sendingCount: number;
          notSentCount: number;
          failureReason?: string;
          status: 'in-progress' | 'partial' | 'failed' | 'sent' | 'not-sent';
          countsMayBePartial: boolean;
        }>;
      }>('GET', '/integrations/swaramitra/preferences/history', {
        institution,
        params: { limit: String(limit) },
      }),
    listAdminAuditHistory: (institution: InstitutionId) =>
      request<{ records: any[]; more: boolean }>('GET', '/audit', {
        institution,
      }),
    sendSwaraMitraScheduleUpdate: (
      institution: InstitutionId,
      classId: string,
      data: {
        resourceId: string;
        title: string;
        message: string;
        requestId: string;
        recipientStudentId?: string;
      },
    ) =>
      request<{ queued: number; eligible: number; eligibleStudents?: number }>(
        'POST',
        '/integrations/swaramitra/preferences/send',
        { institution, body: { classId, ...data } },
      ),
    sendSwaraMitraEnrolmentNotice: (institution: InstitutionId, enrolmentId: string) =>
      request<{ queued: number; eligible: number; status: string }>(
        'POST',
        '/integrations/swaramitra/preferences/enrolment-change',
        { institution, body: { enrolmentId } },
      ),
    updateSwaraMitraPreference: (
      institution: InstitutionId,
      classId: string,
      studentId: string,
      data: { whatsappAllowed: boolean },
    ) =>
      request<{ record: any }>(
        'PATCH',
        `/integrations/swaramitra/preferences/${encodeURIComponent(studentId)}`,
        { institution, body: { classId, ...data } },
      ),
    listLearningResources: (institution: InstitutionId, studentId?: string) =>
      request<{
        records: Array<{
          id: string;
          title: string;
          description: string;
          folderId: string;
          folderName: string;
          category: 'syllabus' | 'getting-started' | 'practice' | 'policies';
          audience: 'students' | 'families' | 'all';
          url: string;
          classIds: string[];
          programme: string;
          stage: string;
          levelNumber: number | null;
          studentMessage: string;
          objective: string;
          duration: string;
          expectedOutcome: string;
          fileName: string;
          mimeType: string;
          fileSize: number;
          hasFile: boolean;
          versionLabel: string;
          status: 'draft' | 'published' | 'archived';
          createdAt: string;
          updatedAt: string;
          version: number;
          canManage: boolean;
        }>;
        stages: Array<{
          programme: string;
          stage: string;
          levelNumber: number | null;
          published: boolean;
        }>;
        folders: Array<{
          id: string;
          name: string;
          classIds: string[];
          version: number;
          resourceCount: number;
          legacy?: boolean;
          status: 'active' | 'archived';
        }>;
      }>('GET', '/learning-resources', {
        institution,
        params: studentId ? { studentId } : undefined,
      }),
    listLearningResourceClasses: (institution: InstitutionId, studentId?: string) =>
      request<{ records: Array<{ classId: string; name: string }> }>(
        'GET',
        '/learning-resources/classes',
        { institution, params: studentId ? { studentId } : undefined },
      ),
    listLearningResourceFolders: (institution: InstitutionId, studentId?: string) =>
      request<{
        folders: Array<{
          id: string;
          name: string;
          classIds: string[];
          version: number;
          resourceCount: number;
          legacy?: boolean;
          status: 'active' | 'archived';
        }>;
      }>('GET', '/learning-resources/folders', {
        institution,
        params: studentId ? { studentId } : undefined,
      }),
    createLearningResourceFolder: (
      institution: InstitutionId,
      data: { name: string; classIds: string[] },
    ) =>
      request<{ folder: { id: string; name: string; classIds: string[]; version: number } }>(
        'POST',
        '/learning-resources/folders',
        { institution, body: data },
      ),
    updateLearningResourceFolder: (
      institution: InstitutionId,
      id: string,
      data: { name: string; classIds: string[]; expectedVersion: number },
    ) =>
      request<{ folder: { id: string; name: string; classIds: string[]; version: number } }>(
        'PUT',
        `/learning-resources/folders/${encodeURIComponent(id)}`,
        { institution, body: data },
      ),
    setLearningResourceFolderArchived: (
      institution: InstitutionId,
      id: string,
      data: { archived: boolean; expectedVersion: number },
    ) =>
      request<{ folder: { id: string; status: 'active' | 'archived'; version: number } }>(
        'PATCH',
        `/learning-resources/folders/${encodeURIComponent(id)}`,
        { institution, body: data },
      ),
    deleteLearningResourceFolder: (
      institution: InstitutionId,
      id: string,
      expectedVersion: number,
    ) =>
      request<{ deleted: boolean }>(
        'DELETE',
        `/learning-resources/folders/${encodeURIComponent(id)}`,
        {
          institution,
          body: { expectedVersion },
        },
      ),
    beginLearningResourceUpload: (
      institution: InstitutionId,
      data: {
        fileName: string;
        mimeType: string;
        fileSize: number;
        category: string;
        classIds: string[];
        folderId?: string;
      },
    ) =>
      request<{
        key: string;
        uploadUrl: string;
        headers: Record<string, string>;
        expiresIn: number;
      }>('POST', '/learning-resources/uploads', { institution, body: data }),
    createLearningResource: (
      institution: InstitutionId,
      data: {
        title: string;
        description: string;
        folderId?: string;
        folderName?: string;
        category: 'syllabus' | 'getting-started' | 'practice' | 'policies';
        audience: 'students' | 'families' | 'all';
        url: string;
        classIds: string[];
        programme?: string;
        stage?: string;
        levelNumber?: number;
        studentMessage?: string;
        objective?: string;
        duration?: string;
        expectedOutcome?: string;
        versionLabel?: string;
        status?: 'draft' | 'published' | 'archived';
        mediaKey?: string;
        fileName?: string;
        mimeType?: string;
        fileSize?: number;
      },
    ) => request<{ record: any }>('POST', '/learning-resources', { institution, body: data }),
    updateLearningResource: (
      institution: InstitutionId,
      id: string,
      data: {
        title: string;
        description: string;
        folderId?: string;
        folderName?: string;
        category: 'syllabus' | 'getting-started' | 'practice' | 'policies';
        audience: 'students' | 'families' | 'all';
        url: string;
        classIds: string[];
        programme?: string;
        stage?: string;
        levelNumber?: number;
        studentMessage?: string;
        objective?: string;
        duration?: string;
        expectedOutcome?: string;
        versionLabel?: string;
        status: 'draft' | 'published' | 'archived';
        expectedVersion: number;
        mediaKey?: string;
        fileName?: string;
        mimeType?: string;
        fileSize?: number;
      },
    ) =>
      request<{ record: any }>('PUT', `/learning-resources/${encodeURIComponent(id)}`, {
        institution,
        body: data,
      }),
    deleteLearningResource: (institution: InstitutionId, id: string, expectedVersion: number) =>
      request<{ deleted: boolean }>('DELETE', `/learning-resources/${encodeURIComponent(id)}`, {
        institution,
        body: { expectedVersion },
      }),
    listOperations: (
      kind:
        | 'family'
        | 'student'
        | 'enrolment'
        | 'attendance'
        | 'practice'
        | 'feedback'
        | 'class-note'
        | 'rsvp',
      institution: InstitutionId,
    ) => request<{ records: any[] }>('GET', `/operations/${kind}`, { institution }),
    createOperation: (
      kind:
        | 'family'
        | 'student'
        | 'enrolment'
        | 'attendance'
        | 'practice'
        | 'feedback'
        | 'class-note'
        | 'rsvp',
      institution: InstitutionId,
      data: ResourcePayload,
    ) => request<{ record: any }>('POST', `/operations/${kind}`, { institution, body: data }),
    previewCascadeDelete: (institution: InstitutionId, target: CascadeTarget) =>
      request<CascadePreview>('POST', '/super-admin/deletions/preview', {
        institution,
        body: { type: target.type, id: target.id, expectedVersion: target.version },
      }),
    executeCascadeDelete: (institution: InstitutionId, target: CascadeTarget, signature: string) =>
      request<{ deleted: boolean }>('POST', '/super-admin/deletions/execute', {
        institution,
        body: {
          type: target.type,
          id: target.id,
          expectedVersion: target.version,
          signature,
          confirm: 'DELETE',
        },
      }),
    deleteFamily: (institution: InstitutionId, id: string, expectedVersion: number) =>
      request<{ deleted: boolean; familyId: string; studentsDeleted: number }>(
        'DELETE',
        `/operations/family/${encodeURIComponent(id)}`,
        { institution, body: { confirm: 'DELETE', expectedVersion } },
      ),
    deleteEnrolment: (institution: InstitutionId, id: string, expectedVersion: number) =>
      request<{ deleted: boolean; enrolmentId: string }>(
        'DELETE',
        `/operations/enrolment/${encodeURIComponent(id)}`,
        { institution, body: { confirm: 'DELETE', expectedVersion } },
      ),
    updateOperation: (
      kind:
        | 'family'
        | 'student'
        | 'enrolment'
        | 'attendance'
        | 'practice'
        | 'feedback'
        | 'class-note'
        | 'rsvp',
      institution: InstitutionId,
      id: string,
      data: ResourcePayload,
      expectedVersion: number,
    ) =>
      request<{ record: any }>('PATCH', `/operations/${kind}/${encodeURIComponent(id)}`, {
        institution,
        body: { ...data, expectedVersion },
      }),
    getMyProfile: () =>
      request<{
        name: string;
        givenName: string;
        familyName: string;
        email: string;
        emailVerified: boolean;
        phone: string;
        phoneVerified: boolean;
        hasGuardianProfile: boolean;
        phoneSyncRequired: boolean;
        phoneVerificationRequired: boolean;
        registeredPhone: string;
        photoUrl?: string;
      }>('GET', '/me/profile'),
    updateMyProfile: (data: { name: string; givenName: string; familyName: string }) =>
      request<{
        name: string;
        givenName: string;
        familyName: string;
        email: string;
        emailVerified: boolean;
        phone: string;
        phoneVerified: boolean;
        hasGuardianProfile: boolean;
        phoneSyncRequired: boolean;
        phoneVerificationRequired: boolean;
        registeredPhone: string;
        photoUrl?: string;
      }>('PATCH', '/me/profile', { body: data }),
    syncMyVerifiedPhone: () =>
      request<{
        updatedFamilies: number;
        updatedPeople: number;
        eligible: boolean;
        profile: {
          name: string;
          givenName: string;
          familyName: string;
          email: string;
          emailVerified: boolean;
          phone: string;
          phoneVerified: boolean;
          hasGuardianProfile: boolean;
          phoneSyncRequired: boolean;
          phoneVerificationRequired: boolean;
          registeredPhone: string;
          photoUrl?: string;
        };
      }>('POST', '/me/profile/phone-sync'),
    uploadMyPhoto: (base64: string) =>
      request<{ photoUrl: string; updated: boolean }>('POST', '/photos/me', { body: { base64 } }),
    uploadAdministratorPhoto: (username: string, base64: string) =>
      request<{ photoUrl: string; updated: boolean }>('POST', '/photos/administrator', {
        body: { username, base64 },
      }),
    uploadTeacherPhoto: (teacherId: string, base64: string) =>
      request<{ photoUrl: string; updated: boolean }>('POST', '/photos/teacher', {
        body: { teacherId, base64 },
      }),
    listAdministrators: (institution: InstitutionId) =>
      request<AdministratorListResponse>('GET', '/administrators', { institution }),
    listTeacherVisibleAdministrators: (institution: InstitutionId) =>
      request<{
        records: Array<{
          displayName: string;
          email: string;
          enabled: boolean;
          status: string;
          photoUrl?: string;
          institution: InstitutionId;
        }>;
      }>('GET', '/administrators/directory', { institution }),
    updateAdministratorProfile: (
      username: string,
      firstName: string,
      lastName: string,
      title: string,
    ) =>
      request<{ username: string; updated: boolean }>('PATCH', '/administrators/profile', {
        body: { username, firstName, lastName, title },
      }),
    inviteAdministrator: (displayName: string, email: string, institution: InstitutionId) =>
      request<{ username: string; institution: InstitutionId; invited: boolean }>(
        'POST',
        '/administrators/invite',
        { body: { displayName, email, institution } },
      ),
    changeAdministratorAccess: (username: string, institution: InstitutionId, grant: boolean) =>
      request<{
        username: string;
        institution: InstitutionId;
        granted: boolean;
        unchanged: boolean;
      }>('POST', '/administrators/access', { body: { username, institution, grant } }),
    teacherPracticeComments: (institution: InstitutionId, practiceId: string) =>
      request<{
        records: Array<{
          id: string;
          practiceId: string;
          comment: string;
          createdAt: string;
          audioUrl?: string;
        }>;
      }>('GET', `/teacher-practice/${encodeURIComponent(practiceId)}/comments`, { institution }),
    listMessageContacts: (institution: InstitutionId, studentId?: string) =>
      request<{
        records: Array<{
          peerId: string;
          peerName: string;
          peerRole: 'teacher' | 'student' | 'admin' | 'guardian';
          classId: string;
          className: string;
          threadId: string;
          photoUrl?: string;
        }>;
      }>('GET', '/messages/contacts', {
        institution,
        params: studentId ? { studentId } : undefined,
      }),
    listMessageThreads: (institution: InstitutionId, studentId?: string) =>
      request<{
        records: Array<{
          peerId: string;
          peerName: string;
          peerRole: 'teacher' | 'student' | 'admin' | 'guardian';
          classId: string;
          className: string;
          threadId: string;
          photoUrl?: string;
          lastMessage: string;
          lastAt: string;
          unreadCount: number;
        }>;
      }>('GET', '/messages/threads', {
        institution,
        params: studentId ? { studentId } : undefined,
      }),
    listLearnerNotifications: (institution: InstitutionId, studentId?: string) =>
      request<{
        records: Array<{
          id: string;
          institution: InstitutionId;
          title: string;
          detail: string;
          category: string;
          age: string;
          read: boolean;
          activityId: string;
        }>;
      }>('GET', '/messages/notifications', {
        institution,
        params: studentId ? { studentId } : undefined,
      }),
    markLearnerNotificationRead: (institution: InstitutionId, id: string, studentId?: string) =>
      request<{ updated: number }>(
        'POST',
        `/messages/notifications/${encodeURIComponent(id)}/read`,
        { institution, params: studentId ? { studentId } : undefined, body: {} },
      ),
    getMessageThread: (
      institution: InstitutionId,
      threadId: string,
      peerId: string,
      classId: string,
      studentId?: string,
    ) =>
      request<{
        records: Array<{
          id: string;
          senderId: string;
          recipientId: string;
          text: string;
          createdAt: string;
          read: boolean;
        }>;
      }>('GET', `/messages/threads/${encodeURIComponent(threadId)}`, {
        institution,
        params: { peerId, classId, ...(studentId ? { studentId } : {}) },
      }),
    sendMessage: (
      institution: InstitutionId,
      data: {
        peerId: string;
        classId: string;
        text: string;
        threadId?: string;
        studentId?: string;
      },
    ) =>
      request<{
        record: {
          id: string;
          threadId: string;
          senderId: string;
          recipientId: string;
          text: string;
          createdAt: string;
          read: boolean;
        };
      }>(
        'POST',
        data.threadId ? `/messages/threads/${encodeURIComponent(data.threadId)}` : '/messages',
        {
          institution,
          body: {
            peerId: data.peerId,
            classId: data.classId,
            text: data.text,
            ...(data.studentId ? { studentId: data.studentId } : {}),
          },
        },
      ),
    markMessageThreadRead: (
      institution: InstitutionId,
      threadId: string,
      peerId: string,
      classId: string,
      studentId?: string,
    ) =>
      request<{ updated: number }>(
        'POST',
        `/messages/threads/${encodeURIComponent(threadId)}/read`,
        { institution, body: { peerId, classId, ...(studentId ? { studentId } : {}) } },
      ),
    teacherPracticeMedia: (institution: InstitutionId, practiceId: string) =>
      request<{ records: Array<{ id: string; mime: string; createdAt: string; url: string }> }>(
        'GET',
        `/teacher-practice/${encodeURIComponent(practiceId)}/media`,
        { institution },
      ),
    beginTeacherPracticeFeedbackAudio: (
      institution: InstitutionId,
      practiceId: string,
      mime: string,
      size: number,
    ) =>
      request<{ uploadUrl: string; key: string; headers: Record<string, string> }>(
        'POST',
        `/teacher-practice/${encodeURIComponent(practiceId)}/feedback-audio/start`,
        { institution, body: { mime, size } },
      ),
    finishTeacherPracticeFeedbackAudio: (
      institution: InstitutionId,
      practiceId: string,
      key: string,
    ) =>
      request<{ audioId: string }>(
        'POST',
        `/teacher-practice/${encodeURIComponent(practiceId)}/feedback-audio/finish`,
        { institution, body: { key } },
      ),
    addTeacherPracticeComment: (
      institution: InstitutionId,
      practiceId: string,
      comment: string,
      audioId?: string,
    ) =>
      request<{ record: any }>(
        'POST',
        `/teacher-practice/${encodeURIComponent(practiceId)}/comments`,
        { institution, body: { comment, ...(audioId ? { audioId } : {}) } },
      ),
    listClassHomework: (institution: InstitutionId, classId: string) =>
      request<{
        records: Array<{
          id: string;
          classId: string;
          title: string;
          instructions: string;
          dueDate: string;
          createdAt?: string;
        }>;
      }>('GET', `/homework/${encodeURIComponent(classId)}`, { institution }),
    deleteClassHomework: (institution: InstitutionId, classId: string, homeworkId: string) =>
      request<{ deleted: boolean; archived: boolean }>(
        'DELETE',
        `/homework/${encodeURIComponent(classId)}/${encodeURIComponent(homeworkId)}`,
        { institution },
      ),
    republishClassHomework: (
      institution: InstitutionId,
      classId: string,
      homeworkId: string,
      title: string,
      instructions: string,
      dueDate: string,
      expectedVersion: number,
    ) =>
      request<{ record: any }>(
        'PUT',
        `/homework/${encodeURIComponent(classId)}/${encodeURIComponent(homeworkId)}`,
        { institution, body: { title, instructions, dueDate, expectedVersion } },
      ),
    publishClassHomework: (
      institution: InstitutionId,
      classId: string,
      title: string,
      instructions: string,
      dueDate: string,
    ) =>
      request<{ record: any }>('POST', `/homework/${encodeURIComponent(classId)}`, {
        institution,
        body: { title, instructions, dueDate },
      }),
    beginTeacherHomeworkMaterial: (
      institution: InstitutionId,
      classId: string,
      id: string,
      mime: string,
      size: number,
      fileName: string,
    ) =>
      request<{ key: string; uploadUrl: string; headers: Record<string, string> }>(
        'POST',
        `/homework/${encodeURIComponent(classId)}/materials/${encodeURIComponent(id)}/start`,
        { institution, body: { mime, size, fileName } },
      ),
    finishTeacherHomeworkMaterial: (
      institution: InstitutionId,
      classId: string,
      id: string,
      key: string,
      fileName: string,
    ) =>
      request<{ record: { id: string; mime: string; size: number; fileName?: string } }>(
        'POST',
        `/homework/${encodeURIComponent(classId)}/materials/${encodeURIComponent(id)}/finish`,
        { institution, body: { key, fileName } },
      ),
    setTeacherHomeworkMaterials: (
      institution: InstitutionId,
      classId: string,
      id: string,
      ids: string[],
      expectedVersion: number,
    ) =>
      request<{ saved: boolean }>(
        'POST',
        `/homework/${encodeURIComponent(classId)}/materials/${encodeURIComponent(id)}/selection`,
        { institution, body: { ids, expectedVersion } },
      ),
    teacherHomeworkMaterialLinks: (institution: InstitutionId, classId: string, id: string) =>
      request<{
        records: Array<{ id: string; mime: string; size: number; fileName?: string; url: string }>;
      }>(
        'GET',
        `/homework/${encodeURIComponent(classId)}/materials/${encodeURIComponent(id)}/links`,
        { institution },
      ),
    learnerHomeworkMaterialLinks: (institution: InstitutionId, studentId: string, id: string) =>
      request<{
        records: Array<{ id: string; mime: string; size: number; fileName?: string; url: string }>;
      }>(
        'GET',
        `/learner/${encodeURIComponent(studentId)}/homework/${encodeURIComponent(id)}/materials`,
        { institution },
      ),
    beginHomeworkEvidence: (
      institution: InstitutionId,
      studentId: string,
      homeworkId: string,
      mime: string,
      size: number,
    ) =>
      request<{ uploadUrl: string; key: string; headers: Record<string, string> }>(
        'POST',
        `/learner/${encodeURIComponent(studentId)}/submission/${encodeURIComponent(homeworkId)}/evidence/start`,
        { institution, body: { mime, size } },
      ),
    finishHomeworkEvidence: (
      institution: InstitutionId,
      studentId: string,
      homeworkId: string,
      key: string,
    ) =>
      request<{ attachmentId: string }>(
        'POST',
        `/learner/${encodeURIComponent(studentId)}/submission/${encodeURIComponent(homeworkId)}/evidence/finish`,
        { institution, body: { key } },
      ),
    homeworkEvidenceLinks: (institution: InstitutionId, studentId: string, homeworkId: string) =>
      request<{ records: Array<{ id: string; mime: string; url: string }> }>(
        'GET',
        `/learner/${encodeURIComponent(studentId)}/submission/${encodeURIComponent(homeworkId)}/evidence`,
        { institution },
      ),
    teacherHomeworkEvidenceLinks: (
      institution: InstitutionId,
      classId: string,
      homeworkId: string,
      studentId: string,
    ) =>
      request<{ records: Array<{ id: string; mime: string; url: string }> }>(
        'GET',
        `/homework/${encodeURIComponent(classId)}/evidence/${encodeURIComponent(homeworkId)}/${encodeURIComponent(studentId)}`,
        { institution },
      ),
    getHomeworkSubmission: (institution: InstitutionId, studentId: string, homeworkId: string) =>
      request<{
        record: {
          text: string;
          status: 'draft' | 'submitted';
          version: number;
          attachmentIds: string[];
          updatedAt?: string;
          submittedAt?: string | null;
          feedback?: string;
          feedbackAudioId?: string;
          feedbackAudioUrl?: string;
        };
        editable: boolean;
        dueDate: string;
      }>(
        'GET',
        `/learner/${encodeURIComponent(studentId)}/submission/${encodeURIComponent(homeworkId)}`,
        { institution },
      ),
    saveHomeworkSubmission: (
      institution: InstitutionId,
      studentId: string,
      homeworkId: string,
      data: {
        text: string;
        status: 'draft' | 'submitted';
        expectedVersion: number;
        attachmentIds: string[];
      },
    ) =>
      request<{
        record: {
          text: string;
          status: 'draft' | 'submitted';
          version: number;
          attachmentIds: string[];
        };
      }>(
        'PUT',
        `/learner/${encodeURIComponent(studentId)}/submission/${encodeURIComponent(homeworkId)}`,
        { institution, body: data },
      ),
    teacherHomeworkSubmissions: (institution: InstitutionId, classId: string, homeworkId: string) =>
      request<{
        records: Array<{
          studentId: string;
          homeworkId: string;
          text: string;
          status: string;
          version: number;
          attachmentIds: string[];
          updatedAt?: string;
          submittedAt?: string | null;
          feedback?: string;
          feedbackAudioUrl?: string;
          reviewedAt?: string | null;
        }>;
      }>(
        'GET',
        `/homework/${encodeURIComponent(classId)}/submissions/${encodeURIComponent(homeworkId)}`,
        { institution },
      ),
    teacherHomeworkDashboardSummary: (
      institution: InstitutionId,
      classIds: string[],
      month: string,
    ) =>
      request<{
        records: Array<{
          classId: string;
          homeworkId: string;
          assignedDate: string;
          submittedStudentIds: string[];
        }>;
      }>('GET', '/homework/dashboard-summary', {
        institution,
        params: { classIds: classIds.join(','), month },
      }),
    teacherHomeworkFeedback: (
      institution: InstitutionId,
      classId: string,
      homeworkId: string,
      studentId: string,
      feedback: string,
      expectedVersion: number,
      feedbackAudioId?: string,
    ) =>
      request<{ saved: boolean }>(
        'POST',
        `/homework/${encodeURIComponent(classId)}/feedback/${encodeURIComponent(homeworkId)}/${encodeURIComponent(studentId)}`,
        {
          institution,
          body: { feedback, expectedVersion, ...(feedbackAudioId ? { feedbackAudioId } : {}) },
        },
      ),
    beginTeacherHomeworkFeedbackAudio: (
      institution: InstitutionId,
      classId: string,
      homeworkId: string,
      studentId: string,
      mime: string,
      size: number,
    ) =>
      request<{ uploadUrl: string; key: string; headers: Record<string, string> }>(
        'POST',
        `/homework/${encodeURIComponent(classId)}/feedback-audio/${encodeURIComponent(homeworkId)}/${encodeURIComponent(studentId)}/start`,
        { institution, body: { mime, size } },
      ),
    finishTeacherHomeworkFeedbackAudio: (
      institution: InstitutionId,
      classId: string,
      homeworkId: string,
      studentId: string,
      key: string,
    ) =>
      request<{ audioId: string }>(
        'POST',
        `/homework/${encodeURIComponent(classId)}/feedback-audio/${encodeURIComponent(homeworkId)}/${encodeURIComponent(studentId)}/finish`,
        { institution, body: { key } },
      ),
    learnerHomework: (institution: InstitutionId, studentId: string) =>
      request<{
        records: Array<{
          id: string;
          classId: string;
          title: string;
          instructions: string;
          dueDate: string;
          createdAt?: string;
          completed: boolean;
          submissionStatus?: 'submitted' | 'draft' | null;
          closed?: boolean;
        }>;
      }>('GET', `/learner/${encodeURIComponent(studentId)}/homework`, { institution }),
    completeLearnerHomework: (institution: InstitutionId, studentId: string, homeworkId: string) =>
      request<{ completed: boolean }>(
        'POST',
        `/learner/${encodeURIComponent(studentId)}/homework`,
        { institution, body: { homeworkId, completed: true } },
      ),
    srutiGuardianCandidates: () =>
      request<{ records: Array<{ studentId: string; subject: string }> }>(
        'GET',
        '/family-access/sruti-candidates',
        { institution: 'sruti' },
      ),
    requestSrutiGuardian: (studentId: string, subject: string) =>
      request<{ submitted: boolean; status: string }>('POST', '/family-access/sruti-request', {
        institution: 'sruti',
        body: { studentId, subject },
      }),
    learnerAcademyDirectory: (institution: InstitutionId, studentId: string) =>
      request<{
        institution: InstitutionId;
        administrators: Array<{ name: string; publicId?: string; photoUrl?: string }>;
        teachers: Array<{ name: string; subjects: string[]; publicId?: string; photoUrl?: string }>;
        venues: Array<{ name: string; address: string; location: string }>;
      }>('GET', `/learner/${encodeURIComponent(studentId)}/academy-directory`, { institution }),
    learnerExtras: (institution: InstitutionId, studentId: string) =>
      request<{
        student: { id: string; name: string; rollNumber: string };
        profile: { preferredName: string; phone: string; about: string; version: number };
        teachers: string[];
        venues: string[];
        classes: Array<{ classId: string; name: string; teacher: string; venue: string }>;
      }>('GET', `/learner/${encodeURIComponent(studentId)}/extras`, { institution }),
    listLearnerClassNotes: (institution: InstitutionId, studentId: string) =>
      request<{
        records: Array<{
          id: string;
          classId: string;
          className: string;
          date: string;
          note: string;
        }>;
      }>('GET', `/learner/${encodeURIComponent(studentId)}/class-notes`, { institution }),
    saveLearnerProfile: (
      institution: InstitutionId,
      studentId: string,
      data: { preferredName: string; phone: string; about: string; expectedVersion: number },
    ) =>
      request<{ updated: boolean; version: number }>(
        'PATCH',
        `/learner/${encodeURIComponent(studentId)}/profile`,
        { institution, body: data },
      ),
    beginLearnerMedia: (
      institution: InstitutionId,
      studentId: string,
      data: {
        mime: string;
        size: number;
        purpose: 'profile' | 'homework' | 'practice';
        practiceId?: string;
      },
    ) =>
      request<{ uploadUrl: string; key: string; expiresIn: number; maxBytes: number }>(
        'POST',
        `/learner/${encodeURIComponent(studentId)}/media/start`,
        { institution, body: data },
      ),
    finishLearnerMedia: (
      institution: InstitutionId,
      studentId: string,
      key: string,
      purpose: string,
    ) =>
      request<{ uploaded: boolean; id: string }>(
        'POST',
        `/learner/${encodeURIComponent(studentId)}/media/finish`,
        { institution, body: { key, purpose } },
      ),
    listLearnerMedia: (institution: InstitutionId, studentId: string) =>
      request<{
        records: Array<{
          id: string;
          purpose: string;
          mime: string;
          url: string;
          createdAt: string;
          practiceId?: string;
        }>;
      }>('GET', `/learner/${encodeURIComponent(studentId)}/media`, { institution }),
    learnerDashboard: (institution: InstitutionId, studentId: string) =>
      request<{
        student: { id: string; name: string; rollNumber: string };
        classes: Array<{ classId: string; className: string; startDate: string; endDate: string }>;
        nextSessions: Array<{
          sessionId: string;
          classId: string;
          className: string;
          date: string;
          startTime: string;
          timezone?: 'Europe/London' | 'Asia/Kolkata';
          intention: string;
          additionalSession?: boolean;
          status?: string;
        }>;
        calendarSessions: Array<{
          sessionId: string;
          classId: string;
          className: string;
          date: string;
          startTime: string;
          timezone?: 'Europe/London' | 'Asia/Kolkata';
          intention: string;
          additionalSession?: boolean;
          status?: string;
        }>;
        practice: Array<{
          id: string;
          classId: string;
          date: string;
          createdAt?: string;
          updatedAt?: string;
          minutes: number;
          topic: string;
          comments: string;
          version: number;
          teacherReviewed?: boolean;
          teacherComments: Array<{
            id: string;
            comment: string;
            createdAt: string;
            audioUrl?: string;
          }>;
        }>;
        attendance: {
          marks: Array<{
            sessionId: string;
            status: string;
            date: string;
            className: string;
            classId: string;
          }>;
          byClass: Array<{
            classId: string;
            className: string;
            recorded: number;
            attended: number;
            counted: number;
            percent: number | null;
          }>;
          attended: number;
          counted: number;
          percent: number | null;
        };
      }>('GET', `/learner/${encodeURIComponent(studentId)}/dashboard`, { institution }),
    saveLearnerRsvp: (
      institution: InstitutionId,
      studentId: string,
      sessionId: string,
      intention: 'attending' | 'not_attending' | 'unknown',
    ) =>
      request<{ record: any }>('PUT', `/learner/${encodeURIComponent(studentId)}/rsvp`, {
        institution,
        body: { sessionId, intention },
      }),
    saveLearnerPractice: (
      institution: InstitutionId,
      studentId: string,
      data: { classId: string; date: string; minutes: number; topic: string; comments: string },
      edit?: { id: string; version: number },
    ) =>
      request<{ record: any }>(
        edit ? 'PATCH' : 'POST',
        `/learner/${encodeURIComponent(studentId)}/practice${edit ? `/${encodeURIComponent(edit.id)}` : ''}`,
        { institution, body: { ...data, ...(edit ? { expectedVersion: edit.version } : {}) } },
      ),
    deleteLearnerPractice: (
      institution: InstitutionId,
      studentId: string,
      edit: { id: string; version: number },
    ) =>
      request<{ deleted: boolean; cleanupPending?: boolean }>(
        'DELETE',
        `/learner/${encodeURIComponent(studentId)}/practice/${encodeURIComponent(edit.id)}`,
        { institution, body: { expectedVersion: edit.version } },
      ),
    deleteLearnerPracticeMedia: (
      institution: InstitutionId,
      studentId: string,
      practiceId: string,
      mediaId: string,
      expectedVersion: number,
    ) =>
      request<{ deleted: boolean; cleanupPending?: boolean; version: number }>(
        'DELETE',
        `/learner/${encodeURIComponent(studentId)}/practice/${encodeURIComponent(practiceId)}/media/${encodeURIComponent(mediaId)}`,
        { institution, body: { expectedVersion } },
      ),
    myLinkedStudents: (institution: InstitutionId) =>
      request<{
        records: Array<{
          id: string;
          name: string;
          rollNumber: string;
          kind: string;
          relationship?: 'self' | 'parent' | 'child' | 'unknown';
        }>;
      }>('GET', '/family-access/mine', { institution }),
    requestStudentLinkByRoll: (
      institution: InstitutionId,
      rollNumber: string,
      kind: 'student' | 'guardian',
    ) =>
      request<{ submitted: boolean; status: string }>('POST', '/family-access/request', {
        institution,
        body: { rollNumber, kind },
      }),
    requestStudentLink: (
      institution: InstitutionId,
      studentId: string,
      kind: 'student' | 'guardian',
    ) =>
      request<{ submitted: boolean; status: string }>('POST', '/family-access/request', {
        institution,
        body: { studentId, kind },
      }),
    requestGuardianLinkForAccount: (
      institution: InstitutionId,
      studentId: string,
      beneficiarySubject: string,
    ) =>
      request<{ submitted: boolean; status: string }>('POST', '/family-access/request', {
        institution,
        body: { studentId, kind: 'guardian', beneficiarySubject },
      }),
    listGuardianCandidates: (institution: InstitutionId, studentId: string) =>
      request<{
        records: Array<{
          studentId: string;
          parentName: string;
          subject: string;
          name: string;
          email: string;
        }>;
      }>('GET', '/family-access/guardian-candidates', {
        institution,
        params: { studentId },
      }),
    listAccessRequests: (institution: InstitutionId) =>
      request<{
        records: Array<{
          studentId: string;
          subject: string;
          kind: string;
          status: string;
          version: number;
          familyReviewRequired?: boolean;
        }>;
        identities: Record<string, { name: string; email: string; verified: true }>;
      }>('GET', '/family-access/requests', { institution }),
    decideStudentLink: (
      institution: InstitutionId,
      subject: string,
      studentId: string,
      decision: 'approved' | 'rejected' | 'revoked',
      expectedVersion: number,
      relationshipVerified = false,
      evidenceReference?: string,
      verificationSource?: 'approved-raaga-link',
    ) =>
      request<{ updated?: boolean; status?: string }>('POST', '/family-access/decide', {
        institution,
        body: {
          subject,
          studentId,
          decision,
          expectedVersion,
          relationshipVerified,
          ...(evidenceReference ? { evidenceReference } : {}),
          ...(verificationSource ? { verificationSource } : {}),
        },
      }),
    myTeacherIdentity: (institution: InstitutionId) =>
      request<{ linked: boolean; teacherId: string | null }>('GET', '/teachers/me', {
        institution,
      }),
    myTeacherClasses: (institution: InstitutionId) =>
      request<{ records: ScheduleRecord[]; more: boolean }>('GET', '/teachers/me/classes', {
        institution,
      }),
    listTeachers: (institution: InstitutionId) =>
      request<{ records: TeacherRecord[]; more: boolean }>('GET', '/teachers', { institution }),
    createTeacher: (institution: InstitutionId, data: ResourcePayload) =>
      request<{ record: TeacherRecord }>('POST', '/teachers', { institution, body: data }),
    updateTeacher: (
      institution: InstitutionId,
      id: string,
      data: ResourcePayload,
      expectedVersion: number,
    ) =>
      request<{ record: TeacherRecord }>('PATCH', `/teachers/${encodeURIComponent(id)}`, {
        institution,
        body: { ...data, expectedVersion },
      }),
    linkTeacherAccount: (
      institution: InstitutionId,
      id: string,
      body: {
        cognitoSub: string;
        expectedVersion: number;
        confirmTeacherName: string;
        identityVerified: boolean;
      },
    ) =>
      request<{
        record: {
          id: string;
          cognitoSub: string;
          username: string;
          email: string;
          version: number;
          linked: boolean;
        };
      }>('POST', `/teachers/${encodeURIComponent(id)}/account-link`, { institution, body }),
    updateTeacherLifecycle: (
      institution: InstitutionId,
      id: string,
      active: boolean,
      expectedVersion: number,
    ) =>
      request<{ record: TeacherRecord }>('PATCH', `/teachers/${encodeURIComponent(id)}/lifecycle`, {
        institution,
        body: { active, expectedVersion },
      }),
    listTeacherLinks: (institution: InstitutionId) =>
      request<TeacherLinkList>('GET', '/schedule/teacher-links', { params: { institution } }),
    linkTeacherIdentity: (
      institution: InstitutionId,
      classId: string,
      body: { teacherId: string; expectedVersion: number; effectiveFrom?: string },
    ) =>
      request<{ classId: string; teacherId: string; linked: boolean; masterVersion: number }>(
        'PATCH',
        `/schedule/teacher-links/${encodeURIComponent(classId)}`,
        { params: { institution }, body },
      ),
    previewDeleteMasterClass: (institution: InstitutionId, id: string, expectedVersion: number) =>
      request<{
        classId: string;
        name: string;
        masterVersion: number;
        sessionCount: number;
        ruleCount: number;
        dates: string[];
        signature: string;
      }>('POST', `/schedule/master/${encodeURIComponent(id)}/delete-preview`, {
        params: { institution },
        body: { expectedVersion },
      }),
    deleteMasterClass: (
      institution: InstitutionId,
      id: string,
      expectedVersion: number,
      signature: string,
    ) =>
      request<{ deleted: boolean; sessionCount: number; ruleCount: number }>(
        'DELETE',
        `/schedule/master/${encodeURIComponent(id)}`,
        { params: { institution }, body: { expectedVersion, signature, confirm: true } },
      ),

    setMasterLifecycle: (
      institution: InstitutionId,
      id: string,
      lifecycleStatus: 'active' | 'paused' | 'archived',
      expectedVersion: number,
    ) =>
      request<{ record: ScheduleRecord }>(
        'PATCH',
        `/schedule/master/${encodeURIComponent(id)}/lifecycle`,
        { params: { institution }, body: { lifecycleStatus, expectedVersion } },
      ),
    listSchedule: (institution: ScheduleInstitution) =>
      request<{ records: ScheduleRecord[]; more: boolean; source: string }>('GET', '/schedule', {
        params: { institution },
      }),
    previewDeleteSeries: (
      institution: InstitutionId,
      id: string,
      effectiveFrom: string,
      effectiveUntil: string,
      expectedVersion: number,
    ) =>
      request<{
        count: number;
        from: string;
        until: string;
        dates: Array<{ date: string; name: string; id: string }>;
        signature: string;
      }>('POST', `/schedule/series/${encodeURIComponent(id)}/delete-preview`, {
        params: { institution },
        body: { effectiveFrom, effectiveUntil, expectedVersion },
      }),
    deleteSeriesSessions: (
      institution: InstitutionId,
      id: string,
      effectiveFrom: string,
      effectiveUntil: string,
      expectedVersion: number,
      signature: string,
    ) =>
      request<{ deleted: boolean; count: number }>(
        'DELETE',
        `/schedule/series/${encodeURIComponent(id)}`,
        {
          params: { institution },
          body: { effectiveFrom, effectiveUntil, expectedVersion, signature, confirm: true },
        },
      ),
    deleteScheduleSession: (institution: InstitutionId, id: string, expectedVersion: number) =>
      request<{ deleted: boolean; id: string }>('DELETE', `/schedule/${encodeURIComponent(id)}`, {
        params: { institution },
        body: { expectedVersion },
      }),
    updateSchedule: (
      institution: ScheduleInstitution,
      id: string,
      changes: ResourcePayload,
      expectedVersion: number,
    ) =>
      request<{ record: ScheduleRecord }>('PATCH', `/schedule/${encodeURIComponent(id)}`, {
        params: { institution },
        body: { ...changes, expectedVersion },
      }),
    respondToTeacherSession: (institution: InstitutionId, id: string, expectedVersion: number) =>
      request<{ record: ScheduleRecord }>(
        'PATCH',
        `/schedule/${encodeURIComponent(id)}/teacher-response`,
        { institution, body: { response: 'attending', expectedVersion } },
      ),
    updateScheduleSeries: (
      institution: ScheduleInstitution,
      classId: string,
      changes: ResourcePayload,
      effectiveFrom: string,
      expectedVersion: number,
      effectiveUntil?: string,
    ) =>
      request<{ classId: string; effectiveFrom: string; masterVersion: number }>(
        'PATCH',
        `/schedule/series/${encodeURIComponent(classId)}`,
        {
          params: { institution },
          body: {
            changes,
            effectiveFrom,
            expectedVersion,
            ...(effectiveUntil ? { effectiveUntil } : {}),
          },
        },
      ),
    previewScheduleSeries: (
      institution: ScheduleInstitution,
      classId: string,
      changes: ResourcePayload,
      effectiveFrom: string,
      expectedVersion: number,
      effectiveUntil?: string,
    ) =>
      request<{
        totalSessions: number;
        changedCount: number;
        changedSessionIds: string[];
        protectedCount: number;
        protectedSessionIds: string[];
        overlappingRules: Array<{
          effectiveFrom: string;
          effectiveUntil: string | null;
          changes: ResourcePayload;
        }>;
      }>('POST', `/schedule/series/${encodeURIComponent(classId)}/preview`, {
        params: { institution },
        body: {
          changes,
          effectiveFrom,
          expectedVersion,
          ...(effectiveUntil ? { effectiveUntil } : {}),
        },
      }),
    previewRecurringClass: (institution: InstitutionId, data: ResourcePayload) =>
      request<{
        count: number;
        dates: string[];
        first: string;
        last: string;
        duplicateNames: Array<{ id: string; name: string }>;
      }>('POST', '/recurring-classes/preview', { institution, body: data }),
    createRecurringClass: (institution: InstitutionId, data: ResourcePayload) =>
      request<{ record: ScheduleRecord; sessionCount: number }>('POST', '/recurring-classes', {
        institution,
        body: data,
      }),
    createSharedEvent: (data: ResourcePayload) =>
      request<{ record: ScheduleRecord }>('POST', '/events/shared', { body: data }),
    updateSharedEvent: (id: string, data: ResourcePayload, expectedVersion: number) =>
      request<{ record: ScheduleRecord }>('PATCH', `/events/shared/${encodeURIComponent(id)}`, {
        body: { ...data, expectedVersion },
      }),
    cancelSharedEvent: (id: string, expectedVersion: number) =>
      request<{ record: ScheduleRecord }>('DELETE', `/events/shared/${encodeURIComponent(id)}`, {
        body: { expectedVersion },
      }),
    listManagedEvents: (institution: InstitutionId) =>
      request<{ records: ScheduleRecord[] }>('GET', '/events', { institution }),
    createManagedEvent: (institution: InstitutionId, data: ResourcePayload) =>
      request<{ record: ScheduleRecord }>('POST', '/events', { institution, body: data }),
    createAdditionalSessions: (
      institution: InstitutionId,
      data: { classId: string; sessions: { date: string; startTime: string; endTime: string }[] },
    ) => request<{ count: number }>('POST', '/additional-sessions', { institution, body: data }),
    updateManagedEvent: (
      institution: InstitutionId,
      id: string,
      data: ResourcePayload,
      expectedVersion: number,
    ) =>
      request<{ record: ScheduleRecord }>('PATCH', `/events/${encodeURIComponent(id)}`, {
        institution,
        body: { ...data, expectedVersion },
      }),
    cancelManagedEvent: (institution: InstitutionId, id: string, expectedVersion: number) =>
      request<{ record: ScheduleRecord }>('DELETE', `/events/${encodeURIComponent(id)}`, {
        institution,
        body: { expectedVersion },
      }),
    createSchedule: (institution: ScheduleInstitution, data: ResourcePayload) =>
      request<{ record: ScheduleRecord }>('POST', '/schedule', {
        params: { institution },
        body: data,
      }),
    listMiddlesbroughCalendar: () =>
      request<{ events: import('../middlesbroughCalendar').CalendarEntry[]; source: string }>(
        'GET',
        '/calendar/middlesbrough',
      ),
    previewMiddlesbroughSync: () =>
      request<import('../middlesbroughCalendar').CalendarSyncPreview>(
        'POST',
        '/calendar/middlesbrough/sync',
        { body: { mode: 'preview' } },
      ),
    applyMiddlesbroughSync: (expectedFingerprint: string) =>
      request<{ mode: string; written: number; counts: Record<string, number> }>(
        'POST',
        '/calendar/middlesbrough/sync',
        { body: { mode: 'apply', confirm: true, expectedFingerprint } },
      ),
    revokeWebsiteRegistration: (id: string, confirmation: string) =>
      request<{ registrationId: string; status: string; operationId?: string; warning?: string }>(
        'POST',
        `/website-registrations/${encodeURIComponent(id)}/revoke`,
        { body: { confirmation } },
      ),
    previewWebsiteRevocation: (id: string) =>
      request<{
        registrationId: string;
        canRevoke: boolean;
        familyId: string | null;
        students: Array<{
          id: string;
          name: string | null;
          rollNumber: string | null;
          owned: boolean;
        }>;
        blockers: string[];
        examinedRecords: number;
      }>('GET', `/website-registrations/${encodeURIComponent(id)}/revoke-preview`),
    importWebsiteRegistration: (
      id: string,
      body: {
        preview?: boolean;
        confirmReference?: string;
        linkFamilyId?: string;
        identityCorrection?: { personId: string; originalName: string; correctedName: string };
      } = {},
    ) =>
      request<{
        imported?: boolean;
        alreadyImported?: boolean;
        registrationId: string;
        familyId?: string;
        familyNumber?: string;
        studentIds?: Record<string, string>;
        studentRollNumbers?: Record<string, string>;
        websiteSynced?: boolean;
        warning?: string;
        requiresFamilyConfirmation?: boolean;
        candidate?: {
          familyId: string;
          familyNumber: string;
          parentName: string;
          phone: string;
        } | null;
        studentNames?: string[];
      }>('POST', `/website-registrations/${encodeURIComponent(id)}/import`, { body }),
    reviewWebsiteRegistration: (id: string, reviewStatus: 'approved' | 'discarded') =>
      request<unknown>('PATCH', `/website-registrations/${encodeURIComponent(id)}`, {
        body: { reviewStatus },
      }),
    listWebsiteRegistrations: (filters: Record<string, string> = {}) =>
      request<unknown>('GET', '/website-registrations', { params: filters }),
    listSrutiWebsiteRegistrations: (filters: Record<string, string> = {}) =>
      request<unknown>('GET', '/website-registrations', {
        institution: 'sruti',
        params: { limit: '100', ...filters },
      }),
    getSrutiWebsiteRegistration: (id: string) =>
      request<unknown>('GET', `/website-registrations/${encodeURIComponent(id)}`, {
        institution: 'sruti',
      }),
    reviewSrutiWebsiteRegistration: (
      id: string,
      reviewStatus: 'approved' | 'discarded',
      expectedVersion: number,
    ) =>
      request<{
        registrationId: string;
        reviewStatus: string;
        version: number;
        guardianAccessGranted: boolean;
      }>('PATCH', `/website-registrations/${encodeURIComponent(id)}`, {
        institution: 'sruti',
        body: { reviewStatus, expectedVersion },
      }),
    // Existing-family linking uses a separately verified identity mapping.
    previewSrutiWebsiteImport: (
      id: string,
      body: {
        mode: 'existing';
        confirmReference: string;
        guardianPersonId: string;
        students: Array<{ sourcePersonId: string; personId: string }>;
        evidenceReference: string;
      },
    ) =>
      request<{
        preview?: boolean;
        alreadyImported?: boolean;
        registrationId: string;
        studentCount?: number;
        readyForExecute?: boolean;
        existingFamilyId?: string;
        studentMappings?: Array<{ sourcePersonId: string; personId: string; rollNumber: string }>;
        guardianLinksToCreate?: string;
        noNewPeople?: boolean;
        noNewCognitoUsers?: boolean;
      }>('POST', `/website-registrations/${encodeURIComponent(id)}/import-preview`, {
        institution: 'sruti',
        body,
      }),
    executeSrutiWebsiteImport: (
      id: string,
      body: {
        mode: 'existing';
        confirmReference: string;
        guardianPersonId: string;
        students: Array<{ sourcePersonId: string; personId: string }>;
        evidenceReference: string;
      },
    ) =>
      request<{
        imported?: boolean;
        alreadyImported?: boolean;
        registrationId: string;
        familyId?: string;
        studentIds?: string[];
        studentRollNumbers?: Record<string, string>;
        verifiedGuardianLinks?: number;
      }>('POST', `/website-registrations/${encodeURIComponent(id)}/import-execute`, {
        institution: 'sruti',
        body,
      }),
    previewSrutiNewFamilyImport: (id: string) =>
      request<{
        preview?: boolean;
        alreadyImported?: boolean;
        registrationId: string;
        familyNumber?: string;
        studentCount?: number;
        readyForExecute?: boolean;
        verifiedGuardianLinks?: number;
        guardianRelationshipsVerified?: boolean;
        importWritesEnabled?: boolean;
      }>('POST', `/website-registrations/${encodeURIComponent(id)}/import-preview`, {
        institution: 'sruti',
        body: { mode: 'new-family' },
      }),
    executeSrutiNewFamilyImport: (id: string, confirmReference: string) =>
      request<{
        imported?: boolean;
        alreadyImported?: boolean;
        registrationId: string;
        familyId?: string;
        familyNumber?: string;
        studentIds?: string[];
        studentRollNumbers?: Record<string, string>;
        verifiedGuardianLinks?: number;
        provisioningPending?: boolean;
      }>('POST', `/website-registrations/${encodeURIComponent(id)}/import-execute`, {
        institution: 'sruti',
        body: { mode: 'new-family', confirmReference },
      }),
    getSrutiParentAccessStatus: (id: string) =>
      request<{
        registrationId: string;
        imported: boolean;
        status: string;
        updatedAt: string | null;
        email?: string;
      }>('GET', `/website-registrations/${encodeURIComponent(id)}/access-status`, {
        institution: 'sruti',
      }),
    requestSrutiParentInvitation: (id: string) =>
      request<{
        status: string;
        invitationSent?: boolean;
        guardianAccessGranted?: boolean;
        message: string;
      }>('POST', `/website-registrations/${encodeURIComponent(id)}/provision-parent`, {
        institution: 'sruti',
        body: { confirmReference: id },
      }),
    resendSrutiParentInvitation: (id: string) =>
      request<{
        status: string;
        requestedAt: string;
        guardianAccessGranted?: boolean;
        message: string;
      }>('POST', `/website-registrations/${encodeURIComponent(id)}/resend-parent-invitation`, {
        institution: 'sruti',
        body: { confirmReference: id },
      }),
    getParentAccessStatus: (id: string) =>
      request<{
        registrationId: string;
        imported: boolean;
        status: string;
        updatedAt: string | null;
      }>('GET', `/website-registrations/${encodeURIComponent(id)}/access-status`),
    queueImportedParentLinks: (id: string) =>
      request<{ queued: number; alreadyExists: number; status: string; message: string }>(
        'POST',
        `/website-registrations/${encodeURIComponent(id)}/queue-parent-links`,
        { body: {} },
      ),
    resendParentInvitation: (id: string) =>
      request<{ status: string; message: string; requestedAt: string }>(
        'POST',
        `/website-registrations/${encodeURIComponent(id)}/resend-parent-invitation`,
        { body: { confirmReference: id } },
      ),
    retryParentProvisioning: (id: string) =>
      request<{
        status: string;
        disabled?: boolean;
        alreadyProcessed?: boolean;
        reason?: string;
        message?: string;
      }>('POST', `/website-registrations/${encodeURIComponent(id)}/provision-parent`, {
        body: { confirmReference: id, sendInvitation: true },
      }),
    linkExistingParentAccount: (id: string) =>
      request<{ status: string; linked?: boolean; invitationSent?: boolean; message?: string }>(
        'POST',
        `/website-registrations/${encodeURIComponent(id)}/provision-parent`,
        { body: { confirmReference: id, linkVerifiedAccount: true } },
      ),
    getWebsiteRegistration: (id: string) =>
      request<unknown>('GET', `/website-registrations/${encodeURIComponent(id)}`),
    websiteRegistrationPhoto: (registrationId: string, personId: string) =>
      request<{ url?: string; photoUrl?: string; presignedUrl?: string }>(
        'GET',
        `/website-registrations/${encodeURIComponent(registrationId)}/photos/${encodeURIComponent(personId)}`,
      ),
    currentStaff: () => request<StaffResponse>('GET', '/me'),
    health: () =>
      request<{ status: string; database: string; environment: string }>('GET', '/health'),
    list: (resource: ResourceName, institution: InstitutionId, params?: Record<string, string>) =>
      request<ListResponse>('GET', `/${encodeURIComponent(resource)}`, { institution, params }),
    getFamilyContact: (institution: InstitutionId, familyId: string) =>
      request<{
        familyId: string;
        parentName: string;
        email: string;
        phone: string;
        location: string;
        address: Record<string, unknown>;
      }>('GET', `/families/${encodeURIComponent(familyId)}/contact`, { institution }),
    getStudentDetails: (institution: InstitutionId, studentId: string) =>
      request<{
        email: string;
        address: Record<string, unknown>;
        sourceWebsiteRegistrationId: string;
        studentProfile: Record<string, any>;
        familyContact: {
          email: string;
          phone: string;
          location: string;
          address: Record<string, unknown>;
          emergencyContact: Record<string, unknown>;
          registrationNotes: string;
        };
      }>('GET', `/students/${encodeURIComponent(studentId)}/details`, { institution }),
    searchIdentity: (q: string) =>
      request<SearchResponse>('GET', '/identities/search', { params: { q } }),
    create: (resource: ResourceName, institution: InstitutionId, data: ResourcePayload) =>
      request<{ record: ApiRecord }>('POST', `/${encodeURIComponent(resource)}`, {
        institution,
        body: data,
      }),
    update: (
      resource: ResourceName,
      id: string,
      institution: InstitutionId,
      changes: ResourcePayload,
      expectedVersion: number,
    ) =>
      request<{ record: ApiRecord }>(
        'PATCH',
        `/${encodeURIComponent(resource)}/${encodeURIComponent(id)}`,
        { institution, body: { ...changes, expectedVersion } },
      ),
    deleteVenue: (institution: InstitutionId, id: string, expectedVersion: number) =>
      request<{ deleted: boolean; id: string }>('DELETE', `/venues/${encodeURIComponent(id)}`, {
        institution,
        body: { confirm: 'DELETE', expectedVersion },
      }),
    correctPractice: (
      institution: InstitutionId,
      studentId: string,
      date: string,
      changes: ResourcePayload,
      expectedVersion: number,
    ) =>
      request<{ record: ApiRecord }>(
        'PATCH',
        `/practice/${encodeURIComponent(studentId)}/${encodeURIComponent(date)}`,
        { institution, body: { ...changes, expectedVersion } },
      ),
    voidPractice: (
      institution: InstitutionId,
      studentId: string,
      date: string,
      reason: string,
      expectedVersion: number,
    ) =>
      request<{ record: ApiRecord }>(
        'PATCH',
        `/practice/${encodeURIComponent(studentId)}/${encodeURIComponent(date)}`,
        { institution, body: { action: 'void', reason, expectedVersion } },
      ),
  };
}
export type SadhanaApiClient = ReturnType<typeof createSadhanaApi>;
