import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GetCommand,
  QueryCommand,
  DeleteCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { makeM9LearnerWrites } from '../learnerWrites.ts';
import { ukPracticeToday } from '../practiceWindow.ts';

const student = {
  personId: 'student_1',
  cognitoSub: 'student-sub',
  status: 'active',
  institutionIds: ['sruti'],
  personTypes: ['student'],
  displayName: 'Learner',
  studentProfile: { rollNumbers: { sruti: 'SR-001' } },
};
const guardian = {
  personId: 'guardian_1',
  cognitoSub: 'guardian-sub',
  status: 'active',
  institutionIds: ['sruti'],
  personTypes: ['guardian'],
};
const teacher = {
  personId: 'teacher_1',
  status: 'active',
  institutionIds: ['sruti'],
  personTypes: ['teacher'],
};
const cls = 'CLASS-ONE1';
const status = (n: number) => (e: unknown) => (e as { status?: number }).status === n;
function fixture(t: any) {
  const keys = [
    'SADHANA_ENTITY_TABLE_SET',
    'SADHANA_ENTITY_FINAL_ACK',
    'SADHANA_DATA_MODE',
    'M9_LEARNER_WRITES',
    'SADHANA_LEARNER_MEDIA_BUCKET',
  ];
  const old = keys.map((k) => process.env[k]);
  Object.assign(process.env, {
    SADHANA_ENTITY_TABLE_SET: 'm9',
    M9_LEARNER_WRITES: 'enabled',
    SADHANA_LEARNER_MEDIA_BUCKET: 'offline',
  });
  delete process.env.SADHANA_DATA_MODE;
  t.after(() =>
    keys.forEach((k, i) => {
      if (old[i] === undefined) delete process.env[k];
      else process.env[k] = old[i];
    }),
  );
  const state: any = {
    people: [student, guardian, teacher].map((x) => ({ ...x })),
    links: [
      {
        linkId: 'link_1',
        guardianPersonId: guardian.personId,
        studentId: student.personId,
        institutionId: 'sruti',
        accessStatus: 'approved',
        relationshipVerified: true,
      },
    ],
    classes: [
      {
        classId: cls,
        institutionId: 'sruti',
        status: 'active',
        name: 'Chanting',
        teacherPersonIds: ['teacher_1'],
      },
    ],
    enrolments: [
      {
        enrolmentId: 'enrol_1',
        institutionId: 'sruti',
        studentId: student.personId,
        classId: cls,
        status: 'active',
      },
    ],
    sessions: [
      {
        sessionId: 'session-1',
        institutionId: 'sruti',
        classId: cls,
        recordType: 'class-session',
        localDate: '2099-01-05',
        localStartTime: '10:00',
        status: 'confirmed',
      },
    ],
    practice: [],
    rsvps: [],
    submissions: [],
    writes: [],
    notices: [],
    deletes: [],
    failure: null,
  };
  const service = makeM9LearnerWrites(
    {
      send: async (command: any) => {
        const i = command.input;
        if (command instanceof GetCommand) {
          const [key, id] = Object.entries(i.Key)[0] as [string, string];
          const rows = Object.values(state).find(
            (r: any) => Array.isArray(r) && r.some((x: any) => x?.[key] === id),
          ) as any[] | undefined;
          return { Item: rows?.find((x) => x[key] === id) };
        }
        if (command instanceof QueryCommand) {
          const table = i.TableName;
          const rows = table.endsWith('-people')
            ? state.people
            : table.endsWith('-family-links')
              ? state.links
              : table.endsWith('-enrolments')
                ? state.enrolments
                : table.endsWith('-practice')
                  ? state.practice
                  : table.endsWith('-submissions')
                    ? state.submissions
                    : [];
          const key = i.ExpressionAttributeNames['#k'];
          return { Items: rows.filter((r: any) => r[key] === i.ExpressionAttributeValues[':v']) };
        }
        if (command instanceof DeleteCommand) {
          state.deletes.push(i.Key);
          return {};
        }
        if (command instanceof TransactWriteCommand) {
          state.writes.push(i.TransactItems);
          if (state.failure) {
            const e = state.failure;
            state.failure = null;
            throw e;
          }
          for (const a of i.TransactItems)
            if (a.Put?.Item) {
              const item = a.Put.Item;
              if (item.practiceId && item.didPractice) {
                const at = state.practice.findIndex((x: any) => x.practiceId === item.practiceId);
                if (at < 0) state.practice.push(item);
                else state.practice[at] = item;
              }
              if (item.rsvpId) {
                const at = state.rsvps.findIndex((x: any) => x.rsvpId === item.rsvpId);
                if (at < 0) state.rsvps.push(item);
                else state.rsvps[at] = item;
              }
            }
          return {};
        }
        throw Error('Unexpected DynamoDB operation ' + command.constructor.name);
      },
    },
    async (notification) => {
      state.notices.push(notification);
      return { recipients: 1 };
    },
    async () => [],
    async (bucket, key) => {
      state.deletes.push({ bucket, key });
    },
  );
  return { state, service };
}
const input = () => ({
  classId: cls,
  date: ukPracticeToday(),
  minutes: 20,
  topic: ' Scale ',
  comments: ' Good ',
});

test('student practice creates, corrects and deletes with conditional audit and notifications', async (t) => {
  const { state, service } = fixture(t);
  const claims = { sub: student.cognitoSub };
  const created = (await service.savePractice('sruti', claims, student.personId, input())).record;
  assert.equal(created.topic, 'Scale');
  assert.equal(created.version, 1);
  assert.equal(state.notices.length, 1);
  assert.deepEqual(state.notices[0].recipientPersonIds, ['teacher_1']);
  assert.ok(state.writes[0].some((x: any) => x.ConditionCheck?.Key?.enrolmentId === 'enrol_1'));
  assert.ok(state.writes[0].some((x: any) => x.Put?.Item?.action === 'studentPracticeCreate'));
  await assert.rejects(
    service.savePractice('sruti', claims, student.personId, input()),
    status(409),
  );
  const corrected = (
    await service.savePractice(
      'sruti',
      claims,
      student.personId,
      { ...input(), minutes: 30, expectedVersion: 1 },
      created.id,
    )
  ).record;
  assert.equal(corrected.version, 2);
  assert.equal(state.notices.length, 1);
  assert.equal(
    state.writes[1].find((x: any) => x.Put?.Item?.didPractice).Put.ExpressionAttributeValues[':v'],
    1,
  );
  await assert.rejects(
    service.deletePractice('sruti', claims, student.personId, created.id, { expectedVersion: 1 }),
    status(409),
  );
  assert.deepEqual(
    await service.deletePractice('sruti', claims, student.personId, created.id, {
      expectedVersion: 2,
    }),
    { deleted: true, cleanupPending: false },
  );
  assert.ok(state.writes[2].some((x: any) => x.Put?.Item?.action === 'studentPracticeDelete'));
});

test('guardian practice requires verified family access and locks reviewed records', async (t) => {
  const { state, service } = fixture(t);
  const claims = { sub: guardian.cognitoSub };
  const created = (await service.savePractice('sruti', claims, student.personId, input())).record;
  assert.ok(state.writes[0].some((x: any) => x.ConditionCheck?.Key?.linkId === 'link_1'));
  state.practice[0].teacherReviewed = true;
  await assert.rejects(
    service.savePractice(
      'sruti',
      claims,
      student.personId,
      { ...input(), expectedVersion: 1 },
      created.id,
    ),
    status(409),
  );
  await assert.rejects(
    service.deletePractice('sruti', claims, student.personId, created.id, { expectedVersion: 1 }),
    status(409),
  );
  state.links[0].accessStatus = 'revoked';
  await assert.rejects(
    service.savePractice('sruti', claims, student.personId, input()),
    status(403),
  );
  assert.equal(state.writes.length, 1);
});

test('RSVP creates and updates only for upcoming enrolled sessions', async (t) => {
  const { state, service } = fixture(t);
  const claims = { sub: student.cognitoSub };
  const response = { sessionId: 'session-1', intention: 'attending' };
  const first = (await service.saveRsvp('sruti', claims, student.personId, response)).record;
  assert.equal(first.version, 1);
  const second = (
    await service.saveRsvp('sruti', claims, student.personId, {
      ...response,
      intention: 'not_attending',
    })
  ).record;
  assert.equal(second.version, 2);
  assert.equal(
    state.writes[1].find((x: any) => x.Put?.Item?.rsvpId).Put.ExpressionAttributeValues[':v'],
    1,
  );
  state.sessions[0].status = 'cancelled';
  await assert.rejects(service.saveRsvp('sruti', claims, student.personId, response), status(409));
  state.sessions[0].status = 'confirmed';
  state.enrolments[0].status = 'ended';
  await assert.rejects(service.saveRsvp('sruti', claims, student.personId, response), status(403));
  assert.equal(state.writes.length, 2);
});

test('RSVP retries a concurrent selection once and fails closed if access changed', async (t) => {
  const { state, service } = fixture(t);
  const claims = { sub: student.cognitoSub };
  const response = { sessionId: 'session-1', intention: 'attending' };
  state.failure = Object.assign(Error('race'), {
    name: 'TransactionCanceledException',
    CancellationReasons: [{ Code: 'None' }, { Code: 'None' }, { Code: 'ConditionalCheckFailed' }],
  });
  assert.equal(
    (await service.saveRsvp('sruti', claims, student.personId, response)).record.version,
    1,
  );
  assert.equal(state.writes.length, 2);
  state.failure = Object.assign(Error('revoked'), {
    name: 'TransactionCanceledException',
    CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
  });
  await assert.rejects(
    service.saveRsvp('sruti', claims, student.personId, response),
    /access changed/,
  );
  assert.equal(state.writes.length, 3);
});

test('disabled writes, invalid inputs and inactive identities never write', async (t) => {
  const { state, service } = fixture(t);
  const claims = { sub: student.cognitoSub };
  await assert.rejects(
    service.savePractice('sruti', claims, student.personId, { ...input(), minutes: 0 }),
    status(400),
  );
  await assert.rejects(
    service.saveRsvp('sruti', claims, student.personId, {
      sessionId: 'bad!',
      intention: 'attending',
    }),
    status(400),
  );
  state.people[0].status = 'inactive';
  await assert.rejects(
    service.savePractice('sruti', claims, student.personId, input()),
    status(403),
  );
  process.env.M9_LEARNER_WRITES = 'disabled';
  await assert.rejects(
    service.savePractice('sruti', claims, student.personId, input()),
    status(503),
  );
  assert.equal(state.writes.length, 0);
});
