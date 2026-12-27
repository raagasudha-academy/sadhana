import { entityTable } from './entityTables.mjs';
/** M9.5 compatibility reader for the transferred operational setup.
 * Deliberately separate from the current PK/SK tableRouter. Read-only.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { projectSeriesRecord } from './scheduleSeries.ts';
import type { SeriesRule } from './scheduleSeries.ts';
import type { ScheduleInstitution, ScheduleRecord } from './scheduleModel.ts';
import { inferWeeklyRecurrence } from './weeklyRecurrenceInference.ts';
import { classTimeZone, classTimeZoneForName, indiaClassTimeDefaults } from './classTimeZones.ts';

export type CompatibleEntity = 'classes' | 'sessions' | 'events' | 'venues' | 'people';
export type CompatibleItem = {
  personId?: string;
  personTypes?: string[];
  cognitoSub?: string;
  status?: string;
  teacherPersonIds?: string[];
  institutionId?: string;
  institutionIds?: string[];
  recordType?: string;
  classId?: string;
  recurrence?: ScheduleRecord['recurrence'];
  calendarRecord?: Record<string, any>;
  legacyPayload?: Record<string, any>;
};
export type CompatClient = { send: (command: any) => Promise<any> };
const limits: Record<CompatibleEntity, number> = {
  classes: 1500,
  sessions: 6000,
  events: 1500,
  venues: 500,
  people: 1000,
};
export function legacyRecord(item: CompatibleItem): Record<string, any> {
  const payload = item?.calendarRecord ?? item?.legacyPayload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload))
    throw Error('M9_COMPAT_MISSING_LEGACY_PAYLOAD');
  const { PK, SK, GSI1PK, GSI1SK, GSI2PK, GSI2SK, entityType, ...fields } = payload;
  if (typeof fields.id !== 'string' || !fields.id) throw Error('M9_COMPAT_MISSING_LEGACY_ID');
  return fields;
}
function calendarRecord(item: CompatibleItem): Record<string, any> | undefined {
  return item.calendarRecord ?? item.legacyPayload;
}
export function assembleSchedule(
  inst: ScheduleInstitution,
  classes: CompatibleItem[],
  sessions: CompatibleItem[],
  events: CompatibleItem[] = [],
): { records: ScheduleRecord[]; more: false; source: string } {
  // The legacy SCHEDULE partition included special events. M9 stores them separately.
  const regularItems = [
    ...classes,
    ...sessions,
    ...events.filter((item) => calendarRecord(item)?.recordType === 'special-event'),
  ].filter((item) => item.institutionId === inst && item.recordType !== 'series-change');
  const regular = regularItems.map((item) => ({
    item,
    record: legacyRecord(item) as ScheduleRecord,
  }));
  if (inst === 'shared')
    return {
      records: regular
        .filter(
          ({ record }) => record.recordType === 'holiday' || record.recordType === 'special-event',
        )
        .map(({ record }) => record),
      more: false,
      source: 'Sadhana DynamoDB',
    };
  const rules = sessions
    .filter((x) => x.institutionId === inst && x.recordType === 'series-change')
    .map((x) => {
      const raw = calendarRecord(x);
      if (
        !raw ||
        typeof raw.classId !== 'string' ||
        typeof raw.effectiveFrom !== 'string' ||
        !raw.changes
      )
        throw Error('M9_COMPAT_INVALID_SERIES_RULE');
      return raw as SeriesRule;
    });
  const classMasters = regular
    .filter(({ record }) => record.recordType === 'class')
    .map(({ item, record }) => {
      const ids = new Set(
        [item.classId, calendarRecord(item)?.classId, record.id, record.classId].filter(
          (id): id is string => typeof id === 'string' && id.length > 0,
        ),
      );
      const existingRecurrence =
        item.recurrence ?? calendarRecord(item)?.recurrence ?? record.recurrence;
      const inferredRecurrence = existingRecurrence
        ? undefined
        : inferWeeklyRecurrence(
            regular
              .filter(
                ({ record: occurrence, item: occurrenceItem }) =>
                  occurrence.recordType === 'class-session' &&
                  [
                    occurrence.classId,
                    occurrenceItem.classId,
                    calendarRecord(occurrenceItem)?.classId,
                  ].some((id) => typeof id === 'string' && ids.has(id)),
              )
              .map(({ record: occurrence }) => occurrence.date),
          );
      return {
        record: {
          ...record,
          ...indiaClassTimeDefaults(record.name),
          timezone: classTimeZone(record),
          ...((existingRecurrence ?? inferredRecurrence)
            ? { recurrence: existingRecurrence ?? inferredRecurrence }
            : {}),
        },
        ids,
      };
    });
  return {
    records: regular.map(({ item, record }) => {
      if (record.recordType === 'class') {
        const master = classMasters.find(({ ids }) => ids.has(record.id));
        return projectSeriesRecord(
          master?.record ?? { ...record, timezone: classTimeZone(record) },
          rules,
        );
      }
      if (record.recordType !== 'class-session') return projectSeriesRecord(record, rules);
      const master = classMasters.find(({ ids }) =>
        [record.classId, item.classId, calendarRecord(item)?.classId].some(
          (id) => typeof id === 'string' && ids.has(id),
        ),
      );
      const occurrenceRecurrence = master
        ? projectSeriesRecord(master.record, rules, record.date).recurrence
        : undefined;
      const indiaDefaults = master ? indiaClassTimeDefaults(master.record.name) : undefined;
      const overrides = new Set(record.sessionOverrideFields || []);
      return projectSeriesRecord(
        {
          ...record,
          ...(indiaDefaults
            ? {
                ...(!overrides.has('startTime') ? { startTime: indiaDefaults.startTime } : {}),
                ...(!overrides.has('endTime') ? { endTime: indiaDefaults.endTime } : {}),
              }
            : {}),
          timezone: master ? classTimeZone(master.record) : classTimeZoneForName(record.name),
          ...(master ? { classId: master.record.id } : {}),
          ...(occurrenceRecurrence ? { seriesRecurrence: occurrenceRecurrence } : {}),
        },
        rules,
      );
    }),
    more: false,
    source: 'Sadhana DynamoDB',
  };
}
export function assembleManagedEvents(
  inst: 'raaga' | 'sruti',
  items: CompatibleItem[],
): { records: Record<string, any>[] } {
  return {
    records: items
      .filter((x) => x.institutionId === inst)
      .map((x) => legacyRecord(x))
      .filter((x) => x.recordType === 'special-event' && x.managedEvent === true),
  };
}
export function canonicalRecords(rows: ReadonlyArray<object>): string {
  const ordered = rows.map((row) => JSON.stringify(sortDeep(row))).sort();
  return JSON.stringify(ordered);
}
function sortDeep(value: any): any {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, sortDeep(value[k])]),
    );
  return value;
}
export function makeM95CompatibilityReader(client: CompatClient) {
  const scan = async (entity: CompatibleEntity): Promise<CompatibleItem[]> => {
    const rows: CompatibleItem[] = [];
    let cursor: Record<string, unknown> | undefined;
    do {
      const result = await client.send(
        new ScanCommand({
          TableName: entityTable(entity),
          ConsistentRead: true,
          ExclusiveStartKey: cursor,
          Limit: 250,
        }),
      );
      rows.push(...(result.Items ?? []));
      cursor = result.LastEvaluatedKey;
      if (rows.length > limits[entity]) throw Error(`M9_COMPAT_LIMIT_EXCEEDED_${entity}`);
    } while (cursor);
    return rows;
  };
  return {
    async schedule(inst: ScheduleInstitution) {
      const [classes, sessions, events] = await Promise.all([
        scan('classes'),
        scan('sessions'),
        scan('events'),
      ]);
      return assembleSchedule(inst, classes, sessions, events);
    },
    async managedEvents(inst: 'raaga' | 'sruti') {
      return assembleManagedEvents(inst, await scan('events'));
    },
    async inventory() {
      const [classes, sessions, events, venues, people] = await Promise.all(
        ['classes', 'sessions', 'events', 'venues', 'people'].map((x) =>
          scan(x as CompatibleEntity),
        ),
      );
      return {
        classes: classes.length,
        sessions: sessions.length,
        events: events.length,
        venues: venues.length,
        people: people.length,
      };
    },
  };
}
export type M95Reader = ReturnType<typeof makeM95CompatibilityReader>;
export function defaultM95Reader(): M95Reader {
  const client = DynamoDBDocumentClient.from(
    new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }),
    { marshallOptions: { removeUndefinedValues: true } },
  );
  return makeM95CompatibilityReader(client);
}
