import assert from 'node:assert/strict';
import test from 'node:test';
import { makeM95ManagedEventWriter, validateM95ManagedEvent } from '../managedEventWrite.ts';

const teacherId = 'TEACHER-11111111-1111-4111-8111-111111111111';
const otherId = 'TEACHER-22222222-2222-4222-8222-222222222222';
const teacher = { sub: 'teacher-sub', 'cognito:groups': ['sruti-viewer'] };
const admin = { sub: 'admin-sub', 'cognito:groups': ['sruti-admin'] };
const both = { sub: 'both-sub', 'cognito:groups': ['sruti-admin', 'raagasudha-admin'] };
const lesson = {
  name: 'Chanting lesson',
  eventKind: 'class',
  programme: 'Vedam',
  mode: 'Online',
  location: 'Online',
  venueId: '',
  date: '2027-07-14',
  startTime: '10:00',
  endTime: '11:00',
};
const event = { ...lesson, eventKind: 'event', programme: 'Event', mode: 'Event', location: '' };

function fixture(t: any) {
  const keys = [
    'SADHANA_ENTITY_TABLE_SET',
    'SADHANA_DATA_MODE',
    'SADHANA_ENTITY_FINAL_ACK',
    'SADHANA_FINAL_EVENT_WRITES',
    'M95_COMPAT_MODE',
    'M95_MANAGED_EVENT_WRITES',
    'SADHANA_ENTITY_STAGE',
  ];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  process.env.M95_COMPAT_MODE = 'pilot';
  process.env.M95_MANAGED_EVENT_WRITES = 'enabled';
  t.after(() => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });
  const people = [
    {
      personId: teacherId,
      cognitoSub: teacher.sub,
      status: 'active',
      personTypes: ['teacher'],
      institutionIds: ['sruti'],
      displayName: 'Teacher One',
    },
    {
      personId: otherId,
      cognitoSub: 'other-sub',
      status: 'active',
      personTypes: ['teacher'],
      institutionIds: ['raaga'],
      displayName: 'Teacher Two',
    },
  ];
  const events = new Map<string, any>();
  const writes: any[] = [];
  let failure: Error | undefined;
  const writer = makeM95ManagedEventWriter({
    async send(command: any) {
      const input = command.input;
      switch (command.constructor.name) {
        case 'ScanCommand':
          return { Items: people };
        case 'GetCommand':
          return {
            Item: input.Key.personId
              ? people.find((p) => p.personId === input.Key.personId)
              : events.get(input.Key.eventId),
          };
        case 'TransactWriteCommand':
          if (failure) throw failure;
          writes.push(input.TransactItems);
          for (const entry of input.TransactItems) {
            if (entry.Put.Item.eventId)
              events.set(entry.Put.Item.eventId, structuredClone(entry.Put.Item));
          }
          return {};
        default:
          throw Error('Unexpected command ' + command.constructor.name);
      }
    },
  });
  return {
    writer,
    people,
    events,
    writes,
    fail: (error: Error) => {
      failure = error;
    },
  };
}

test('linked teacher can create, edit and cancel only their own academy lessons', async (t) => {
  const { writer, writes } = fixture(t);
  const created = await writer.save('sruti', teacher, lesson);
  assert.equal(created.record.teacherId, teacherId);
  assert.equal(created.record.teacher, 'Teacher One');
  assert.equal(created.record.version, 1);
  assert.equal(writes[0][0].Put.Item.startAt, '2027-07-14T09:00:00.000Z');
  const updated = await writer.save(
    'sruti',
    teacher,
    { ...lesson, name: 'Revised lesson', expectedVersion: 1 },
    created.record.id,
  );
  assert.equal(updated.record.name, 'Revised lesson');
  assert.equal(updated.record.version, 2);
  const cancelled = await writer.cancel('sruti', teacher, created.record.id, 2);
  assert.equal(cancelled.record.status, 'cancelled');
  assert.equal(cancelled.record.version, 3);
  assert.equal(writes.at(-1)?.[1].Put.Item.actorCognitoSub, teacher.sub);
});

test('teacher assignment and academy scope are checked before writes', async (t) => {
  const { writer, writes, people } = fixture(t);
  await assert.rejects(writer.save('sruti', admin, lesson), { status: 400 });
  await assert.rejects(writer.save('sruti', admin, { ...lesson, teacherId: otherId }), {
    status: 400,
  });
  await assert.rejects(writer.save('sruti', teacher, { ...lesson, teacherId: otherId }), {
    status: 403,
  });
  await assert.rejects(writer.save('raaga', teacher, lesson), { status: 403 });
  people[0].status = 'inactive';
  await assert.rejects(writer.save('sruti', teacher, lesson), { status: 403 });
  assert.equal(writes.length, 0);
  people[0].status = 'active';
  const created = await writer.save('sruti', admin, { ...lesson, teacherId });
  assert.equal(created.record.teacher, 'Teacher One');
  people.push({ ...people[0], personId: otherId });
  await assert.rejects(writer.cancel('sruti', teacher, created.record.id, 1), { status: 403 });
});

test('shared changes update both records and reject incomplete pairs or transaction conflicts', async (t) => {
  const { writer, events, writes, fail } = fixture(t);
  const created = await writer.shared(both, event);
  const id = created.record.id;
  const updated = await writer.shared(
    both,
    { ...event, name: 'Updated gathering', expectedVersion: 1 },
    id,
  );
  assert.ok(updated.records.every((r) => r.version === 2 && r.name === 'Updated gathering'));
  assert.equal(writes[1].length, 3);
  events.delete(id + '__sruti');
  await assert.rejects(writer.shared(both, { expectedVersion: 2 }, id, true), { status: 409 });
  assert.equal(writes.length, 2);
  fail(Object.assign(new Error('conflict'), { name: 'TransactionCanceledException' }));
  await assert.rejects(writer.shared(both, event), { status: 409 });
  fail(new Error('storage unavailable'));
  await assert.rejects(writer.shared(both, event), /storage unavailable/);
});

test('event delivery and programme validation covers online and in-person classes', () => {
  const inPerson = { ...lesson, mode: 'In person', location: 'Hall', venueId: 'VENUE-1' };
  assert.equal(validateM95ManagedEvent(inPerson, 'sruti').location, 'Hall');
  for (const invalid of [
    { ...lesson, venueId: 'VENUE-1' },
    { ...inPerson, venueId: '' },
    { ...lesson, programme: 'Singing' },
    { ...lesson, teacherId: 'not-a-teacher' },
    { ...event, teacherId },
    { ...event, mode: 'Online' },
  ])
    assert.throws(() => validateM95ManagedEvent(invalid, 'sruti'), { status: 400 });
});
