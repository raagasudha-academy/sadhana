import test from 'node:test';
import assert from 'node:assert/strict';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import {
  learnerExtras,
  saveLearnerProfile,
  beginLearnerMedia,
  completeLearnerMedia,
  listLearnerMedia,
} from '../learnerExtras.ts';

const id = 'STUDENT-22222222-2222-4222-8222-222222222222';
const claims = { sub: '11111111-1111-4111-8111-111111111111' };
function setup(t: any) {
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
      PK: 'ACCESS#sruti#11111111-1111-4111-8111-111111111111',
      SK: 'STUDENT#' + id,
      institution: 'sruti',
      studentId: id,
      status: 'approved',
    },
    { PK: 'OPS#GLOBAL#STUDENT', SK: 'ITEM#' + id, id, name: 'Learner One', rollNumber: 'SR-001' },
    { PK: 'OPS#sruti#ENROLMENT', SK: 'ITEM#e1', studentId: id, classId: 'c1' },
    { PK: 'OPS#sruti#ENROLMENT', SK: 'ITEM#e2', studentId: 'other', classId: 'c2' },
    {
      PK: 'SCHEDULE#sruti',
      SK: 'RECORD#c1',
      id: 'c1',
      name: 'Chanting',
      teacher: 'Anita',
      location: 'Online',
    },
  ];
  const writes: any[] = [];
  let head: any = {},
    conflict = false;
  t.mock.method(S3Client.prototype, 'send', async () => head);
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (cmd: any) => {
    const i = cmd.input;
    const find = (key: any) => rows.find((r) => r.PK === key.PK && r.SK === key.SK);
    switch (cmd.constructor.name) {
      case 'GetCommand':
        return { Item: find(i.Key) };
      case 'QueryCommand':
        return {
          Items: rows.filter(
            (r) =>
              r.PK === (i.ExpressionAttributeValues[':p'] || i.ExpressionAttributeValues[':pk']) &&
              (!i.ExpressionAttributeValues[':s'] ||
                r.SK.startsWith(i.ExpressionAttributeValues[':s'])),
          ),
        };
      case 'PutCommand':
        writes.push(i.Item);
        rows.push(i.Item);
        return {};
      case 'TransactWriteCommand':
        if (conflict)
          throw Object.assign(Error('stale'), { name: 'ConditionalCheckFailedException' });
        for (const a of i.TransactItems)
          if (a.Put) {
            writes.push(a.Put.Item);
            const r = find(a.Put.Item);
            if (r) Object.assign(r, a.Put.Item);
            else rows.push(a.Put.Item);
          }
        return {};
      default:
        throw Error('Unexpected ' + cmd.constructor.name);
    }
  });
  return {
    rows,
    writes,
    setHead: (v: any) => {
      head = v;
    },
    conflict: () => {
      conflict = true;
    },
  };
}

test('learner profile and enrolled class details are scoped and versioned', async (t) => {
  const f = setup(t);
  const initial = await learnerExtras('sruti', claims, id);
  assert.equal(initial.student.rollNumber, 'SR-001');
  assert.deepEqual(initial.teachers, ['Anita']);
  assert.equal(initial.classes.length, 1);
  const body = {
    preferredName: '  Learner  ',
    phone: '+447700900123',
    about: ' Music ',
    expectedVersion: 0,
  };
  assert.deepEqual(await saveLearnerProfile('sruti', claims, id, body), {
    updated: true,
    version: 1,
  });
  assert.equal((await learnerExtras('sruti', claims, id)).profile.preferredName, 'Learner');
  assert.ok(f.writes.some((x) => x.action === 'learnerProfilePreferencesUpdate'));
  await assert.rejects(saveLearnerProfile('sruti', claims, id, body), { status: 409 });
  await assert.rejects(
    saveLearnerProfile('sruti', claims, id, { ...body, preferredName: '<script>' }),
    { status: 400 },
  );
  await assert.rejects(learnerExtras('raaga', claims, id), { status: 403 });
  f.conflict();
  await assert.rejects(saveLearnerProfile('sruti', claims, id, { ...body, expectedVersion: 1 }), {
    status: 409,
  });
  f.rows[1].archived = true;
  await assert.rejects(learnerExtras('sruti', claims, id), { status: 404 });
});

test('private learner media checks metadata and ownership before issuing read links', async (t) => {
  const f = setup(t);
  await assert.rejects(
    beginLearnerMedia('sruti', claims, id, { mime: 'text/html', size: 10, purpose: 'profile' }),
    { status: 400 },
  );
  await assert.rejects(
    beginLearnerMedia('sruti', claims, id, { mime: 'audio/mpeg', size: 10, purpose: 'profile' }),
    { status: 400 },
  );
  const upload = await beginLearnerMedia('sruti', claims, id, {
    mime: 'image/png',
    size: 1024,
    purpose: 'profile',
  });
  assert.match(upload.uploadUrl, /private-test/);
  f.setHead({
    ContentType: 'image/png',
    ContentLength: 1024,
    Metadata: { student: 'other', purpose: 'profile' },
  });
  await assert.rejects(
    completeLearnerMedia('sruti', claims, id, { key: upload.key, purpose: 'profile' }),
    { status: 409 },
  );
  f.setHead({
    ContentType: 'image/png',
    ContentLength: 1024,
    Metadata: { student: id, purpose: 'profile' },
  });
  assert.equal(
    (await completeLearnerMedia('sruti', claims, id, { key: upload.key, purpose: 'profile' }))
      .uploaded,
    true,
  );
  const media = await listLearnerMedia('sruti', claims, id);
  assert.equal(media.records.length, 1);
  assert.match(media.records[0].url, /private-test/);
  await assert.rejects(
    completeLearnerMedia('sruti', claims, id, { key: 'other', purpose: 'profile' }),
    { status: 400 },
  );
});
