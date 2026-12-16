/** Read-only canonical enrolment compatibility. Teacher sees only assigned classes. */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { BatchGetCommand, DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { entityTable } from './entityTables.mjs';
import { projectM10Directory } from './coreDirectoryProjection.mjs';
import type { InstitutionId } from './model.ts';

type Item = Record<string, unknown>;
type Client = { send: (command: any) => Promise<any> };
async function currentEnrolments(client: Client, ids: ReadonlySet<string>): Promise<Item[]> {
  const table = entityTable('enrolments');
  const records: Item[] = [];
  const enrolmentIds = [...ids];
  for (let offset = 0; offset < enrolmentIds.length; offset += 100) {
    let keys = enrolmentIds.slice(offset, offset + 100).map((enrolmentId) => ({ enrolmentId }));
    for (let attempt = 0; keys.length && attempt < 5; attempt += 1) {
      const response = await client.send(
        new BatchGetCommand({
          RequestItems: { [table]: { Keys: keys, ConsistentRead: true } },
        }),
      );
      records.push(...((response.Responses?.[table] ?? []) as Item[]));
      keys = (response.UnprocessedKeys?.[table]?.Keys ?? []) as typeof keys;
      if (keys.length && attempt < 4)
        await new Promise((resolve) => setTimeout(resolve, 20 * 2 ** attempt));
    }
    if (keys.length) throw Error('M10_TEACHER_ENROLMENT_BATCH_READ_INCOMPLETE');
  }
  return records;
}
export function makeM10FinalTeacherEnrolments(client: Client) {
  return async (
    inst: InstitutionId,
    assignedClassIds: ReadonlySet<string>,
  ): Promise<{ records: Item[] }> => {
    if (inst !== 'raaga' && inst !== 'sruti') throw Error('M10_INVALID_INSTITUTION');
    if (!assignedClassIds.size) return { records: [] };
    const classIds = [...assignedClassIds];
    const rows: Item[] = [];
    for (let offset = 0; offset < classIds.length; offset += 10) {
      const groupRows = await Promise.all(
        classIds.slice(offset, offset + 10).map(async (classId) => {
          const classRows: Item[] = [];
          let cursor: Record<string, unknown> | undefined;
          do {
            const page = await client.send(
              new QueryCommand({
                TableName: entityTable('enrolments'),
                IndexName: 'ClassEnrolmentsIndex',
                KeyConditionExpression: '#classId = :classId',
                ExpressionAttributeNames: { '#classId': 'classId' },
                ExpressionAttributeValues: { ':classId': classId },
                Limit: 200,
                ExclusiveStartKey: cursor,
              }),
            );
            classRows.push(...((page.Items ?? []) as Item[]));
            if (classRows.length > 3000) throw Error('M10_TEACHER_ENROLMENT_READ_LIMIT');
            cursor = page.LastEvaluatedKey;
          } while (cursor);
          return classRows;
        }),
      );
      rows.push(...groupRows.flat());
      if (rows.length > 3000) throw Error('M10_TEACHER_ENROLMENT_READ_LIMIT');
    }
    const latest = await currentEnrolments(
      client,
      new Set(rows.map((row) => row.enrolmentId).filter(Boolean) as string[]),
    );
    const projected = projectM10Directory('enrolments', latest, inst).records;
    return {
      records: projected
        .filter((row: any) => assignedClassIds.has(row.classId))
        .map((row: any) => ({
          id: row.id,
          studentId: row.studentId,
          classId: row.classId,
          status: row.status,
          startDate: row.startDate,
          endDate: row.endDate ?? '',
          archived: row.archived === true,
        })),
    };
  };
}
let cached: ReturnType<typeof makeM10FinalTeacherEnrolments> | undefined;
export function finalTeacherEnrolments() {
  if (!cached)
    cached = makeM10FinalTeacherEnrolments(
      DynamoDBDocumentClient.from(
        new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }),
      ),
    );
  return cached;
}
