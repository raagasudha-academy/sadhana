import test from 'node:test';
import assert from 'node:assert/strict';
import { makeFinalRecurringClassWriter } from '../finalRecurringClasses.ts';

const teacherId = 'TEACHER-540b1a18-5df6-45de-a343-93a3f88e432d';
const teacher = {
  personId: teacherId,
  teacherId,
  displayName: 'Example Teacher',
  personTypes: ['teacher'],
  institutionIds: ['sruti'],
  cognitoSub: 'teacher-sub',
  status: 'active',
};
const claims = { sub: 'teacher-sub' };
const input = {
  name: 'Vedam beginners',
  programme: 'Vedam',
  teacherId,
  mode: 'Online',
  venueId: '',
  location: 'Online',
  date: '2027-01-04',
  startTime: '10:00',
  endTime: '11:00',
  recurrence: { frequency: 'weekly', interval: 1, weekdays: [1], endMode: 'count', count: 3 },
};
function fixture() {
  const classes: any[] = [];
  const people: any[] = [teacher];
  const writes: any[] = [];
  const client = {
    send: async (command: any) => {
      const x = command.input;
      if (x.Key) return { Item: people.find((p) => p.personId === x.Key.personId) };
      const table = String(x.TableName).split('dev-sadhana-').at(-1);
      if (table === 'people') return { Items: people };
      if (table === 'classes') return { Items: classes };
      throw Error('Unexpected table');
    },
  };
  const calendar = {
    createRecurring: async (...args: any[]) => {
      writes.push(args);
    },
  };
  return {
    service: makeFinalRecurringClassWriter(client as any, calendar as any),
    classes,
    people,
    writes,
  };
}
async function run(fn: () => Promise<void>) {
  const old = { ...process.env };
  Object.assign(process.env, {
    SADHANA_ENTITY_STAGE: 'dev',
    SADHANA_ENTITY_TABLE_SET: 'final',
    SADHANA_ENTITY_FINAL_ACK: 'enabled',
    SADHANA_DATA_MODE: 'final',
  });
  try {
    await fn();
  } finally {
    process.env = old;
  }
}

test('assigned teacher previews and creates a master and dated sessions atomically', () =>
  run(async () => {
    const f = fixture();
    const preview = await f.service.preview('sruti', claims, input);
    assert.deepEqual(preview.dates, ['2027-01-04', '2027-01-11', '2027-01-18']);
    assert.equal(f.writes.length, 0);
    const result = await f.service.create('sruti', claims, input);
    assert.equal(result.sessionCount, 3);
    assert.equal(result.record.teacher, 'Example Teacher');
    const [institution, master, sessions, actor, linkedId] = f.writes[0]!;
    assert.equal(institution, 'sruti');
    assert.equal(master.recordType, 'class');
    assert.equal(master.timezone, 'Europe/London');
    assert.equal(sessions.length, 3);
    assert.ok(
      sessions.every((s: any) => s.classId === master.id && s.recordType === 'class-session'),
    );
    assert.deepEqual(actor, claims);
    assert.equal(linkedId, teacherId);
  }));

test('duplicate classes, missing teacher identity and invalid venues never create sessions', () =>
  run(async () => {
    const f = fixture();
    f.classes.push({
      classId: 'CLASS-EXISTING',
      institutionId: 'sruti',
      recordType: 'class',
      name: 'VEDAM BEGINNERS',
    });
    assert.equal((await f.service.preview('sruti', claims, input)).duplicateNames.length, 1);
    await assert.rejects(f.service.create('sruti', claims, input), { status: 409 });
    await assert.rejects(f.service.preview('sruti', { sub: 'other' }, input), { status: 403 });
    await assert.rejects(
      f.service.preview('sruti', claims, {
        ...input,
        teacherId: 'TEACHER-11111111-1111-4111-8111-111111111111',
      }),
      { status: 403 },
    );
    f.classes.length = 0;
    await assert.rejects(f.service.create('sruti', claims, { ...input, mode: 'In person' }), {
      status: 400,
    });
    f.people[0] = { ...teacher, status: 'inactive' };
    await assert.rejects(f.service.create('sruti', claims, input), { status: 403 });
    assert.equal(f.writes.length, 0);
  }));

test('academy administrators can preview a teacher and retain venue and India timing', () =>
  run(async () => {
    const f = fixture();
    const admin = { sub: 'admin-sub', 'cognito:groups': ['sruti-admin'] };
    const data = {
      ...input,
      name: 'Vedic Chanting — ATP Adult Group 1',
      mode: 'In person',
      venueId: 'VENUE-123',
      location: 'Community Hall',
    };
    const result = await f.service.create('sruti', admin, data);
    assert.equal(result.record.timezone, 'Asia/Kolkata');
    assert.equal(result.record.venueId, 'VENUE-123');
    assert.equal(f.writes[0]![4], undefined);
  }));
