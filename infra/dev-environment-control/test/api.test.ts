import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  handler,
  isEnvironmentSuperAdmin,
  validControlRequest,
  type ControlEvent,
} from '../src/api.ts';

const event = (groups: unknown, method = 'POST', body = '{}'): ControlEvent => ({
  requestContext: {
    http: { method },
    authorizer: { jwt: { claims: { sub: 'user', 'cognito:groups': groups } } },
  },
  body,
});

test('only verified super administrators can control Dev resources', () => {
  assert.equal(isEnvironmentSuperAdmin(event(['sadhana-super-admin'])), true);
  assert.equal(isEnvironmentSuperAdmin(event('[prod-super-admin]')), true);
  assert.equal(isEnvironmentSuperAdmin(event('sruti-admin')), false);
  assert.equal(
    isEnvironmentSuperAdmin({
      requestContext: {
        authorizer: { jwt: { claims: { 'cognito:groups': 'sadhana-super-admin' } } },
      },
    }),
    false,
  );
  assert.equal(isEnvironmentSuperAdmin({}), false);
});

test('requests accept only a fixed component and boolean, with no caller-supplied targets', () => {
  for (const component of ['all', 'worker', 'intake']) {
    assert.equal(validControlRequest({ component, enabled: true }), true);
    assert.equal(validControlRequest({ component, enabled: false }), true);
  }
  for (const value of [
    null,
    [],
    {},
    { component: 'prod', enabled: true },
    { component: 'worker', enabled: 'true' },
    { component: 'all', enabled: true, instanceId: 'i-any' },
  ])
    assert.equal(validControlRequest(value), false);
});

test('fails closed outside Dev and rejects unauthorized or malformed requests', async () => {
  const previous = { ...process.env };
  try {
    delete process.env.SADHANA_DEV_CONTROL_STAGE;
    assert.equal((await handler(event('sadhana-super-admin'))).statusCode, 404);
    process.env.SADHANA_DEV_CONTROL_STAGE = 'dev';
    assert.equal((await handler(event('sruti-admin'))).statusCode, 403);
    assert.equal((await handler(event('sadhana-super-admin'))).statusCode, 503);
    process.env.DEV_ENVIRONMENT_TABLE = 'test';
    process.env.DEV_ENVIRONMENT_WORKER = 'test';
    process.env.DEV_ENVIRONMENT_STATE_MACHINE = 'test';
    assert.equal((await handler(event('sadhana-super-admin', 'POST', 'not json'))).statusCode, 400);
    assert.equal(
      (
        await handler(
          event('sadhana-super-admin', 'POST', '{"component":"all","enabled":true,"stage":"prod"}'),
        )
      ).statusCode,
      400,
    );
    assert.equal(
      (await handler(event('sadhana-super-admin', 'POST', 'x'.repeat(1025)))).statusCode,
      413,
    );
    assert.equal((await handler(event('sadhana-super-admin', 'DELETE'))).statusCode, 405);
  } finally {
    for (const k of [
      'SADHANA_DEV_CONTROL_STAGE',
      'DEV_ENVIRONMENT_TABLE',
      'DEV_ENVIRONMENT_WORKER',
      'DEV_ENVIRONMENT_STATE_MACHINE',
    ]) {
      if (previous[k] === undefined) delete process.env[k];
      else process.env[k] = previous[k];
    }
  }
});
