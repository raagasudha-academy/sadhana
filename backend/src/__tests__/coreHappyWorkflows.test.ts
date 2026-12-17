import test from 'node:test';
import { operations } from '../academyOperations.ts';
import assert from 'node:assert/strict';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import {
  publishHomework,
  saveHomeworkSubmission,
  teacherHomeworkFeedback,
  getHomeworkSubmission,
} from '../homework.ts';
import { requestStudentAccess, decideStudentAccess } from '../familyAccess.ts';

const subject = '11111111-1111-4111-8111-111111111111';
const admin = { sub: '99999999-9999-4999-8999-999999999999', 'cognito:groups': ['sruti-admin'] };
const student = 'STUDENT-22222222-2222-4222-8222-222222222222';
const classId = 'CLASS-ONE1';

function fixture(t: any) {
  const env = { ...process.env };
  process.env.SADHANA_TABLE_NAME = 'offline-test';
  delete process.env.SADHANA_DATA_MODE;
  delete process.env.SADHANA_ENTITY_TABLE_SET;
  t.after(() => {
    for (const key of ['SADHANA_TABLE_NAME', 'SADHANA_DATA_MODE', 'SADHANA_ENTITY_TABLE_SET']) {
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
  });
  const rows: any[] = [
    {
      PK: 'OPS#GLOBAL#STUDENT',
      SK: 'ITEM#' + student,
      id: student,
      name: 'Student One',
      version: 1,
      institution: 'sruti',
    },
    {
      PK: 'SCHEDULE#sruti',
      SK: 'RECORD#' + classId,
      id: classId,
      recordType: 'class',
      institution: 'sruti',
    },
    {
      PK: 'SCHEDULE#sruti',
      SK: 'RECORD#SESSION-ONE',
      id: 'SESSION-ONE',
      recordType: 'class-session',
      classId,
      date: '2027-01-05',
    },
    {
      PK: 'OPS#sruti#ENROLMENT',
      SK: 'ITEM#e1',
      studentId: student,
      classId,
      startDate: '2000-01-01',
    },
  ];
  const writes: any[] = [];
  const counters = new Map<string, number>();
  const put = (item: any) => {
    const index = rows.findIndex((r) => r.PK === item.PK && r.SK === item.SK);
    if (index < 0) rows.push(item);
    else rows[index] = item;
  };
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    const i = command.input;
    switch (command.constructor.name) {
      case 'GetCommand':
        return { Item: rows.find((r) => r.PK === i.Key.PK && r.SK === i.Key.SK) };
      case 'QueryCommand':
        return { Items: rows.filter((r) => r.PK === i.ExpressionAttributeValues[':pk']) };
      case 'UpdateCommand': {
        const k = i.Key.PK + '#' + i.Key.SK;
        const value = (counters.get(k) || 0) + 1;
        counters.set(k, value);
        return { Attributes: { value } };
      }
      case 'PutCommand':
        writes.push(i.Item);
        put(i.Item);
        return {};
      case 'TransactWriteCommand':
        for (const entry of i.TransactItems) {
          if (entry.Put) {
            writes.push(entry.Put.Item);
            put(entry.Put.Item);
          }
          if (entry.Update) {
            const u = entry.Update;
            const row = rows.find((r) => r.PK === u.Key.PK && r.SK === u.Key.SK);
            if (row) {
              const v = u.ExpressionAttributeValues;
              Object.assign(row, { status: v[':status'], version: v[':next'] });
            }
          }
        }
        return {};
      default:
        throw Error('Unexpected command ' + command.constructor.name);
    }
  });
  return { rows, writes, put };
}

test('administrator publishes homework and learner submits for teacher feedback', async (t) => {
  const { writes, put } = fixture(t);
  put({
    PK: 'ACCESS#sruti#' + subject,
    SK: 'STUDENT#' + student,
    status: 'approved',
    institution: 'sruti',
    studentId: student,
  });
  const published = await publishHomework('sruti', admin, {
    classId,
    title: 'Verse one',
    instructions: 'Read aloud',
    dueDate: '2099-01-10',
  });
  assert.equal(published.record.title, 'Verse one');
  const id = published.record.id;
  const submitted = await saveHomeworkSubmission('sruti', { sub: subject }, student, id, {
    text: ' Completed ',
    status: 'submitted',
    expectedVersion: 0,
    attachmentIds: [],
  });
  assert.equal(submitted.record.text, 'Completed');
  assert.equal(submitted.record.version, 1);
  await assert.rejects(
    saveHomeworkSubmission('sruti', { sub: subject }, student, id, {
      text: 'Stale edit',
      status: 'submitted',
      expectedVersion: 0,
      attachmentIds: [],
    }),
    /Submission changed/,
  );
  await teacherHomeworkFeedback('sruti', admin, classId, id, student, {
    feedback: ' Well done ',
    expectedVersion: 1,
  });
  const readback = await getHomeworkSubmission('sruti', { sub: subject }, student, id);
  assert.equal(readback.record.feedback, 'Well done');
  assert.equal(readback.editable, false);
  assert.ok(writes.some((r) => r.action === 'homeworkPublished'));
  assert.ok(writes.some((r) => r.action === 'homeworkSubmissionSaved'));
  assert.ok(writes.some((r) => r.action === 'homeworkFeedbackSaved'));
});

test('guardian requests access and an academy admin approves the verified relationship', async (t) => {
  const { writes } = fixture(t);
  assert.deepEqual(
    await requestStudentAccess('sruti', { sub: subject }, { studentId: student, kind: 'guardian' }),
    { submitted: true, status: 'pending' },
  );
  await assert.rejects(
    decideStudentAccess('sruti', admin, {
      subject,
      studentId: student,
      decision: 'approved',
      expectedVersion: 1,
      relationshipVerified: false,
    }),
    /independent relationship/,
  );
  assert.deepEqual(
    await decideStudentAccess('sruti', admin, {
      subject,
      studentId: student,
      decision: 'approved',
      expectedVersion: 1,
      relationshipVerified: true,
    }),
    { updated: true, status: 'approved' },
  );
  assert.ok(writes.some((r) => r.action === 'studentAccessDecision' && r.relationshipVerified));
});

test('administrator records attendance and class notes and reads the saved records', async (t) => {
  const { writes } = fixture(t);
  const attendance = await operations('sruti', 'attendance', 'POST', admin, {
    studentId: student,
    sessionId: 'SESSION-ONE',
    status: 'present',
    note: '',
  });
  assert.equal(attendance.record.status, 'present');
  const note = await operations('sruti', 'class-note', 'POST', admin, {
    classId,
    date: '2027-01-05',
    note: ' Read verse one ',
  });
  assert.equal(note.record.note, 'Read verse one');
  const list = await operations('sruti', 'attendance', 'GET', admin);
  assert.equal(list.records[0].sessionId, 'SESSION-ONE');
  assert.ok(writes.some((r) => r.type === 'CREATE' && r.resource === 'ops-attendance'));
  await assert.rejects(
    operations('sruti', 'attendance', 'POST', admin, {
      studentId: student,
      sessionId: 'SESSION-ONE',
      status: 'present',
    }),
    /already exists/,
  );
});

test('administrator registers a family and enrols a learner with a guarded write', async (t) => {
  const { writes } = fixture(t);
  const registered = await operations('sruti', 'family', 'POST', admin, {
    parentName: 'Parent One',
    email: 'parent@example.org',
    phone: '+447700900123',
    members: [{ name: 'Child One' }, { name: 'Child Two' }],
  });
  const family = registered.record;
  const children = (registered as any).students;
  assert.equal(family.familyNumber, '001');
  assert.equal(children.length, 2);
  assert.equal(children[0].familyId, family.id);
  assert.equal(children[1].rollNumber, '001-002');
  const enrollment = await operations('sruti', 'enrolment', 'POST', admin, {
    studentId: children[0].id,
    classId,
    startDate: '2027-01-01',
  });
  assert.equal(enrollment.record.studentId, children[0].id);
  assert.equal(enrollment.record.classId, classId);
  assert.ok(writes.some((r) => r.type === 'REGISTER_FAMILY_MEMBERS'));
  const updated = await operations(
    'sruti',
    'enrolment',
    'PATCH',
    admin,
    {
      endDate: '2027-12-31',
      expectedVersion: 1,
    },
    enrollment.record.id,
  );
  assert.equal(updated.record.version, 2);
  assert.equal(updated.record.endDate, '2027-12-31');
});

test('a linked teacher can publish for an assigned class only', async (t) => {
  const { put, writes } = fixture(t);
  const teacherSub = '77777777-7777-4777-8777-777777777777';
  const teacherId = 'TEACHER-33333333-3333-4333-8333-333333333333';
  put({ PK: 'TEACHER_SUB#' + teacherSub, SK: 'LINK', teacherId });
  put({
    PK: 'TEACHER_REGISTRY',
    SK: 'TEACHER#' + teacherId,
    id: teacherId,
    active: true,
    cognitoSub: teacherSub,
    institutions: ['sruti'],
  });
  put({
    PK: 'SCHEDULE#sruti',
    SK: 'RECORD#' + classId,
    id: classId,
    recordType: 'class',
    institution: 'sruti',
    teacherId,
  });
  const claims = { sub: teacherSub, 'cognito:groups': ['sruti-viewer'] };
  const input = { classId, title: 'Practice', instructions: 'Read verse', dueDate: '2099-01-10' };
  const result = await publishHomework('sruti', claims, input);
  assert.equal(result.record.title, 'Practice');
  assert.ok(writes.some((r) => r.action === 'homeworkPublished'));
  await assert.rejects(publishHomework('sruti', { ...claims, sub: subject }, input));
  await assert.rejects(publishHomework('raaga', claims, input));
});
