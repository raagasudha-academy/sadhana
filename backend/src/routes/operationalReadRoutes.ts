import { entityTable } from '../entityTables.mjs';
/** M9-only replacement for frontend audit and administrator practice-history reads.
 * Explicitly opt-in and never falls back to legacy PK/SK storage when enabled.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { demandInstitution, httpError } from '../model.ts';
import { json } from './http.ts';
import type { DomainRoute } from './http.ts';
import { currentStaffDisplayName } from '../profilePhotos.ts';

type Institution = 'raaga' | 'sruti';
type Row = Record<string, any>;
export interface M10OperationalReader {
  audit: (institution: Institution, action?: string) => Promise<{ records: Row[]; more: boolean }>;
  practice: (
    institution: Institution,
    studentId: string,
  ) => Promise<{ records: Row[]; more: boolean }>;
}
let cached: DynamoDBDocumentClient | undefined;
const client = () =>
  (cached ??= DynamoDBDocumentClient.from(
    new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }),
  ));

// Do not return an incomplete filtered page while claiming the query is exhausted.
async function queryRows(
  table: string,
  index: string,
  attribute: string,
  value: string,
  institution: Institution,
  limit: number,
  action?: string,
  newestFirst = false,
) {
  const records: Row[] = [];
  let cursor: Record<string, unknown> | undefined;
  let requests = 0;
  do {
    const page = await client().send(
      new QueryCommand({
        TableName: entityTable(table),
        IndexName: index,
        KeyConditionExpression: '#partition = :value',
        ExpressionAttributeNames: { '#partition': attribute },
        ExpressionAttributeValues: { ':value': value },
        ...(newestFirst ? { ScanIndexForward: false } : {}),
        Limit: 100,
        ExclusiveStartKey: cursor,
      }),
    );
    requests++;
    for (const row of page.Items ?? []) {
      if (
        row.institutionId === institution &&
        (!action || row.action === action) &&
        !(table === 'practice' && row.recordType === 'operational-feedback')
      )
        records.push(row);
      if (records.length > limit) break;
    }
    cursor = page.LastEvaluatedKey;
    if (requests >= 20 && cursor) throw Error('M10_OPERATIONAL_QUERY_REQUIRES_PAGINATION');
  } while (cursor && records.length <= limit);
  return { items: records.slice(0, limit), more: records.length > limit || !!cursor };
}
const original = (row: Row) => {
  const legacy = row.legacyPayload;
  if (legacy && typeof legacy === 'object' && !Array.isArray(legacy)) {
    const { PK, SK, GSI1PK, GSI1SK, GSI2PK, GSI2SK, entityType, ...payload } = legacy;
    return payload;
  }
  return undefined;
};
export function normalizeAuditRecord(row: Row, institution: Institution): Row {
  const payload = original(row) ?? {};
  return {
    ...payload,
    id: row.auditId ?? payload.id ?? '',
    institution: row.institutionId ?? payload.institution ?? institution,
    type: row.action ?? row.type ?? payload.type ?? '',
    resource: row.resourceType ?? row.resource ?? payload.resource ?? '',
    at: row.timestamp ?? row.at ?? payload.at ?? '',
    actorSub:
      row.actorCognitoSub ?? row.actorSub ?? payload.actorCognitoSub ?? payload.actorSub ?? '',
    actorDisplayName: row.actorDisplayName ?? payload.actorDisplayName ?? '',
    resourceId: row.resourceId ?? payload.resourceId ?? '',
    resourceName: row.resourceName ?? payload.resourceName ?? '',
    changes: row.changes ?? payload.changes,
    previousChanges: row.previousChanges ?? payload.previousChanges,
    effectiveFrom: row.effectiveFrom ?? payload.effectiveFrom,
    effectiveUntil: row.effectiveUntil ?? payload.effectiveUntil,
    previousName: row.previousName ?? payload.previousName,
    newName: row.newName ?? payload.newName,
    details: row.details ?? payload.details ?? {},
  };
}
export const finalOperationalReader: M10OperationalReader = {
  async audit(institution, action) {
    const result = await queryRows(
      'audit',
      'InstitutionAuditIndex',
      'institutionId',
      institution,
      institution,
      action ? 20 : 100,
      action,
      true,
    );
    return {
      records: result.items.map((row) => normalizeAuditRecord(row, institution)),
      more: result.more,
    };
  },
  async practice(institution, studentId) {
    const result = await queryRows(
      'practice',
      'StudentPracticeIndex',
      'studentId',
      studentId,
      institution,
      200,
    );
    return {
      records: result.items.map(
        (row) =>
          original(row) ?? {
            id: row.practiceId,
            institution,
            studentId: row.studentId,
            date: row.practiceDate ?? row.practiceDateKey,
            didPractice: row.didPractice ?? true,
            minutes: row.minutes ?? 0,
            comments: row.comments ?? '',
            topic: row.topic ?? '',
            classId: row.classId,
            version: row.version,
          },
      ),
      more: result.more,
    };
  },
};

export function makeM10OperationalReadRoutes(
  reader: M10OperationalReader = finalOperationalReader,
  resolveActorName?: (sub: string) => Promise<string>,
): DomainRoute {
  return async ({ parts, method, inst, claims, query }) => {
    const finalTablesReady =
      process.env.SADHANA_ENTITY_TABLE_SET === 'final' &&
      process.env.SADHANA_ENTITY_FINAL_ACK === 'enabled' &&
      process.env.SADHANA_DATA_MODE !== 'split';
    if (!finalTablesReady && process.env.M10_OPERATIONAL_M9_READS !== 'enabled') return undefined;
    const isAudit = parts.length === 1 && parts[0] === 'audit';
    const isPractice = parts.length === 1 && parts[0] === 'practice';
    if (!isAudit && !isPractice) return undefined;
    if (inst !== 'raaga' && inst !== 'sruti') throw httpError(400, 'Select a valid institution.');
    demandInstitution(claims, inst);
    if (!finalTablesReady && process.env.M9_TARGET_REPOSITORY_ENABLED !== 'read-only')
      return json(503, { error: 'M9 operational reader disabled.' });
    if (method !== 'GET')
      return json(503, {
        error: 'M9 operational write not yet migrated; legacy fallback blocked.',
      });
    if (isAudit) {
      const action =
        query.action === 'SWARAMITRA_REMINDER_SETTINGS_UPDATED' ? query.action : undefined;
      const result = action ? await reader.audit(inst, action) : await reader.audit(inst);
      const unresolvedActors = resolveActorName
        ? [
            ...new Set(
              result.records
                .filter(
                  (record) =>
                    typeof record.actorSub === 'string' &&
                    record.actorSub &&
                    (!record.actorDisplayName || record.actorDisplayName === record.actorSub),
                )
                .map((record) => record.actorSub as string),
            ),
          ]
        : [];
      const names = new Map<string, string>();
      await Promise.all(
        unresolvedActors.map(async (sub) => {
          try {
            const name = await resolveActorName?.(sub);
            if (name) names.set(sub, name);
          } catch {
            // Keep audit history available if a Cognito profile cannot be resolved.
          }
        }),
      );
      return json(200, {
        ...result,
        records: result.records.map((record) => ({
          ...record,
          ...(names.has(record.actorSub) ? { actorDisplayName: names.get(record.actorSub) } : {}),
        })),
      });
    }
    const studentId = query.studentId;
    if (!studentId || !/^[-_a-zA-Z0-9]{4,150}$/.test(studentId))
      throw httpError(400, 'Valid studentId required.');
    return json(200, await reader.practice(inst, studentId));
  };
}
export const m10OperationalReadRoutes = makeM10OperationalReadRoutes(
  finalOperationalReader,
  currentStaffDisplayName,
);
