import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  PutCommand,
} from '@aws-sdk/lib-dynamodb';
import { changeSchedule, listSchedule } from '../scheduleStore.ts';
import type { ScheduleRecord } from '../scheduleModel.ts';

const admin = { sub: 'admin', 'cognito:groups': ['sruti-admin'] };
const master: ScheduleRecord = {
  id: 'CLASS-ONE1',
  recordType: 'class',
  institution: 'sruti',
  name: 'Chanting',
  programme: 'Vedic',
  teacher: 'Teacher',
  mode: 'Online',
  location: 'Online',
  startTime: '10:00',
  endTime: '11:00',
  timezone: 'Europe/London',
  version: 1,
};
const session = (id: string, extra: Partial<ScheduleRecord> = {}): ScheduleRecord => ({
  ...master,
  id,
  recordType: 'class-session',
  classId: master.id,
  date: '2027-01-04',
  endDate: '2027-01-04',
  status: 'confirmed',
  version: 2,
  ...extra,
});
const hasStatus = (status: number) => (e: unknown) => (e as { status?: number }).status === status;
function setup(t: any, sessions: ScheduleRecord[], failure?: Error) {
  const keys = ['SADHANA_TABLE_NAME', 'SADHANA_ENTITY_TABLE_SET', 'SADHANA_DATA_MODE'];
  const old = keys.map((k) => process.env[k]);
  process.env.SADHANA_TABLE_NAME = 'test-table';
  delete process.env.SADHANA_ENTITY_TABLE_SET;
  delete process.env.SADHANA_DATA_MODE;
  t.after(() =>
    keys.forEach((k, i) => {
      if (old[i] === undefined) delete process.env[k];
      else process.env[k] = old[i];
    }),
  );
  const writes: any[] = [];
  const send = t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    if (command instanceof GetCommand)
      return { Item: command.input.Key.SK === 'RECORD#' + master.id ? master : undefined };
    if (command instanceof QueryCommand) {
      return {
        Items:
          command.input.ExpressionAttributeValues[':pk'] === 'SCHEDULE#sruti'
            ? [master, ...sessions]
            : [],
      };
    }
    if (command instanceof TransactWriteCommand || command instanceof PutCommand) {
      writes.push(command.input);
      if (failure) throw failure;
      return {};
    }
    throw Error('Unexpected DynamoDB command');
  });
  return { writes, send };
}

test('master rename updates linked sessions atomically and preserves overrides and other classes', async (t) => {
  const { writes } = setup(t, [
    session('SESSION-ONE'),
    session('SESSION-TWO', { sessionOverrideFields: ['name'] }),
    session('SESSION-THREE', { classId: 'CLASS-OTHER' }),
    session('SESSION-FOUR', { name: 'Custom' }),
  ]);
  const result = await changeSchedule(
    'sruti',
    master.id,
    { name: 'Chanting 2', expectedVersion: 1 },
    admin,
  );
  assert.equal(result.renamedSessions, 1);
  assert.equal(result.record.version, 2);
  assert.equal(writes.length, 1);
  const [put, update] = writes[0].TransactItems;
  assert.equal(put.Put.Item.name, 'Chanting 2');
  assert.equal(put.Put.ExpressionAttributeValues[':old'], 1);
  assert.equal(update.Update.Key.SK, 'RECORD#SESSION-ONE');
  assert.equal(update.Update.ExpressionAttributeValues[':newVersion'], 3);
});

test('stale, unauthorized, excessive and conflicting renames do not partially save', async (t) => {
  const { writes } = setup(
    t,
    Array.from({ length: 80 }, (_, i) => session('SESSION-' + i)),
  );
  await assert.rejects(
    changeSchedule('raaga', master.id, { name: 'No', expectedVersion: 1 }, admin),
    hasStatus(403),
  );
  await assert.rejects(
    changeSchedule('sruti', master.id, { name: 'No', expectedVersion: 0 }, admin),
    hasStatus(409),
  );
  await assert.rejects(
    changeSchedule('sruti', master.id, { name: 'No', expectedVersion: 1 }, admin),
    hasStatus(413),
  );
  assert.equal(writes.length, 0);
});

test('a concurrent session edit becomes a conflict response', async (t) => {
  const error = Object.assign(Error('conflict'), { name: 'TransactionCanceledException' });
  setup(t, [session('SESSION-ONE')], error);
  await assert.rejects(
    changeSchedule('sruti', master.id, { name: 'Updated', expectedVersion: 1 }, admin),
    hasStatus(409),
  );
});

test('calendar reads require academy access and include linked sessions', async (t) => {
  setup(t, [session('SESSION-ONE')]);
  await assert.rejects(listSchedule('raaga', admin), hasStatus(403));
  const { records } = await listSchedule('sruti', {
    sub: 'viewer',
    'cognito:groups': ['sruti-viewer'],
  });
  assert.equal(records.length, 2);
  assert.equal(records[1].classId, master.id);
});
