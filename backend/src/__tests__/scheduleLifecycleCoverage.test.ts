import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  PutCommand,
  UpdateCommand,
  DeleteCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  createSchedule,
  changeMasterLifecycle,
  changeSchedule,
  deleteScheduleSession,
  deleteSeriesSessions,
  deleteMasterClass,
  previewScheduleSeries,
} from '../scheduleStore.ts';
import type { ScheduleRecord } from '../scheduleModel.ts';

const admin = { sub: 'admin', 'cognito:groups': ['sruti-admin'] };
const viewer = { sub: 'viewer', 'cognito:groups': ['sruti-viewer'] };
const master: ScheduleRecord = {
  id: 'CLASS-ONE1',
  recordType: 'class',
  institution: 'sruti',
  name: 'Chanting',
  programme: 'Vedic',
  teacher: 'Teacher A',
  mode: 'Online',
  location: 'Online',
  startTime: '10:00',
  endTime: '11:00',
  timezone: 'Europe/London',
  version: 1,
};
const session = (
  id: string,
  date: string,
  extra: Partial<ScheduleRecord> = {},
): ScheduleRecord => ({
  ...master,
  id,
  recordType: 'class-session',
  classId: master.id,
  date,
  endDate: date,
  status: 'confirmed',
  version: 2,
  ...extra,
});
const status = (n: number) => (e: unknown) => (e as { status?: number }).status === n;

function setup(t: any, options: { enrolments?: object[]; failure?: Error } = {}) {
  const keys = ['SADHANA_TABLE_NAME', 'SADHANA_ENTITY_TABLE_SET', 'SADHANA_DATA_MODE'];
  const old = keys.map((k) => process.env[k]);
  process.env.SADHANA_TABLE_NAME = 'offline-test';
  delete process.env.SADHANA_ENTITY_TABLE_SET;
  delete process.env.SADHANA_DATA_MODE;
  t.after(() =>
    keys.forEach((k, i) => {
      if (old[i] === undefined) delete process.env[k];
      else process.env[k] = old[i];
    }),
  );
  const records = [
    master,
    session('SESSION-ONE', '2027-01-04'),
    session('SESSION-TWO', '2027-01-11'),
    session('SESSION-OTHER', '2027-01-11', { classId: 'CLASS-OTHER' }),
  ];
  const writes: any[] = [];
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    if (command instanceof GetCommand) {
      return { Item: records.find((r) => 'RECORD#' + r.id === command.input.Key.SK) };
    }
    if (command instanceof QueryCommand) {
      const pk = command.input.ExpressionAttributeValues[':pk'];
      return {
        Items:
          pk === 'SCHEDULE#sruti'
            ? records
            : pk === 'OPS#sruti#ENROLMENT'
              ? options.enrolments || []
              : [],
      };
    }
    if (
      command instanceof PutCommand ||
      command instanceof UpdateCommand ||
      command instanceof DeleteCommand ||
      command instanceof TransactWriteCommand
    ) {
      writes.push(command.input);
      if (options.failure) throw options.failure;
      if (command instanceof UpdateCommand) {
        const values = command.input.ExpressionAttributeValues;
        return {
          Attributes: { ...master, lifecycleStatus: values[':state'], version: values[':next'] },
        };
      }
      return {};
    }
    throw Error('Unexpected DynamoDB command');
  });
  return { records, writes };
}

test('create validates event dates and academy authority before writing', async (t) => {
  const { writes } = setup(t);
  const event = {
    recordType: 'special-event',
    name: 'Concert',
    programme: 'Event',
    teacher: '',
    mode: 'In person',
    location: 'Hall',
    date: '2027-01-24',
    endDate: '2027-01-24',
    startTime: '16:00',
    endTime: '19:00',
    status: 'confirmed',
  };
  await assert.rejects(createSchedule('sruti', event, viewer), status(403));
  await assert.rejects(createSchedule('shared', event, admin), status(403));
  await assert.rejects(createSchedule('sruti', { ...event, endTime: '15:00' }, admin), status(400));
  await assert.rejects(createSchedule('sruti', { ...event, arbitrary: true }, admin), status(400));
  const { record } = await createSchedule('sruti', event, admin);
  assert.equal(record.institution, 'sruti');
  assert.equal(record.version, 1);
  assert.equal(record.timezone, 'Europe/London');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].Item.name, 'Concert');
  assert.equal(writes[0].ConditionExpression, 'attribute_not_exists(PK)');
});

test('session creation requires a master in the same academy and inherits its timezone', async (t) => {
  const { writes } = setup(t);
  const data = {
    recordType: 'class-session',
    name: 'Chanting',
    programme: 'Vedic',
    teacher: 'Teacher A',
    mode: 'Online',
    location: 'Online',
    classId: master.id,
    date: '2027-01-18',
    endDate: '2027-01-18',
    startTime: '10:00',
    endTime: '11:00',
    status: 'confirmed',
  };
  await assert.rejects(
    createSchedule('sruti', { ...data, classId: 'CLASS-MISSING' }, admin),
    status(400),
  );
  const { record } = await createSchedule('sruti', data, admin);
  assert.equal(record.classId, master.id);
  assert.equal(record.timezone, master.timezone);
  assert.equal(writes.length, 1);
});

test('class lifecycle protects versions and avoids writes for unchanged state', async (t) => {
  const { writes } = setup(t);
  await assert.rejects(
    changeMasterLifecycle(
      'sruti',
      master.id,
      { lifecycleStatus: 'paused', expectedVersion: 0 },
      admin,
    ),
    status(409),
  );
  await assert.rejects(
    changeMasterLifecycle(
      'sruti',
      master.id,
      { lifecycleStatus: 'invalid', expectedVersion: 1 },
      admin,
    ),
    status(400),
  );
  await assert.rejects(
    changeMasterLifecycle(
      'sruti',
      master.id,
      { lifecycleStatus: 'paused', expectedVersion: 1 },
      viewer,
    ),
    status(403),
  );
  assert.equal(
    (
      await changeMasterLifecycle(
        'sruti',
        master.id,
        { lifecycleStatus: 'active', expectedVersion: 1 },
        admin,
      )
    ).record.version,
    1,
  );
  assert.equal(writes.length, 0);
  assert.equal(
    (
      await changeMasterLifecycle(
        'sruti',
        master.id,
        { lifecycleStatus: 'paused', expectedVersion: 1 },
        admin,
      )
    ).record.version,
    2,
  );
  assert.equal(writes[0].ExpressionAttributeValues[':actor'], 'admin');
});

test('single-session deletion protects masters, managed events and stale versions', async (t) => {
  const { records, writes } = setup(t);
  records.push(session('SESSION-MANAGED', '2027-01-18', { managedEvent: true } as any));
  await assert.rejects(
    deleteScheduleSession('sruti', master.id, { expectedVersion: 1 }, admin),
    status(400),
  );
  await assert.rejects(
    deleteScheduleSession('sruti', 'SESSION-MANAGED', { expectedVersion: 2 }, admin),
    status(400),
  );
  await assert.rejects(
    deleteScheduleSession('sruti', 'SESSION-ONE', { expectedVersion: 1 }, admin),
    status(409),
  );
  assert.deepEqual(
    await deleteScheduleSession('sruti', 'SESSION-ONE', { expectedVersion: 2 }, admin),
    { deleted: true, id: 'SESSION-ONE' },
  );
  assert.equal(writes.length, 1);
  assert.equal(writes[0].Key.SK, 'RECORD#SESSION-ONE');
});

test('series deletion previews only matching dates and requires the current signature', async (t) => {
  const { writes } = setup(t);
  const input = { expectedVersion: 1, effectiveFrom: '2027-01-04', effectiveUntil: '2027-01-11' };
  const preview = await deleteSeriesSessions('sruti', master.id, input, admin, true);
  assert.ok('signature' in preview);
  assert.equal(preview.count, 2);
  assert.equal(writes.length, 0);
  await assert.rejects(
    deleteSeriesSessions(
      'sruti',
      master.id,
      { ...input, confirm: true, signature: 'stale' },
      admin,
      false,
    ),
    status(409),
  );
  assert.deepEqual(
    await deleteSeriesSessions(
      'sruti',
      master.id,
      { ...input, confirm: true, signature: preview.signature },
      admin,
      false,
    ),
    { deleted: true, count: 2 },
  );
  assert.equal(writes[0].TransactItems.length, 3);
  assert.deepEqual(
    writes[0].TransactItems.slice(1).map((x: any) => x.Delete.Key.SK),
    ['RECORD#SESSION-ONE', 'RECORD#SESSION-TWO'],
  );
});

test('master deletion preserves enrolment history and requires a reviewed preview', async (t) => {
  const { writes } = setup(t, { enrolments: [{ classId: master.id }] });
  await assert.rejects(
    deleteMasterClass('sruti', master.id, { expectedVersion: 1 }, admin, true),
    status(409),
  );
  assert.equal(writes.length, 0);
});

test('unlinked master deletion includes only its own sessions in the atomic transaction', async (t) => {
  const { writes } = setup(t);
  const preview = await deleteMasterClass('sruti', master.id, { expectedVersion: 1 }, admin, true);
  assert.ok('signature' in preview);
  assert.equal(preview.sessionCount, 2);
  await assert.rejects(
    deleteMasterClass(
      'sruti',
      master.id,
      { expectedVersion: 1, confirm: true, signature: 'old' },
      admin,
      false,
    ),
    status(409),
  );
  const result = await deleteMasterClass(
    'sruti',
    master.id,
    { expectedVersion: 1, confirm: true, signature: preview.signature },
    admin,
    false,
  );
  assert.ok('deleted' in result && result.deleted);
  assert.equal(writes[0].TransactItems.length, 3);
  assert.deepEqual(
    writes[0].TransactItems.map((x: any) => x.Delete.Key.SK),
    ['RECORD#CLASS-ONE1', 'RECORD#SESSION-ONE', 'RECORD#SESSION-TWO'],
  );
});

test('schedule edit and series preview reject unauthorized or stale changes without writing', async (t) => {
  const { writes } = setup(t);
  await assert.rejects(
    changeSchedule('sruti', 'SESSION-ONE', { expectedVersion: 1, name: 'New' }, admin),
    status(409),
  );
  await assert.rejects(
    changeSchedule('sruti', 'SESSION-ONE', { expectedVersion: 2, name: 'New' }, viewer),
    status(403),
  );
  await assert.rejects(previewScheduleSeries('shared', master.id, {}, admin), status(400));
  assert.equal(writes.length, 0);
});
