import { entityTable } from './entityTables.mjs';
/** Effective-dated M9 series-rule preview/create. Does not rewrite dated occurrences. */
import { createHash, randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  ScanCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { httpError, permittedInstitutions } from './model.ts';
import type { Claims } from './model.ts';
import {
  parseSeriesChange,
  projectSeriesRecord,
  todayLondon,
  validateSeriesCandidate,
} from './scheduleSeries.ts';
import type { SeriesRule } from './scheduleSeries.ts';
import type { ScheduleRecord } from './scheduleModel.ts';
import { makeLearnerActivityNotifications } from './learnerActivityNotifications.ts';
import { calculateSeriesImpact } from './calendarImpact.ts';
import { inferWeeklyRecurrence } from './weeklyRecurrenceInference.ts';

export type M95SeriesClient = { send: (command: any) => Promise<any> };
// Resolve lazily so a missing final-mode acknowledgement cannot fail Lambda cold start.
const TABLE = {
  get classes() {
    return entityTable('classes');
  },
  get sessions() {
    return entityTable('sessions');
  },
  get people() {
    return entityTable('people');
  },
  get audit() {
    return entityTable('audit');
  },
};
const MAX_SCAN = 5000;
const idPattern = /^[-a-zA-Z0-9]{4,90}$/;
function enabled() {
  if (process.env.SADHANA_ENTITY_TABLE_SET === 'final') {
    if (
      process.env.SADHANA_FINAL_SERIES_WRITES !== 'enabled' ||
      process.env.SADHANA_ENTITY_FINAL_ACK !== 'enabled' ||
      process.env.SADHANA_DATA_MODE === 'split'
    )
      throw httpError(503, 'Final series writes are disabled.');
    return;
  }
  if (
    process.env.M95_COMPAT_MODE !== 'pilot' ||
    process.env.M95_CALENDAR_WRITES !== 'enabled' ||
    process.env.M95_SERIES_WRITES !== 'enabled'
  )
    throw httpError(503, 'M9 series edit pilot disabled.');
}
function ruleId(institution: string, classId: string, from: string) {
  return (
    'm95series_' +
    createHash('sha256')
      .update(JSON.stringify([institution, classId, from]))
      .digest('hex')
      .slice(0, 32)
  );
}
async function scanAll(client: M95SeriesClient, table: string) {
  const items: Record<string, any>[] = [];
  let cursor: Record<string, any> | undefined;
  do {
    const page = await client.send(
      new ScanCommand({
        TableName: table,
        ConsistentRead: true,
        ExclusiveStartKey: cursor,
        Limit: 250,
      }),
    );
    items.push(...(page.Items ?? []));
    cursor = page.LastEvaluatedKey;
    if (items.length > MAX_SCAN)
      throw httpError(413, 'Too many calendar records for series validation.');
  } while (cursor);
  return items;
}
function asRule(item: Record<string, any>): SeriesRule | undefined {
  const x = item.calendarRecord ?? item.legacyPayload ?? item;
  if ((item.recordType ?? x.recordType) !== 'series-change') return;
  if (
    !['raaga', 'sruti'].includes(item.institutionId ?? x.institution) ||
    typeof (item.classId ?? x.classId) !== 'string' ||
    typeof x.effectiveFrom !== 'string'
  )
    return;
  return {
    institution: item.institutionId ?? x.institution,
    classId: item.classId ?? x.classId,
    effectiveFrom: x.effectiveFrom,
    ...(x.effectiveUntil ? { effectiveUntil: x.effectiveUntil } : {}),
    changes: x.changes ?? {},
    updatedAt: x.updatedAt ?? item.updatedAt,
    updatedBy: x.updatedBy ?? item.updatedBy ?? '',
  };
}
export function makeM95SeriesWriter(client: M95SeriesClient) {
  const activity = makeLearnerActivityNotifications(client);
  async function resolveMaster(inst: 'raaga' | 'sruti', id: string) {
    let record = (
      await client.send(
        new GetCommand({ TableName: TABLE.classes, Key: { classId: id }, ConsistentRead: true }),
      )
    ).Item as Record<string, any> | undefined;
    const isMaster = (row: Record<string, any> | undefined) =>
      row?.institutionId === inst &&
      (row.recordType ?? row.calendarRecord?.recordType ?? row.legacyPayload?.recordType) ===
        'class';
    if (!isMaster(record)) {
      const rows = await scanAll(client, TABLE.classes);
      const matches = rows.filter((row) => {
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
      record = matches[0];
    }
    if (!record) throw httpError(404, 'Master class not found in this academy.');
    const payload = record.calendarRecord ?? record.legacyPayload ?? {};
    const publicId = String(payload.id || record.classId || id);
    const classIds = new Set(
      [record.classId, payload.classId, record.legacyPayload?.classId, publicId, id].filter(
        (value): value is string => typeof value === 'string' && value.length > 0,
      ),
    );
    const recurrence =
      record.recurrence ?? record.calendarRecord?.recurrence ?? record.legacyPayload?.recurrence;
    const inferredRecurrence = recurrence
      ? undefined
      : inferWeeklyRecurrence(
          (await scanAll(client, TABLE.sessions))
            .filter((row) =>
              [row.classId, row.legacyPayload?.classId, row.calendarRecord?.classId].some(
                (value) => typeof value === 'string' && classIds.has(value),
              ),
            )
            .map((row) => row.calendarRecord?.date ?? row.legacyPayload?.date ?? row.date),
        );
    return {
      record,
      publicId,
      classIds,
      master: {
        ...(payload as ScheduleRecord),
        id: publicId,
        ...((recurrence ?? inferredRecurrence)
          ? { recurrence: recurrence ?? inferredRecurrence }
          : {}),
      },
    };
  }
  async function assertCanChangeSeries(
    inst: 'raaga' | 'sruti',
    record: Record<string, any>,
    master: ScheduleRecord,
    claims: Claims,
    changes?: Record<string, unknown>,
  ) {
    if (permittedInstitutions(claims).includes(inst)) return;
    const people = await scanAll(client, TABLE.people);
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
      throw httpError(403, 'A verified teacher identity is required to edit this class schedule.');
    const ids = new Set(
      [
        linked[0].legacyPayload?.id,
        linked[0].staffProfile?.teacherId,
        linked[0].teacherId,
        linked[0].personId,
      ]
        .filter((value) => typeof value === 'string' && value)
        .map(String),
    );
    const assignedIds = [
      ...(Array.isArray(record.teacherPersonIds) ? record.teacherPersonIds : []),
      record.teacherId,
      record.legacyPayload?.teacherId,
      (master as any).teacherId,
    ].filter((value) => typeof value === 'string' && value);
    if (!assignedIds.some((value) => ids.has(String(value))))
      throw httpError(403, 'Only the assigned teacher can edit this class schedule.');
    if (
      changes &&
      Object.keys(changes).some((field) => !['startTime', 'endTime', 'weekday'].includes(field))
    )
      throw httpError(403, 'Teachers can change future session times and weekly day only.');
  }
  async function prepare(
    inst: 'raaga' | 'sruti',
    classId: string,
    raw: Record<string, unknown>,
    claims: Claims,
  ) {
    enabled();
    if (!idPattern.test(classId)) throw httpError(400, 'Invalid class ID.');
    const { record, master, publicId, classIds } = await resolveMaster(inst, classId);
    await assertCanChangeSeries(inst, record, master, claims);
    const parsed = parseSeriesChange(raw, { ...master, version: record.version }, todayLondon());
    await assertCanChangeSeries(inst, record, master, claims, parsed.changes);
    const rows = await scanAll(client, TABLE.sessions);
    const existingItems = rows.filter((item) => {
      const rule = asRule(item);
      return !!rule && rule.institution === inst && rule.classId === publicId;
    });
    const sameDateItems = existingItems.filter(
      (item) => asRule(item)?.effectiveFrom === parsed.effectiveFrom,
    );
    if (sameDateItems.length > 1)
      throw httpError(
        409,
        'Multiple rules already exist for this date. Ask an administrator to review the timetable data.',
      );
    const replacedRule = sameDateItems[0];
    const existing = existingItems
      .map(asRule)
      .filter((r): r is SeriesRule => !!r && r.effectiveFrom !== parsed.effectiveFrom);
    if (parsed.changes.teacherId) {
      const teacher = (
        await client.send(
          new GetCommand({
            TableName: TABLE.people,
            Key: { personId: parsed.changes.teacherId },
            ConsistentRead: true,
          }),
        )
      ).Item;
      if (
        !teacher ||
        teacher.status !== 'active' ||
        !teacher.institutionIds?.includes(inst) ||
        !teacher.personTypes?.includes('teacher')
      )
        throw httpError(400, 'Teacher is not active in this academy.');
      const expected = (parsed.changes.teacher ?? '').trim().toLocaleLowerCase();
      const names = [teacher.displayName, ...(teacher.staffProfile?.aliases ?? [])].map(
        (x: string) => String(x).trim().toLocaleLowerCase(),
      );
      if (!names.includes(expected))
        throw httpError(400, 'Teacher name does not match the selected identity.');
    }
    const now = new Date().toISOString();
    const rule: SeriesRule = {
      institution: inst,
      classId: publicId,
      effectiveFrom: parsed.effectiveFrom,
      ...(parsed.effectiveUntil ? { effectiveUntil: parsed.effectiveUntil } : {}),
      changes: parsed.changes,
      updatedAt: now,
      updatedBy: String(claims.sub),
    };
    validateSeriesCandidate({ ...master, version: record.version }, existing, rule);
    const affected = rows
      .filter((item) => {
        const payload = item.calendarRecord ?? item.legacyPayload ?? item;
        return (
          (item.recordType ?? payload.recordType) === 'class-session' &&
          [item.classId, payload.classId].some(
            (value) => typeof value === 'string' && classIds.has(value),
          ) &&
          (item.institutionId ?? payload.institution) === inst
        );
      })
      .map((item) => {
        const payload = item.calendarRecord ?? item.legacyPayload ?? item;
        return {
          ...payload,
          id: payload.id ?? item.sessionId,
          classId: item.classId ?? payload.classId,
          date: payload.date ?? item.localDate,
          institution: payload.institution ?? item.institutionId,
          recordType: payload.recordType ?? item.recordType,
        } as ScheduleRecord;
      })
      .map((x) => ({ ...x, classId: publicId }))
      .filter((x) => {
        if (!x?.date) return false;
        const visibleDate = projectSeriesRecord(x, existing).date;
        return (
          !!visibleDate &&
          visibleDate >= rule.effectiveFrom &&
          (!rule.effectiveUntil || visibleDate <= rule.effectiveUntil)
        );
      });
    // Verify every affected occurrence against the projected series rule.
    for (const session of affected) projectSeriesRecord(session, [...existing, rule], session.date);
    const impact = calculateSeriesImpact(affected, existing, rule);
    return {
      record,
      publicId,
      parsed,
      rule,
      replacedRule,
      previousChanges: replacedRule ? (asRule(replacedRule)?.changes ?? {}) : undefined,
      affectedCount: affected.length,
      impact,
      now,
    };
  }
  return {
    async preview(
      inst: 'raaga' | 'sruti',
      classId: string,
      raw: Record<string, unknown>,
      claims: Claims,
    ) {
      const x = await prepare(inst, classId, raw, claims);
      return {
        classId: x.publicId,
        effectiveFrom: x.rule.effectiveFrom,
        effectiveUntil: x.rule.effectiveUntil,
        changes: x.rule.changes,
        masterVersion: x.record.version,
        ...x.impact,
        readOnly: true,
      };
    },
    async change(
      inst: 'raaga' | 'sruti',
      classId: string,
      raw: Record<string, unknown>,
      claims: Claims,
    ) {
      const x = await prepare(inst, classId, raw, claims);
      const item = {
        sessionId: x.replacedRule?.sessionId ?? ruleId(inst, x.publicId, x.rule.effectiveFrom),
        recordType: 'series-change',
        institutionId: inst,
        classId: x.publicId,
        seriesId: x.publicId,
        effectiveFrom: x.rule.effectiveFrom,
        ...(x.rule.effectiveUntil ? { effectiveUntil: x.rule.effectiveUntil } : {}),
        changes: x.rule.changes,
        updatedAt: x.now,
        updatedBy: String(claims.sub),
        legacyPayload: {
          PK: `SCHEDULE_SERIES#${inst}`,
          SK: `CLASS#${x.publicId}#FROM#${x.rule.effectiveFrom}`,
          entityType: 'scheduleSeriesRule',
          ...x.rule,
        },
      };
      const audit = {
        auditId: `m95_${randomUUID()}`,
        institutionId: inst,
        action: x.replacedRule ? 'replaceClassSeriesRule' : 'changeClassSeries',
        actorCognitoSub: String(claims.sub),
        timestamp: x.now,
        resourceType: 'class',
        resourceId: x.publicId,
        resourceName: String(x.record.name || x.record.legacyPayload?.name || 'Class'),
        effectiveFrom: x.rule.effectiveFrom,
        changes: x.rule.changes,
        ...(x.previousChanges ? { previousChanges: x.previousChanges } : {}),
        details: {
          className: String(x.record.name || x.record.legacyPayload?.name || 'Class'),
          effectiveFrom: x.rule.effectiveFrom,
          ...(x.rule.effectiveUntil ? { effectiveUntil: x.rule.effectiveUntil } : {}),
          changes: x.rule.changes,
          ...(x.previousChanges ? { previousChanges: x.previousChanges } : {}),
          affectedSessions: x.affectedCount,
        },
        schemaVersion: 1,
      };
      const ruleWrite = x.replacedRule
        ? (() => {
            const old = x.replacedRule as Record<string, any>,
              payload = old.calendarRecord ?? old.legacyPayload,
              payloadName = old.calendarRecord ? '#calendar' : '#legacy',
              names: Record<string, string> = {
                '#type': 'recordType',
                '#class': 'classId',
                '#inst': 'institutionId',
              };
            const values: Record<string, unknown> = {
              ':type': 'series-change',
              ':class': x.publicId,
              ':inst': inst,
            };
            const conditions = ['#type=:type', '#class=:class', '#inst=:inst'];
            if (old.effectiveFrom !== undefined) {
              names['#from'] = 'effectiveFrom';
              conditions.push('#from=:from');
            } else if (payload?.effectiveFrom !== undefined) {
              names[payloadName] = old.calendarRecord ? 'calendarRecord' : 'legacyPayload';
              names['#from'] = 'effectiveFrom';
              conditions.push(`${payloadName}.#from=:from`);
            } else {
              names['#legacy'] = 'legacyPayload';
              names['#from'] = 'effectiveFrom';
              conditions.push('#legacy.#from=:from');
            }
            values[':from'] = x.rule.effectiveFrom;
            if (old.updatedAt !== undefined) {
              names['#updated'] = 'updatedAt';
              conditions.push('#updated=:oldUpdated');
              values[':oldUpdated'] = old.updatedAt;
            } else if (payload?.updatedAt !== undefined) {
              names[payloadName] = old.calendarRecord ? 'calendarRecord' : 'legacyPayload';
              names['#updated'] = 'updatedAt';
              conditions.push(`${payloadName}.#updated=:oldUpdated`);
              values[':oldUpdated'] = payload.updatedAt;
            } else if (old.changes !== undefined) {
              names['#changes'] = 'changes';
              conditions.push('#changes=:oldChanges');
              values[':oldChanges'] = old.changes;
            } else if (payload?.changes !== undefined) {
              names[payloadName] = old.calendarRecord ? 'calendarRecord' : 'legacyPayload';
              names['#changes'] = 'changes';
              conditions.push(`${payloadName}.#changes=:oldChanges`);
              values[':oldChanges'] = payload.changes;
            } else
              throw httpError(
                409,
                'The existing rule has no safe revision marker. Refresh and ask an administrator to review it.',
              );
            return {
              Put: {
                TableName: TABLE.sessions,
                Item: item,
                ConditionExpression: conditions.join(' AND '),
                ExpressionAttributeNames: names,
                ExpressionAttributeValues: values,
              },
            };
          })()
        : {
            Put: {
              TableName: TABLE.sessions,
              Item: item,
              ConditionExpression: 'attribute_not_exists(sessionId)',
            },
          };
      try {
        const masterNames: Record<string, string> = {
          '#v': 'version',
          '#updated': 'updatedAt',
          '#inst': 'institutionId',
        };
        const masterValues: Record<string, unknown> = {
          ':old': x.record.version,
          ':new': x.record.version + 1,
          ':now': x.now,
          ':inst': inst,
        };
        const masterSets = ['#v=:new', '#updated=:now'];
        const projection = x.record.calendarRecord
          ? '#calendar'
          : x.record.legacyPayload
            ? '#legacy'
            : undefined;
        if (projection) {
          masterNames[projection] = projection === '#calendar' ? 'calendarRecord' : 'legacyPayload';
          masterSets.push(`${projection}.#v=:new`, `${projection}.#updated=:now`);
        }
        await client.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Update: {
                  TableName: TABLE.classes,
                  Key: { classId: x.record.classId || classId },
                  UpdateExpression: `SET ${masterSets.join(',')}`,
                  ConditionExpression: '#v=:old AND #inst=:inst',
                  ExpressionAttributeNames: masterNames,
                  ExpressionAttributeValues: masterValues,
                },
              },
              ruleWrite,
              {
                Put: {
                  TableName: TABLE.audit,
                  Item: audit,
                  ConditionExpression: 'attribute_not_exists(auditId)',
                },
              },
            ],
          }),
        );
      } catch (err) {
        if (
          ['TransactionCanceledException', 'ConditionalCheckFailedException'].includes(
            (err as Error).name,
          )
        )
          throw httpError(409, 'The class or recurring rules have changed. Refresh and retry.');
        throw err;
      }
      await activity
        .notify({
          institution: inst,
          classIds: [x.publicId],
          title: 'Class schedule changed',
          detail: `Recurring timetable updated from ${x.rule.effectiveFrom}`,
          category: 'Schedule',
          resourceId: x.publicId,
        })
        .catch(() => {});
      return {
        classId: x.publicId,
        effectiveFrom: x.rule.effectiveFrom,
        effectiveUntil: x.rule.effectiveUntil,
        changes: x.rule.changes,
        masterVersion: x.record.version + 1,
      };
    },
  };
}
export function defaultM95SeriesWriter() {
  return makeM95SeriesWriter(
    DynamoDBDocumentClient.from(
      new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }),
      { marshallOptions: { removeUndefinedValues: true } },
    ),
  );
}
