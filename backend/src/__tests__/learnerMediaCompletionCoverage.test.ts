import test from 'node:test';
import assert from 'node:assert/strict';
import { makeM10FinalLearnerMedia } from '../finalLearnerMedia.ts';

const student = 'STUDENT-1001';
const sub = 'student-sub';
const id = 'LEARNERMEDIA-11111111-1111-4111-8111-111111111111';
const key = `homework-private/learner/sruti/${student}/${id}.webm`;
const receipt = {
  submissionId: id,
  recordType: 'learner-media',
  institutionId: 'sruti',
  studentId: student,
  objectKey: key,
  purpose: 'practice',
  practiceId: 'PRACTICE-1',
  mime: 'audio/webm',
  size: 12,
  uploadedBy: sub,
  mediaStatus: 'pending',
  createdAt: '2026-01-01',
};
function fixture() {
  const rows: Record<string, any> = { [id]: { ...receipt } };
  const writes: any[] = [];
  let head: any = { ContentLength: 12, ContentType: 'audio/webm' };
  let failWrite = false;
  let pages: any[] | null = null;
  const io = {
    head: async () => {
      if (head instanceof Error) throw head;
      return head;
    },
    signPut: async () => 'https://example.test/put',
    signGet: async (_bucket: string, objectKey: string) => 'https://example.test/' + objectKey,
  };
  const db = {
    send: async (command: any) => {
      const input = command.input;
      if (input.TransactItems) {
        if (failWrite)
          throw Object.assign(new Error('changed'), { name: 'TransactionCanceledException' });
        writes.push(input.TransactItems);
        return {};
      }
      if (input.Key) return { Item: rows[input.Key.submissionId] };
      if (input.IndexName === 'StudentSubmissionsIndex')
        return pages ? pages.shift() : { Items: Object.values(rows) };
      throw Error('Unexpected database command');
    },
  };
  const authorise = async (_inst: any, _claims: any, id: string) => ({
    actor: { personId: 'GUARDIAN-1' },
    student: { personId: id },
    link: { linkId: 'LINK-1', familyId: 'FAMILY-1', guardianFamilyId: 'FAMILY-2' },
  });
  return {
    service: makeM10FinalLearnerMedia(db, io, authorise as any),
    rows,
    writes,
    setHead: (value: any) => {
      head = value;
    },
    fail: () => {
      failWrite = true;
    },
    setPages: (value: any[]) => {
      pages = value;
    },
  };
}
async function run(fn: () => Promise<void>) {
  const old = process.env.SADHANA_LEARNER_MEDIA_BUCKET;
  process.env.SADHANA_LEARNER_MEDIA_BUCKET = 'private-test';
  try {
    await fn();
  } finally {
    if (old === undefined) delete process.env.SADHANA_LEARNER_MEDIA_BUCKET;
    else process.env.SADHANA_LEARNER_MEDIA_BUCKET = old;
  }
}

test('completion verifies object metadata and guardian link before marking a receipt ready', () =>
  run(async () => {
    const f = fixture();
    const result = await f.service.finish('sruti', { sub }, student, { key, purpose: 'practice' });
    assert.deepEqual(result, { uploaded: true, id });
    const actions = f.writes[0]!;
    assert.equal(actions.filter((a: any) => a.ConditionCheck).length, 3);
    assert.equal(
      actions.find((a: any) => a.Update).Update.ExpressionAttributeValues[':ready'],
      'ready',
    );
    assert.equal(actions.at(-1).Put.Item.action, 'learnerMediaUploaded');
    f.rows[id].mediaStatus = 'ready';
    assert.deepEqual(
      await f.service.finish('sruti', { sub }, student, { key, purpose: 'practice' }),
      result,
    );
    assert.equal(f.writes.length, 1);
  }));

test('completion rejects wrong ownership, missing objects, metadata mismatch and conflicts', () =>
  run(async () => {
    const f = fixture();
    await assert.rejects(
      f.service.finish('sruti', { sub }, student, { key: 'other', purpose: 'practice' }),
      { status: 403 },
    );
    await assert.rejects(
      f.service.finish('sruti', { sub }, student, { key: key + '.bad', purpose: 'practice' }),
      { status: 400 },
    );
    await assert.rejects(
      f.service.finish('sruti', { sub: 'another-sub' }, student, { key, purpose: 'practice' }),
      { status: 403 },
    );
    f.setHead(Error('not found'));
    await assert.rejects(
      f.service.finish('sruti', { sub }, student, { key, purpose: 'practice' }),
      { status: 409 },
    );
    f.setHead({ ContentLength: 13, ContentType: 'audio/webm' });
    await assert.rejects(
      f.service.finish('sruti', { sub }, student, { key, purpose: 'practice' }),
      { status: 409 },
    );
    f.setHead({ ContentLength: 12, ContentType: 'audio/webm' });
    f.fail();
    await assert.rejects(
      f.service.finish('sruti', { sub }, student, { key, purpose: 'practice' }),
      { status: 409 },
    );
  }));

test('listing rechecks paginated receipts and signs only ready learner media', () =>
  run(async () => {
    const f = fixture();
    f.rows[id].mediaStatus = 'ready';
    f.setPages([
      { Items: [{ ...receipt, institutionId: 'raaga' }, receipt], LastEvaluatedKey: { next: 1 } },
      { Items: [{ ...receipt, submissionId: 'bad-id' }] },
    ]);
    const { records } = await f.service.list('sruti', { sub }, student);
    assert.equal(records.length, 1);
    assert.deepEqual(records[0], {
      id,
      purpose: 'practice',
      mime: 'audio/webm',
      practiceId: 'PRACTICE-1',
      createdAt: '2026-01-01',
      url: 'https://example.test/' + key,
    });
  }));
