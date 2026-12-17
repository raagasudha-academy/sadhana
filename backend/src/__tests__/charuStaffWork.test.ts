import test from 'node:test';
import assert from 'node:assert/strict';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { makeSwaraMitraStaffWorkReader } from '../swaramitraStaffWork.ts';

test('staff work uses scoped indexes and excludes other academies, classes and draft submissions', async () => {
  process.env.SADHANA_ENTITY_TABLE_SET = 'final';
  process.env.SADHANA_ENTITY_FINAL_ACK = 'enabled';
  process.env.SADHANA_DATA_MODE = 'final';
  const read = makeSwaraMitraStaffWorkReader({
    async send(cmd: any) {
      assert.ok(cmd instanceof QueryCommand);
      const value = cmd.input.ExpressionAttributeValues[':value'];
      if (cmd.input.IndexName === 'ClassHomeworkIndex')
        return {
          Items: [
            { homeworkId: 'H1', classId: 'C1', institutionId: 'raaga', title: 'Scale work' },
            { homeworkId: 'H2', classId: 'C1', institutionId: 'sruti', title: 'Other academy' },
          ],
        };
      assert.equal(value, 'H1');
      return {
        Items: [
          {
            homeworkId: 'H1',
            classId: 'C1',
            institutionId: 'raaga',
            studentId: 'S1',
            status: 'submitted',
            submittedAt: '2026-12-16T10:00:00Z',
            text: 'private',
          },
          {
            homeworkId: 'H1',
            classId: 'C1',
            institutionId: 'raaga',
            studentId: 'S2',
            status: 'draft',
          },
          {
            homeworkId: 'H1',
            classId: 'C1',
            institutionId: 'sruti',
            studentId: 'S1',
            status: 'submitted',
          },
        ],
      };
    },
  });
  const result = await read(
    'raaga',
    new Map([['C1', 'Music class one']]),
    true,
    new Map([
      ['S1', 'Student A'],
      ['S2', 'Student B'],
    ]),
  );
  assert.deepEqual(result.records, [
    {
      studentName: 'Student A',
      title: 'Scale work',
      className: 'Music class one',
      classId: 'C1',
      submittedAt: '2026-12-16T10:00:00Z',
      status: 'submitted',
    },
  ]);
});
