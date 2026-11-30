/** Canonical only: teacher-scoped student selector for the old operations URL. */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { BatchGetCommand, DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { entityTable } from './entityTables.mjs';
import { projectM10Directory } from './coreDirectoryProjection.mjs';
import type { InstitutionId } from './model.ts';

type Item = Record<string, any>;
type Client = { send: (command: any) => Promise<any> };
async function enrolmentsForClass(client: Client, classId: string): Promise<Item[]> {
  const rows: Item[] = [];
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
    rows.push(...(page.Items ?? []));
    if (rows.length > 3000) throw Error('M10_TEACHER_STUDENT_READ_LIMIT');
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  return rows;
}

async function enrolmentsForClasses(
  client: Client,
  classIds: ReadonlySet<string>,
): Promise<Item[]> {
  const ids = [...classIds];
  const rows: Item[] = [];
  for (let offset = 0; offset < ids.length; offset += 10) {
    const group = ids.slice(offset, offset + 10);
    rows.push(...(await Promise.all(group.map((id) => enrolmentsForClass(client, id)))).flat());
    if (rows.length > 3000) throw Error('M10_TEACHER_STUDENT_READ_LIMIT');
  }
  return rows;
}

async function stronglyReadItems(
  client: Client,
  entity: 'people' | 'enrolments',
  keyName: 'personId' | 'enrolmentId',
  ids: ReadonlySet<string>,
): Promise<Item[]> {
  const table = entityTable(entity);
  const items: Item[] = [];
  const uniqueIds = [...ids];
  for (let offset = 0; offset < uniqueIds.length; offset += 100) {
    let keys = uniqueIds.slice(offset, offset + 100).map((id) => ({ [keyName]: id }));
    for (let attempt = 0; keys.length && attempt < 5; attempt += 1) {
      const response = await client.send(
        new BatchGetCommand({
          RequestItems: { [table]: { Keys: keys, ConsistentRead: true } },
        }),
      );
      items.push(...((response.Responses?.[table] ?? []) as Item[]));
      keys = (response.UnprocessedKeys?.[table]?.Keys ?? []) as typeof keys;
      if (keys.length && attempt < 4)
        await new Promise((resolve) => setTimeout(resolve, 20 * 2 ** attempt));
    }
    if (keys.length) throw Error('M10_TEACHER_STUDENT_BATCH_READ_INCOMPLETE');
  }
  return items;
}
export function makeM10FinalTeacherStudents(client: Client) {
  return async (inst: InstitutionId, classIds: ReadonlySet<string>) => {
    if (inst !== 'raaga' && inst !== 'sruti') throw Error('M10_INVALID_INSTITUTION');
    if (!classIds.size) return [];
    const enrolmentCandidates = await enrolmentsForClasses(client, classIds);
    if (enrolmentCandidates.length > 3000) throw Error('M10_TEACHER_STUDENT_READ_LIMIT');
    const currentEnrolments = await stronglyReadItems(
      client,
      'enrolments',
      'enrolmentId',
      new Set(enrolmentCandidates.map((row) => row.enrolmentId).filter(Boolean)),
    );
    const enrolments = projectM10Directory('enrolments', currentEnrolments, inst).records;
    const selected = new Set(
      enrolments
        .filter((row: any) => row.archived !== true && classIds.has(row.classId))
        .map((row: any) => row.studentId),
    );
    if (!selected.size) return [];
    if (selected.size > 1500) throw Error('M10_TEACHER_STUDENT_READ_LIMIT');
    const students = projectM10Directory(
      'students',
      await stronglyReadItems(client, 'people', 'personId', selected),
      inst,
    ).records;
    return students
      .filter((row: any) => selected.has(row.id) && row.archived !== true)
      .map((row: any) => ({
        id: row.id,
        name: row.name,
        rollNumber: row.rollNumber || '',
        institution: inst,
      }));
  };
}
let cached: ReturnType<typeof makeM10FinalTeacherStudents> | undefined;
export function finalTeacherStudents() {
  if (!cached)
    cached = makeM10FinalTeacherStudents(
      DynamoDBDocumentClient.from(
        new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }),
      ),
    );
  return cached;
}
