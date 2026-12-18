import test from 'node:test';
import assert from 'node:assert/strict';
import { makeM10FinalScheduleSessionAdmin } from '../finalScheduleSessionAdmin.ts';

type Row = Record<string, any>;
const teacherId = 'TEACHER-540b1a18-5df6-45de-a343-93a3f88e432d';
const claims = { sub: 'teacher-sub' } as any;
const master = {
  classId: 'CLASS-ONE1',
  institutionId: 'sruti',
  recordType: 'class',
  version: 3,
  status: 'active',
  teacherPersonIds: [teacherId],
  legacyPayload: {
    id: 'CLASS-ONE1',
    recordType: 'class',
    institution: 'sruti',
    name: 'Chanting',
    teacher: 'Example Teacher',
    teacherId,
    programme: 'Vedam',
    mode: 'Online',
    location: 'Online',
    startTime: '10:00',
    endTime: '11:00',
    timezone: 'Europe/London',
    version: 3,
  },
};
const session = {
  sessionId: 'EVT-ONE1',
  institutionId: 'sruti',
  classId: master.classId,
  recordType: 'class-session',
  version: 2,
  localDate: '2099-01-05',
  status: 'confirmed',
  legacyPayload: {
    ...master.legacyPayload,
    id: 'EVT-ONE1',
    classId: master.classId,
    recordType: 'class-session',
    date: '2099-01-05',
    endDate: '2099-01-05',
    status: 'confirmed',
    version: 2,
  },
};
const teacher = {
  personId: teacherId,
  personTypes: ['teacher'],
  status: 'active',
  institutionIds: ['sruti'],
  cognitoSub: 'teacher-sub',
};

function fixture(overrides: Record<string, Row[]> = {}) {
  const rows: Record<string, Row[]> = {
    classes: [structuredClone(master)],
    sessions: [structuredClone(session)],
    people: [teacher],
    ...overrides,
  };
  const writes: Row[][] = [];
  let failWrite = false;
  const db = {
    send: async (command: any) => {
      const input = command.input;
      if (input.TransactItems) {
        if (failWrite)
          throw Object.assign(new Error('conflict'), { name: 'TransactionCanceledException' });
        writes.push(input.TransactItems);
        return {};
      }
      const entity = String(input.TableName).split('dev-sadhana-').at(-1)!;
      if (input.Key) {
        const [key, id] = Object.entries(input.Key)[0]!;
        return { Item: (rows[entity] ?? []).find((row) => row[key] === id) };
      }
      if (input.Limit) return { Items: rows[entity] ?? [] };
      return { Items: [] };
    },
  };
  return {
    service: makeM10FinalScheduleSessionAdmin(db),
    rows,
    writes,
    fail: () => {
      failWrite = true;
    },
  };
}
async function withFinal(run: () => Promise<void>) {
  const old = { ...process.env };
  Object.assign(process.env, {
    SADHANA_ENTITY_STAGE: 'dev',
    SADHANA_ENTITY_TABLE_SET: 'final',
    SADHANA_ENTITY_FINAL_ACK: 'enabled',
    SADHANA_DATA_MODE: 'final',
  });
  try {
    await run();
  } finally {
    process.env = old;
  }
}

test('master lifecycle is versioned, audited and handles repeated and stale requests', () =>
  withFinal(async () => {
    const f = fixture();
    const same = await f.service.changeMasterLifecycle(
      'sruti',
      master.classId,
      { lifecycleStatus: 'active', expectedVersion: 3 },
      claims,
    );
    assert.equal(same.record.version, 3);
    assert.equal(f.writes.length, 0);
    const result = await f.service.changeMasterLifecycle(
      'sruti',
      master.classId,
      { lifecycleStatus: 'paused', expectedVersion: 3 },
      claims,
    );
    assert.equal(result.record.lifecycleStatus, 'paused');
    assert.equal(result.record.version, 4);
    assert.equal(f.writes[0]![0]!.Put.Item.lifecycleUpdatedBy, claims.sub);
    assert.equal(f.writes[0]![1]!.Put.Item.action, 'MASTER_CLASS_LIFECYCLE_CHANGED');
    await assert.rejects(
      () =>
        f.service.changeMasterLifecycle(
          'sruti',
          master.classId,
          { lifecycleStatus: 'unknown', expectedVersion: 3 },
          claims,
        ),
      { status: 400 },
    );
    await assert.rejects(
      () =>
        f.service.changeMasterLifecycle(
          'sruti',
          master.classId,
          { lifecycleStatus: 'archived', expectedVersion: 2 },
          claims,
        ),
      { status: 409 },
    );
    f.fail();
    await assert.rejects(
      () =>
        f.service.changeMasterLifecycle(
          'sruti',
          master.classId,
          { lifecycleStatus: 'archived', expectedVersion: 3 },
          claims,
        ),
      { status: 409 },
    );
  }));

test('class deletion previews linked sessions and rules, protects enrolments and checks confirmation', () =>
  withFinal(async () => {
    const rule = {
      sessionId: 'RULE-ONE1',
      institutionId: 'sruti',
      classId: master.classId,
      recordType: 'series-change',
      effectiveFrom: '2099-01-01',
      updatedAt: '2098-12-01',
    };
    const f = fixture({ sessions: [session, rule] });
    const preview = await f.service.previewDeleteClass('sruti', master.classId, {
      expectedVersion: 3,
    });
    assert.equal(preview.sessionCount, 1);
    assert.equal(preview.ruleCount, 1);
    assert.deepEqual(preview.dates, ['2099-01-05']);
    await assert.rejects(
      () => f.service.deleteClass('sruti', master.classId, { expectedVersion: 3 }, claims),
      { status: 400 },
    );
    await assert.rejects(
      () =>
        f.service.deleteClass(
          'sruti',
          master.classId,
          { expectedVersion: 3, confirm: true, signature: 'stale' },
          claims,
        ),
      { status: 409 },
    );
    const result = await f.service.deleteClass(
      'sruti',
      master.classId,
      { expectedVersion: 3, confirm: true, signature: preview.signature },
      claims,
    );
    assert.equal(result.deleted, true);
    assert.equal(f.writes[0]!.filter((action) => action.Delete).length, 3);
    assert.equal(f.writes[0]!.at(-1)!.Put.Item.action, 'MASTER_CLASS_DELETED');
    const enrolled = fixture({
      enrolments: [{ institutionId: 'sruti', classId: master.classId, status: 'inactive' }],
    });
    await assert.rejects(
      () => enrolled.service.previewDeleteClass('sruti', master.classId, { expectedVersion: 3 }),
      { status: 409 },
    );
    const history = fixture({
      attendance: [{ institutionId: 'sruti', sessionId: session.sessionId }],
    });
    await assert.rejects(
      () => history.service.previewDeleteClass('sruti', master.classId, { expectedVersion: 3 }),
      { status: 409 },
    );
  }));

test('series deletion is scoped to assigned teachers, date range and signed preview', () =>
  withFinal(async () => {
    const f = fixture();
    const body = { expectedVersion: 3, effectiveFrom: '2099-01-01', effectiveUntil: '2099-01-31' };
    await assert.rejects(
      () => f.service.previewDeleteSeries('sruti', master.classId, body, { sub: 'other' } as any),
      { status: 403 },
    );
    await assert.rejects(
      () =>
        f.service.previewDeleteSeries(
          'sruti',
          master.classId,
          { ...body, effectiveUntil: '2098-01-01' },
          claims,
        ),
      { status: 400 },
    );
    await assert.rejects(
      () =>
        f.service.previewDeleteSeries(
          'sruti',
          master.classId,
          { ...body, effectiveFrom: '2099-02-01', effectiveUntil: '2099-02-28' },
          claims,
        ),
      { status: 400 },
    );
    const preview = await f.service.previewDeleteSeries('sruti', master.classId, body, claims);
    assert.equal(preview.count, 1);
    assert.equal(preview.dates[0]!.id, session.sessionId);
    await assert.rejects(
      () =>
        f.service.deleteSeries(
          'sruti',
          master.classId,
          { ...body, confirm: true, signature: 'wrong' },
          claims,
        ),
      { status: 409 },
    );
    assert.deepEqual(
      await f.service.deleteSeries(
        'sruti',
        master.classId,
        { ...body, confirm: true, signature: preview.signature },
        claims,
      ),
      { deleted: true, count: 1 },
    );
    assert.equal(f.writes[0]![0]!.ConditionCheck.ExpressionAttributeValues[':teacher'], teacherId);
    assert.equal(f.writes[0]!.at(-1)!.Put.Item.action, 'CLASS_SESSION_RANGE_DELETED');
    const adminPreview = await f.service.previewDeleteSeries(
      'sruti',
      master.classId,
      body,
      { sub: 'admin' } as any,
      true,
    );
    assert.equal(adminPreview.count, 1);
  }));

test('session confirmation and deletion protect ownership, versions and learning history', () =>
  withFinal(async () => {
    const f = fixture();
    const response = await f.service.respondToTeacherSession(
      'sruti',
      session.sessionId,
      { expectedVersion: 2, response: 'attending' },
      claims,
    );
    assert.equal(response.record.teacherResponse, 'attending');
    assert.equal(response.record.version, 3);
    assert.equal(f.writes[0]!.at(-1)!.Put.Item.action, 'TEACHER_SESSION_ATTENDANCE_CONFIRMED');
    await assert.rejects(
      () =>
        f.service.respondToTeacherSession(
          'sruti',
          session.sessionId,
          { expectedVersion: 2, response: 'declined' },
          claims,
        ),
      { status: 400 },
    );
    await assert.rejects(
      () =>
        f.service.deleteSession('sruti', session.sessionId, { expectedVersion: 1 }, claims, false),
      { status: 409 },
    );
    await assert.rejects(
      () =>
        f.service.deleteSession(
          'sruti',
          session.sessionId,
          { expectedVersion: 2 },
          { sub: 'other' } as any,
          false,
        ),
      { status: 403 },
    );
    assert.deepEqual(
      await f.service.deleteSession(
        'sruti',
        session.sessionId,
        { expectedVersion: 2 },
        claims,
        false,
      ),
      { deleted: true, id: session.sessionId },
    );
    assert.equal(f.writes[1]!.at(-1)!.Put.Item.action, 'CLASS_SESSION_DELETED');
    const history = fixture({ rsvps: [{ institutionId: 'sruti', sessionId: session.sessionId }] });
    await assert.rejects(
      () =>
        history.service.deleteSession(
          'sruti',
          session.sessionId,
          { expectedVersion: 2 },
          claims,
          true,
        ),
      { status: 409 },
    );
  }));
