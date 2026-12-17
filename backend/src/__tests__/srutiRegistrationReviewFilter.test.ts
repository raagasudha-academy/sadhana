import test from 'node:test';
import assert from 'node:assert/strict';
import { DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { makeM10RegistrationCutoverRoutes } from '../routes/registrationCutoverRoutes.ts';
import type { RouteContext } from '../routes/http.ts';

test('Sruti pending review queries only reviewStatus, including on later pages', async (t) => {
  const rows = [
    {
      registrationId: 'SR-1',
      institutionId: 'sruti',
      source: 'sruti-website',
      reviewStatus: 'approved',
      importStatus: 'pending',
    },
    {
      registrationId: 'SR-2',
      institutionId: 'sruti',
      source: 'sruti-website',
      reviewStatus: 'discarded',
      importStatus: 'pending',
    },
    {
      registrationId: 'SR-3',
      institutionId: 'sruti',
      source: 'sruti-website',
      reviewStatus: 'pending',
      importStatus: 'pending',
    },
  ];
  let calls = 0;
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: QueryCommand) => {
    assert.ok(command instanceof QueryCommand);
    const input = command.input;
    assert.equal(input.IndexName, 'InstitutionRegistrationsIndex');
    assert.equal(input.ExpressionAttributeValues?.[':inst'], 'sruti');
    assert.equal(input.ExpressionAttributeValues?.[':source'], 'sruti-website');
    assert.equal(input.ExpressionAttributeNames?.['#review'], 'reviewStatus');
    assert.equal(input.FilterExpression, '#source=:source AND #review=:status');
    calls++;
    // A filtered DynamoDB page can be empty and still have a continuation key.
    if (!input.ExclusiveStartKey)
      return { Items: [], LastEvaluatedKey: { registrationId: 'cursor' } };
    return {
      Items: rows.filter((r) => r.reviewStatus === input.ExpressionAttributeValues?.[':status']),
    };
  });
  const ctx = {
    parts: ['website-registrations'],
    method: 'GET',
    inst: 'sruti',
    query: { institution: 'sruti', status: 'pending' },
    claims: { sub: 'admin', 'cognito:groups': ['sruti-admin'] },
    groups: ['sruti'],
    event: {},
  } as RouteContext;
  const result = await makeM10RegistrationCutoverRoutes()(ctx);
  assert.equal(result?.statusCode, 200);
  assert.equal(calls, 2);
  assert.deepEqual(
    JSON.parse(result!.body).records.map((r: any) => r.registrationId),
    ['SR-3'],
  );
});

test('Sruti imported filter uses import status while review filters use review status', async (t) => {
  let expression: string | undefined;
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: QueryCommand) => {
    expression = command.input.FilterExpression;
    return { Items: [] };
  });
  const route = makeM10RegistrationCutoverRoutes();
  for (const status of ['approved', 'discarded', 'imported']) {
    const result = await route({
      parts: ['website-registrations'],
      method: 'GET',
      inst: 'sruti',
      query: { institution: 'sruti', status },
      claims: { sub: 'admin', 'cognito:groups': ['sruti-admin'] },
      groups: ['sruti'],
      event: {},
    } as RouteContext);
    assert.equal(result?.statusCode, 200);
    assert.equal(
      expression,
      status === 'imported'
        ? '#source=:source AND #importStatus=:status'
        : '#source=:source AND #review=:status',
    );
  }
});
