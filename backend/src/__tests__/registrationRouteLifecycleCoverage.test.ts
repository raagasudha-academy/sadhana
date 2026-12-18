import test from 'node:test';
import assert from 'node:assert/strict';
import { registrationRoutes } from '../routes/registrationRoutes.ts';
import type { RouteContext } from '../routes/http.ts';

const context = (
  parts: string[],
  method: string,
  extra: Partial<RouteContext> = {},
): RouteContext => ({
  parts: ['website-registrations', ...parts],
  method,
  event: {},
  query: {},
  inst: 'raaga',
  groups: ['raaga'],
  claims: { sub: 'test-admin' },
  ...extra,
});

test('website intake routes enforce academy access and support list, detail and photo reads', async (t) => {
  const env = {
    SADHANA_ENTITY_STAGE: 'dev',
    RAAGASUDHA_REGISTRATIONS_API_URL: 'https://ruaignd57e.execute-api.us-east-1.amazonaws.com',
    AWS_ACCESS_KEY_ID: 'test-access',
    AWS_SECRET_ACCESS_KEY: 'test-secret',
  };
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const requests: { url: URL; options: RequestInit }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    requests.push({ url: new URL(url), options });
    return Response.json({ registrationId: 'RS-TEST', ok: true });
  });
  assert.equal(await registrationRoutes(context([], 'GET', { parts: ['other'] })), undefined);
  await assert.rejects(registrationRoutes(context([], 'GET', { groups: ['sruti'] })), {
    status: 403,
  });
  assert.equal(requests.length, 0);
  const list = await registrationRoutes(
    context([], 'GET', { query: { status: 'approved', limit: '10' } }),
  );
  assert.equal(list?.statusCode, 200);
  assert.equal(requests[0].url.searchParams.get('status'), 'approved');
  assert.equal(requests[0].url.searchParams.get('limit'), '10');
  assert.equal((await registrationRoutes(context(['RS-TEST'], 'GET')))?.statusCode, 200);
  assert.equal(requests[1].url.pathname, '/admin/registrations/RS-TEST');
  assert.equal(
    (await registrationRoutes(context(['RS-TEST', 'photos', 'child-1'], 'GET')))?.statusCode,
    200,
  );
  assert.equal(requests[2].url.pathname, '/admin/registrations/RS-TEST/photos/child-1');
  const review = await registrationRoutes(
    context(['RS-TEST'], 'PATCH', {
      event: { body: JSON.stringify({ reviewStatus: 'approved' }) },
    }),
  );
  assert.equal(review?.statusCode, 200);
  assert.equal(requests[3].options.method, 'PATCH');
  assert.deepEqual(JSON.parse(new TextDecoder().decode(requests[3].options.body as Uint8Array)), {
    reviewStatus: 'approved',
    reviewer: 'test-admin',
  });
  await assert.rejects(
    registrationRoutes(
      context(['RS-TEST'], 'PATCH', {
        event: { body: JSON.stringify({ reviewStatus: 'imported' }) },
      }),
    ),
    { status: 400 },
  );
  await assert.rejects(registrationRoutes(context(['RS-TEST'], 'DELETE')), { status: 405 });
  assert.equal((await registrationRoutes(context(['RS-TEST', 'unknown'], 'GET')))?.statusCode, 404);
});
