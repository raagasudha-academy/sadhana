import test from 'node:test';
import assert from 'node:assert/strict';
import { S3Client, HeadObjectCommand } from '@aws-sdk/client-s3';
import { makeM10TeacherPracticeRoutes } from '../routes/teacherPracticeRoutes.ts';

const audioId = 'FEEDBACK-11111111-1111-4111-8111-111111111111';
const practice = {
  practiceId: 'PRACTICE-ONE',
  institutionId: 'sruti',
  studentId: 'STUDENT-ONE',
  classId: 'CLASS-ONE',
  version: 2,
  teacherComments: [] as any[],
};
const teacher = {
  personId: 'TEACHER-ONE',
  cognitoSub: 'teacher-sub',
  status: 'active',
  personTypes: ['teacher'],
  institutionIds: ['sruti'],
};
const cls = {
  classId: 'CLASS-ONE',
  institutionId: 'sruti',
  status: 'active',
  teacherPersonIds: [teacher.personId],
};
const receipt = {
  submissionId: audioId,
  recordType: 'teacher-feedback-audio',
  purpose: 'practice',
  institutionId: 'sruti',
  practiceId: practice.practiceId,
  uploadedBy: teacher.cognitoSub,
  objectKey: 'homework-private/teacher-feedback/sruti/practice/PRACTICE-ONE/audio.webm',
  mediaStatus: 'ready',
  mime: 'audio/webm',
  size: 12,
};

function fixture() {
  const writes: any[][] = [];
  const rows: Record<string, any> = {
    practice: structuredClone(practice),
    classes: { ...cls },
    people: { ...teacher },
    submissions: { ...receipt },
  };
  let conflict = false;
  const db = {
    send: async (command: any) => {
      const x = command.input;
      if (x.TransactItems) {
        if (conflict)
          throw Object.assign(Error('conflict'), { name: 'TransactionCanceledException' });
        writes.push(x.TransactItems);
        return {};
      }
      const table = String(x.TableName).split('dev-sadhana-').at(-1)!;
      if (x.IndexName === 'CognitoIdentityIndex') return { Items: [rows.people] };
      if (x.IndexName === 'StudentSubmissionsIndex') return { Items: [] };
      if (x.Key) return { Item: rows[table] };
      throw Error('Unexpected command');
    },
  };
  const route = makeM10TeacherPracticeRoutes(db, {
    signGet: async (_bucket, key) => 'signed:' + key,
  });
  const call = (action: string[], method: string, body?: unknown, sub = 'teacher-sub') =>
    route({
      parts: ['teacher-practice', practice.practiceId, ...action],
      method,
      inst: 'sruti',
      claims: { sub },
      event: { body: body === undefined ? undefined : JSON.stringify(body) },
    } as any);
  return {
    call,
    rows,
    writes,
    fail: () => {
      conflict = true;
    },
  };
}
async function run(fn: () => Promise<void>) {
  const old = { ...process.env };
  Object.assign(process.env, {
    SADHANA_ENTITY_STAGE: 'dev',
    SADHANA_ENTITY_TABLE_SET: 'final',
    SADHANA_ENTITY_FINAL_ACK: 'enabled',
    SADHANA_DATA_MODE: 'final',
    SADHANA_FINAL_TEACHER_PRACTICE_READS: 'enabled',
    SADHANA_FINAL_TEACHER_PRACTICE_WRITES: 'enabled',
    SADHANA_LEARNER_MEDIA_BUCKET: 'private-test',
    AWS_ACCESS_KEY_ID: 'test',
    AWS_SECRET_ACCESS_KEY: 'test',
    AWS_REGION: 'us-east-1',
  });
  try {
    await fn();
  } finally {
    process.env = old;
  }
}

test('assigned teacher posts versioned feedback with a verified audio receipt', () =>
  run(async () => {
    const f = fixture();
    const r = await f.call(['comments'], 'POST', { comment: ' Good work ', audioId });
    assert.equal(r?.statusCode, 201);
    assert.equal(JSON.parse(r!.body).record.comment, 'Good work');
    const actions = f.writes[0]!;
    assert.ok(actions.some((a) => a.ConditionCheck?.Key?.submissionId === audioId));
    assert.equal(actions.find((a) => a.Update).Update.ExpressionAttributeValues[':next'], 3);
    assert.equal(actions.at(-1).Put.Item.action, 'teacherPracticeComment');
    await assert.rejects(f.call(['comments'], 'POST', { comment: 'No' }, 'stranger'), {
      status: 403,
    });
    f.fail();
    await assert.rejects(f.call(['comments'], 'POST', { comment: 'Retry' }), { status: 409 });
  }));

test('feedback audio is signed, verified and exposed only for the matching practice', (t) =>
  run(async () => {
    const f = fixture();
    const started = await f.call(['feedback-audio', 'start'], 'POST', {
      mime: 'audio/webm',
      size: 12,
    });
    const upload = JSON.parse(started!.body);
    assert.equal(started?.statusCode, 200);
    assert.match(upload.uploadUrl, /^https:/);
    assert.equal(upload.headers['x-amz-meta-practice'], practice.practiceId);
    const pending = { ...receipt, mediaStatus: 'pending' };
    f.rows.submissions = pending;
    const mock = t.mock.method(S3Client.prototype, 'send', async (command: any) => {
      assert.ok(command instanceof HeadObjectCommand);
      return {
        ContentLength: 12,
        ContentType: 'audio/webm',
        Metadata: { institution: 'sruti', practice: practice.practiceId, receipt: audioId },
      };
    });
    const finished = await f.call(['feedback-audio', 'finish'], 'POST', { key: audioId });
    assert.equal(JSON.parse(finished!.body).ready, true);
    assert.equal(mock.mock.callCount(), 1);
    f.rows.submissions = receipt;
    f.rows.practice.teacherComments = [
      { id: 'comment-1', comment: 'Well done', audioId, createdAt: '2026-01-01' },
    ];
    const read = await f.call(['comments'], 'GET');
    assert.equal(
      decodeURIComponent(new URL(JSON.parse(read!.body).records[0].audioUrl).pathname.slice(1)),
      receipt.objectKey,
    );
    await assert.rejects(f.call(['comments'], 'POST', { comment: 'Again' }), { status: 409 });
  }));

test('rejects invalid audio and unverified receipts before writing', () =>
  run(async () => {
    const f = fixture();
    await assert.rejects(
      f.call(['feedback-audio', 'start'], 'POST', { mime: 'video/mp4', size: 2 }),
      { status: 400 },
    );
    await assert.rejects(f.call(['feedback-audio', 'finish'], 'POST', { key: 'bad' }), {
      status: 400,
    });
    f.rows.submissions.uploadedBy = 'other';
    await assert.rejects(f.call(['comments'], 'POST', { comment: 'Hello', audioId }), {
      status: 403,
    });
    assert.equal(f.writes.length, 0);
  }));
