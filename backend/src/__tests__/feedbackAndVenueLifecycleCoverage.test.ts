import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GetCommand,
  ScanCommand,
  TransactWriteCommand,
  DynamoDBDocumentClient,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';
import { makeM10FinalOperationsFeedback } from '../finalOperationsFeedback.ts';
import {
  makeFinalVenueWriter,
  makeFinalVenueRemover,
  finalVenueRoute,
} from '../finalVenueRoutes.ts';

const admin = { sub: 'admin', 'cognito:groups': ['sruti-admin'] };
const viewer = { sub: 'viewer', 'cognito:groups': ['sruti-viewer'] };
const status = (n: number) => (e: any) => e.status === n;
function configure(t: any) {
  const old = { ...process.env };
  Object.assign(process.env, {
    SADHANA_ENTITY_STAGE: 'test',
    SADHANA_ENTITY_TABLE_SET: 'final',
    SADHANA_ENTITY_FINAL_ACK: 'enabled',
    SADHANA_DATA_MODE: 'final',
    SADHANA_TABLE_NAME: 'offline',
  });
  t.after(() => {
    process.env = old;
  });
}
test('operational feedback saves, edits and scopes canonical records with audit writes', async (t) => {
  configure(t);
  const rows: any[] = [],
    writes: any[] = [];
  let conflict = false;
  const db = {
    async send(cmd: any) {
      if (cmd instanceof ScanCommand) return { Items: rows };
      if (cmd instanceof GetCommand)
        return { Item: rows.find((r) => r.practiceId === cmd.input.Key.practiceId) };
      if (cmd instanceof TransactWriteCommand) {
        if (conflict)
          throw Object.assign(Error('conflict'), { name: 'TransactionCanceledException' });
        writes.push(cmd.input.TransactItems);
        const item = cmd.input.TransactItems[0].Put.Item;
        const i = rows.findIndex((r) => r.practiceId === item.practiceId);
        if (i < 0) rows.push(item);
        else rows[i] = item;
        return {};
      }
      throw Error('Unexpected command');
    },
  };
  const feedback = makeM10FinalOperationsFeedback(db);
  const data = {
    studentId: 'student-1',
    classId: 'class-1',
    date: '2027-01-04',
    note: '  Good progress  ',
  };
  await assert.rejects(feedback.save('sruti', '', data), status(401));
  await assert.rejects(
    feedback.save('sruti', 'admin', { ...data, date: '2027-02-30' }),
    status(400),
  );
  await assert.rejects(feedback.save('sruti', 'admin', { ...data, extra: true }), status(400));
  const { record } = await feedback.save('sruti', 'admin', data);
  assert.equal(record.note, 'Good progress');
  assert.equal(writes[0][1].Put.Item.action, 'operationalFeedbackCreate');
  assert.equal((await feedback.get('sruti', record.id))?.version, 1);
  assert.equal(await feedback.get('raaga', record.id), null);
  assert.equal(await feedback.get('sruti', 'bad'), null);
  rows.push({ practiceId: 'PRACTICE-1', recordType: 'practice', institutionId: 'sruti' });
  rows.push({ ...rows[0], practiceId: 'FEEDBACK-other', institutionId: 'raaga' });
  assert.equal((await feedback.list('sruti', new Set(['class-1']))).records.length, 1);
  assert.equal((await feedback.list('sruti', new Set(['class-2']))).records.length, 0);
  assert.equal((await feedback.list('sruti', new Set())).records.length, 0);
  await assert.rejects(
    feedback.save('sruti', 'admin', { note: 'Edit', expectedVersion: 0 }, record.id),
    status(409),
  );
  await assert.rejects(
    feedback.save(
      'sruti',
      'admin',
      { note: 'Edit', expectedVersion: 1, studentId: 'another' },
      record.id,
    ),
    status(400),
  );
  const edited = await feedback.save(
    'sruti',
    'admin',
    { note: 'Excellent', expectedVersion: 1 },
    record.id,
  );
  assert.equal(edited.record.version, 2);
  assert.equal(writes[1][1].Put.Item.action, 'operationalFeedbackEdit');
  conflict = true;
  await assert.rejects(
    feedback.save('sruti', 'admin', { note: 'Retry', expectedVersion: 2 }, record.id),
    status(409),
  );
});
test('venue create, edit, archive and guarded deletion use versioned audit transactions', async (t) => {
  configure(t);
  const writes: any[] = [];
  let current: any,
    linked = false;
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (cmd: any) => {
    if (cmd instanceof QueryCommand)
      return { Items: linked ? [{ venueId: current?.venueId }] : [] };
    throw Error('Unexpected reference query');
  });
  const db = {
    async send(cmd: any) {
      if (cmd instanceof GetCommand) return { Item: current };
      if (cmd instanceof TransactWriteCommand) {
        const tx = cmd.input.TransactItems;
        writes.push(tx);
        if (tx[0].Put) current = tx[0].Put.Item;
        return {};
      }
      throw Error('Unexpected write');
    },
  };
  const write = makeFinalVenueWriter(db, () => '2027-01-01T00:00:00.000Z');
  const remove = makeFinalVenueRemover(db, () => '2027-01-01T00:00:00.000Z');
  const details = {
    name: 'Main Hall',
    location: 'Durham',
    address: '1 Test Street',
    postcode: 'DH1 1AA',
  };
  await assert.rejects(write('sruti', viewer, undefined, details), status(403));
  await assert.rejects(
    write('sruti', admin, undefined, { ...details, status: 'archived' }),
    status(400),
  );
  const venue = await write('sruti', admin, undefined, details);
  assert.equal(current.version, 1);
  assert.equal(writes[0][1].Put.Item.action, 'VENUE_CREATED');
  await assert.rejects(
    write('sruti', admin, venue.id, { expectedVersion: 0, name: 'New' }),
    status(400),
  );
  await assert.rejects(
    write('sruti', admin, venue.id, { expectedVersion: 2, name: 'New' }),
    status(409),
  );
  const archived = await write('sruti', admin, venue.id, {
    expectedVersion: 1,
    status: 'archived',
  });
  assert.equal(archived.archived, true);
  assert.equal(current.version, 2);
  assert.equal(writes[1][1].Put.Item.action, 'VENUE_UPDATED');
  await assert.rejects(
    remove('sruti', admin, venue.id, { confirm: 'DELETE', expectedVersion: 1 }),
    status(409),
  );
  linked = true;
  await assert.rejects(
    remove('sruti', admin, venue.id, { confirm: 'DELETE', expectedVersion: 2 }),
    status(409),
  );
  linked = false;
  await remove('sruti', admin, venue.id, { confirm: 'DELETE', expectedVersion: 2 });
  assert.equal(writes[2][0].Delete.Key.venueId, venue.id);
  assert.equal(writes[2][1].Put.Item.action, 'VENUE_DELETED');
});
test('venue routes require explicit final-write enablement and academy authority', async (t) => {
  configure(t);
  const deps = {
    parse: () => ({ name: 'Hall' }),
    write: async () => ({ id: 'v1' }),
    remove: async () => {},
  };
  const ctx = { parts: ['venues'], method: 'POST', claims: admin, inst: 'sruti' };
  const env = {
    SADHANA_ENTITY_TABLE_SET: 'final',
    SADHANA_ENTITY_FINAL_ACK: 'enabled',
    SADHANA_FINAL_VENUE_WRITES: 'enabled',
  };
  assert.equal(
    (await finalVenueRoute(ctx, deps, { ...env, SADHANA_FINAL_VENUE_WRITES: 'disabled' }))?.status,
    503,
  );
  assert.equal((await finalVenueRoute({ ...ctx, claims: {} }, deps, env))?.status, 401);
  assert.equal((await finalVenueRoute(ctx, deps, env))?.status, 201);
  assert.equal(
    (await finalVenueRoute({ ...ctx, parts: ['venues', 'v1'], method: 'DELETE' }, deps, env))
      ?.status,
    200,
  );
  await assert.rejects(finalVenueRoute({ ...ctx, claims: viewer }, deps, env), status(403));
});
