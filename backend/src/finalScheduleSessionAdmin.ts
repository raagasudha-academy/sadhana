/** Canonical final-table session and master-class lifecycle actions.
 * No legacy PK/SK or sadhana-dev-main access. All mutations are versioned and audited.
 */
import { randomUUID, createHash } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  ScanCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { entityTable } from './entityTables.mjs';
import { httpError } from './model.ts';
import type { Claims, InstitutionId } from './model.ts';
import { scheduleChanges, validateScheduleRecord } from './scheduleModel.ts';
import type { ScheduleRecord } from './scheduleModel.ts';
import { projectSeriesRecord } from './scheduleSeries.ts';
import type { SeriesRule } from './scheduleSeries.ts';
import { utcForWallTime } from './calendarWrite.ts';
import { classTimeZone, indiaClassTimeDefaults } from './classTimeZones.ts';
import { makeLearnerActivityNotifications } from './learnerActivityNotifications.ts';

export type DB = { send: (command: any) => Promise<any> };
const ID = /^[-a-zA-Z0-9]{4,90}$/;
const MAX_ROWS = 6000;
const MAX_CLASS_DELETES = 80;
const MAX_DELETE_SESSIONS = 80;
const writableFields = new Set([
  'name',
  'programme',
  'mode',
  'location',
  'date',
  'endDate',
  'startTime',
  'endTime',
  'status',
  'expectedVersion',
]);
const createFields = new Set([
  'recordType',
  'classId',
  'name',
  'programme',
  'mode',
  'location',
  'date',
  'endDate',
  'startTime',
  'endTime',
  'status',
  'allDay',
]);

function invalidChange(err: unknown): never {
  if (
    ['TransactionCanceledException', 'ConditionalCheckFailedException'].includes(
      (err as Error)?.name,
    )
  )
    throw httpError(409, 'Record changed. Refresh and retry.');
  throw err;
}
function checkId(id: string) {
  if (!ID.test(id)) throw httpError(400, 'Invalid record ID.');
}
function checkVersion(value: unknown) {
  if (!Number.isSafeInteger(value) || Number(value) < 1)
    throw httpError(400, 'Current expectedVersion required.');
}
function hasActiveNameOnlyTeacherRule(
  master: ScheduleRecord,
  rules: readonly SeriesRule[],
  date: string,
) {
  let projectedDate = date;
  let lastTeacherRule: SeriesRule | undefined;
  const patches = rules
    .filter((rule) => rule.institution === master.institution && rule.classId === master.id)
    .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  for (const rule of patches) {
    if (
      rule.effectiveFrom > projectedDate ||
      (rule.effectiveUntil && projectedDate > rule.effectiveUntil)
    )
      continue;
    if (rule.changes.teacher !== undefined) lastTeacherRule = rule;
    if (rule.changes.weekday !== undefined && master.recurrence?.frequency === 'weekly') {
      const target = Number(rule.changes.weekday);
      if (Number.isInteger(target) && target >= 0 && target <= 6) {
        const moved = new Date(`${projectedDate}T12:00:00Z`);
        const daysUntilTarget = (target - moved.getUTCDay() + 7) % 7;
        moved.setUTCDate(moved.getUTCDate() + daysUntilTarget);
        projectedDate = moved.toISOString().slice(0, 10);
      }
    }
  }
  return !!lastTeacherRule && lastTeacherRule.changes.teacherId === undefined;
}
function audit(
  inst: InstitutionId,
  action: string,
  id: string,
  actor: string,
  details?: Record<string, unknown>,
) {
  const timestamp = new Date().toISOString();
  return {
    auditId: `final_schedule_${randomUUID()}`,
    institutionId: inst,
    action,
    actorCognitoSub: actor,
    timestamp,
    resourceType: 'schedule',
    resourceId: id,
    ...(typeof details?.className === 'string' ? { resourceName: details.className } : {}),
    ...(details ? { details } : {}),
    schemaVersion: 1,
  };
}

export function makeM10FinalScheduleSessionAdmin(db: DB) {
  const activity = makeLearnerActivityNotifications(db);
  const table = (kind: string) => entityTable(kind);
  const get = async (kind: 'classes' | 'sessions', id: string) => {
    const result = await db.send(
      new GetCommand({
        TableName: table(kind),
        Key: kind === 'classes' ? { classId: id } : { sessionId: id },
        ConsistentRead: true,
      }),
    );
    return result.Item as Record<string, any> | undefined;
  };
  async function scan(
    kind:
      | 'people'
      | 'classes'
      | 'sessions'
      | 'enrolments'
      | 'attendance'
      | 'rsvps'
      | 'homework'
      | 'submissions',
  ) {
    const records: Record<string, any>[] = [];
    let cursor: Record<string, any> | undefined;
    do {
      const page = await db.send(
        new ScanCommand({
          TableName: table(kind),
          Limit: 200,
          ConsistentRead: true,
          ExclusiveStartKey: cursor,
        }),
      );
      records.push(...(page.Items ?? []));
      cursor = page.LastEvaluatedKey;
      if (records.length > MAX_ROWS)
        throw httpError(413, 'Too many records to verify deletion safely.');
    } while (cursor);
    return records;
  }
  const masterFor = async (inst: InstitutionId, id: string) => {
    checkId(id);
    const isMaster = (master: Record<string, any> | undefined) =>
      master?.institutionId === inst &&
      (master.recordType ??
        master.calendarRecord?.recordType ??
        master.legacyPayload?.recordType) === 'class';
    let master = await get('classes', id);
    if (!isMaster(master)) {
      // Some migrated sessions retain the old class ID while the canonical
      // class row is keyed by its entity ID. Resolve that legacy alias only
      // when it points to exactly one class in this same academy. Calendar
      // records can be stored in either legacyPayload or calendarRecord during
      // migration, so check both projections before reporting a missing class.
      const matches = (await scan('classes')).filter((row) => {
        if (!isMaster(row)) return false;
        const aliases = [
          row.classId,
          row.id,
          row.calendarRecord?.id,
          row.calendarRecord?.classId,
          row.legacyPayload?.id,
          row.legacyPayload?.classId,
        ];
        return aliases.some((alias) => alias === id);
      });
      if (matches.length > 1)
        throw httpError(409, 'Class link is ambiguous and requires data reconciliation.');
      master = matches[0];
    }
    if (!master) throw httpError(404, 'Class not found in this academy.');
    if (typeof master.classId !== 'string' || !master.classId)
      throw httpError(409, 'Class requires data reconciliation.');
    return master;
  };
  async function teacherIdentity(inst: InstitutionId, claims: Claims) {
    const people = await scan('people');
    const linked = people.filter(
      (row) =>
        row.personTypes?.includes('teacher') &&
        row.status === 'active' &&
        row.institutionIds?.includes(inst) &&
        (row.cognitoSub === claims.sub ||
          row.staffProfile?.cognitoSub === claims.sub ||
          row.legacyPayload?.cognitoSub === claims.sub),
    );
    if (linked.length !== 1)
      throw httpError(403, 'Verified teacher identity required for this academy.');
    // Canonical personId may differ from the TEACHER-... registry ID projected
    // by /teachers and stored on the master class. Both IDs are verified as
    // belonging to this exact Cognito-linked person, never inferred by name.
    return [
      ...new Set(
        [
          linked[0].legacyPayload?.id,
          linked[0].staffProfile?.teacherId,
          linked[0].teacherId,
          linked[0].personId,
        ]
          .filter((id) => typeof id === 'string' && id.length > 0)
          .map(String),
      ),
    ];
  }
  async function assigned(inst: InstitutionId, classId: string, claims: Claims) {
    const master = await masterFor(inst, classId);
    const ids = await teacherIdentity(inst, claims);
    const assignedTeacherKey = ids.find(
      (id) => master.legacyPayload?.teacherId === id || master.teacherPersonIds?.includes(id),
    );
    if (!assignedTeacherKey)
      throw httpError(403, 'Only the assigned teacher can manage sessions for this class.');
    const teacherId = ids.find((id) => /^TEACHER-[0-9a-f-]{36}$/i.test(id)) ?? assignedTeacherKey;
    if (
      master.status === 'archived' ||
      ['archived', 'paused'].includes(
        master.lifecycleStatus ?? master.legacyPayload?.lifecycleStatus,
      )
    )
      throw httpError(409, 'This class is not active.');
    return { master, teacherId, assignedTeacherKey };
  }
  async function ensureNoSessionHistory(inst: InstitutionId, id: string) {
    // Historical attendance, RSVPs, homework and submissions must never become orphans.
    for (const kind of ['attendance', 'rsvps', 'homework', 'submissions'] as const) {
      const all = await scan(kind);
      if (
        all.some(
          (row) =>
            row.institutionId === inst &&
            (row.sessionId === id || row.legacyPayload?.sessionId === id),
        )
      )
        throw httpError(
          409,
          'Session has learning or attendance history. Cancel it instead of permanently deleting it.',
        );
    }
  }
  const toItem = (record: ScheduleRecord, existing?: Record<string, any>, teacherId?: string) => {
    const now = record.updatedAt!;
    const timeZone = classTimeZone(record);
    const start = record.allDay
      ? undefined
      : utcForWallTime(record.date!, record.startTime, timeZone);
    const end = record.allDay
      ? undefined
      : utcForWallTime(record.endDate!, record.endTime, timeZone);
    const item: Record<string, any> = {
      ...(existing || {}),
      sessionId: record.id,
      institutionId: record.institution,
      recordType: 'class-session',
      classId: record.classId,
      localDate: record.date,
      localEndDate: record.endDate,
      localStartTime: record.startTime,
      localEndTime: record.endTime,
      allDay: record.allDay === true,
      timezone: timeZone,
      status: record.status || 'confirmed',
      teacherPersonIds: existing?.teacherPersonIds ?? (teacherId ? [teacherId] : []),
      version: record.version,
      createdAt: record.createdAt,
      updatedAt: now,
      legacyPayload: {
        ...(existing?.legacyPayload || {}),
        ...record,
        timezone: timeZone,
        PK: `SCHEDULE#${record.institution}`,
        SK: `RECORD#${record.id}`,
        entityType: 'schedule',
      },
    };
    if (start) item.startAt = start;
    else delete item.startAt;
    if (end) item.endAt = end;
    else delete item.endAt;
    return item;
  };
  async function transact(actions: any[]) {
    try {
      await db.send(new TransactWriteCommand({ TransactItems: actions }));
    } catch (err) {
      invalidChange(err);
    }
  }
  const deleteAction = (
    kind: 'classes' | 'sessions',
    id: string,
    version: number,
    inst: InstitutionId,
  ) => ({
    Delete: {
      TableName: table(kind),
      Key: kind === 'classes' ? { classId: id } : { sessionId: id },
      ConditionExpression: '#v=:v AND #i=:i',
      ExpressionAttributeNames: { '#v': 'version', '#i': 'institutionId' },
      ExpressionAttributeValues: { ':v': version, ':i': inst },
    },
  });
  const classDeleteAction = (row: Record<string, any>, id: string, inst: InstitutionId) => {
    if (typeof row.sessionId !== 'string' || !row.sessionId)
      throw httpError(409, 'Class has schedule records that need reconciliation before deletion.');
    if (Number.isSafeInteger(row.version) && row.version > 0)
      return deleteAction('sessions', row.sessionId, row.version, inst);
    // Series-rule rows predate versioned schedule records. Guard their removal
    // with the canonical rule identity and last-update marker instead of
    // sending an undefined :v value to DynamoDB.
    if (
      row.recordType === 'series-change' &&
      typeof row.updatedAt === 'string' &&
      typeof row.effectiveFrom === 'string'
    )
      return {
        Delete: {
          TableName: table('sessions'),
          Key: { sessionId: row.sessionId },
          ConditionExpression:
            '#i=:i AND #class=:class AND #type=:type AND #updated=:updated AND #from=:from',
          ExpressionAttributeNames: {
            '#i': 'institutionId',
            '#class': 'classId',
            '#type': 'recordType',
            '#updated': 'updatedAt',
            '#from': 'effectiveFrom',
          },
          ExpressionAttributeValues: {
            ':i': inst,
            ':class': id,
            ':type': 'series-change',
            ':updated': row.updatedAt,
            ':from': row.effectiveFrom,
          },
        },
      };
    throw httpError(409, 'Class has schedule records that need reconciliation before deletion.');
  };
  const classDeleteFingerprint = (id: string, version: number, rows: Record<string, any>[]) => [
    id,
    version,
    ...rows
      .map((row) => [
        row.sessionId ?? null,
        row.version ?? null,
        row.recordType ?? null,
        row.updatedAt ?? null,
        row.effectiveFrom ?? null,
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  ];
  const auditAction = (
    inst: InstitutionId,
    action: string,
    id: string,
    sub: string,
    details?: Record<string, unknown>,
  ) => ({
    Put: {
      TableName: table('audit'),
      Item: audit(inst, action, id, sub, details),
      ConditionExpression: 'attribute_not_exists(auditId)',
    },
  });
  return {
    async createAdditionalSessions(
      inst: InstitutionId,
      body: Record<string, any>,
      claims: Claims,
      isAdmin: boolean,
    ) {
      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).some((k) => !['classId', 'sessions'].includes(k))
      )
        throw httpError(400, 'Unexpected additional session fields.');
      if (typeof body.classId !== 'string') throw httpError(400, 'Choose a master class.');
      const master = await masterFor(inst, body.classId);
      const assignment = isAdmin ? null : await assigned(inst, body.classId, claims);
      const canonicalClassId = String(master.classId);
      if (
        ['archived', 'paused'].includes(
          master.lifecycleStatus ?? master.legacyPayload?.lifecycleStatus,
        ) ||
        master.status === 'cancelled'
      )
        throw httpError(409, 'This master class is not active.');
      if (!Array.isArray(body.sessions) || body.sessions.length < 1 || body.sessions.length > 20)
        throw httpError(400, 'Choose 1 to 20 additional sessions.');
      const all = await scan('sessions');
      const aliases = new Set(
        [
          master.classId,
          master.id,
          master.calendarRecord?.id,
          master.calendarRecord?.classId,
          master.legacyPayload?.id,
          master.legacyPayload?.classId,
        ].filter((value): value is string => typeof value === 'string' && value.length > 0),
      );
      const rules: SeriesRule[] = all.flatMap((item) => {
        const raw = item.calendarRecord ?? item.legacyPayload ?? item;
        if (
          (item.recordType ?? raw.recordType) !== 'series-change' ||
          (item.institutionId ?? raw.institution) !== inst ||
          !aliases.has(String((item.classId ?? raw.classId) || '')) ||
          typeof raw.effectiveFrom !== 'string' ||
          !raw.changes ||
          typeof raw.changes !== 'object'
        )
          return [];
        return [
          {
            institution: inst,
            classId: canonicalClassId,
            effectiveFrom: raw.effectiveFrom,
            ...(typeof raw.effectiveUntil === 'string'
              ? { effectiveUntil: raw.effectiveUntil }
              : {}),
            changes: raw.changes,
            updatedAt: String(raw.updatedAt || ''),
            updatedBy: String(raw.updatedBy || ''),
          },
        ];
      });
      const masterRecord = {
        ...master,
        ...(master.legacyPayload || {}),
        ...(master.calendarRecord || {}),
        id: canonicalClassId,
        recordType: 'class',
        institution: inst,
        timezone: classTimeZone({
          name: String(
            master.name || master.legacyPayload?.name || master.calendarRecord?.name || '',
          ),
          timezone: master.timezone || 'Europe/London',
        }),
        ...indiaClassTimeDefaults(
          String(master.name || master.legacyPayload?.name || master.calendarRecord?.name || ''),
        ),
      } as ScheduleRecord;
      delete masterRecord.classId;
      delete masterRecord.date;
      delete masterRecord.endDate;
      delete masterRecord.allDay;
      const dateOK = (v: unknown): v is string =>
        typeof v === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(v) &&
        !Number.isNaN(Date.parse(v + 'T12:00:00Z')) &&
        new Date(v + 'T12:00:00Z').toISOString().slice(0, 10) === v;
      const timeOK = (v: unknown): v is string =>
        typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
      const unique = new Set<string>();
      // The calendar reader prefers calendarRecord, but older rows can have
      // useful fields only in legacyPayload or the entity projection. Resolve
      // each field independently and skip blank values so one incomplete
      // projection cannot erase details from another.
      const projections = [master.calendarRecord, master.legacyPayload, master].filter(
        (value): value is Record<string, any> =>
          !!value && typeof value === 'object' && !Array.isArray(value),
      );
      const firstText = (...values: unknown[]) =>
        values
          .find((value): value is string => typeof value === 'string' && !!value.trim())
          ?.trim() || '';
      const projectedText = (field: string) => firstText(...projections.map((row) => row[field]));
      const effectiveMaster = (date: string) => projectSeriesRecord(masterRecord, rules, date);
      const teacherCandidates = [
        ...projections.map((row) => row.teacherId),
        ...(Array.isArray(master.teacherPersonIds) ? master.teacherPersonIds : []),
      ].filter((id: unknown): id is string => typeof id === 'string' && id.length > 0);
      const teacherId = teacherCandidates.find((id) => /^TEACHER-[0-9a-f-]{36}$/i.test(id));
      let teacher = projectedText('teacher');
      if (!teacher && teacherCandidates.length) {
        const people = await scan('people');
        const profile = people.find((person) =>
          [
            person.personId,
            person.teacherId,
            person.legacyPayload?.id,
            person.legacyPayload?.teacherId,
            person.staffProfile?.teacherId,
          ].some((id) => typeof id === 'string' && teacherCandidates.includes(id)),
        );
        teacher = String(
          profile?.displayName ||
            profile?.legacyPayload?.displayName ||
            profile?.name ||
            profile?.legacyPayload?.name ||
            '',
        ).trim();
      }
      const location = projectedText('location');
      const venueId = firstText(...projections.map((row) => row.venueId), master.defaultVenueId);
      const mode =
        projectedText('mode') ||
        (location.toLowerCase() === 'online' ? 'Online' : venueId ? 'In person' : '');
      const programme = projectedText('programme') || firstText(master.description);
      const name = projectedText('name') || firstText(master.name);
      const people = await scan('people');
      const now = new Date().toISOString();
      const records: ScheduleRecord[] = body.sessions.map((entry: any) => {
        if (
          !entry ||
          typeof entry !== 'object' ||
          Array.isArray(entry) ||
          Object.keys(entry).some((k) => !['date', 'startTime', 'endTime'].includes(k))
        )
          throw httpError(400, 'Invalid additional session fields.');
        if (
          !dateOK(entry.date) ||
          !timeOK(entry.startTime) ||
          !timeOK(entry.endTime) ||
          entry.startTime >= entry.endTime
        )
          throw httpError(400, 'Each session needs a valid date and same-day time range.');
        const key = `${entry.date}|${entry.startTime}|${entry.endTime}`;
        if (unique.has(key)) throw httpError(409, 'The proposed sessions contain a duplicate.');
        unique.add(key);
        const current = effectiveMaster(entry.date);
        const currentText = (field: string) =>
          firstText((current as any)[field], ...projections.map((row) => row[field]));
        const currentTeacherId =
          (current as any).teacherId ||
          (hasActiveNameOnlyTeacherRule(masterRecord, rules, entry.date) ? undefined : teacherId);
        let currentTeacher = currentText('teacher');
        if (!currentTeacher && currentTeacherId) {
          const profile = people.find((person) =>
            [
              person.personId,
              person.teacherId,
              person.legacyPayload?.id,
              person.legacyPayload?.teacherId,
              person.staffProfile?.teacherId,
            ].some((id) => typeof id === 'string' && id === currentTeacherId),
          );
          currentTeacher = String(
            profile?.displayName ||
              profile?.legacyPayload?.displayName ||
              profile?.name ||
              profile?.legacyPayload?.name ||
              '',
          ).trim();
        }
        const currentLocation = currentText('location');
        const currentMode =
          currentText('mode') ||
          (currentLocation.toLowerCase() === 'online' ? 'Online' : venueId ? 'In person' : '');
        return validateScheduleRecord({
          id: `EVT-${randomUUID()}`,
          recordType: 'class-session',
          classId: canonicalClassId,
          institution: inst,
          name: currentText('name') || name,
          programme: currentText('programme') || programme,
          teacher: currentTeacher || teacher,
          ...(currentTeacherId ? { teacherId: currentTeacherId } : {}),
          mode: currentMode || mode,
          location: currentLocation || (currentMode === 'Online' ? 'Online' : location),
          ...((current as any).venueId || venueId
            ? { venueId: (current as any).venueId || venueId }
            : {}),
          date: entry.date,
          endDate: entry.date,
          startTime: entry.startTime,
          endTime: entry.endTime,
          allDay: false,
          timezone: masterRecord.timezone,
          status: 'confirmed',
          version: 1,
          createdAt: now,
          updatedAt: now,
        });
      });
      if (
        all.some(
          (session) =>
            session.institutionId === inst &&
            session.classId === canonicalClassId &&
            session.recordType === 'class-session' &&
            session.status !== 'cancelled' &&
            records.some(
              (record) =>
                session.localDate === record.date &&
                session.localStartTime === record.startTime &&
                session.localEndTime === record.endTime,
            ),
        )
      )
        throw httpError(
          409,
          'An existing session already has the same date and time for this class. Refresh the calendar.',
        );
      const items = records.map((record) => {
        const item = toItem(record, undefined, record.teacherId);
        return {
          ...item,
          additionalSession: true,
          legacyPayload: { ...item.legacyPayload, additionalSession: true },
        };
      });
      await transact([
        {
          ConditionCheck: {
            TableName: table('classes'),
            Key: { classId: canonicalClassId },
            ConditionExpression: assignment
              ? '#v=:v AND #i=:i AND (contains(#teachers,:t) OR #legacy.#tid=:t)'
              : '#v=:v AND #i=:i',
            ExpressionAttributeNames: assignment
              ? {
                  '#v': 'version',
                  '#i': 'institutionId',
                  '#teachers': 'teacherPersonIds',
                  '#legacy': 'legacyPayload',
                  '#tid': 'teacherId',
                }
              : { '#v': 'version', '#i': 'institutionId' },
            ExpressionAttributeValues: assignment
              ? { ':v': master.version, ':i': inst, ':t': assignment.assignedTeacherKey }
              : { ':v': master.version, ':i': inst },
          },
        },
        ...items.map((item) => ({
          Put: {
            TableName: table('sessions'),
            Item: item,
            ConditionExpression: 'attribute_not_exists(sessionId)',
          },
        })),
        auditAction(inst, 'ADDITIONAL_SESSIONS_CREATED', canonicalClassId, String(claims.sub), {
          className: String(master.legacyPayload?.name || master.name || 'Class'),
          sessionCount: records.length,
          dates: records.map((record) => record.date),
        }),
      ]);
      await activity
        .notify({
          institution: inst,
          classIds: [canonicalClassId],
          title: 'Class schedule updated',
          detail: `${records.length} additional class session${records.length === 1 ? '' : 's'} added`,
          category: 'Schedule',
          resourceId: canonicalClassId,
        })
        .catch(() => {});
      return { records, count: records.length };
    },
    async createTeacherSession(inst: InstitutionId, body: Record<string, any>, claims: Claims) {
      if (!body || Array.isArray(body) || Object.keys(body).some((key) => !createFields.has(key)))
        throw httpError(400, 'Unsupported session fields.');
      if (body.recordType !== 'class-session' || !ID.test(body.classId || ''))
        throw httpError(400, 'Choose an assigned master class.');
      const { master, teacherId, assignedTeacherKey } = await assigned(inst, body.classId, claims);
      const template = master.legacyPayload ?? {};
      const indiaDefaults = indiaClassTimeDefaults(String(template.name || master.name || ''));
      const now = new Date().toISOString();
      const record = validateScheduleRecord({
        ...body,
        recordType: 'class-session',
        classId: String(master.classId),
        id: `EVT-${randomUUID()}`,
        institution: inst,
        name: body.name ?? template.name ?? '',
        startTime: body.startTime ?? indiaDefaults?.startTime ?? template.startTime ?? '',
        endTime: body.endTime ?? indiaDefaults?.endTime ?? template.endTime ?? '',
        programme: body.programme ?? template.programme ?? '',
        teacher: template.teacher ?? '',
        teacherId,
        mode: body.mode ?? template.mode ?? '',
        location: body.location ?? template.location ?? '',
        allDay: false,
        status: body.status ?? 'confirmed',
        timezone: classTimeZone({
          name: String(template.name || master.legacyPayload?.name || master.name || ''),
          timezone: master.timezone || 'Europe/London',
        }),
        version: 1,
        createdAt: now,
        updatedAt: now,
      } as ScheduleRecord);
      const item = toItem(record, undefined, teacherId);
      await transact([
        {
          ConditionCheck: {
            TableName: table('classes'),
            Key: { classId: master.classId },
            ConditionExpression:
              '#v=:v AND #i=:i AND (contains(#teachers,:teacher) OR #legacy.#tid=:teacher)',
            ExpressionAttributeNames: {
              '#v': 'version',
              '#i': 'institutionId',
              '#teachers': 'teacherPersonIds',
              '#legacy': 'legacyPayload',
              '#tid': 'teacherId',
            },
            ExpressionAttributeValues: {
              ':v': master.version,
              ':i': inst,
              ':teacher': assignedTeacherKey,
            },
          },
        },
        {
          Put: {
            TableName: table('sessions'),
            Item: item,
            ConditionExpression: 'attribute_not_exists(sessionId)',
          },
        },
        auditAction(inst, 'TEACHER_SESSION_CREATED', record.id, String(claims.sub), {
          className: String(master.legacyPayload?.name || master.name || record.name || 'Class'),
          date: record.date,
          startTime: record.startTime,
          endTime: record.endTime,
        }),
      ]);
      await activity
        .notify({
          institution: inst,
          classIds: [record.classId!],
          title: 'Class schedule updated',
          detail: `New session · ${record.date} at ${record.startTime}`,
          category: 'Schedule',
          resourceId: record.id,
        })
        .catch(() => {});
      return { record };
    },
    async updateTeacherSession(
      inst: InstitutionId,
      id: string,
      body: Record<string, any>,
      claims: Claims,
    ) {
      checkId(id);
      checkVersion(body?.expectedVersion);
      if (Object.keys(body).some((k) => !writableFields.has(k)))
        throw httpError(400, 'Teachers cannot change a session class or assigned teacher.');
      const current = await get('sessions', id);
      if (!current || current.institutionId !== inst || current.recordType !== 'class-session')
        throw httpError(404, 'Class session not found.');
      if (!current.legacyPayload) throw httpError(409, 'Session requires data reconciliation.');
      const { master, teacherId, assignedTeacherKey } = await assigned(
        inst,
        current.classId,
        claims,
      );
      if (body.expectedVersion !== current.version)
        throw httpError(409, 'Session changed. Refresh before editing.');
      const masterName = String(master.legacyPayload?.name || master.name || '');
      const indiaDefaults = indiaClassTimeDefaults(masterName);
      const record = {
        ...(current.legacyPayload as ScheduleRecord),
        ...(indiaDefaults
          ? {
              ...(!current.legacyPayload?.sessionOverrideFields?.includes('startTime')
                ? { startTime: indiaDefaults.startTime }
                : {}),
              ...(!current.legacyPayload?.sessionOverrideFields?.includes('endTime')
                ? { endTime: indiaDefaults.endTime }
                : {}),
            }
          : {}),
        timezone: classTimeZone({ name: masterName, timezone: master.timezone || 'Europe/London' }),
        classId: String(master.classId),
      };
      const updated = scheduleChanges(record, body);
      const now = new Date().toISOString();
      const changed = Object.keys(body).filter(
        (k) =>
          k !== 'expectedVersion' &&
          JSON.stringify((record as any)[k]) !== JSON.stringify((updated as any)[k]),
      );
      const next = {
        ...updated,
        version: current.version + 1,
        updatedAt: now,
        sessionOverrideFields: [...new Set([...(record.sessionOverrideFields || []), ...changed])],
      };
      await transact([
        {
          ConditionCheck: {
            TableName: table('classes'),
            Key: { classId: master.classId },
            ConditionExpression: '#v=:v AND (contains(#teachers,:t) OR #legacy.#tid=:t)',
            ExpressionAttributeNames: {
              '#v': 'version',
              '#teachers': 'teacherPersonIds',
              '#legacy': 'legacyPayload',
              '#tid': 'teacherId',
            },
            ExpressionAttributeValues: { ':v': master.version, ':t': assignedTeacherKey },
          },
        },
        {
          Put: {
            TableName: table('sessions'),
            Item: toItem(next, current, teacherId),
            ConditionExpression: '#v=:v AND #i=:i AND #class=:c',
            ExpressionAttributeNames: {
              '#v': 'version',
              '#i': 'institutionId',
              '#class': 'classId',
            },
            ExpressionAttributeValues: { ':v': current.version, ':i': inst, ':c': current.classId },
          },
        },
        auditAction(inst, 'TEACHER_SESSION_UPDATED', id, String(claims.sub), {
          className: String(master.legacyPayload?.name || master.name || next.name || 'Class'),
          changes: Object.fromEntries(changed.map((field) => [field, (next as any)[field]])),
          previousChanges: Object.fromEntries(
            changed.map((field) => [field, (record as any)[field]]),
          ),
          date: next.date,
          startTime: next.startTime,
          endTime: next.endTime,
        }),
      ]);
      await activity
        .notify({
          institution: inst,
          classIds: [String(master.classId)],
          title: 'Class schedule changed',
          detail: `Session updated · ${next.date} at ${next.startTime}`,
          category: 'Schedule',
          resourceId: id,
        })
        .catch(() => {});
      return { record: next };
    },
    async respondToTeacherSession(
      inst: InstitutionId,
      id: string,
      body: Record<string, any>,
      claims: Claims,
    ) {
      checkId(id);
      checkVersion(body?.expectedVersion);
      if (
        Object.keys(body).some((k) => !['response', 'expectedVersion'].includes(k)) ||
        body.response !== 'attending'
      )
        throw httpError(400, 'Invalid teacher response.');
      const current = await get('sessions', id);
      if (!current || current.institutionId !== inst || current.recordType !== 'class-session')
        throw httpError(404, 'Class session not found.');
      if (!current.legacyPayload) throw httpError(409, 'Session requires data reconciliation.');
      const { master, teacherId, assignedTeacherKey } = await assigned(
        inst,
        current.classId,
        claims,
      );
      if (body.expectedVersion !== current.version)
        throw httpError(409, 'Session changed. Refresh before responding.');
      const masterName = String(master.legacyPayload?.name || master.name || '');
      const indiaDefaults = indiaClassTimeDefaults(masterName);
      const record = {
        ...(current.legacyPayload as ScheduleRecord),
        ...(indiaDefaults
          ? {
              ...(!current.legacyPayload?.sessionOverrideFields?.includes('startTime')
                ? { startTime: indiaDefaults.startTime }
                : {}),
              ...(!current.legacyPayload?.sessionOverrideFields?.includes('endTime')
                ? { endTime: indiaDefaults.endTime }
                : {}),
            }
          : {}),
        timezone: classTimeZone({ name: masterName, timezone: master.timezone || 'Europe/London' }),
        classId: String(master.classId),
      };
      if (current.status === 'cancelled') throw httpError(409, 'This class session was cancelled.');
      if (
        Date.parse(
          utcForWallTime(
            record.date!,
            record.startTime,
            classTimeZone({
              name: String(master.legacyPayload?.name || master.name || record.name || ''),
              timezone: master.timezone || record.timezone || 'Europe/London',
            }),
          ),
        ) <= Date.now()
      )
        throw httpError(409, 'Teacher confirmation is only available before the class starts.');
      const now = new Date().toISOString();
      const next = {
        ...record,
        teacherResponse: 'attending' as const,
        version: current.version + 1,
        updatedAt: now,
      };
      await transact([
        {
          ConditionCheck: {
            TableName: table('classes'),
            Key: { classId: master.classId },
            ConditionExpression: '#v=:v AND (contains(#teachers,:t) OR #legacy.#tid=:t)',
            ExpressionAttributeNames: {
              '#v': 'version',
              '#teachers': 'teacherPersonIds',
              '#legacy': 'legacyPayload',
              '#tid': 'teacherId',
            },
            ExpressionAttributeValues: { ':v': master.version, ':t': assignedTeacherKey },
          },
        },
        {
          Put: {
            TableName: table('sessions'),
            Item: toItem(next, current, teacherId),
            ConditionExpression: '#v=:v AND #i=:i AND #class=:c AND #status<>:cancelled',
            ExpressionAttributeNames: {
              '#v': 'version',
              '#i': 'institutionId',
              '#class': 'classId',
              '#status': 'status',
            },
            ExpressionAttributeValues: {
              ':v': current.version,
              ':i': inst,
              ':c': current.classId,
              ':cancelled': 'cancelled',
            },
          },
        },
        auditAction(inst, 'TEACHER_SESSION_ATTENDANCE_CONFIRMED', id, String(claims.sub), {
          className: String(master.legacyPayload?.name || master.name || next.name || 'Class'),
          date: next.date,
        }),
      ]);
      return { record: next };
    },
    async deleteSession(
      inst: InstitutionId,
      id: string,
      body: Record<string, any>,
      claims: Claims,
      isAdmin: boolean,
    ) {
      checkId(id);
      checkVersion(body?.expectedVersion);
      const session = await get('sessions', id);
      if (!session || session.institutionId !== inst || session.recordType !== 'class-session')
        throw httpError(404, 'Class session not found.');
      if (!isAdmin) await assigned(inst, session.classId, claims);
      if (session.version !== body.expectedVersion)
        throw httpError(409, 'Session changed. Refresh before deletion.');
      await ensureNoSessionHistory(inst, id);
      const actions: any[] = [];
      if (!isAdmin) {
        const { master, assignedTeacherKey } = await assigned(inst, session.classId, claims);
        actions.push({
          ConditionCheck: {
            TableName: table('classes'),
            Key: { classId: master.classId },
            ConditionExpression:
              '#v=:v AND #i=:i AND (contains(#teachers,:teacher) OR #legacy.#tid=:teacher)',
            ExpressionAttributeNames: {
              '#v': 'version',
              '#i': 'institutionId',
              '#teachers': 'teacherPersonIds',
              '#legacy': 'legacyPayload',
              '#tid': 'teacherId',
            },
            ExpressionAttributeValues: {
              ':v': master.version,
              ':i': inst,
              ':teacher': assignedTeacherKey,
            },
          },
        });
      }
      actions.push(
        deleteAction('sessions', id, session.version, inst),
        auditAction(inst, 'CLASS_SESSION_DELETED', id, String(claims.sub), {
          className: String(session.legacyPayload?.name || session.name || 'Class'),
          date: session.localDate || session.legacyPayload?.date,
          startTime: session.localStartTime || session.legacyPayload?.startTime,
        }),
      );
      await transact(actions);
      await activity
        .notify({
          institution: inst,
          classIds: [session.classId],
          title: 'Class schedule changed',
          detail: `Session cancelled · ${session.localDate || session.legacyPayload?.date || ''}`,
          category: 'Schedule',
          resourceId: id,
        })
        .catch(() => {});
      return { deleted: true, id };
    },
    async previewDeleteClass(inst: InstitutionId, id: string, body: Record<string, any>) {
      checkVersion(body?.expectedVersion);
      const master = await masterFor(inst, id);
      if (master.version !== body.expectedVersion)
        throw httpError(409, 'Class changed. Refresh first.');
      // Any enrolment, even inactive, is history. Archive the master instead of orphaning that history.
      const enrolments = await scan('enrolments');
      if (enrolments.some((e) => e.institutionId === inst && e.classId === id))
        throw httpError(
          409,
          'Class has student enrolment history. Archive it instead of permanently deleting it.',
        );
      const all = await scan('sessions');
      const linked = all.filter((s) => s.institutionId === inst && s.classId === id);
      if (linked.length + 2 > MAX_CLASS_DELETES)
        throw httpError(
          413,
          'Class has too many sessions. Delete sessions in batches before deleting the class.',
        );
      for (const row of linked) {
        if (row.recordType === 'class-session') await ensureNoSessionHistory(inst, row.sessionId);
      }
      const signature = createHash('sha256')
        .update(JSON.stringify(classDeleteFingerprint(id, master.version, linked)))
        .digest('hex');
      return {
        classId: id,
        name: master.legacyPayload?.name ?? master.name,
        masterVersion: master.version,
        sessionCount: linked.filter((x) => x.recordType === 'class-session').length,
        ruleCount: linked.filter((x) => x.recordType === 'series-change').length,
        dates: linked
          .filter((x) => x.recordType === 'class-session')
          .map((x) => x.localDate)
          .filter(Boolean),
        signature,
      };
    },
    async changeMasterLifecycle(
      inst: InstitutionId,
      id: string,
      body: Record<string, any>,
      claims: Claims,
    ) {
      checkId(id);
      checkVersion(body?.expectedVersion);
      if (
        Object.keys(body).some((key) => !['lifecycleStatus', 'expectedVersion'].includes(key)) ||
        !['active', 'paused', 'archived'].includes(body.lifecycleStatus)
      )
        throw httpError(400, 'Choose Active, Paused or Archived.');
      const master = await masterFor(inst, id);
      if (master.version !== body.expectedVersion)
        throw httpError(409, 'Class changed. Refresh and try again.');
      const currentStatus =
        master.lifecycleStatus ?? master.legacyPayload?.lifecycleStatus ?? 'active';
      const publicRecord = (lifecycleStatus: string, version: number, updatedAt?: string) => {
        const record = { ...(master.legacyPayload ?? {}) };
        for (const key of ['PK', 'SK', 'entityType', 'lifecycleUpdatedBy']) delete record[key];
        return {
          ...record,
          id: record.id ?? master.classId,
          recordType: 'class',
          lifecycleStatus,
          version,
          ...(updatedAt ? { updatedAt } : {}),
        };
      };
      if (currentStatus === body.lifecycleStatus)
        return { record: publicRecord(currentStatus, master.version, master.updatedAt) };

      const now = new Date().toISOString();
      const nextVersion = master.version + 1;
      const legacyPayload = {
        ...(master.legacyPayload ?? {}),
        lifecycleStatus: body.lifecycleStatus,
        version: nextVersion,
        updatedAt: now,
      };
      const updated = {
        ...master,
        lifecycleStatus: body.lifecycleStatus,
        lifecycleUpdatedBy: String(claims.sub),
        version: nextVersion,
        updatedAt: now,
        legacyPayload,
      };
      await transact([
        {
          Put: {
            TableName: table('classes'),
            Item: updated,
            ConditionExpression: '#v=:v AND #i=:i AND #type=:class',
            ExpressionAttributeNames: {
              '#v': 'version',
              '#i': 'institutionId',
              '#type': 'recordType',
            },
            ExpressionAttributeValues: {
              ':v': master.version,
              ':i': inst,
              ':class': 'class',
            },
          },
        },
        auditAction(inst, 'MASTER_CLASS_LIFECYCLE_CHANGED', id, String(claims.sub)),
      ]);
      return {
        record: publicRecord(body.lifecycleStatus, nextVersion, now),
      };
    },
    async deleteClass(inst: InstitutionId, id: string, body: Record<string, any>, claims: Claims) {
      if (body?.confirm !== true || typeof body.signature !== 'string')
        throw httpError(400, 'Preview and confirmation required.');
      const preview = await this.previewDeleteClass(inst, id, body);
      if (body.signature !== preview.signature)
        throw httpError(409, 'Deletion preview changed. Refresh and review again.');
      const master = await masterFor(inst, id);
      const linked = (await scan('sessions')).filter(
        (x) => x.institutionId === inst && x.classId === id,
      );
      const actualSignature = createHash('sha256')
        .update(JSON.stringify(classDeleteFingerprint(id, body.expectedVersion, linked)))
        .digest('hex');
      if (actualSignature !== body.signature)
        throw httpError(409, 'Class sessions changed since preview. Review again.');
      const actions = [
        deleteAction('classes', id, body.expectedVersion, inst),
        ...linked.map((row) => classDeleteAction(row, id, inst)),
        auditAction(inst, 'MASTER_CLASS_DELETED', id, String(claims.sub), {
          className: String(master.legacyPayload?.name || master.name || 'Class'),
          sessionCount: linked.length,
        }),
      ];
      if (actions.length > 100) throw httpError(413, 'Too many linked records to delete safely.');
      await transact(actions);
      return {
        deleted: true,
        classId: id,
        sessionCount: preview.sessionCount,
        ruleCount: preview.ruleCount,
      };
    },
    async previewDeleteSeries(
      inst: InstitutionId,
      id: string,
      body: Record<string, any>,
      claims: Claims,
      isAdmin = false,
    ) {
      checkVersion(body?.expectedVersion);
      const master = await masterFor(inst, id);
      if (!isAdmin) await assigned(inst, id, claims);
      if (master.version !== body.expectedVersion)
        throw httpError(409, 'Class changed. Refresh first.');
      const from = body.effectiveFrom,
        until = body.effectiveUntil;
      if (
        typeof from !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(from) ||
        typeof until !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(until) ||
        until < from
      )
        throw httpError(400, 'Choose a valid date range.');
      const linked = (await scan('sessions')).filter(
        (x) =>
          x.institutionId === inst &&
          x.classId === id &&
          x.recordType === 'class-session' &&
          x.localDate >= from &&
          x.localDate <= until,
      );
      if (!linked.length) throw httpError(400, 'No stored sessions in this range.');
      if (linked.length > MAX_DELETE_SESSIONS) throw httpError(413, 'Select a smaller date range.');
      for (const row of linked) await ensureNoSessionHistory(inst, row.sessionId);
      const signature = createHash('sha256')
        .update(
          JSON.stringify([
            id,
            master.version,
            ...linked
              .map((s) => [s.sessionId, s.version])
              .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
          ]),
        )
        .digest('hex');
      return {
        count: linked.length,
        from,
        until,
        dates: linked.map((x) => ({
          date: x.localDate,
          name: x.legacyPayload?.name ?? '',
          id: x.sessionId,
        })),
        signature,
      };
    },
    async deleteSeries(
      inst: InstitutionId,
      id: string,
      body: Record<string, any>,
      claims: Claims,
      isAdmin = false,
    ) {
      if (body?.confirm !== true || typeof body.signature !== 'string')
        throw httpError(400, 'Preview and confirmation required.');
      const preview = await this.previewDeleteSeries(inst, id, body, claims, isAdmin);
      if (preview.signature !== body.signature)
        throw httpError(409, 'Preview changed. Review again.');
      const { master, assignedTeacherKey } = isAdmin
        ? { master: await masterFor(inst, id), assignedTeacherKey: undefined }
        : await assigned(inst, id, claims);
      if (master.version !== body.expectedVersion)
        throw httpError(409, 'Class changed. Refresh first.');
      const all = await scan('sessions');
      const selected = all.filter(
        (x) =>
          x.institutionId === inst &&
          x.classId === id &&
          x.recordType === 'class-session' &&
          x.localDate >= preview.from &&
          x.localDate <= preview.until,
      );
      const actualSignature = createHash('sha256')
        .update(
          JSON.stringify([
            id,
            body.expectedVersion,
            ...selected
              .map((s) => [s.sessionId, s.version])
              .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
          ]),
        )
        .digest('hex');
      if (actualSignature !== body.signature)
        throw httpError(409, 'Session range changed since preview. Review again.');
      const names: Record<string, string> = { '#v': 'version', '#i': 'institutionId' };
      const values: Record<string, unknown> = { ':v': master.version, ':i': inst };
      let condition = '#v=:v AND #i=:i';
      if (assignedTeacherKey) {
        names['#teachers'] = 'teacherPersonIds';
        names['#legacy'] = 'legacyPayload';
        names['#tid'] = 'teacherId';
        values[':teacher'] = assignedTeacherKey;
        condition += ' AND (contains(#teachers,:teacher) OR #legacy.#tid=:teacher)';
      }
      await transact([
        {
          ConditionCheck: {
            TableName: table('classes'),
            Key: { classId: master.classId },
            ConditionExpression: condition,
            ExpressionAttributeNames: names,
            ExpressionAttributeValues: values,
          },
        },
        ...selected.map((row) => deleteAction('sessions', row.sessionId, row.version, inst)),
        auditAction(inst, 'CLASS_SESSION_RANGE_DELETED', id, String(claims.sub), {
          className: String(master.legacyPayload?.name || master.name || 'Class'),
          sessionCount: selected.length,
          from: preview.from,
          until: preview.until,
        }),
      ]);
      return { deleted: true, count: preview.count };
    },
  };
}
let singleton: ReturnType<typeof makeM10FinalScheduleSessionAdmin> | undefined;
export function defaultM10FinalScheduleSessionAdmin() {
  if (!singleton)
    singleton = makeM10FinalScheduleSessionAdmin(
      DynamoDBDocumentClient.from(
        new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }),
        { marshallOptions: { removeUndefinedValues: true } },
      ),
    );
  return singleton;
}
