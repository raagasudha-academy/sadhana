import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import {
  CognitoIdentityProviderClient,
  AdminListGroupsForUserCommand,
  ListUsersCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { m9FinalLearner } from './finalLearner.ts';
import { m10FinalFamilyAccessReader } from './finalFamilyAccessData.ts';
import { m10FinalLearnerProfiles } from './finalLearnerProfilesData.ts';
import { m9Homework } from './legacyHomework.ts';
import { listLearningResources } from './learningResources.ts';
import { finalLinkedStudents } from './finalFamilyAccess.mjs';
import { apiRouteParts } from './apiRoute.ts';
import { entityTable } from './entityTables.mjs';
import { swaraMitraOutbox } from './swaramitraOutbox.ts';
import { json, type SadhanaHttpEvent } from './routes/http.ts';

export type SwaraMitraStaffRead =
  | { action: 'pendingWebsiteRegistrations' }
  | {
      action:
        | 'classes'
        | 'students'
        | 'enrolments'
        | 'attendance'
        | 'rsvp'
        | 'fees'
        | 'rsvps'
        | 'schedule'
        | 'events'
        | 'families'
        | 'teachers';
    }
  | { action: 'homework'; classId?: string }
  | { action: 'homeworkSubmissions'; classId?: string; homeworkId?: string };

type SwaraMitraStaffReader = (
  institution: 'raaga' | 'sruti',
  subject: string,
  cognitoGroups: string[],
  request: SwaraMitraStaffRead,
) => Promise<{ status: number; body: unknown }>;

const ssm = new SSMClient({});
const cognito = new CognitoIdentityProviderClient({});
const outboxDb = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }),
  { marshallOptions: { removeUndefinedValues: true } },
);
let secretPromise: Promise<string> | undefined;

function header(event: SadhanaHttpEvent, name: string): string {
  const key = Object.keys(event.headers ?? {}).find(
    (candidate) => candidate.toLowerCase() === name,
  );
  return key ? event.headers?.[key] || '' : '';
}

function rawBody(event: SadhanaHttpEvent): string {
  if (!event.body) return '';
  return event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
}

async function hmacSecret(): Promise<string> {
  if (!secretPromise) {
    secretPromise = (async () => {
      const name = process.env.SWARAMITRA_SERVICE_CREDENTIAL_PARAMETER;
      if (!name) throw new Error('SwaraMitra service credential parameter is not configured.');
      const result = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
      const value = result.Parameter?.Value?.trim();
      if (!value) throw new Error('SwaraMitra service credential is empty.');
      return value;
    })().catch((error: unknown) => {
      secretPromise = undefined;
      throw error;
    });
  }
  return secretPromise;
}

function unauthorized() {
  return json(401, { error: 'Authenticated SwaraMitra service request required.' });
}

function normalizedPhone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const digits = value.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
}

async function verifiedSwaraMitraRequest(event: SadhanaHttpEvent): Promise<unknown | undefined> {
  const raw = rawBody(event);
  if (Buffer.byteLength(raw, 'utf8') > 4_000) return json(413, { error: 'Request too large.' });
  const timestamp = header(event, 'x-swaramitra-timestamp');
  const nonce = header(event, 'x-swaramitra-nonce');
  const signature = header(event, 'x-swaramitra-signature');
  const timestampMs = Number(timestamp);
  if (
    !/^\d{13}$/.test(timestamp) ||
    !Number.isFinite(timestampMs) ||
    Math.abs(Date.now() - timestampMs) > 60_000 ||
    !/^[0-9a-f-]{36}$/i.test(nonce) ||
    !/^[0-9a-f]{64}$/i.test(signature)
  )
    return unauthorized();
  const expected = Buffer.from(
    createHmac('sha256', await hmacSecret())
      .update(`${timestamp}.${nonce}.${raw}`)
      .digest('hex'),
  );
  const supplied = Buffer.from(signature);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied))
    return unauthorized();
  if (!(await swaraMitraOutbox().consumeNonce(nonce))) return unauthorized();
  try {
    return JSON.parse(raw);
  } catch {
    return json(400, { error: 'Invalid JSON body.' });
  }
}

function cleanDashboard(dashboard: Record<string, any>, classDetails: Record<string, any>) {
  return {
    student: dashboard.student ? { name: dashboard.student.name } : undefined,
    classes: Array.isArray(dashboard.classes)
      ? dashboard.classes.map((entry: any) => ({ className: entry.className }))
      : [],
    classDetails: Array.isArray(classDetails.classes)
      ? classDetails.classes.map((entry: any) => ({
          classId: entry.classId,
          name: entry.name,
          teacher: entry.teacher,
          venue: entry.venue,
        }))
      : [],
    nextSessions: Array.isArray(dashboard.nextSessions)
      ? dashboard.nextSessions.slice(0, 20).map((entry: any) => ({
          className: entry.className,
          date: entry.date,
          startTime: entry.startTime,
          endTime: entry.endTime,
          status: entry.status,
          intention: entry.intention,
        }))
      : [],
    practice: Array.isArray(dashboard.practice)
      ? dashboard.practice.slice(-20).map((entry: any) => ({
          date: entry.date,
          minutes: entry.minutes,
          topic: entry.topic,
          comments: entry.comments,
          teacherComments: Array.isArray(entry.teacherComments)
            ? entry.teacherComments.slice(0, 10).map((comment: any) => ({
                comment: comment.comment,
                text: comment.text,
                createdAt: comment.createdAt,
              }))
            : [],
        }))
      : [],
    attendance: dashboard.attendance
      ? {
          attended: dashboard.attendance.attended,
          counted: dashboard.attendance.counted,
          percent: dashboard.attendance.percent,
        }
      : undefined,
  };
}

function cleanHomework(records: Array<Record<string, any>>, dashboard: Record<string, any>) {
  const classNames = new Map<string, string>();
  for (const cls of Array.isArray(dashboard.classes) ? dashboard.classes : []) {
    if (typeof cls.classId === 'string' && typeof cls.className === 'string')
      classNames.set(cls.classId, cls.className);
  }
  return records.slice(0, 20).map((record) => ({
    className: typeof record.classId === 'string' ? classNames.get(record.classId) : undefined,
    title: typeof record.title === 'string' ? record.title.slice(0, 120) : '',
    instructions:
      typeof record.instructions === 'string' ? record.instructions.slice(0, 1_500) : '',
    dueDate: record.dueDate,
    completed: record.completed === true,
    submissionStatus: record.submissionStatus,
    closed: record.closed === true,
  }));
}

function cleanLearningResources(records: Array<Record<string, any>>) {
  return records.slice(0, 30).map((record) => ({
    title: typeof record.title === 'string' ? record.title.slice(0, 120) : '',
    description: typeof record.description === 'string' ? record.description.slice(0, 1_000) : '',
    category: record.category,
    programme: record.programme,
    stage: record.stage,
    levelNumber: record.levelNumber,
    studentMessage:
      typeof record.studentMessage === 'string' ? record.studentMessage.slice(0, 300) : '',
    objective: typeof record.objective === 'string' ? record.objective.slice(0, 800) : '',
    duration: record.duration,
    expectedOutcome:
      typeof record.expectedOutcome === 'string' ? record.expectedOutcome.slice(0, 800) : '',
    versionLabel: record.versionLabel,
    hasFile: record.hasFile === true,
  }));
}

/** HMAC-protected WhatsApp identity resolution; never trusts a client-supplied Sadhana identity. */
export async function swaraMitraWhatsappRoute(
  event: SadhanaHttpEvent,
  staffReader?: SwaraMitraStaffReader,
) {
  const parts = apiRouteParts(event);
  const method = event.requestContext?.http?.method ?? event.httpMethod;
  if (parts.join('/') !== 'integrations/swaramitra/whatsapp') return undefined;
  if (method !== 'POST') return json(405, { error: 'Method not allowed.' });
  if (process.env.SADHANA_SWARAMITRA_WHATSAPP !== 'enabled')
    return json(404, { error: 'Integration is not available.' });

  const raw = rawBody(event);
  if (Buffer.byteLength(raw, 'utf8') > 4_000) return json(413, { error: 'Request too large.' });
  const timestamp = header(event, 'x-swaramitra-timestamp');
  const nonce = header(event, 'x-swaramitra-nonce');
  const signature = header(event, 'x-swaramitra-signature');
  const timestampMs = Number(timestamp);
  if (
    !/^\d{13}$/.test(timestamp) ||
    !Number.isFinite(timestampMs) ||
    Math.abs(Date.now() - timestampMs) > 60_000 ||
    !/^[0-9a-f-]{36}$/i.test(nonce) ||
    !/^[0-9a-f]{64}$/i.test(signature)
  )
    return unauthorized();
  const expected = Buffer.from(
    createHmac('sha256', await hmacSecret())
      .update(`${timestamp}.${nonce}.${raw}`)
      .digest('hex'),
  );
  const supplied = Buffer.from(signature);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied))
    return unauthorized();

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json(400, { error: 'Invalid JSON body.' });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return json(400, { error: 'JSON object required.' });
  const input = body as Record<string, unknown>;
  const phone = normalizedPhone(input.phone);
  const institution = input.institution;
  const studentId = input.studentId;
  const include =
    input.include && typeof input.include === 'object' && !Array.isArray(input.include)
      ? (input.include as Record<string, unknown>)
      : {};
  const includeHomework = include.homework === true;
  const includeLearningResources = include.learningResources === true;
  const staffRead = input.staffRead as Record<string, unknown> | undefined;
  if (!phone || (institution !== 'raaga' && institution !== 'sruti'))
    return json(400, { error: 'Valid phone and institution required.' });
  let staffRequest: SwaraMitraStaffRead | undefined;
  if (staffRead !== undefined) {
    if (studentId !== undefined || !staffRead || typeof staffRead !== 'object')
      return json(400, { error: 'Invalid staff lookup.' });
    const action = staffRead.action;
    if (
      action === 'pendingWebsiteRegistrations' ||
      action === 'classes' ||
      action === 'students' ||
      action === 'enrolments' ||
      action === 'attendance' ||
      action === 'rsvp' ||
      action === 'fees' ||
      action === 'rsvps' ||
      action === 'schedule' ||
      action === 'events' ||
      action === 'families' ||
      action === 'teachers'
    )
      staffRequest = { action };
    else if (
      action === 'homework' &&
      (staffRead.classId === undefined ||
        (typeof staffRead.classId === 'string' && /^[\w-]{4,150}$/.test(staffRead.classId)))
    )
      staffRequest = {
        action,
        ...(typeof staffRead.classId === 'string' ? { classId: staffRead.classId } : {}),
      };
    else if (
      action === 'homeworkSubmissions' &&
      ((staffRead.classId === undefined && staffRead.homeworkId === undefined) ||
        (typeof staffRead.classId === 'string' &&
          /^[\w-]{4,150}$/.test(staffRead.classId) &&
          typeof staffRead.homeworkId === 'string' &&
          /^[\w-]{4,150}$/.test(staffRead.homeworkId)))
    )
      staffRequest = {
        action,
        ...(typeof staffRead.classId === 'string' ? { classId: staffRead.classId } : {}),
        ...(typeof staffRead.homeworkId === 'string' ? { homeworkId: staffRead.homeworkId } : {}),
      };
    else return json(400, { error: 'Invalid staff lookup.' });
  }
  if (
    studentId !== undefined &&
    (typeof studentId !== 'string' || !/^[\w-]{4,150}$/.test(studentId))
  )
    return json(400, { error: 'Invalid learner selection.' });

  if (
    process.env.SADHANA_ENTITY_TABLE_SET !== 'final' ||
    process.env.SADHANA_ENTITY_FINAL_ACK !== 'enabled' ||
    process.env.SADHANA_DATA_MODE === 'split' ||
    process.env.SADHANA_FINAL_FAMILY_READS !== 'enabled' ||
    process.env.SADHANA_FINAL_LEARNER_READS !== 'enabled' ||
    process.env.SADHANA_FINAL_LEARNER_EXTRAS_READS !== 'enabled' ||
    process.env.SADHANA_FINAL_LEARNER_PREFERENCES_PARITY !== 'enabled'
  )
    return json(503, { error: 'Sadhana identity reads are not ready.' });

  const poolId = process.env.SADHANA_COGNITO_USER_POOL_ID;
  if (!poolId) return json(503, { error: 'Sadhana identity service is not configured.' });
  const listed = await cognito.send(
    new ListUsersCommand({ UserPoolId: poolId, Filter: `phone_number = "${phone}"`, Limit: 10 }),
  );
  const verifiedUsers = (listed.Users ?? []).filter((user) => {
    const attr = (name: string) => user.Attributes?.find((value) => value.Name === name)?.Value;
    return (
      user.Enabled === true &&
      user.UserStatus === 'CONFIRMED' &&
      attr('phone_number') === phone &&
      attr('phone_number_verified') === 'true' &&
      Boolean(attr('sub'))
    );
  });
  if (listed.PaginationToken || verifiedUsers.length > 1)
    return json(200, { status: 'ambiguous', learners: [] });
  const verifiedUser = verifiedUsers[0];
  const attribute = (name: string) =>
    verifiedUser?.Attributes?.find((value) => value.Name === name)?.Value;
  const subject = attribute('sub');
  if (!subject) return json(200, { status: 'unmatched', learners: [] });
  const username = verifiedUser?.Username;
  if (!username) return json(200, { status: 'unmatched', learners: [] });
  const contactName =
    attribute('name') ||
    [attribute('given_name'), attribute('family_name')].filter(Boolean).join(' ');

  const baseReader = m10FinalFamilyAccessReader();
  const reader = {
    peopleForSubject: baseReader.peopleForSubject,
    person: baseReader.person,
    linksForGuardian: baseReader.linksForGuardian,
    link: baseReader.link,
  };
  const [groupsResult, identityRecords] = await Promise.all([
    cognito.send(new AdminListGroupsForUserCommand({ UserPoolId: poolId, Username: username })),
    reader.peopleForSubject(subject),
  ]);
  const staffRoles: Array<{ role: 'teacher' | 'admin'; institution: 'raaga' | 'sruti' }> = [];
  const groups = new Set((groupsResult.Groups ?? []).map((group) => group.GroupName));
  const adminGroups = {
    raaga: ['raagasudha-admin', 'sadhana-super-admin', 'prod-super-admin'],
    sruti: ['sruti-admin', 'sadhana-super-admin', 'prod-super-admin'],
  } as const;
  for (const academy of ['raaga', 'sruti'] as const) {
    if (adminGroups[academy].some((group) => groups.has(group)))
      staffRoles.push({ role: 'admin', institution: academy });
  }
  // Teacher links are canonical people records tied to the verified Cognito
  // subject. Re-read each candidate from the base table before using its role.
  const teacherIds = identityRecords
    .filter((record) => record.personTypes?.includes('teacher'))
    .map((record) => record.personId);
  const teacherRecords = await Promise.all(teacherIds.map((id) => reader.person(id)));
  for (const teacher of teacherRecords) {
    const profile = teacher?.legacyPayload;
    if (
      teacher?.status !== 'active' ||
      teacher.cognitoSub !== subject ||
      !teacher.personTypes?.includes('teacher') ||
      profile?.active !== true
    )
      continue;
    for (const academy of ['raaga', 'sruti'] as const) {
      if (teacher.institutionIds?.includes(academy) && profile.institutions?.includes(academy))
        staffRoles.push({ role: 'teacher', institution: academy });
    }
  }
  const uniqueStaffRoles = [
    ...new Map(staffRoles.map((item) => [`${item.role}:${item.institution}`, item])).values(),
  ];
  const linked = await finalLinkedStudents(institution, subject, reader);
  // A verified student can access their own record. A verified guardian can
  // access only children returned by finalLinkedStudents after its approved,
  // relationship-verified family links have been re-read from the base table.
  const linkedStudentRecords = linked.records.filter(
    (record) =>
      (record.kind === 'student' && record.relationship === 'self') ||
      (record.kind === 'guardian' && record.relationship === 'child'),
  );
  const linkedPeople = await Promise.all(
    linkedStudentRecords.map(async (record) => ({
      record,
      person: await reader.person(record.id),
    })),
  );
  const permitted = linkedPeople.filter(({ person }) => {
    const settings = person?.studentProfile?.swaraMitra;
    // New records use one registration-backed boolean. Honor explicit grants
    // from records written by the earlier permission/source model.
    return typeof settings?.whatsappAllowed === 'boolean'
      ? settings.whatsappAllowed
      : settings?.permissionStatus === 'granted' && settings?.whatsappEnabled !== false;
  });
  const learners = permitted.map(({ record }) => ({
    id: record.id,
    name: record.name,
    relationship: record.relationship,
  }));
  const institutionRoles = uniqueStaffRoles.filter((item) => item.institution === institution);
  if (staffRequest) {
    const cognitoGroups = [...groups].filter((group): group is string => typeof group === 'string');
    if (staffRequest.action === 'pendingWebsiteRegistrations') {
      if (!institutionRoles.some(({ role }) => role === 'admin'))
        return json(200, { status: 'staff_permission_denied' });
    }
    if (!institutionRoles.some(({ role }) => role === 'admin' || role === 'teacher'))
      return json(200, { status: 'staff_permission_denied' });
    if (!staffReader) return json(503, { error: 'Staff read service is unavailable.' });
    // Existing read facades use viewer groups for academy-scoped staff reads.
    // Add that claim only after this handler has independently verified an
    // active teacher person record for this exact academy and Cognito subject.
    const scopedStaffGroups = institutionRoles.some(({ role }) => role === 'teacher')
      ? [...cognitoGroups, institution === 'raaga' ? 'raaga-viewer' : 'sruti-viewer']
      : cognitoGroups;
    const result = await staffReader(institution, subject, scopedStaffGroups, staffRequest);
    if (result.status === 403) return json(200, { status: 'staff_permission_denied' });
    if (staffRequest.action === 'pendingWebsiteRegistrations')
      return json(result.status, result.body);
    if (result.status < 200 || result.status >= 300)
      return json(200, { status: 'staff_read_unavailable' });
    return json(200, {
      status: 'staff_data',
      action: staffRequest.action,
      data: result.body as Record<string, unknown>,
      staffRoles: institutionRoles.map(({ role }) => role),
    });
  }
  if (linkedStudentRecords.length === 0 && institutionRoles.length === 0)
    return json(200, { status: 'unlinked', learners: [] });
  if (learners.length === 0 && institutionRoles.length === 0)
    return json(200, { status: 'permission_required', learners: [] });
  if (studentId === undefined)
    return json(200, {
      status: learners.length ? 'linked' : 'staff',
      learners,
      roles: [
        ...new Set([
          ...institutionRoles.map(({ role }) => role),
          ...learners.map(({ relationship }) => (relationship === 'self' ? 'student' : 'guardian')),
        ]),
      ],
      ...(contactName ? { contactName } : {}),
    });

  const learner = learners.find((record) => record.id === studentId);
  if (!learner)
    return json(403, {
      error: 'SwaraMitra WhatsApp permission is missing or disabled for this learner.',
    });
  const claims = { sub: subject };
  const [dashboard, classDetails] = await Promise.all([
    m9FinalLearner().dashboard(institution, claims, learner.id),
    m10FinalLearnerProfiles().extras(institution, claims, learner.id),
  ]);
  const [homework, resources] = await Promise.all([
    includeHomework && process.env.SADHANA_FINAL_HOMEWORK_READS === 'enabled'
      ? m9Homework()
          .learnerList(institution, claims, learner.id)
          .then((result: { records?: Array<Record<string, any>> }) => result.records ?? [])
          .catch(() => undefined)
      : Promise.resolve(undefined),
    includeLearningResources
      ? listLearningResources(institution, claims, learner.id)
          .then((result) => ({ records: result.records, stages: result.stages }))
          .catch(() => undefined)
      : Promise.resolve(undefined),
  ]);
  const resourceRecords = resources?.records ?? [];
  return json(200, {
    status: 'linked',
    learner,
    ...(contactName ? { contactName } : {}),
    dashboard: cleanDashboard(dashboard, classDetails),
    ...(includeHomework
      ? {
          homeworkAvailable: homework !== undefined,
          ...(homework ? { homework: cleanHomework(homework, dashboard) } : {}),
        }
      : {}),
    ...(includeLearningResources
      ? {
          learningResourcesAvailable: resources !== undefined,
          ...(resources
            ? {
                learningResources: cleanLearningResources(resourceRecords),
                syllabusStages: resources.stages.slice(0, 40).map((stage) => ({
                  programme: stage.programme,
                  stage: stage.stage,
                  levelNumber: stage.levelNumber,
                  published: stage.published,
                })),
              }
            : {}),
        }
      : {}),
  });
}

/** Signed worker poll/ack API. It rechecks enrolment, current consent and contact details on claim. */
export async function swaraMitraWhatsappOutboxRoute(event: SadhanaHttpEvent) {
  const parts = apiRouteParts(event);
  const method = event.requestContext?.http?.method ?? event.httpMethod;
  if (parts.join('/') !== 'integrations/swaramitra/whatsapp/outbox') return undefined;
  if (method !== 'POST') return json(405, { error: 'Method not allowed.' });
  if (process.env.SADHANA_SWARAMITRA_WHATSAPP !== 'enabled')
    return json(404, { error: 'Integration is not available.' });
  if (
    process.env.SADHANA_ENTITY_TABLE_SET !== 'final' ||
    process.env.SADHANA_ENTITY_FINAL_ACK !== 'enabled' ||
    process.env.SADHANA_DATA_MODE === 'split'
  )
    return json(503, { error: 'Sadhana dev notification queue is not ready.' });
  const body = await verifiedSwaraMitraRequest(event);
  if (body === undefined || (body as any)?.statusCode) return body as any;
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return json(400, { error: 'JSON object required.' });
  const input = body as Record<string, unknown>;
  const outbox = swaraMitraOutbox();
  if (input.action === 'context') {
    const phone = normalizedPhone(input.phone);
    const whatsappMessageId = input.whatsappMessageId;
    if (
      !phone ||
      (whatsappMessageId !== undefined &&
        (typeof whatsappMessageId !== 'string' || whatsappMessageId.length > 200))
    )
      return json(400, { error: 'Valid phone and WhatsApp message ID required.' });
    return json(
      200,
      (await outbox.notificationContext(
        phone,
        typeof whatsappMessageId === 'string' ? whatsappMessageId : undefined,
      )) || {},
    );
  }
  if (input.action === 'ack') {
    if (
      typeof input.deliveryId !== 'string' ||
      !/^[0-9a-f]{64}$/.test(input.deliveryId) ||
      typeof input.leaseToken !== 'string' ||
      !/^[0-9a-f-]{36}$/i.test(input.leaseToken) ||
      !['sent', 'failed', 'suppressed'].includes(String(input.outcome))
    )
      return json(400, { error: 'Valid delivery outcome required.' });
    const outcome = input.outcome as 'sent' | 'failed' | 'suppressed';
    if (input.failureReason !== undefined && typeof input.failureReason !== 'string')
      return json(400, { error: 'Failure reason must be text.' });
    if (
      (input.whatsappMessageId !== undefined &&
        (typeof input.whatsappMessageId !== 'string' || input.whatsappMessageId.length > 200)) ||
      (input.recipientPhone !== undefined && !normalizedPhone(input.recipientPhone)) ||
      (outcome === 'sent' &&
        (input.whatsappMessageId === undefined) !== (input.recipientPhone === undefined))
    )
      return json(400, { error: 'Invalid sent-message reference.' });
    const failureReason =
      outcome === 'failed' && typeof input.failureReason === 'string'
        ? input.failureReason
            .replace(/[\u0000-\u001f\u007f]/g, ' ')
            .trim()
            .slice(0, 300)
        : undefined;
    return json(
      200,
      await outbox.acknowledge(
        input.deliveryId,
        input.leaseToken,
        outcome,
        failureReason,
        outcome === 'sent' && typeof input.whatsappMessageId === 'string'
          ? {
              messageId: input.whatsappMessageId,
              recipientPhone: normalizedPhone(input.recipientPhone)!,
            }
          : undefined,
      ),
    );
  }
  if (input.action !== 'poll') return json(400, { error: 'Unsupported worker action.' });
  const jobs = await outbox.claim(Number(input.limit) || 5);
  const messages = new Map<
    string,
    {
      deliveries: Array<{ deliveryId: string; leaseToken: string }>;
      recipientPhone: string;
      academyName: string;
      className: string;
      studentNames: Set<string>;
      notification: string;
    }
  >();
  const queueMessage = (
    recipientPhone: string,
    job: Record<string, any>,
    studentNames: string[],
  ) => {
    const academyName =
      job.institutionId === 'raaga'
        ? 'Raagasudha'
        : job.institutionId === 'sruti'
          ? 'Śruti'
          : 'Academy';
    const className = String(job.className || 'Class');
    const notification = String(job.message || '')
      .replaceAll('{{studentNames}}', studentNames.join(', '))
      .replace(/^Reminder for [^:]{1,200}:\s*/i, '')
      .replace(/^For [^:]{1,120} in [^:]{1,120}:\s*/i, '')
      .trim();
    const key = [
      recipientPhone,
      String(job.studentId || ''),
      String(job.institutionId || ''),
      String(job.requestId || job.resourceId || ''),
      className,
      String(job.title || ''),
      notification,
    ].join('\n');
    const existing = messages.get(key);
    const delivery = { deliveryId: job.deliveryId, leaseToken: job.leaseToken };
    if (existing) {
      existing.deliveries.push(delivery);
      for (const name of studentNames) existing.studentNames.add(name);
    } else {
      messages.set(key, {
        deliveries: [delivery],
        recipientPhone,
        academyName,
        className,
        studentNames: new Set(studentNames),
        notification,
      });
    }
  };
  const isStillEnrolled = async (job: Record<string, any>) => {
    if (
      typeof job.enrolmentId === 'string' &&
      (job.expectedStatus === 'active' || job.expectedStatus === 'archived')
    ) {
      const result = await outboxDb.send(
        new GetCommand({
          TableName: entityTable('enrolments'),
          Key: { enrolmentId: job.enrolmentId },
          ConsistentRead: true,
        }),
      );
      const record = result.Item;
      const actualStatus =
        record?.status === 'archived' || record?.archived === true ? 'archived' : record?.status;
      return (
        record?.institutionId === job.institutionId &&
        record?.studentId === job.studentId &&
        record?.classId === job.classId &&
        actualStatus === job.expectedStatus
      );
    }
    let cursor: Record<string, any> | undefined;
    do {
      const page = await outboxDb.send(
        new QueryCommand({
          TableName: entityTable('enrolments'),
          IndexName: 'ClassEnrolmentsIndex',
          KeyConditionExpression: 'classId=:classId',
          ExpressionAttributeValues: { ':classId': job.classId },
          Limit: 100,
          ExclusiveStartKey: cursor,
        }),
      );
      if (
        (page.Items || []).some(
          (row: any) =>
            row.institutionId === job.institutionId &&
            row.studentId === job.studentId &&
            row.status === 'active' &&
            row.archived !== true,
        )
      )
        return true;
      cursor = page.LastEvaluatedKey;
    } while (cursor);
    return false;
  };
  for (const job of jobs) {
    if (Array.isArray(job.groupStudentIds)) {
      const validRecipients: Array<{ phone: string; name: string }> = [];
      for (const studentId of [...new Set(job.groupStudentIds as string[])]) {
        const [personResult, stillEnrolled] = await Promise.all([
          outboxDb.send(
            new GetCommand({
              TableName: entityTable('people'),
              Key: { personId: studentId },
              ConsistentRead: true,
            }),
          ),
          isStillEnrolled({ ...job, studentId }),
        ]);
        const person = personResult.Item;
        const permission = person?.studentProfile?.swaraMitra;
        const allowed =
          typeof permission?.whatsappAllowed === 'boolean'
            ? permission.whatsappAllowed
            : permission?.permissionStatus === 'granted' && permission?.whatsappEnabled !== false;
        const recipientPhone = normalizedPhone(person?.phone);
        if (
          !person ||
          person.status !== 'active' ||
          !person.personTypes?.includes('student') ||
          !person.institutionIds?.includes(job.institutionId) ||
          !allowed ||
          !stillEnrolled ||
          !recipientPhone
        )
          continue;
        validRecipients.push({
          phone: recipientPhone,
          name:
            person.displayName ||
            [person.firstName, person.lastName].filter(Boolean).join(' ') ||
            person.name ||
            'Student',
        });
      }
      if (!validRecipients.length) {
        await outbox.acknowledge(job.deliveryId, job.leaseToken, 'suppressed');
        continue;
      }
      if (new Set(validRecipients.map((recipient) => recipient.phone)).size !== 1) {
        // A shared contact changed after the reminder was queued. Avoid leaking
        // one sibling's name to another number; the next scheduled reminder can
        // be sent using the then-current contacts.
        await outbox.acknowledge(job.deliveryId, job.leaseToken, 'suppressed');
        continue;
      }
      const recipientPhone = validRecipients[0].phone;
      queueMessage(
        recipientPhone,
        job,
        validRecipients.map((recipient) => recipient.name),
      );
      continue;
    }
    const [personResult, stillEnrolled] = await Promise.all([
      outboxDb.send(
        new GetCommand({
          TableName: entityTable('people'),
          Key: { personId: job.studentId },
          ConsistentRead: true,
        }),
      ),
      isStillEnrolled(job),
    ]);
    const person = personResult.Item;
    const permission = person?.studentProfile?.swaraMitra;
    const allowed =
      typeof permission?.whatsappAllowed === 'boolean'
        ? permission.whatsappAllowed
        : permission?.permissionStatus === 'granted' && permission?.whatsappEnabled !== false;
    const recipientPhone = normalizedPhone(person?.phone);
    if (
      !person ||
      person.status !== 'active' ||
      !person.personTypes?.includes('student') ||
      !person.institutionIds?.includes(job.institutionId) ||
      !allowed ||
      !stillEnrolled ||
      !recipientPhone
    ) {
      await outbox.acknowledge(job.deliveryId, job.leaseToken, 'suppressed');
      continue;
    }
    queueMessage(recipientPhone, job, [
      person.displayName ||
        [person.firstName, person.lastName].filter(Boolean).join(' ') ||
        person.name ||
        'Student',
    ]);
  }
  return json(200, {
    messages: [...messages.values()].map((entry) => {
      const names = [...entry.studentNames];
      const studentLabel =
        names.length > 1
          ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
          : names[0];
      const message = [
        `*Academy:* ${entry.academyName}`,
        `*Class:* ${entry.className}`,
        `*Student(s):* ${studentLabel}`,
        '',
        '*Notification*',
        entry.notification,
      ].join('\n');
      return { deliveries: entry.deliveries, recipientPhone: entry.recipientPhone, message };
    }),
  });
}
