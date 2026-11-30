import test from 'node:test';
import assert from 'node:assert/strict';
import { ScanCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { makeFinalTeacherPatch } from '../finalTeacherPatchData.ts';

process.env.SADHANA_ENTITY_TABLE_SET = 'final';
process.env.SADHANA_ENTITY_FINAL_ACK = 'enabled';
process.env.SADHANA_DATA_MODE = 'final';

const teacherId = 'TEACHER-11111111-2222-4333-8444-555555555555';
const cognitoSub = 'teacher-cognito-sub';
const teacher = {
  personId: teacherId,
  displayName: 'Teacher One',
  personTypes: ['teacher'],
  institutionIds: ['raaga', 'sruti'],
  cognitoSub,
  version: 4,
  legacyPayload: {
    id: teacherId,
    displayName: 'Teacher One',
    institutions: ['raaga', 'sruti'],
    subjects: ['Vedic Chanting'],
    aliases: [],
    cognitoSub,
    active: true,
    version: 2,
  },
};

const body = {
  displayName: 'Teacher One',
  institutions: ['raaga'],
  subjects: ['Vedic Chanting'],
  aliases: [],
  cognitoSub,
  active: true,
  expectedVersion: 2,
};

function mockDb() {
  let transaction: any;
  return {
    db: {
      async send(command: any) {
        if (command instanceof ScanCommand) return { Items: [structuredClone(teacher)] };
        if (command instanceof TransactWriteCommand) {
          transaction = command.input;
          return {};
        }
        throw new Error(`Unexpected command: ${command.constructor.name}`);
      },
    },
    get transaction() {
      return transaction;
    },
  };
}

test('admin can remove a teacher academy membership and audits both affected academies', async () => {
  const mock = mockDb();
  const patch = makeFinalTeacherPatch(mock.db);
  const result = await patch(
    'raaga',
    { sub: 'admin-sub', 'cognito:groups': ['raagasudha-admin', 'sruti-admin'] },
    teacherId,
    body,
  );

  assert.deepEqual(result.institutions, ['raaga']);
  assert.deepEqual(mock.transaction.TransactItems[0].Put.Item.institutionIds, ['raaga']);
  const auditRows = mock.transaction.TransactItems.slice(1).map((item: any) => item.Put.Item);
  assert.deepEqual(
    auditRows.map(({ institutionId, action }: any) => ({ institutionId, action })),
    [
      { institutionId: 'raaga', action: 'TEACHER_PROFILE_UPDATED' },
      { institutionId: 'sruti', action: 'TEACHER_ACADEMY_MEMBERSHIP_REMOVED' },
    ],
  );
});

test('admin without authority in the removed academy cannot change its membership', async () => {
  const mock = mockDb();
  const patch = makeFinalTeacherPatch(mock.db);

  await assert.rejects(
    patch('raaga', { sub: 'raaga-admin', 'cognito:groups': ['raagasudha-admin'] }, teacherId, body),
    { status: 403, message: 'You are not an administrator of this institution.' },
  );
  assert.equal(mock.transaction, undefined);
});
