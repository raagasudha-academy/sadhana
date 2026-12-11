/** Per-class scheduled practice reminders for Sadhana learners. */
import { createHash, randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { entityTable } from './entityTables.mjs';
import type { InstitutionId } from './model.ts';
import type { DB } from './finalScheduleSessionAdmin.ts';
import { finalSwaraMitraPreferences } from './finalSwaraMitraPreferences.ts';
import { swaraMitraOutbox } from './swaramitraOutbox.ts';
import { projectSeriesRecord } from './scheduleSeries.ts';
import {
  classTimeZone,
  classTimeZoneForName,
  classTimeZoneLabel,
  classWallTimeToUtc,
  indiaClassTimeDefaults,
  type ClassTimeZone,
} from './classTimeZones.ts';

const TIME_ZONE = 'Europe/London';
const DAY_MS = 24 * 60 * 60 * 1000;
const reminderId = (institution: InstitutionId, classId: string) => `${institution}#${classId}`;
const validTime = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const LEGACY_DEFAULT_ATTENDANCE_MESSAGE =
  'A reminder for your {className} class. Please check Sadhana for the latest details.';
const DEFAULT_ATTENDANCE_MESSAGE =
  '⏰ *{academy} · {className}*\nYour class is {reminderLead}.\n*{date} · {timeRange} {timeZone}*\nLocation: {location}\nSee you there!';

const attendanceMessage = (value: unknown) =>
  typeof value !== 'string' || !value.trim() || value.trim() === LEGACY_DEFAULT_ATTENDANCE_MESSAGE
    ? DEFAULT_ATTENDANCE_MESSAGE
    : value.trim();

function formatTimeRange(startTime: string, endTime?: string) {
  const formatTime = (time: string) => {
    const [hour, minute] = time.split(':').map(Number);
    return {
      time: `${hour % 12 || 12}:${String(minute).padStart(2, '0')}`,
      period: hour < 12 ? 'am' : 'pm',
    };
  };
  const start = formatTime(startTime);
  if (!endTime) return `${start.time} ${start.period}`;
  const end = formatTime(endTime);
  return start.period === end.period
    ? `${start.time}–${end.time} ${end.period}`
    : `${start.time} ${start.period}–${end.time} ${end.period}`;
}

function renderAttendanceMessage(
  template: string,
  session: any,
  institution: InstitutionId,
  leadHours: number,
) {
  const location = typeof session.location === 'string' ? session.location.trim() : '';
  const timeZone = classTimeZone(session);
  const rawTemplate = attendanceMessage(template);
  const configuredTemplate =
    timeZone === 'Asia/Kolkata'
      ? rawTemplate.replace(/4(?:[.:]00)?\s*pm\s*IST/gi, '{timeRange} IST')
      : rawTemplate;
  const hasDate = configuredTemplate.includes('{date}');
  const hasTime =
    configuredTemplate.includes('{timeRange}') || configuredTemplate.includes('{time}');
  const replacements: Record<string, string> = {
    className: String(session.name || 'class'),
    date: formatDate(session.date, timeZone),
    time: session.startTime,
    endTime: session.endTime || '',
    timeRange: formatTimeRange(session.startTime, session.endTime),
    timeZone: classTimeZoneLabel(timeZone, session.date),
    location,
    academy: institution === 'sruti' ? 'Śruti' : 'Raaga Sudha',
    reminderLead: leadHours === 24 ? 'tomorrow' : `in ${leadHours} hours`,
  };
  const body = configuredTemplate
    .replace(
      /\{(className|date|time|endTime|timeRange|timeZone|location|academy|reminderLead)\}/g,
      (_match, key: string) => replacements[key] || '',
    )
    .split('\n')
    .filter((line) => line.trim() !== 'Location:')
    .join('\n')
    .trim();
  const details = [
    !hasDate ? formatDate(session.date, timeZone) : '',
    !hasTime
      ? `Class time: ${formatTimeRange(session.startTime, session.endTime)} ${classTimeZoneLabel(timeZone, session.date)}`
      : '',
    location && !configuredTemplate.includes('{location}') ? `Location: ${location}` : '',
    !configuredTemplate.includes('{reminderLead}') ? `This class is in ${leadHours} hours.` : '',
  ].filter(Boolean);
  return [body, ...details].filter(Boolean).join('\n');
}

function localParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
  };
}

function formatDate(date: string, timeZone: ClassTimeZone = 'Europe/London') {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
    .format(new Date(`${date}T12:00:00Z`))
    .replace(',', '');
}

/** Return the next matching wall-clock time in Europe/London, including DST changes. */
export function nextPracticeReminderRunAt(from: Date, daysOfWeek: number[], time: string): string {
  if (
    !validTime(time) ||
    !daysOfWeek.length ||
    daysOfWeek.some((day) => !Number.isInteger(day) || day < 0 || day > 6)
  )
    throw new Error('Invalid practice reminder schedule.');
  const [hour, minute] = time.split(':').map(Number);
  const current = localParts(from);
  const currentLocalDate = new Date(Date.UTC(current.year, current.month - 1, current.day));
  const candidates: number[] = [];
  for (let offset = 0; offset <= 7; offset++) {
    const dayDate = new Date(currentLocalDate.getTime() + offset * DAY_MS);
    if (!daysOfWeek.includes(dayDate.getUTCDay())) continue;
    const desiredMinute = hour * 60 + minute;
    const wallClockAsUtc = Date.UTC(
      dayDate.getUTCFullYear(),
      dayDate.getUTCMonth(),
      dayDate.getUTCDate(),
      hour,
      minute,
    );
    const exactMatches: number[] = [];
    let firstValidMinuteAfterTarget: number | undefined;
    // Search both sides of the nominal UTC time so repeated fall-back times are
    // found, while a skipped spring-forward time advances to the first valid
    // local minute after the requested wall time.
    for (
      let candidate = wallClockAsUtc - 2 * 60 * 60 * 1000;
      candidate <= wallClockAsUtc + 2 * 60 * 60 * 1000;
      candidate += 60_000
    ) {
      const actual = localParts(new Date(candidate));
      if (
        actual.year !== dayDate.getUTCFullYear() ||
        actual.month !== dayDate.getUTCMonth() + 1 ||
        actual.day !== dayDate.getUTCDate()
      )
        continue;
      const actualMinute = actual.hour * 60 + actual.minute;
      if (actualMinute === desiredMinute) exactMatches.push(candidate);
      else if (actualMinute > desiredMinute && firstValidMinuteAfterTarget === undefined)
        firstValidMinuteAfterTarget = candidate;
    }
    const dayCandidates = exactMatches.length ? exactMatches : [firstValidMinuteAfterTarget];
    for (const candidate of dayCandidates) {
      if (candidate !== undefined && candidate > from.getTime()) candidates.push(candidate);
    }
  }
  if (!candidates.length) throw new Error('Unable to calculate the next practice reminder time.');
  return new Date(Math.min(...candidates)).toISOString();
}

type Reminder = {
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
  updatedBy: string;
  version: number;
};

const tableName = () => process.env.SWARAMITRA_PRACTICE_REMINDERS_TABLE || '';
const cleanReminder = (row: Record<string, any>) => ({
  reminderId: row.reminderId,
  institution: row.institution,
  classId: row.classId,
  className: row.className,
  enabled: row.enabled === true,
  attendanceEnabled: row.attendanceEnabled !== false,
  attendanceLeadHours: Number(row.attendanceLeadHours) || 24,
  attendanceSendWhatsApp: row.attendanceSendWhatsApp === true,
  attendanceMessage: attendanceMessage(row.attendanceMessage),
  daysOfWeek: Array.isArray(row.daysOfWeek) ? row.daysOfWeek : [],
  time: row.time || '18:00',
  sendWhatsApp: row.sendWhatsApp === true,
  message: row.message || '',
  nextRunAt: row.nextRunAt,
  updatedAt: row.updatedAt,
  version: row.version || 1,
});

export function makeSwaraMitraPracticeReminderConfig(db: DB, now = () => new Date()) {
  const requireTable = () => {
    const value = tableName();
    if (!value) throw new Error('Practice reminders are not configured.');
    return value;
  };
  return {
    async list(institution: InstitutionId) {
      const result = await db.send(
        new ScanCommand({ TableName: requireTable(), ConsistentRead: true, Limit: 1000 }),
      );
      return (result.Items || [])
        .filter((row: any) => row.institution === institution)
        .map(cleanReminder);
    },
    async save(
      input: Omit<
        Reminder,
        | 'reminderId'
        | 'institution'
        | 'className'
        | 'nextRunAt'
        | 'updatedAt'
        | 'updatedBy'
        | 'version'
      > & {
        institution: InstitutionId;
        classId: string;
        className: string;
        attendanceEnabled: boolean;
        attendanceLeadHours: number;
        attendanceSendWhatsApp: boolean;
        attendanceMessage: string;
        actor: string;
        actorDisplayName?: string;
        expectedVersion?: number;
      },
    ) {
      const timestamp = now();
      const id = reminderId(input.institution, input.classId);
      const previous = await db.send(
        new GetCommand({
          TableName: requireTable(),
          Key: { reminderId: id },
          ConsistentRead: true,
        }),
      );
      const version = Number(previous.Item?.version || 0);
      if (input.expectedVersion !== undefined && input.expectedVersion !== version)
        throw Object.assign(
          new Error('Practice reminder settings changed. Refresh and try again.'),
          { status: 409 },
        );
      const nextRunAt = input.enabled
        ? nextPracticeReminderRunAt(timestamp, input.daysOfWeek, input.time)
        : undefined;
      const item: Reminder = {
        reminderId: id,
        institution: input.institution,
        classId: input.classId,
        className: input.className,
        enabled: input.enabled,
        attendanceEnabled: input.attendanceEnabled,
        attendanceLeadHours: input.attendanceLeadHours,
        attendanceSendWhatsApp: input.attendanceSendWhatsApp,
        attendanceMessage: attendanceMessage(input.attendanceMessage),
        daysOfWeek: input.daysOfWeek,
        time: input.time,
        sendWhatsApp: input.sendWhatsApp,
        message: input.message,
        ...(nextRunAt ? ({ nextRunAt, GSI1PK: 'enabled', GSI1SK: nextRunAt } as any) : {}),
        updatedAt: timestamp.toISOString(),
        updatedBy: input.actor,
        version: version + 1,
      };
      const snapshot = (row: Partial<Reminder> | undefined) =>
        row
          ? {
              attendanceEnabled: row.attendanceEnabled !== false,
              attendanceLeadHours: Number(row.attendanceLeadHours) || 24,
              attendanceSendWhatsApp: row.attendanceSendWhatsApp === true,
              attendanceMessage: attendanceMessage(row.attendanceMessage),
              enabled: row.enabled === true,
              daysOfWeek: Array.isArray(row.daysOfWeek) ? [...row.daysOfWeek].sort() : [],
              time: row.time || '18:00',
              sendWhatsApp: row.sendWhatsApp === true,
              message: row.message || '',
            }
          : null;
      const actorDisplayName = String(
        input.actorDisplayName || input.actor || 'Administrator',
      ).slice(0, 120);
      const audit = {
        auditId: `AUDIT-${randomUUID()}`,
        institutionId: input.institution,
        action: 'SWARAMITRA_REMINDER_SETTINGS_UPDATED',
        actorCognitoSub: input.actor,
        actorDisplayName,
        resourceType: 'class-reminder',
        resourceId: input.classId,
        resourceKey: `${input.institution}#class-reminder#${input.classId}`,
        timestamp: timestamp.toISOString(),
        details: {
          className: input.className,
          previous: snapshot(previous.Item),
          next: snapshot(item),
        },
      };
      try {
        await db.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Put: {
                  TableName: requireTable(),
                  Item: item,
                  ...(version === 0
                    ? { ConditionExpression: 'attribute_not_exists(reminderId)' }
                    : {
                        ConditionExpression: '#version=:version',
                        ExpressionAttributeNames: { '#version': 'version' },
                        ExpressionAttributeValues: { ':version': version },
                      }),
                },
              },
              {
                Put: {
                  TableName: entityTable('audit'),
                  Item: audit,
                  ConditionExpression: 'attribute_not_exists(auditId)',
                },
              },
            ],
          }),
        );
      } catch (error: any) {
        const conditionalConflict =
          error?.name === 'ConditionalCheckFailedException' ||
          (error?.name === 'TransactionCanceledException' &&
            error?.CancellationReasons?.some(
              (reason: any) => reason?.Code === 'ConditionalCheckFailed',
            ));
        if (conditionalConflict)
          throw Object.assign(
            new Error('Practice reminder settings changed. Refresh and try again.'),
            { status: 409 },
          );
        throw error;
      }
      return cleanReminder(item);
    },
  };
}

export async function swaraMitraPracticeReminderRoute(
  context: any,
  deps: any,
  access: any,
  env = process.env,
) {
  if (env.SADHANA_ENTITY_TABLE_SET !== 'final') return undefined;
  const { parts, method, query = {}, claims, event = {} } = context;
  if (
    parts?.[0] !== 'integrations' ||
    parts?.[1] !== 'swaramitra' ||
    parts?.[2] !== 'practice-reminders'
  )
    return undefined;
  if (!claims?.sub) return { status: 401, body: { error: 'Sign in to Sadhana.' } };
  const institution = query.institution ?? context.inst;
  if (institution !== 'raaga' && institution !== 'sruti')
    return { status: 400, body: { error: 'Choose a valid institution.' } };
  access.view(claims, institution);
  const isAdmin = access.permittedInstitutions(claims).includes(institution);
  let assignedClassIds: Set<string> | undefined;
  if (!isAdmin) {
    const teacher = await deps.directory('teacherMe', institution, claims);
    if (!teacher?.linked || !teacher.teacherId)
      return { status: 403, body: { error: 'Verified academy teacher required.' } };
    const classes = await deps.directory('classes', institution, claims);
    assignedClassIds = new Set(
      (classes?.records || [])
        .filter(
          (row: any) =>
            row?.teacherId === teacher.teacherId &&
            row?.lifecycleStatus !== 'archived' &&
            row?.archived !== true,
        )
        .map((row: any) => row.id)
        .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0),
    );
  }
  if (method === 'GET' && parts.length === 3) {
    const records = await deps.config.list(institution);
    return {
      status: 200,
      body: {
        records: assignedClassIds
          ? records.filter((record: any) => assignedClassIds?.has(record.classId))
          : records,
      },
    };
  }
  if (method !== 'PUT' || parts.length !== 3) return undefined;
  let data: any;
  try {
    data = event.body
      ? JSON.parse(
          event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body,
        )
      : {};
  } catch {
    return { status: 400, body: { error: 'Invalid JSON.' } };
  }
  const fields = [
    'classId',
    'enabled',
    'attendanceEnabled',
    'attendanceLeadHours',
    'attendanceSendWhatsApp',
    'attendanceMessage',
    'daysOfWeek',
    'time',
    'sendWhatsApp',
    'message',
    'expectedVersion',
  ];
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    Object.keys(data).some((key) => !fields.includes(key))
  )
    return { status: 400, body: { error: 'Invalid practice reminder settings.' } };
  if (
    typeof data.classId !== 'string' ||
    !/^[A-Za-z0-9_-]{4,150}$/.test(data.classId) ||
    typeof data.enabled !== 'boolean' ||
    typeof data.attendanceEnabled !== 'boolean' ||
    ![2, 6, 12, 24].includes(data.attendanceLeadHours) ||
    typeof data.attendanceSendWhatsApp !== 'boolean' ||
    (data.attendanceMessage !== undefined &&
      (typeof data.attendanceMessage !== 'string' || data.attendanceMessage.length > 500)) ||
    typeof data.sendWhatsApp !== 'boolean' ||
    !Array.isArray(data.daysOfWeek) ||
    data.daysOfWeek.some(
      (day: unknown) => !Number.isInteger(day) || Number(day) < 0 || Number(day) > 6,
    ) ||
    new Set(data.daysOfWeek).size !== data.daysOfWeek.length ||
    !validTime(data.time) ||
    typeof data.message !== 'string' ||
    data.message.length > 500 ||
    (data.expectedVersion !== undefined &&
      (!Number.isSafeInteger(data.expectedVersion) || data.expectedVersion < 0)) ||
    (data.enabled && !data.daysOfWeek.length)
  )
    return {
      status: 400,
      body: { error: 'Choose at least one day, a valid time, and a short message.' },
    };
  if (
    (data.sendWhatsApp || data.attendanceSendWhatsApp) &&
    env.SADHANA_SWARAMITRA_WHATSAPP !== 'enabled'
  )
    return { status: 503, body: { error: 'WhatsApp delivery is disabled for this environment.' } };
  const classes = await deps.directory('classes', institution, claims);
  const target = (classes?.records || []).find(
    (row: any) =>
      row.id === data.classId && row.archived !== true && row.lifecycleStatus !== 'archived',
  );
  if (!target) return { status: 404, body: { error: 'Active class not found.' } };
  if (assignedClassIds && !assignedClassIds.has(data.classId))
    return {
      status: 403,
      body: { error: 'You can only change reminders for your assigned classes.' },
    };
  const result = await deps.config.save({
    institution,
    classId: data.classId,
    className: String(target.name || target.className || 'Class'),
    enabled: data.enabled,
    attendanceEnabled: data.attendanceEnabled,
    attendanceLeadHours: data.attendanceLeadHours,
    attendanceSendWhatsApp: data.attendanceSendWhatsApp,
    attendanceMessage:
      typeof data.attendanceMessage === 'string'
        ? attendanceMessage(data.attendanceMessage)
        : DEFAULT_ATTENDANCE_MESSAGE,
    daysOfWeek: data.daysOfWeek,
    time: data.time,
    sendWhatsApp: data.sendWhatsApp,
    message: data.message.trim(),
    actor: claims.sub,
    actorDisplayName:
      (await deps.actorDisplayName?.(claims.sub)) ||
      claims.name ||
      [claims.given_name, claims.family_name].filter(Boolean).join(' ') ||
      claims.email ||
      claims['cognito:username'] ||
      claims.sub,
    expectedVersion: data.expectedVersion,
  });
  return { status: 200, body: { record: result } };
}

async function scheduledRows(db: DB, pk: string) {
  const rows: any[] = [];
  let cursor: Record<string, any> | undefined;
  do {
    const page = await db.send(
      new QueryCommand({
        TableName: process.env.SADHANA_TABLE_NAME || '',
        KeyConditionExpression: 'PK=:pk',
        ExpressionAttributeValues: { ':pk': pk },
        ExclusiveStartKey: cursor,
        Limit: 250,
      }),
    );
    rows.push(...(page.Items || []));
    cursor = page.LastEvaluatedKey;
    if (rows.length > 5000) throw new Error('Attendance reminder schedule exceeds safe limit.');
  } while (cursor);
  return rows;
}

async function attendanceOccurrences(db: DB, institution: InstitutionId, now: Date) {
  const [records, rules] = await Promise.all([
    scheduledRows(db, `SCHEDULE#${institution}`),
    scheduledRows(db, `SCHEDULE_SERIES#${institution}`),
  ]);
  const masters = records.filter((row) => row.recordType === 'class');
  const sessions = records.filter((row) => row.recordType === 'class-session');
  const explicit = new Map(
    sessions
      .filter((row) => row.classId && row.date)
      .map((row) => {
        const master = masters.find((item) => item.id === row.classId);
        const defaults = master ? indiaClassTimeDefaults(master.name) : undefined;
        const overrides = new Set(row.sessionOverrideFields || []);
        const base = {
          ...row,
          timezone: master ? classTimeZone(master) : classTimeZoneForName(row.name),
          ...(defaults
            ? {
                ...(!overrides.has('startTime') ? { startTime: defaults.startTime } : {}),
                ...(!overrides.has('endTime') ? { endTime: defaults.endTime } : {}),
              }
            : {}),
        };
        return [`${row.classId}#${row.date}`, projectSeriesRecord(base, rules, row.date)];
      }),
  );
  const candidates = [...explicit.values()];
  const current = localParts(now);
  const localToday = new Date(Date.UTC(current.year, current.month - 1, current.day));
  for (const master of masters) {
    if (master.status === 'cancelled' || master.recurrence?.frequency !== 'weekly') continue;
    for (let offset = 0; offset <= 8; offset++) {
      const date = new Date(localToday.getTime() + offset * DAY_MS).toISOString().slice(0, 10);
      if (explicit.has(`${master.id}#${date}`)) continue;
      const effective = projectSeriesRecord(
        {
          ...master,
          ...indiaClassTimeDefaults(master.name),
          timezone: classTimeZone(master),
        },
        rules,
        date,
      );
      const weekdays = effective.recurrence?.weekdays;
      if (
        effective.status === 'cancelled' ||
        !Array.isArray(weekdays) ||
        !weekdays.includes(new Date(`${date}T12:00:00Z`).getUTCDay()) ||
        !validTime(effective.startTime)
      )
        continue;
      candidates.push({
        ...effective,
        recordType: 'class-session',
        classId: master.id,
        id: master.id,
        date,
      });
    }
  }
  return candidates.filter(
    (row) => row.status !== 'cancelled' && row.date && validTime(row.startTime),
  );
}

async function activeStudentIds(db: DB, institution: InstitutionId, classId: string, date: string) {
  const enrolments: any[] = [];
  let cursor: Record<string, any> | undefined;
  do {
    const page = await db.send(
      new QueryCommand({
        TableName: entityTable('enrolments'),
        IndexName: 'ClassEnrolmentsIndex',
        KeyConditionExpression: 'classId=:classId',
        ExpressionAttributeValues: { ':classId': classId },
        ExclusiveStartKey: cursor,
        Limit: 200,
      }),
    );
    enrolments.push(...(page.Items || []));
    cursor = page.LastEvaluatedKey;
    if (enrolments.length > 2000)
      throw new Error('Attendance reminder class roster exceeds safe limit.');
  } while (cursor);
  return [
    ...new Set(
      enrolments
        .filter(
          (entry) =>
            entry.institutionId === institution &&
            entry.status === 'active' &&
            entry.archived !== true &&
            (!entry.startDate || entry.startDate <= date) &&
            (!entry.endDate || entry.endDate >= date),
        )
        .map((entry) => entry.studentId)
        .filter((id): id is string => typeof id === 'string'),
    ),
  ];
}

async function runAttendanceReminders(db: DB, dependencies: any, now: Date) {
  const settings: any[] = [];
  let cursor: Record<string, any> | undefined;
  do {
    const page = await db.send(
      new ScanCommand({
        TableName: tableName(),
        ConsistentRead: true,
        Limit: 500,
        ExclusiveStartKey: cursor,
      }),
    );
    settings.push(...(page.Items || []));
    cursor = page.LastEvaluatedKey;
    if (settings.length > 5000) throw new Error('Attendance reminder settings exceed safe limit.');
  } while (cursor);
  const settingsByKey = new Map(settings.map((row) => [`${row.institution}#${row.classId}`, row]));
  let sentSessions = 0;
  for (const institution of ['raaga', 'sruti'] as const) {
    const sessions = await attendanceOccurrences(db, institution, now);
    for (const session of sessions) {
      const classId = session.classId || session.id;
      const timeZone = classTimeZone(session);
      const startsAt = classWallTimeToUtc(session.date, session.startTime, timeZone);
      const setting = settingsByKey.get(`${institution}#${classId}`);
      const attendanceLeadHours = Number(setting?.attendanceLeadHours) || 24;
      const reminderAt = startsAt - attendanceLeadHours * 60 * 60_000;
      // The worker runs every five minutes. A short grace period avoids duplicate sends,
      // while allowing a delayed invocation to catch up once.
      if (reminderAt > now.getTime() || now.getTime() - reminderAt > 15 * 60_000) continue;
      if (setting?.attendanceEnabled === false) continue;
      const studentIds = await activeStudentIds(db, institution, classId, session.date);
      if (!studentIds.length) continue;
      const className = session.name || setting?.className || 'your class';
      const startLabel = formatTimeRange(session.startTime, session.endTime);
      const zoneLabel = classTimeZoneLabel(timeZone, session.date);
      const leadLabel = attendanceLeadHours === 24 ? '24 hours' : `${attendanceLeadHours} hours`;
      const location = typeof session.location === 'string' ? session.location.trim() : '';
      const locationLabel = location ? ` Location: ${location}.` : '';
      const message = `A reminder that ${className} is in ${leadLabel} (${formatDate(session.date, timeZone)} at ${startLabel} ${zoneLabel}).${locationLabel} Please check Sadhana for the latest details.`;
      const whatsappMessage = `${renderAttendanceMessage(
        setting?.attendanceMessage || DEFAULT_ATTENDANCE_MESSAGE,
        { ...session, name: className },
        institution,
        attendanceLeadHours,
      )}`;
      const requestId = createHash('sha256')
        .update(`attendance-reminder\n${institution}\n${classId}\n${session.date}`)
        .digest('hex');
      for (const studentId of studentIds) {
        const notificationId = `NOTIFICATION-${createHash('sha256')
          .update(`attendance-reminder\n${institution}\n${classId}\n${session.date}\n${studentId}`)
          .digest('hex')}`;
        try {
          await db.send(
            new PutCommand({
              TableName: entityTable('notifications'),
              Item: {
                notificationId,
                recordType: 'learner-activity',
                institutionId: institution,
                recipientPersonId: studentId,
                title: 'Class reminder',
                detail: message,
                category: 'Attendance',
                resourceId: `class:${classId}`,
                createdAt: now.toISOString(),
                read: false,
              },
              ConditionExpression: 'attribute_not_exists(notificationId)',
            }),
          );
        } catch (error: any) {
          if (error?.name !== 'ConditionalCheckFailedException') throw error;
        }
      }
      if (setting?.attendanceSendWhatsApp === true && envWhatsappEnabled()) {
        const recipients = await dependencies.preferences.listRecipients(institution, studentIds);
        const byPhone = new Map<
          string,
          { allStudentIds: string[]; eligibleStudentIds: string[] }
        >();
        for (const record of recipients) {
          const digits = String(record.phone || '').replace(/\D/g, '');
          if (digits.length < 8 || digits.length > 15) continue;
          const phone = `+${digits}`;
          const group = byPhone.get(phone) || { allStudentIds: [], eligibleStudentIds: [] };
          group.allStudentIds.push(record.studentId);
          if (record.whatsappAllowed === true && record.whatsappReady === true)
            group.eligibleStudentIds.push(record.studentId);
          byPhone.set(phone, group);
        }
        const groups = [...byPhone.values()]
          .filter((group) => group.eligibleStudentIds.length > 0)
          .map((group) => ({
            groupId: [...group.allStudentIds].sort()[0],
            studentIds: group.eligibleStudentIds,
          }));
        /*
         * Include the whole shared-phone cohort only in the stable group ID,
         * never in the names to send. The outbox contains eligible IDs only.
         */
        if (groups.length)
          await dependencies.outbox.enqueue({
            institution,
            classId,
            className,
            studentIds: [],
            recipientGroups: groups,
            resourceId: `class:${classId}`,
            title: 'Class reminder',
            message: whatsappMessage,
            requestId,
          });
      }
      sentSessions++;
    }
  }
  return sentSessions;
}

export function makeSwaraMitraPracticeReminderRunner(
  db: DB,
  dependencies: any,
  now = () => new Date(),
) {
  return async (limit = 40) => {
    const current = now();
    const query = await db.send(
      new QueryCommand({
        TableName: tableName(),
        IndexName: 'DueReminders',
        KeyConditionExpression: 'GSI1PK=:enabled AND GSI1SK<=:now',
        ExpressionAttributeValues: { ':enabled': 'enabled', ':now': current.toISOString() },
        Limit: limit,
        ScanIndexForward: true,
      }),
    );
    let completed = 0;
    for (const row of query.Items || []) {
      if (row.enabled !== true || !['raaga', 'sruti'].includes(row.institution) || !row.nextRunAt)
        continue;
      const slot = row.nextRunAt as string;
      const enrolments: any[] = [];
      let cursor: Record<string, any> | undefined;
      do {
        const active = await db.send(
          new QueryCommand({
            TableName: entityTable('enrolments'),
            IndexName: 'ClassEnrolmentsIndex',
            KeyConditionExpression: 'classId=:classId',
            ExpressionAttributeValues: { ':classId': row.classId },
            Limit: 200,
            ExclusiveStartKey: cursor,
          }),
        );
        enrolments.push(...(active.Items || []));
        cursor = active.LastEvaluatedKey;
        if (enrolments.length > 2000)
          throw new Error('Practice reminder class roster exceeds the safe limit.');
      } while (cursor);
      const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: TIME_ZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(current);
      const studentIds = [
        ...new Set(
          enrolments
            .filter(
              (entry: any) =>
                entry.institutionId === row.institution &&
                entry.status === 'active' &&
                entry.archived !== true &&
                (!entry.startDate || entry.startDate <= today) &&
                (!entry.endDate || entry.endDate >= today),
            )
            .map((entry: any) => entry.studentId)
            .filter((id: any) => typeof id === 'string'),
        ),
      ];
      const recipients = await dependencies.preferences.listRecipients(row.institution, studentIds);
      const requestId = createHash('sha256')
        .update(`practice-reminder\n${row.reminderId}\n${slot}`)
        .digest('hex');
      for (const studentId of studentIds) {
        const notificationId = `NOTIFICATION-${createHash('sha256').update(`${row.reminderId}\n${slot}\n${studentId}`).digest('hex')}`;
        try {
          await db.send(
            new PutCommand({
              TableName: entityTable('notifications'),
              Item: {
                notificationId,
                recordType: 'learner-activity',
                institutionId: row.institution,
                recipientPersonId: studentId,
                title: 'Practice reminder',
                detail: `A friendly reminder from ${row.className}. Open Sadhana to log your practice.`,
                category: 'Practice',
                resourceId: `practice:${row.classId}`,
                createdAt: slot,
                read: false,
              },
              ConditionExpression: 'attribute_not_exists(notificationId)',
            }),
          );
        } catch (error: any) {
          if (error?.name !== 'ConditionalCheckFailedException') throw error;
        }
      }
      const byPhone = new Map<
        string,
        { allStudentIds: Set<string>; eligibleStudentIds: Set<string> }
      >();
      for (const record of recipients) {
        const studentId = String(record.studentId || '');
        const digits = String(record.phone || '').replace(/\D/g, '');
        if (!studentId || digits.length < 8 || digits.length > 15) continue;
        const phone = `+${digits}`;
        const group = byPhone.get(phone) || {
          allStudentIds: new Set<string>(),
          eligibleStudentIds: new Set<string>(),
        };
        group.allStudentIds.add(studentId);
        if (record.whatsappAllowed === true && record.whatsappReady === true)
          group.eligibleStudentIds.add(studentId);
        byPhone.set(phone, group);
      }
      const recipientGroups = [...byPhone.values()]
        .filter((group) => group.eligibleStudentIds.size > 0)
        .map((group) => ({
          groupId: [...group.allStudentIds].sort()[0],
          studentIds: [...group.eligibleStudentIds],
        }));
      if (row.sendWhatsApp === true && envWhatsappEnabled() && recipientGroups.length) {
        await dependencies.outbox.enqueue({
          institution: row.institution,
          classId: row.classId,
          className: row.className,
          studentIds: [],
          recipientGroups,
          resourceId: `practice:${row.classId}`,
          title: 'Practice reminder',
          message:
            row.message ||
            `A friendly reminder from ${row.className}: take a little time to practise today. Open Sadhana to log your practice.`,
          requestId,
        });
      }
      const next = nextPracticeReminderRunAt(current, row.daysOfWeek, row.time);
      try {
        await db.send(
          new UpdateCommand({
            TableName: tableName(),
            Key: { reminderId: row.reminderId },
            UpdateExpression:
              'SET nextRunAt=:next, GSI1SK=:next, lastSentAt=:sent, updatedAt=:sent ADD version :one',
            ConditionExpression: 'enabled=:enabled AND nextRunAt=:slot',
            ExpressionAttributeValues: {
              ':next': next,
              ':sent': current.toISOString(),
              ':enabled': true,
              ':slot': slot,
              ':one': 1,
            },
          }),
        );
        completed++;
      } catch (error: any) {
        if (error?.name !== 'ConditionalCheckFailedException') throw error;
      }
    }
    const attendanceReminders = await runAttendanceReminders(db, dependencies, current);
    return { due: (query.Items || []).length, completed, attendanceReminders };
  };
}

const envWhatsappEnabled = () => process.env.SADHANA_SWARAMITRA_WHATSAPP === 'enabled';
let config: ReturnType<typeof makeSwaraMitraPracticeReminderConfig> | undefined;
export function swaraMitraPracticeReminderConfig() {
  return (config ??= makeSwaraMitraPracticeReminderConfig(
    DynamoDBDocumentClient.from(
      new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }),
      { marshallOptions: { removeUndefinedValues: true } },
    ),
  ));
}
export function runSwaraMitraPracticeReminders() {
  if (
    process.env.SADHANA_ENTITY_TABLE_SET !== 'final' ||
    process.env.SADHANA_ENTITY_FINAL_ACK !== 'enabled'
  )
    throw new Error('Practice reminder worker requires acknowledged canonical tables.');
  const db = DynamoDBDocumentClient.from(
    new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }),
    { marshallOptions: { removeUndefinedValues: true } },
  );
  return makeSwaraMitraPracticeReminderRunner(db, {
    preferences: finalSwaraMitraPreferences(),
    outbox: swaraMitraOutbox(),
  })();
}
