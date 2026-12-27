import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DynamoDBDocumentClient, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { incrementPortalUsage, readPortalUsage, usageDay } from '../portalUsage.ts';
import { makePortalUsageRoutes } from '../routes/portalUsageRoutes.ts';
import type { RouteContext } from '../routes/http.ts';

const context = (overrides: Partial<RouteContext> = {}): RouteContext => ({
  parts: ['me', 'usage-count'],
  method: 'POST',
  query: {},
  inst: 'sruti',
  groups: [],
  claims: { sub: 'test-user' },
  event: { body: '{"academy":"sruti"}' },
  ...overrides,
});

test('counts only an allowed academy and protects report access', async () => {
  const writes: string[] = [];
  const route = makePortalUsageRoutes(
    async (academy) => {
      writes.push(academy);
    },
    async () => 12,
  );
  assert.equal((await route(context()))?.statusCode, 200);
  assert.deepEqual(writes, ['sruti']);
  await assert.rejects(route(context({ event: { body: '{"academy":"sruti","user":"x"}' } })), {
    status: 400,
  });
  await assert.rejects(route(context({ event: { body: '{"academy":"other"}' } })), { status: 400 });
  await assert.rejects(route(context({ claims: {} })), { status: 401 });
  const report = context({ parts: ['website-analytics', 'portal-usage'], method: 'GET' });
  await assert.rejects(route(report), { status: 403 });
  const result = await route({
    ...report,
    claims: { sub: 'test', 'cognito:groups': ['sadhana-super-admin'] },
  });
  assert.deepEqual(JSON.parse(result!.body).counts, [
    { academy: 'sruti', views: 12 },
    { academy: 'raaga', views: 12 },
  ]);
  await assert.rejects(
    route({
      ...report,
      claims: { sub: 'test', 'cognito:groups': ['sadhana-super-admin'] },
      query: { range: 'bad' },
    }),
    { status: 400 },
  );
});

test('stores and reads daily aggregates without identifiers', async (t) => {
  const old = process.env.SADHANA_TABLE_NAME;
  process.env.SADHANA_TABLE_NAME = 'test-table';
  t.after(() => {
    if (old === undefined) delete process.env.SADHANA_TABLE_NAME;
    else process.env.SADHANA_TABLE_NAME = old;
  });
  const commands: unknown[] = [];
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: unknown) => {
    commands.push(command);
    return command instanceof QueryCommand ? { Items: [{ views: 8 }, { views: 4 }] } : {};
  });
  const now = new Date('2026-07-01T23:30:00Z');
  assert.equal(usageDay(now), '2026-07-02');
  await incrementPortalUsage('sruti', now);
  assert.equal(await readPortalUsage('sruti', 'week', now), 12);
  const update = commands[0] as UpdateCommand;
  assert.deepEqual(update.input.Key, { PK: 'USAGE#PORTAL#sruti', SK: 'DAY#2026-07-02' });
  assert.deepEqual(update.input.ExpressionAttributeValues, {
    ':kind': 'portal-usage-counter',
    ':one': 1,
  });
  const query = commands[1] as QueryCommand;
  assert.equal(query.input.ExpressionAttributeValues?.[':start'], 'DAY#2026-06-26');
});
