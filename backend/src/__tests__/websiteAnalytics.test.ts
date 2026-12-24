import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';
import { getWebsiteAnalytics } from '../websiteAnalytics.ts';
import { makeWebsiteAnalyticsRoutes } from '../routes/websiteAnalyticsRoutes.ts';
import type { RouteContext } from '../routes/http.ts';

const context = (groups: string[], overrides: Partial<RouteContext> = {}): RouteContext => ({
  parts: ['website-analytics'],
  method: 'GET',
  query: { range: 'week' },
  claims: { sub: 'test', 'cognito:groups': groups },
  inst: 'sruti',
  groups: ['sruti'],
  event: {},
  ...overrides,
});

test('analytics endpoint requires the super-admin claim and validates its range', async () => {
  let calls = 0;
  const route = makeWebsiteAnalyticsRoutes(async (range) => {
    calls++;
    return { range, checkedAt: '2026-01-01T00:00:00Z', properties: [] };
  });
  assert.equal(await route(context([], { parts: ['other'] })), undefined);
  await assert.rejects(route(context(['sruti-admin'])), { status: 403 });
  await assert.rejects(route(context(['prod-super-admin'], { query: { range: 'custom' } })), {
    status: 400,
  });
  assert.equal((await route(context(['prod-super-admin'], { method: 'POST' })))?.statusCode, 405);
  assert.equal(calls, 0);
  const result = await route(context(['prod-super-admin']));
  assert.equal(result?.statusCode, 200);
  assert.equal(JSON.parse(result!.body).range, 'week');
  assert.equal(calls, 1);
  const failed = makeWebsiteAnalyticsRoutes(async () => {
    throw new Error('private detail');
  });
  const unavailable = await failed(context(['sadhana-super-admin']));
  assert.equal(unavailable?.statusCode, 503);
  assert.doesNotMatch(unavailable!.body, /private detail/);
});

test('reads only fixed GA properties and page views, caches success and isolates failures', async (t) => {
  const previous = process.env.GOOGLE_ANALYTICS_CREDENTIAL_PARAMETER;
  process.env.GOOGLE_ANALYTICS_CREDENTIAL_PARAMETER = '/test/analytics';
  t.after(() => {
    if (previous === undefined) delete process.env.GOOGLE_ANALYTICS_CREDENTIAL_PARAMETER;
    else process.env.GOOGLE_ANALYTICS_CREDENTIAL_PARAMETER = previous;
  });
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  t.mock.method(SSMClient.prototype, 'send', async (command: any) => {
    assert.ok(command instanceof GetParameterCommand);
    assert.equal(command.input.Name, '/test/analytics');
    assert.equal(command.input.WithDecryption, true);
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
  let reports = 0;
  let failOne = false;
  t.mock.method(globalThis, 'fetch', async (input: any, init: any) => {
    const url = String(input);
    if (url === 'https://oauth2.googleapis.com/token') {
      assert.match(String(init.body), /assertion=/);
      return Response.json({ access_token: 'test-token', expires_in: 3600 });
    }
    assert.match(
      url,
      /^https:\/\/analyticsdata\.googleapis\.com\/v1beta\/properties\/(571412269|571529333|571567205|571527802):runReport$/,
    );
    assert.equal(init.headers.authorization, 'Bearer test-token');
    const body = JSON.parse(init.body);
    assert.deepEqual(body.metrics, [{ name: 'screenPageViews' }]);
    assert.equal(body.dateRanges[0].endDate, 'today');
    reports++;
    if (failOne && url.includes('571529333')) return new Response('', { status: 403 });
    return Response.json({ rows: [{ metricValues: [{ value: '42' }] }] });
  });
  const report = await getWebsiteAnalytics('total');
  assert.equal(report.properties.length, 4);
  assert.ok(report.properties.every((p) => p.views === 42));
  assert.equal(reports, 4);
  await getWebsiteAnalytics('total');
  assert.equal(reports, 4);
  failOne = true;
  const partial = await getWebsiteAnalytics('today');
  assert.equal(partial.properties.find((p) => p.key === 'sruti-sadhana')?.views, null);
  assert.equal(partial.properties.filter((p) => p.status === 'ok').length, 3);
});
