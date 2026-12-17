import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { entityTable } from './entityTables.mjs';
import { isHomeworkReleased } from './homeworkPublishingPolicy.ts';

type Row = Record<string, any>;
type Client = { send: (command: any) => Promise<any> };

/** Read only the fields needed for a staff answer, within a verified class scope.
 * Use the same indexes as the portal without a separate HTTP request per assignment.
 */
export function makeSwaraMitraStaffWorkReader(client: Client) {
  async function query(kind: 'homework' | 'submissions', key: string): Promise<Row[]> {
    const field = kind === 'homework' ? 'classId' : 'homeworkId';
    const index = kind === 'homework' ? 'ClassHomeworkIndex' : 'HomeworkSubmissionsIndex';
    const rows: Row[] = [];
    let cursor: Row | undefined;
    do {
      const page = await client.send(
        new QueryCommand({
          TableName: entityTable(kind),
          IndexName: index,
          KeyConditionExpression: '#key = :value',
          ExpressionAttributeNames: { '#key': field },
          ExpressionAttributeValues: { ':value': key },
          Limit: 100,
          ExclusiveStartKey: cursor,
        }),
      );
      rows.push(...(page.Items ?? []));
      cursor = page.LastEvaluatedKey;
      if (rows.length > 2000) throw Error('CHARU_STAFF_WORK_READ_LIMIT');
    } while (cursor);
    return rows;
  }
  async function inBatches<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
    const results: R[] = [];
    for (let offset = 0; offset < items.length; offset += 8) {
      results.push(...(await Promise.all(items.slice(offset, offset + 8).map(fn))));
    }
    return results;
  }
  return async (
    institution: string,
    classes: ReadonlyMap<string, string>,
    includeSubmissions: boolean,
    students: ReadonlyMap<string, string>,
    homeworkId?: string,
  ) => {
    if (classes.size > 200) throw Error('CHARU_STAFF_WORK_READ_LIMIT');
    const homework = (await inBatches([...classes.keys()], (id) => query('homework', id))).flat();
    const assignments = homework.filter(
      (h) =>
        h.institutionId === institution &&
        h.status !== 'archived' &&
        typeof h.homeworkId === 'string' &&
        classes.has(h.classId) &&
        (!homeworkId || h.homeworkId === homeworkId) &&
        isHomeworkReleased(h),
    );
    if (!includeSubmissions)
      return {
        records: assignments.map((h) => ({
          title: h.title,
          classId: h.classId,
          className: classes.get(h.classId),
          dueDate: h.dueDate,
          dueTime: h.dueTime,
          dueAt: h.dueAt,
        })),
      };
    if (assignments.length > 500) throw Error('CHARU_STAFF_WORK_READ_LIMIT');
    const submissions = await inBatches(assignments, async (h) => ({
      h,
      rows: await query('submissions', h.homeworkId),
    }));
    return {
      records: submissions.flatMap(({ h, rows }) =>
        rows.flatMap((s) => {
          if (
            s.institutionId !== institution ||
            s.status !== 'submitted' ||
            s.classId !== h.classId ||
            s.homeworkId !== h.homeworkId ||
            typeof s.studentId !== 'string' ||
            !students.has(s.studentId)
          )
            return [];
          return [
            {
              studentName: students.get(s.studentId),
              title: h.title,
              className: classes.get(h.classId),
              classId: h.classId,
              submittedAt: s.submittedAt || s.updatedAt || '',
              status: 'submitted',
            },
          ];
        }),
      ),
    };
  };
}
