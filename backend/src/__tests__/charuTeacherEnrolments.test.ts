import test from 'node:test';
import assert from 'node:assert/strict';
import { BatchGetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { makeM10FinalTeacherEnrolments } from '../finalTeacherEnrolments.ts';
import { projectSwaraMitraEnrolments } from '../swaramitraEnrolments.ts';

process.env.SADHANA_ENTITY_TABLE_SET = 'final';
process.env.SADHANA_ENTITY_FINAL_ACK = 'enabled';
process.env.SADHANA_DATA_MODE = 'final';

test('teacher enrolment reads preserve status and Charu receives only active assigned students', async () => {
  const rows = [
    {
      enrolmentId: 'E1',
      institutionId: 'raaga',
      studentId: 'S1',
      classId: 'C1',
      status: 'active',
      startDate: '2026-09-01',
    },
    {
      enrolmentId: 'E2',
      institutionId: 'raaga',
      studentId: 'S2',
      classId: 'C1',
      status: 'active',
      startDate: '2026-09-01',
    },
    {
      enrolmentId: 'E3',
      institutionId: 'raaga',
      studentId: 'S3',
      classId: 'C1',
      status: 'archived',
      startDate: '2026-09-01',
    },
    {
      enrolmentId: 'E4',
      institutionId: 'raaga',
      studentId: 'S4',
      classId: 'C2',
      status: 'active',
      startDate: '2026-09-01',
    },
    {
      enrolmentId: 'E5',
      institutionId: 'sruti',
      studentId: 'S5',
      classId: 'C1',
      status: 'active',
      startDate: '2026-09-01',
    },
  ];
  const queried: string[] = [];
  const read = makeM10FinalTeacherEnrolments({
    async send(command: any) {
      if (command instanceof QueryCommand) {
        const id = command.input.ExpressionAttributeValues?.[':classId'] as string;
        queried.push(id);
        return { Items: rows.filter((row) => row.classId === id) };
      }
      if (command instanceof BatchGetCommand) {
        const [table, request] = Object.entries(command.input.RequestItems!)[0] as [string, any];
        return {
          Responses: {
            [table]: rows.filter((row) =>
              request.Keys.some((key: any) => key.enrolmentId === row.enrolmentId),
            ),
          },
        };
      }
      throw Error('Unexpected command');
    },
  });
  const result = await read('raaga', new Set(['C1']));
  assert.deepEqual(queried, ['C1']);
  assert.deepEqual(
    result.records.map((row) => row.status),
    ['active', 'active', 'archived'],
  );
  const projected = projectSwaraMitraEnrolments(
    result.records,
    [
      { id: 'S1', name: 'Student One', rollNumber: 'R1', phone: 'private' },
      { id: 'S2', name: 'Student Two' },
      { id: 'S3', name: 'Archived Student' },
      { id: 'S4', name: 'Other Class Student' },
    ],
    new Map([
      ['C1', 'Music class one'],
      ['C2', 'Other class'],
    ]),
  );
  assert.deepEqual(projected, [
    {
      studentName: 'Student One',
      rollNumber: 'R1',
      classId: 'C1',
      className: 'Music class one',
      status: 'active',
      startDate: '2026-09-01',
    },
    {
      studentName: 'Student Two',
      classId: 'C1',
      className: 'Music class one',
      status: 'active',
      startDate: '2026-09-01',
    },
  ]);
});
