import test from 'node:test';
import assert from 'node:assert/strict';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import {
  learnerDashboard,
  learnerClassNotes,
  saveLearnerPractice,
  saveLearnerRsvp,
} from '../studentLearning.ts';
import { learnerHomework, completeHomework } from '../homework.ts';
import { ukPracticeToday } from '../practiceWindow.ts';

const subject = '11111111-1111-4111-8111-111111111111';
const student = 'STUDENT-22222222-2222-4222-8222-222222222222';
const other = 'STUDENT-33333333-3333-4333-8333-333333333333';
const homework = 'HOMEWORK-44444444-4444-4444-8444-444444444444';
const claims = { sub: subject };

function fixture(t: any) {
  const old = process.env.SADHANA_TABLE_NAME;
  process.env.SADHANA_TABLE_NAME = 'local-test';
  t.after(() => {
    if (old === undefined) delete process.env.SADHANA_TABLE_NAME;
    else process.env.SADHANA_TABLE_NAME = old;
  });
  const today = ukPracticeToday();
  const data: any[] = [
    {
      PK: 'ACCESS#sruti#' + subject,
      SK: 'STUDENT#' + student,
      subject,
      studentId: student,
      institution: 'sruti',
      status: 'approved',
    },
    {
      PK: 'OPS#GLOBAL#STUDENT',
      SK: 'ITEM#' + student,
      id: student,
      name: 'Learner One',
      rollNumber: 'SR-001',
    },
    {
      PK: 'OPS#sruti#ENROLMENT',
      SK: 'ITEM#1',
      studentId: student,
      classId: 'CLASS-ONE1',
      startDate: '2000-01-01',
    },
    {
      PK: 'OPS#sruti#ENROLMENT',
      SK: 'ITEM#2',
      studentId: other,
      classId: 'CLASS-OTHER',
      startDate: '2000-01-01',
    },
    {
      PK: 'SCHEDULE#sruti',
      SK: 'RECORD#CLASS-ONE1',
      id: 'CLASS-ONE1',
      name: 'Chanting',
      recordType: 'class',
    },
    {
      PK: 'SCHEDULE#sruti',
      SK: 'RECORD#SESSION-ONE',
      id: 'SESSION-ONE',
      classId: 'CLASS-ONE1',
      recordType: 'class-session',
      date: '2099-01-01',
      startTime: '10:00',
    },
    {
      PK: 'SCHEDULE#sruti',
      SK: 'RECORD#SESSION-OTHER',
      id: 'SESSION-OTHER',
      classId: 'CLASS-OTHER',
      recordType: 'class-session',
      date: '2099-01-01',
    },
    {
      PK: 'OPS#sruti#ATTENDANCE',
      SK: 'ITEM#1',
      studentId: student,
      sessionId: 'SESSION-ONE',
      status: 'present',
    },
    {
      PK: 'OPS#sruti#CLASS-NOTE',
      SK: 'ITEM#1',
      classId: 'CLASS-ONE1',
      id: 'note1',
      date: today,
      note: 'Practice vowels',
    },
    {
      PK: 'OPS#sruti#CLASS-NOTE',
      SK: 'ITEM#2',
      classId: 'CLASS-OTHER',
      id: 'note2',
      date: today,
      note: 'Private',
    },
    {
      PK: 'OPS#sruti#HOMEWORK',
      SK: 'ITEM#' + homework,
      id: homework,
      institution: 'sruti',
      classId: 'CLASS-ONE1',
      title: 'Chant',
      instructions: 'Read',
      dueDate: '2099-01-01',
    },
    {
      PK: 'OPS#sruti#HOMEWORK',
      SK: 'ITEM#other',
      id: 'other',
      institution: 'sruti',
      classId: 'CLASS-OTHER',
      title: 'Private',
      dueDate: '2099-01-01',
    },
  ];
  const writes: any[] = [];
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    const i = command.input;
    if (command.constructor.name === 'GetCommand')
      return { Item: data.find((r) => r.PK === i.Key.PK && r.SK === i.Key.SK) };
    if (command.constructor.name === 'QueryCommand')
      return { Items: data.filter((r) => r.PK === i.ExpressionAttributeValues[':pk']) };
    if (command.constructor.name === 'TransactWriteCommand') {
      const puts = i.TransactItems.map((x: any) => x.Put?.Item).filter(Boolean);
      writes.push(...puts);
      for (const item of puts) {
        const index = data.findIndex((r) => r.PK === item.PK && r.SK === item.SK);
        if (index >= 0) data[index] = item;
        else data.push(item);
      }
      return {};
    }
    throw Error('Unexpected command: ' + command.constructor.name);
  });
  return { data, writes, today };
}

test('dashboard and notes expose only approved enrolled classes', async (t) => {
  fixture(t);
  const dashboard = await learnerDashboard('sruti', claims, student);
  assert.equal(dashboard.student.name, 'Learner One');
  assert.deepEqual(
    dashboard.classes.map((c) => c.classId),
    ['CLASS-ONE1'],
  );
  assert.deepEqual(
    dashboard.nextSessions.map((s) => s.sessionId),
    ['SESSION-ONE'],
  );
  assert.equal(dashboard.attendance.percent, 100);
  const notes = await learnerClassNotes('sruti', claims, student);
  assert.deepEqual(
    notes.records.map((n) => n.note),
    ['Practice vowels'],
  );
  await assert.rejects(learnerDashboard('raaga', claims, student), /Approval required/);
  await assert.rejects(learnerDashboard('sruti', { sub: 'wrong' }, student), /access denied/);
});

test('practice create, edit and stale/duplicate guards', async (t) => {
  const { today, writes } = fixture(t);
  const body = {
    classId: 'CLASS-ONE1',
    date: today,
    minutes: 20,
    topic: '  Chant  ',
    comments: ' Notes ',
  };
  const created = await saveLearnerPractice('sruti', claims, student, body);
  assert.equal(created.record.topic, 'Chant');
  assert.equal(writes[1].action, 'studentPracticeCreate');
  await assert.rejects(saveLearnerPractice('sruti', claims, student, body), /already recorded/);
  await assert.rejects(
    saveLearnerPractice(
      'sruti',
      claims,
      student,
      { ...body, expectedVersion: 0 },
      created.record.id,
    ),
    /refresh/,
  );
  const edited = await saveLearnerPractice(
    'sruti',
    claims,
    student,
    { ...body, minutes: 25, expectedVersion: 1 },
    created.record.id,
  );
  assert.equal(edited.record.version, 2);
  assert.equal(writes.at(-1).action, 'studentPracticeEdit');
  await assert.rejects(
    saveLearnerPractice('sruti', claims, student, { ...body, classId: 'CLASS-OTHER' }),
    /not enrolled/,
  );
  await assert.rejects(
    saveLearnerPractice('sruti', claims, student, { ...body, minutes: 0 }),
    /Enter date/,
  );
});

test('RSVP requires an enrolled future session and records an audit', async (t) => {
  const { writes } = fixture(t);
  const result = await saveLearnerRsvp('sruti', claims, student, {
    sessionId: 'SESSION-ONE',
    intention: 'attending',
  });
  assert.equal(result.record.version, 1);
  assert.equal(writes.at(-1).action, 'learnerRSVP');
  const changed = await saveLearnerRsvp('sruti', claims, student, {
    sessionId: 'SESSION-ONE',
    intention: 'not_attending',
  });
  assert.equal(changed.record.version, 2);
  await assert.rejects(
    saveLearnerRsvp('sruti', claims, student, {
      sessionId: 'SESSION-OTHER',
      intention: 'attending',
    }),
    /not enrolled/,
  );
  await assert.rejects(
    saveLearnerRsvp('sruti', claims, student, { sessionId: 'MISSING', intention: 'attending' }),
    /upcoming/,
  );
});

test('homework is scoped to enrollment and completion records the actor', async (t) => {
  const { writes } = fixture(t);
  const list = await learnerHomework('sruti', claims, student);
  assert.deepEqual(
    list.records.map((h) => h.id),
    [homework],
  );
  const result = await completeHomework('sruti', claims, student, {
    homeworkId: homework,
    completed: true,
  });
  assert.equal(result.completed, true);
  assert.equal(writes.at(-1).action, 'homeworkCompleted');
  assert.equal((await learnerHomework('sruti', claims, student)).records[0].completed, true);
  await assert.rejects(
    completeHomework('sruti', claims, student, { homeworkId: homework, completed: false }),
    /Select homework/,
  );
  await assert.rejects(learnerHomework('raaga', claims, student), /not approved/);
});
