import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient, QueryCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { listMiddlesbrough, syncMiddlesbrough } from '../calendarSync.ts';
import { projectGoogleEvents, sessionHash } from '../calendarModel.ts';

test('calendar preview and apply use a verified snapshot and preserve removed events as cancelled', async (t) => {
  const original = { ...process.env };
  Object.assign(process.env, {
    SADHANA_TABLE_NAME: 'offline-calendar',
    SADHANA_DATA_MODE: 'single',
    AWS_ACCESS_KEY_ID: 'test',
    AWS_SECRET_ACCESS_KEY: 'test',
    AWS_REGION: 'us-east-1',
  });
  delete process.env.SADHANA_ENTITY_TABLE_SET;
  t.after(() => {
    process.env = original;
  });
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  t.mock.method(SSMClient.prototype, 'send', async (cmd: any) => {
    assert.ok(cmd instanceof GetParameterCommand);
    assert.equal(cmd.input.WithDecryption, true);
    return {
      Parameter: {
        Value: JSON.stringify({
          type: 'service_account',
          client_email: 'test@example.test',
          private_key: privateKey,
        }),
      },
    };
  });
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + 2);
  date.setUTCHours(10, 0, 0, 0);
  const start = date.toISOString(),
    end = new Date(date.getTime() + 3600000).toISOString();
  const event = (id: string, summary: string) => ({
    id,
    summary,
    start: { dateTime: start },
    end: { dateTime: end },
  });
  const old = projectGoogleEvents([event('edit', 'Old'), event('removed', 'Removed')]).sessions;
  const rows: any[] = old.map((x) => ({ ...x, syncHash: sessionHash(x) }));
  const writes: any[] = [];
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (cmd: any) => {
    if (cmd instanceof QueryCommand) return { Items: rows };
    if (cmd instanceof PutCommand) {
      writes.push(cmd.input.Item);
      if (cmd.input.Item.entityType === 'calendarEvent') {
        const index = rows.findIndex((r) => r.id === cmd.input.Item.id);
        if (index < 0) rows.push(cmd.input.Item);
        else rows[index] = cmd.input.Item;
      }
      return {};
    }
    throw Error('Unexpected Dynamo command');
  });
  let events: any[] = [
    event('edit', 'Updated'),
    event('new', 'New'),
    { id: 'all-day', start: { date: '2027-01-01' } },
  ];
  let pageCalls = 0,
    tokenCalls = 0;
  t.mock.method(globalThis, 'fetch', async (input: any, init: any) => {
    const url = String(input);
    if (url.includes('oauth2.googleapis.com')) {
      tokenCalls++;
      assert.match(String(init.body), /assertion=/);
      return Response.json({ access_token: 'synthetic-token', expires_in: 3600 });
    }
    assert.match(url, /googleapis.com\/calendar/);
    assert.equal(init.headers.Authorization, 'Bearer synthetic-token');
    pageCalls++;
    if (!url.includes('pageToken='))
      return Response.json({ items: events.slice(0, 1), nextPageToken: 'page-two' });
    return Response.json({ items: events.slice(1) });
  });
  const preview = await syncMiddlesbrough('preview', null, 'admin');
  assert.equal(preview.mode, 'preview');
  assert.deepEqual(preview.counts, { add: 1, update: 1, cancel: 1, unchanged: 0, skipped: 1 });
  assert.equal(writes.length, 0);
  await assert.rejects(syncMiddlesbrough('apply', 'stale', 'admin'), { status: 409 });
  assert.equal(writes.length, 0);
  const fingerprint = 'fingerprint' in preview ? preview.fingerprint : '';
  const applied = await syncMiddlesbrough('apply', fingerprint, 'admin');
  assert.equal(applied.written, 3);
  assert.equal(writes.at(-1).entityType, 'calendarSync');
  assert.equal(writes.at(-1).actor, 'admin');
  assert.equal(tokenCalls, 1);
  assert.equal(pageCalls, 6);
  const listed = await listMiddlesbrough();
  assert.equal(listed.events.find((x) => x.id === 'removed')?.status, 'cancelled');
  const second = await syncMiddlesbrough('preview', null, 'admin');
  assert.deepEqual(second.counts, { add: 0, update: 0, cancel: 0, unchanged: 2, skipped: 1 });
  events = [event('different', 'Different')];
  await assert.rejects(syncMiddlesbrough('apply', fingerprint, 'admin'), { status: 409 });
});
