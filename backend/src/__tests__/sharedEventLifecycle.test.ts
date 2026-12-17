import assert from 'node:assert/strict';
import test from 'node:test';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { cancelSharedEvent, saveSharedEvent } from '../eventManagement.ts';

const admin = { sub: 'test-admin', 'cognito:groups': ['raagasudha-admin', 'sruti-admin'] };
const event = {
  name: 'Test gathering',
  programme: 'Event',
  eventKind: 'event',
  date: '2027-01-24',
  startTime: '16:00',
  endTime: '19:00',
  mode: 'Event',
  location: '',
  venueId: '',
};
const hasStatus = (status: number) => (error: unknown) =>
  (error as { status?: number }).status === status;

test('shared events create, edit and cancel both academy records together', async (t) => {
  const original = process.env.SADHANA_TABLE_NAME;
  process.env.SADHANA_TABLE_NAME = 'test-table';
  t.after(() => {
    if (original === undefined) delete process.env.SADHANA_TABLE_NAME;
    else process.env.SADHANA_TABLE_NAME = original;
  });
  const records = new Map<string, any>();
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    if (command instanceof GetCommand) return { Item: records.get(command.input.Key?.PK) };
    if (command instanceof TransactWriteCommand) {
      const writes = command.input.TransactItems || [];
      assert.equal(writes.length, 2);
      for (const write of writes) {
        assert.ok(write.Put?.Item);
        records.set(write.Put.Item.PK, write.Put.Item);
      }
      return {};
    }
    throw Error('Unexpected DynamoDB command');
  });
  const created = await saveSharedEvent(admin, event);
  assert.equal(created.records.length, 2);
  assert.deepEqual(
    created.records.map((r) => r.institution),
    ['raaga', 'sruti'],
  );
  assert.ok(created.records.every((r) => r.version === 1 && r.sharedEvent));
  const id = created.record.id;
  await assert.rejects(
    saveSharedEvent(admin, { ...event, expectedVersion: 0 }, id),
    hasStatus(409),
  );
  const updated = await saveSharedEvent(
    admin,
    { ...event, name: 'Updated', expectedVersion: 1 },
    id,
  );
  assert.ok(updated.records.every((r) => r.version === 2 && r.name === 'Updated'));
  await assert.rejects(cancelSharedEvent(admin, id, 1), hasStatus(409));
  const cancelled = await cancelSharedEvent(admin, id, 2);
  assert.ok(cancelled.records.every((r) => r.version === 3 && r.status === 'cancelled'));
});

test('shared event writes require both admins and validate fields before touching storage', async (t) => {
  const send = t.mock.method(DynamoDBDocumentClient.prototype, 'send', async () => {
    throw Error('Storage must not be called');
  });
  await assert.rejects(
    saveSharedEvent({ sub: 'one', 'cognito:groups': ['sruti-admin'] }, event),
    hasStatus(403),
  );
  for (const invalid of [
    { ...event, eventKind: 'class' },
    { ...event, startTime: '19:00' },
    { ...event, programme: 'Other' },
    { ...event, teacherId: 'unexpected' },
    { ...event, unknown: true },
    { ...event, expectedVersion: 1 },
  ]) {
    await assert.rejects(saveSharedEvent(admin, invalid), hasStatus(400));
  }
  assert.equal(send.mock.callCount(), 0);
});
