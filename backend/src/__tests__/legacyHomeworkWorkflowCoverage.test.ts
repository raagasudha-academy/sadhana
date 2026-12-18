import test from 'node:test';
import assert from 'node:assert/strict';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import * as homework from '../homework.ts';

const studentId = 'STUDENT-22222222-2222-4222-8222-222222222222';
const classId = 'CLASS-ONE1';
const homeworkId = 'HOMEWORK-44444444-4444-4444-8444-444444444444';
const student = { sub: 'student-sub' };
const admin = { sub: 'admin-sub', 'cognito:groups': ['sruti-admin'] };
function fixture(t: any) {
  const keys = [
    'SADHANA_TABLE_NAME',
    'SADHANA_DATA_MODE',
    'SADHANA_LEARNER_MEDIA_BUCKET',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_SESSION_TOKEN',
    'AWS_REGION',
  ];
  const old = keys.map((k) => process.env[k]);
  Object.assign(process.env, {
    SADHANA_TABLE_NAME: 'offline',
    SADHANA_DATA_MODE: 'single',
    SADHANA_LEARNER_MEDIA_BUCKET: 'private-test',
    AWS_ACCESS_KEY_ID: 'test',
    AWS_SECRET_ACCESS_KEY: 'test',
    AWS_REGION: 'us-east-1',
  });
  delete process.env.AWS_SESSION_TOKEN;
  t.after(() =>
    keys.forEach((k, i) =>
      old[i] === undefined ? delete process.env[k] : (process.env[k] = old[i]),
    ),
  );
  const rows: any[] = [
    {
      PK: 'ACCESS#sruti#student-sub',
      SK: 'STUDENT#' + studentId,
      institution: 'sruti',
      studentId,
      status: 'approved',
    },
    { PK: 'OPS#GLOBAL#STUDENT', SK: 'ITEM#' + studentId, id: studentId },
    {
      PK: 'SCHEDULE#sruti',
      SK: 'RECORD#' + classId,
      id: classId,
      institution: 'sruti',
      recordType: 'class',
    },
    { PK: 'OPS#sruti#ENROLMENT', SK: 'ITEM#one', studentId, classId, startDate: '2000-01-01' },
    {
      PK: 'OPS#sruti#HOMEWORK',
      SK: 'ITEM#' + homeworkId,
      id: homeworkId,
      institution: 'sruti',
      classId,
      title: 'Verse',
      instructions: 'Practise',
      dueDate: '2099-01-05',
      createdAt: new Date().toISOString(),
      version: 1,
    },
  ];
  const writes: any[] = [];
  const put = (item: any) => {
    const at = rows.findIndex((r) => r.PK === item.PK && r.SK === item.SK);
    if (at < 0) rows.push(item);
    else rows[at] = item;
  };
  let head: any = {};
  let conflict = false;
  t.mock.method(S3Client.prototype, 'send', async () => head);
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (c: any) => {
    const i = c.input;
    switch (c.constructor.name) {
      case 'GetCommand':
        return { Item: rows.find((r) => r.PK === i.Key.PK && r.SK === i.Key.SK) };
      case 'QueryCommand':
        return { Items: rows.filter((r) => r.PK === i.ExpressionAttributeValues[':pk']) };
      case 'PutCommand':
        writes.push(i.Item);
        put(i.Item);
        return {};
      case 'UpdateCommand': {
        if (conflict)
          throw Object.assign(Error('stale'), { name: 'ConditionalCheckFailedException' });
        const r = rows.find((r) => r.PK === i.Key.PK && r.SK === i.Key.SK);
        r.materialIds = i.ExpressionAttributeValues[':ids'];
        r.version++;
        writes.push({ action: 'materialsUpdated' });
        return {};
      }
      case 'TransactWriteCommand':
        if (conflict) throw Object.assign(Error('stale'), { name: 'TransactionCanceledException' });
        for (const a of i.TransactItems) {
          if (a.Put) {
            writes.push(a.Put.Item);
            put(a.Put.Item);
          }
          if (a.Update) {
            const row = rows.find((r) => r.PK === a.Update.Key.PK && r.SK === a.Update.Key.SK);
            const v = a.Update.ExpressionAttributeValues;
            Object.assign(row, {
              title: v[':title'],
              instructions: v[':instructions'],
              dueDate: v[':dueDate'],
              version: row.version + 1,
            });
          }
        }
        return {};
      default:
        throw Error(c.constructor.name);
    }
  });
  return {
    rows,
    writes,
    put,
    setHead: (h: any) => {
      head = h;
    },
    conflict: () => {
      conflict = true;
    },
  };
}

test('legacy homework revision, submission, feedback and dashboard summary', async (t) => {
  const f = fixture(t);
  const revision = {
    title: 'Verse two',
    instructions: 'Read twice',
    dueDate: '2099-01-06',
    expectedVersion: 1,
  };
  const edited = await homework.republishHomework('sruti', admin, classId, homeworkId, revision);
  assert.equal(edited.record.version, 2);
  assert.ok(f.writes.some((r) => r.action === 'homeworkRepublished'));
  await homework.saveHomeworkSubmission('sruti', student, studentId, homeworkId, {
    text: 'My verse',
    status: 'submitted',
    expectedVersion: 0,
    attachmentIds: [],
  });
  const submitted = await homework.teacherHomeworkSubmissions('sruti', admin, classId, homeworkId);
  assert.equal(submitted.records[0].text, 'My verse');
  const date = new Date().toISOString().slice(0, 7);
  const summary = await homework.teacherHomeworkDashboardSummary('sruti', admin, classId, date);
  assert.deepEqual(summary.records[0].submittedStudentIds, [studentId]);
  await homework.teacherHomeworkFeedback('sruti', admin, classId, homeworkId, studentId, {
    feedback: 'Well done',
    expectedVersion: 1,
  });
  assert.equal(
    (await homework.getHomeworkSubmission('sruti', student, studentId, homeworkId)).record.feedback,
    'Well done',
  );
  await assert.rejects(
    homework.teacherHomeworkFeedback('sruti', admin, classId, homeworkId, studentId, {
      feedback: 'Again',
      expectedVersion: 1,
    }),
    { status: 409 },
  );
  f.conflict();
  await assert.rejects(homework.republishHomework('sruti', admin, classId, homeworkId, revision), {
    status: 409,
  });
});

test('private homework evidence and teacher materials verify ownership before issuing links', async (t) => {
  const f = fixture(t);
  const evidence = await homework.beginHomeworkEvidence('sruti', student, studentId, homeworkId, {
    mime: 'audio/mpeg',
    size: 10,
  });
  assert.ok(evidence.uploadUrl.includes('private-test'));
  assert.equal(evidence.headers['x-amz-meta-student'], studentId);
  f.setHead({
    ContentType: 'audio/mpeg',
    ContentLength: 10,
    Metadata: { institution: 'sruti', student: studentId, homework: homeworkId },
  });
  const finished = await homework.finishHomeworkEvidence('sruti', student, studentId, homeworkId, {
    key: evidence.key,
  });
  await homework.saveHomeworkSubmission('sruti', student, studentId, homeworkId, {
    text: '',
    status: 'submitted',
    expectedVersion: 0,
    attachmentIds: [finished.attachmentId],
  });
  assert.equal(
    (await homework.homeworkEvidenceLinks('sruti', student, studentId, homeworkId)).records[0].id,
    finished.attachmentId,
  );
  assert.equal(
    (await homework.teacherHomeworkEvidenceLinks('sruti', admin, classId, homeworkId, studentId))
      .records[0].id,
    finished.attachmentId,
  );
  const material = await homework.beginTeacherHomeworkMaterial(
    'sruti',
    admin,
    classId,
    homeworkId,
    { mime: 'application/pdf', size: 10, fileName: 'notes.pdf' },
  );
  f.setHead({
    ContentType: 'application/pdf',
    ContentLength: 10,
    Metadata: { institution: 'sruti', class: classId, homework: homeworkId },
  });
  const saved = await homework.finishTeacherHomeworkMaterial('sruti', admin, classId, homeworkId, {
    key: material.key,
    fileName: '../notes.pdf',
  });
  assert.equal(saved.record.fileName, 'notes.pdf');
  await homework.setTeacherHomeworkMaterials('sruti', admin, classId, homeworkId, {
    ids: [saved.record.id],
    expectedVersion: 1,
  });
  assert.equal(
    (await homework.teacherHomeworkMaterialLinks('sruti', admin, classId, homeworkId)).records[0]
      .id,
    saved.record.id,
  );
  assert.equal(
    (await homework.learnerHomeworkMaterialLinks('sruti', student, studentId, homeworkId))
      .records[0].id,
    saved.record.id,
  );
  f.conflict();
  await assert.rejects(
    homework.setTeacherHomeworkMaterials('sruti', admin, classId, homeworkId, {
      ids: [],
      expectedVersion: 1,
    }),
    { status: 409 },
  );
});

test('homework uploads and material selections fail closed on mismatched metadata', async (t) => {
  const f = fixture(t);
  await assert.rejects(
    homework.beginHomeworkEvidence('sruti', student, studentId, homeworkId, {
      mime: 'text/html',
      size: 10,
    }),
    { status: 400 },
  );
  await assert.rejects(
    homework.finishHomeworkEvidence('sruti', student, studentId, homeworkId, { key: 'other' }),
    { status: 400 },
  );
  const evidence = await homework.beginHomeworkEvidence('sruti', student, studentId, homeworkId, {
    mime: 'image/png',
    size: 10,
  });
  f.setHead({ ContentType: 'image/png', ContentLength: 10, Metadata: { institution: 'raaga' } });
  await assert.rejects(
    homework.finishHomeworkEvidence('sruti', student, studentId, homeworkId, { key: evidence.key }),
    { status: 409 },
  );
  await assert.rejects(
    homework.setTeacherHomeworkMaterials('sruti', admin, classId, homeworkId, {
      ids: ['MATERIAL#44444444-4444-4444-8444-444444444444'],
      expectedVersion: 1,
    }),
    { status: 403 },
  );
  assert.equal(f.writes.length, 0);
});
