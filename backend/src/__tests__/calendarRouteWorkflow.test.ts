import assert from 'node:assert/strict';
import test from 'node:test';
import { makeM95ManagedEventWriteRoutes } from '../routes/managedEventWriteRoutes.ts';
import { makeM95SeriesWriteRoutes, pilotSeriesWriteRequest } from '../routes/seriesWriteRoutes.ts';
import { readJSON } from '../routes/http.ts';

const claims = { sub: 'admin', 'cognito:groups': ['sruti-admin', 'raagasudha-admin'] };
function context(
  method: string,
  parts: string[],
  body: unknown = {},
  institution = 'sruti',
  encoded = false,
) {
  const json = JSON.stringify(body);
  return {
    method,
    parts,
    claims,
    inst: 'sruti' as const,
    groups: ['sruti', 'raaga'] as ('sruti' | 'raaga')[],
    query: { institution },
    event: {
      body: encoded ? Buffer.from(json).toString('base64') : json,
      isBase64Encoded: encoded,
    },
  };
}
function enable(t: any) {
  const flags = [
    'M95_COMPAT_MODE',
    'M95_MANAGED_EVENT_WRITES',
    'M95_CALENDAR_WRITES',
    'M95_SERIES_WRITES',
  ];
  const previous = flags.map((key) => process.env[key]);
  flags.forEach((key) => {
    process.env[key] = key === 'M95_COMPAT_MODE' ? 'pilot' : 'enabled';
  });
  t.after(() =>
    flags.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    }),
  );
}

test('event routes dispatch create, edit and cancel with academy and shared scope', async (t) => {
  enable(t);
  const calls: any[][] = [];
  const writer = {
    save: async (...args: any[]) => {
      calls.push(['save', ...args]);
      return { record: { id: 'EVT-1' } };
    },
    cancel: async (...args: any[]) => {
      calls.push(['cancel', ...args]);
      return { record: { status: 'cancelled' } };
    },
    shared: async (...args: any[]) => {
      calls.push(['shared', ...args]);
      return { records: [] };
    },
  };
  const route = makeM95ManagedEventWriteRoutes(writer as any);
  const payload = { name: 'Gathering', expectedVersion: 2 };
  assert.equal((await route(context('POST', ['events'], payload, 'sruti', true)))?.statusCode, 201);
  assert.deepEqual(calls.at(-1), ['save', 'sruti', claims, payload]);
  assert.equal((await route(context('PATCH', ['events', 'EVT-1'], payload)))?.statusCode, 200);
  assert.deepEqual(calls.at(-1), ['save', 'sruti', claims, payload, 'EVT-1']);
  await route(context('DELETE', ['events', 'EVT-1'], payload));
  assert.deepEqual(calls.at(-1), ['cancel', 'sruti', claims, 'EVT-1', 2]);
  await route(context('POST', ['events', 'shared'], payload));
  assert.deepEqual(calls.at(-1), ['shared', claims, payload]);
  await route(context('PATCH', ['events', 'shared', 'EVT-1'], payload));
  assert.deepEqual(calls.at(-1), ['shared', claims, payload, 'EVT-1']);
  await route(context('DELETE', ['events', 'shared', 'EVT-1'], payload));
  assert.deepEqual(calls.at(-1), ['shared', claims, payload, 'EVT-1', true]);
  const count = calls.length;
  await assert.rejects(route(context('POST', ['events'], payload, 'unknown')), { status: 400 });
  assert.equal(await route(context('GET', ['events'])), undefined);
  delete process.env.M95_MANAGED_EVENT_WRITES;
  assert.equal(await route(context('POST', ['events'], payload)), undefined);
  assert.equal(calls.length, count);
});

test('series routes preview and change with separate gated requests', async (t) => {
  enable(t);
  const calls: any[][] = [];
  const writer = {
    preview: async (...args: any[]) => {
      calls.push(['preview', ...args]);
      return { changedCount: 3 };
    },
    change: async (...args: any[]) => {
      calls.push(['change', ...args]);
      return { changedCount: 3 };
    },
  };
  const route = makeM95SeriesWriteRoutes(writer as any);
  const body = { effectiveFrom: '2027-01-05', changes: { day: 'Sunday' }, expectedVersion: 1 };
  assert.equal(pilotSeriesWriteRequest('POST', ['schedule', 'series', 'c1', 'preview']), true);
  assert.equal(pilotSeriesWriteRequest('POST', ['schedule', 'series', 'c1']), false);
  assert.equal(
    (await route(context('POST', ['schedule', 'series', 'c1', 'preview'], body, 'sruti', true)))
      ?.statusCode,
    200,
  );
  assert.deepEqual(calls.at(-1), ['preview', 'sruti', 'c1', body, claims]);
  await route(context('PATCH', ['schedule', 'series', 'c1'], body));
  assert.deepEqual(calls.at(-1), ['change', 'sruti', 'c1', body, claims]);
  await assert.rejects(route(context('PATCH', ['schedule', 'series', 'c1'], body, 'invalid')), {
    status: 400,
  });
  delete process.env.M95_SERIES_WRITES;
  assert.equal(await route(context('PATCH', ['schedule', 'series', 'c1'], body)), undefined);
  assert.equal(calls.length, 2);
});

test('request parsing rejects invalid and oversized JSON before dispatch', () => {
  assert.deepEqual(readJSON(''), {});
  assert.deepEqual(readJSON('{"expectedVersion":2}'), { expectedVersion: 2 });
  assert.throws(() => readJSON('{'), { status: 400 });
  assert.throws(() => readJSON('x'.repeat(25001)), { status: 413 });
});
