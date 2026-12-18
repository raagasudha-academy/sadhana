import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  makeSwaraMitraPracticeReminderConfig,
  makeSwaraMitraPracticeReminderRunner,
  swaraMitraPracticeReminderRoute,
  nextPracticeReminderRunAt,
} from '../swaramitraPracticeReminders.ts';

const instant = new Date('2026-06-02T03:05:00.000Z');
const input = {
  institution: 'sruti' as const,
  classId: 'class-1',
  className: 'Chanting',
  enabled: true,
  attendanceEnabled: true,
  attendanceLeadHours: 6,
  attendanceSendWhatsApp: true,
  attendanceMessage: 'Class {className} at {timeRange} {timeZone} on {date}',
  daysOfWeek: [2, 4],
  time: '10:00',
  sendWhatsApp: true,
  message: 'Practice now',
  actor: 'admin',
};
function configure(t: any) {
  const keys = [
    'SWARAMITRA_PRACTICE_REMINDERS_TABLE',
    'SADHANA_SWARAMITRA_WHATSAPP',
    'SADHANA_ENTITY_TABLE_SET',
    'SADHANA_ENTITY_FINAL_ACK',
    'SADHANA_DATA_MODE',
  ];
  const prior = keys.map((k) => process.env[k]);
  Object.assign(process.env, {
    SWARAMITRA_PRACTICE_REMINDERS_TABLE: 'test-reminders',
    SADHANA_SWARAMITRA_WHATSAPP: 'enabled',
    SADHANA_ENTITY_TABLE_SET: 'final',
    SADHANA_ENTITY_FINAL_ACK: 'enabled',
    SADHANA_DATA_MODE: 'final',
  });
  t.after(() =>
    keys.forEach((k, i) => {
      if (prior[i] === undefined) delete process.env[k];
      else process.env[k] = prior[i];
    }),
  );
}

test('reminder configuration writes audit snapshots and prevents stale updates', async (t) => {
  configure(t);
  let row: any;
  const transactions: any[] = [];
  let fail = false;
  const db = {
    async send(cmd: any) {
      if (cmd instanceof GetCommand) return { Item: row };
      if (cmd instanceof ScanCommand) return { Items: [row, { ...row, institution: 'raaga' }] };
      if (cmd instanceof TransactWriteCommand) {
        if (fail)
          throw Object.assign(new Error('conflict'), {
            name: 'TransactionCanceledException',
            CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
          });
        transactions.push(cmd.input.TransactItems);
        row = cmd.input.TransactItems[0].Put.Item;
        return {};
      }
      throw Error('Unexpected command');
    },
  };
  const config = makeSwaraMitraPracticeReminderConfig(db, () => instant);
  const first = await config.save({ ...input, expectedVersion: 0 });
  assert.equal(first.version, 1);
  assert.equal(first.nextRunAt, '2026-06-02T09:00:00.000Z');
  assert.equal(transactions[0][1].Put.Item.details.previous, null);
  assert.equal(transactions[0][1].Put.Item.details.next.attendanceLeadHours, 6);
  assert.equal((await config.list('sruti')).length, 1);
  await assert.rejects(config.save({ ...input, expectedVersion: 0 }), (e: any) => e.status === 409);
  const disabled = await config.save({ ...input, enabled: false, expectedVersion: 1 });
  assert.equal(disabled.version, 2);
  assert.equal(disabled.nextRunAt, undefined);
  assert.equal(transactions[1][1].Put.Item.details.previous.enabled, true);
  fail = true;
  await assert.rejects(config.save({ ...input, expectedVersion: 2 }), (e: any) => e.status === 409);
  assert.throws(() => nextPracticeReminderRunAt(instant, [7], '10:00'));
  assert.throws(() => nextPracticeReminderRunAt(instant, [], '24:00'));
});

test('reminder settings route restricts teachers to assigned classes and validates input', async (t) => {
  configure(t);
  const saved: any[] = [];
  const deps = {
    directory: async (kind: string) =>
      kind === 'teacherMe'
        ? { linked: true, teacherId: 't1' }
        : {
            records: [
              { id: 'class-1', name: 'Chanting', teacherId: 't1' },
              { id: 'class-2', name: 'Music', teacherId: 't2' },
            ],
          },
    config: {
      list: async () => [{ classId: 'class-1' }, { classId: 'class-2' }],
      save: async (v: any) => {
        saved.push(v);
        return v;
      },
    },
    actorDisplayName: async () => 'Teacher One',
  };
  const access = { view: () => {}, permittedInstitutions: () => [] };
  const ctx: any = {
    parts: ['integrations', 'swaramitra', 'practice-reminders'],
    method: 'GET',
    query: { institution: 'sruti' },
    claims: { sub: 'teacher' },
  };
  assert.deepEqual((await swaraMitraPracticeReminderRoute(ctx, deps, access))?.body, {
    records: [{ classId: 'class-1' }],
  });
  ctx.method = 'PUT';
  const { institution: _i, className: _n, actor: _a, ...body } = input;
  ctx.event = { body: JSON.stringify({ ...body, expectedVersion: 0 }) };
  assert.equal((await swaraMitraPracticeReminderRoute(ctx, deps, access))?.status, 200);
  assert.equal(saved[0].actorDisplayName, 'Teacher One');
  ctx.event.body = JSON.stringify({ ...body, classId: 'class-2' });
  assert.equal((await swaraMitraPracticeReminderRoute(ctx, deps, access))?.status, 403);
  ctx.event.body = JSON.stringify({ ...body, daysOfWeek: [2, 2] });
  assert.equal((await swaraMitraPracticeReminderRoute(ctx, deps, access))?.status, 400);
  ctx.event.body = '{';
  assert.equal((await swaraMitraPracticeReminderRoute(ctx, deps, access))?.status, 400);
  ctx.event.body = JSON.stringify(body);
  assert.equal(
    (
      await swaraMitraPracticeReminderRoute(ctx, deps, access, {
        SADHANA_ENTITY_TABLE_SET: 'final',
      })
    )?.status,
    503,
  );
  assert.equal(
    (await swaraMitraPracticeReminderRoute({ ...ctx, claims: {} }, deps, access))?.status,
    401,
  );
  assert.equal(
    (
      await swaraMitraPracticeReminderRoute(
        ctx,
        { ...deps, directory: async () => ({ linked: false }) },
        access,
      )
    )?.status,
    403,
  );
});

test('attendance reminders project weekly sessions, respect cancellations and group consenting contacts', async (t) => {
  configure(t);
  const notifications: any[] = [],
    queued: any[] = [];
  const master = {
    id: 'class-1',
    recordType: 'class',
    institution: 'sruti',
    name: 'Chanting',
    startTime: '10:00',
    endTime: '11:00',
    location: 'Hall',
    recurrence: { frequency: 'weekly', weekdays: [2] },
  };
  const db = {
    async send(cmd: any) {
      if (cmd instanceof ScanCommand) return { Items: [{ ...input, reminderId: 'sruti#class-1' }] };
      if (cmd instanceof QueryCommand) {
        if (cmd.input.IndexName === 'DueReminders') return { Items: [] };
        if (cmd.input.IndexName === 'ClassEnrolmentsIndex')
          return {
            Items: [
              { institutionId: 'sruti', status: 'active', studentId: 's1' },
              { institutionId: 'sruti', status: 'active', studentId: 's2' },
              { institutionId: 'sruti', status: 'active', studentId: 's3', archived: true },
              { institutionId: 'raaga', status: 'active', studentId: 'other' },
            ],
          };
        if (cmd.input.ExpressionAttributeValues[':pk'] === 'SCHEDULE#sruti')
          return { Items: [master] };
        return { Items: [] };
      }
      if (cmd instanceof PutCommand) {
        notifications.push(cmd.input.Item);
        return {};
      }
      if (cmd instanceof UpdateCommand) return {};
      throw Error('Unexpected command');
    },
  };
  const run = makeSwaraMitraPracticeReminderRunner(
    db,
    {
      preferences: {
        listRecipients: async (_i: string, ids: string[]) => {
          assert.deepEqual(ids, ['s1', 's2']);
          return [
            { studentId: 's1', phone: '+447700900123', whatsappAllowed: true, whatsappReady: true },
            {
              studentId: 's2',
              phone: '+447700900123',
              whatsappAllowed: false,
              whatsappReady: true,
            },
          ];
        },
      },
      outbox: { enqueue: async (v: any) => queued.push(v) },
    },
    () => instant,
  );
  const result = await run();
  assert.equal(result.attendanceReminders, 1);
  assert.equal(notifications.length, 2);
  assert.match(notifications[0].detail, /6 hours/);
  assert.deepEqual(queued[0].recipientGroups, [{ groupId: 's1', studentIds: ['s1'] }]);
  assert.match(queued[0].message, /10:00–11:00 am BST/);
  master.recurrence.weekdays = [3];
  assert.equal((await run()).attendanceReminders, 0);
});
