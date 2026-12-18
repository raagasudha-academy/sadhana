import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { linkTeacherIdentity, listTeacherLinks } from '../teacherLinking.ts';

const admin = { sub: 'admin', 'cognito:groups': ['sruti-admin'] };
const viewer = { sub: 'viewer', 'cognito:groups': ['sruti-viewer'] };
const id = 'TEACHER-11111111-1111-4111-8111-111111111111';
const status = (n: number) => (e: any) => e.status === n;
test('teacher identity links preserve class and series names and use versioned writes', async (t) => {
  const previous = { ...process.env };
  process.env.SADHANA_TABLE_NAME = 'offline';
  process.env.SADHANA_DATA_MODE = 'single';
  t.after(() => {
    process.env = previous;
  });
  const master: any = {
    id: 'CLASS-ONE',
    recordType: 'class',
    name: 'Chanting',
    teacher: 'Dr Anita Rao',
    version: 3,
  };
  const teacher: any = {
    id,
    displayName: 'Anita Rao',
    active: true,
    institutions: ['sruti'],
    aliases: [],
    subjects: ['Vedam'],
    cognitoSub: '',
  };
  const rule: any = {
    classId: master.id,
    effectiveFrom: '2027-01-04',
    changes: { teacher: 'Anita Rao' },
  };
  const writes: any[] = [];
  let failure = '';
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (cmd: any) => {
    if (cmd instanceof GetCommand) {
      const { PK, SK } = cmd.input.Key;
      if (PK === 'TEACHER_REGISTRY') return { Item: teacher };
      if (PK === 'SCHEDULE#sruti') return { Item: SK === 'RECORD#CLASS-ONE' ? master : null };
      if (PK === 'SCHEDULE_SERIES#sruti') return { Item: SK.endsWith('2027-01-04') ? rule : null };
    }
    if (cmd instanceof QueryCommand) {
      const pk = cmd.input.ExpressionAttributeValues[':pk'];
      return {
        Items: pk === 'TEACHER_REGISTRY' ? [teacher] : pk === 'SCHEDULE#sruti' ? [master] : [rule],
      };
    }
    if (cmd instanceof TransactWriteCommand) {
      if (failure) throw Object.assign(Error('write failed'), { name: failure });
      writes.push(cmd.input.TransactItems);
      return {};
    }
    throw Error('Unexpected command');
  });
  await assert.rejects(listTeacherLinks('sruti', viewer), status(403));
  const links = await listTeacherLinks('sruti', admin);
  assert.deepEqual(
    links.rows.map((r) => [r.scope, r.suggestedIds]),
    [
      ['master', [id]],
      ['series', [id]],
    ],
  );
  const input = { teacherId: id, expectedVersion: 3 };
  await assert.rejects(
    linkTeacherIdentity('sruti', master.id, { ...input, extra: 1 }, admin),
    status(400),
  );
  await assert.rejects(
    linkTeacherIdentity('sruti', master.id, { ...input, expectedVersion: 2 }, admin),
    status(409),
  );
  await assert.rejects(
    linkTeacherIdentity('sruti', master.id, { ...input, effectiveFrom: '2027-01-11' }, admin),
    status(404),
  );
  teacher.institutions = ['raaga'];
  await assert.rejects(linkTeacherIdentity('sruti', master.id, input, admin), status(400));
  teacher.institutions = ['sruti'];
  const linked = await linkTeacherIdentity('sruti', master.id, input, admin);
  assert.equal(linked.masterVersion, 4);
  assert.match(writes[0][0].Update.UpdateExpression, /teacherId/);
  assert.equal(writes[0][1].Put.Item.action, 'linkRegisteredTeacher');
  await linkTeacherIdentity(
    'sruti',
    master.id,
    { ...input, effectiveFrom: rule.effectiveFrom },
    admin,
  );
  assert.equal(writes[1].length, 3);
  assert.match(writes[1][1].Update.UpdateExpression, /teacherId/);
  master.teacherId = id;
  await assert.rejects(linkTeacherIdentity('sruti', master.id, input, admin), status(409));
  delete master.teacherId;
  master.teacher = 'Different teacher';
  await assert.rejects(linkTeacherIdentity('sruti', master.id, input, admin), status(409));
  master.teacher = 'Anita Rao';
  failure = 'TransactionCanceledException';
  await assert.rejects(linkTeacherIdentity('sruti', master.id, input, admin), status(409));
});
