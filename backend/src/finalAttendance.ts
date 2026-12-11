/** Canonical attendance GET compatibility; no legacy PK/SK reads or writes. */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { BatchGetCommand, DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { entityTable } from './entityTables.mjs';
import type { InstitutionId } from './model.ts';

type Row = Record<string, any>;
type Client = { send: (command: any) => Promise<any> };
async function batchGet(
  client: Client,
  entity: 'people' | 'sessions',
  keyName: 'personId' | 'sessionId',
  ids: string[],
): Promise<Row[]> {
  const table = entityTable(entity);
  const found: Row[] = [];
  const uniqueIds = [...new Set(ids.filter((id) => typeof id === 'string' && id.length > 0))];
  for (let offset = 0; offset < uniqueIds.length; offset += 100) {
    let keys = uniqueIds.slice(offset, offset + 100).map((id) => ({ [keyName]: id }));
    for (let attempt = 0; keys.length && attempt < 5; attempt += 1) {
      const result = await client.send(
        new BatchGetCommand({ RequestItems: { [table]: { Keys: keys, ConsistentRead: true } } }),
      );
      found.push(...((result.Responses?.[table] ?? []) as Row[]));
      keys = (result.UnprocessedKeys?.[table]?.Keys ?? []) as typeof keys;
      if (keys.length && attempt < 4)
        await new Promise((resolve) => setTimeout(resolve, 20 * 2 ** attempt));
    }
    if (keys.length) throw Error(`M10_FINAL_ATTENDANCE_${entity.toUpperCase()}_READ_INCOMPLETE`);
  }
  return found;
}
async function scan(
  client: Client,
  entity: 'attendance' | 'sessions',
  max: number,
): Promise<Row[]> {
  const result: Row[] = [];
  let cursor: Record<string, unknown> | undefined;
  do {
    const page = await client.send(
      new ScanCommand({
        TableName: entityTable(entity),
        ConsistentRead: true,
        Limit: 200,
        ExclusiveStartKey: cursor,
      }),
    );
    result.push(...(page.Items ?? []));
    cursor = page.LastEvaluatedKey;
    if (result.length > max) throw Error('M10_FINAL_ATTENDANCE_READ_LIMIT');
  } while (cursor);
  return result;
}
const clean = (row: Row) => {
  if (
    row.legacyPayload &&
    typeof row.legacyPayload === 'object' &&
    !Array.isArray(row.legacyPayload)
  ) {
    const { PK, SK, GSI1PK, GSI1SK, GSI2PK, GSI2SK, entityType, ...rest } = row.legacyPayload;
    return rest;
  }
  return {
    id: row.attendanceId,
    studentId: row.studentId,
    sessionId: row.sessionId,
    status: row.attendanceStatus ?? row.status,
    note: row.note ?? '',
    version: row.version ?? 1,
    institution: row.institutionId,
  };
};
export function makeM10FinalAttendance(client: Client) {
  return async (
    inst: InstitutionId,
    teacherClassIds?: ReadonlySet<string>,
    teacherId?: string,
  ): Promise<{ records: Row[] }> => {
    if (inst !== 'raaga' && inst !== 'sruti') throw Error('M10_INVALID_INSTITUTION');
    if (teacherClassIds && !teacherId) throw Error('M10_ATTENDANCE_TEACHER_REQUIRED');
    if (teacherClassIds && !teacherClassIds.size) return { records: [] };
    const attendance = await scan(client, 'attendance', 6000);
    // Teacher-scoped reads must derive the session's academy/class, never trust a
    // caller-supplied classId or an attendance row's optional classId alone.
    const sessions = teacherClassIds
      ? await scan(client, 'sessions', 6000)
      : await batchGet(
          client,
          'sessions',
          'sessionId',
          attendance.map((row) => row.sessionId),
        );
    const sessionsById = new Map(
      sessions.filter((s) => s.institutionId === inst).map((s) => [s.sessionId, s]),
    );
    const selected = attendance.filter((row) => {
      if (row.institutionId !== inst) return false;
      const s = sessionsById.get(row.sessionId);
      if (!s) return false;
      if (!teacherClassIds) return true;
      const source = s.legacyPayload ?? s;
      const classId = s.classId ?? source.classId;
      if (source.eventKind === 'class' && source.teacherId === teacherId) return true;
      return typeof classId === 'string' && teacherClassIds.has(classId);
    });
    const people = await batchGet(
      client,
      'people',
      'personId',
      selected.map((row) => row.studentId),
    );
    const peopleById = new Map(
      people
        .filter(
          (person) =>
            (person.status === 'active' || person.status === 'archived') &&
            Array.isArray(person.personTypes) &&
            person.personTypes.includes('student') &&
            Array.isArray(person.institutionIds) &&
            person.institutionIds.includes(inst),
        )
        .map((person) => [person.personId, person]),
    );
    const records = selected.flatMap((row) => {
      const person = peopleById.get(row.studentId);
      // Attendance is only useful to SwaraMitra when its student identity is
      // confirmed inside this academy. Never return a raw ID as a substitute.
      if (
        !person ||
        !Array.isArray(person.personTypes) ||
        !person.personTypes.includes('student') ||
        !Array.isArray(person.institutionIds) ||
        !person.institutionIds.includes(inst)
      )
        return [];
      const studentName =
        [person.firstName, person.middleName, person.lastName]
          .filter((part) => typeof part === 'string' && part.trim())
          .join(' ')
          .trim() || (typeof person.displayName === 'string' ? person.displayName.trim() : '');
      if (!studentName) return [];
      const session = sessionsById.get(row.sessionId);
      const sessionData = session?.legacyPayload ?? session;
      return [
        {
          ...clean(row),
          studentName,
          rollNumber: person.studentProfile?.rollNumbers?.[inst] || '',
          ...(sessionData?.date ? { sessionDate: sessionData.date } : {}),
          ...(sessionData?.className || sessionData?.title
            ? { className: sessionData.className || sessionData.title }
            : {}),
          ...(sessionData?.startTime ? { sessionStartTime: sessionData.startTime } : {}),
          ...(sessionData?.endTime ? { sessionEndTime: sessionData.endTime } : {}),
        },
      ];
    });
    return { records };
  };
}
let cached: ReturnType<typeof makeM10FinalAttendance> | undefined;
export function finalAttendance() {
  if (!cached)
    cached = makeM10FinalAttendance(
      DynamoDBDocumentClient.from(
        new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }),
      ),
    );
  return cached;
}
