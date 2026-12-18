import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
} from '@aws-sdk/lib-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { SFNClient, StartExecutionCommand } from '@aws-sdk/client-sfn';
import { initialOperation, type ControlRequest } from './environment.ts';

const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }));
const lambda = new LambdaClient({ region: 'us-east-1' });
const sfn = new SFNClient({ region: 'us-east-1' });
const key = { pk: 'dev-environment' };

export type ControlEvent = {
  requestContext?: {
    http?: { method?: string };
    authorizer?: { jwt?: { claims?: Record<string, unknown> } };
  };
  body?: string | null;
  isBase64Encoded?: boolean;
};

export function validControlRequest(value: unknown): value is ControlRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  return (
    Object.keys(r).every((k) => k === 'component' || k === 'enabled') &&
    typeof r.component === 'string' &&
    ['all', 'worker', 'intake'].includes(r.component) &&
    typeof r.enabled === 'boolean'
  );
}

export function isEnvironmentSuperAdmin(event: ControlEvent) {
  const claims = event.requestContext?.authorizer?.jwt?.claims;
  const raw = claims?.['cognito:groups'];
  const groups = (Array.isArray(raw) ? raw.map(String) : String(raw || '').split(/[\s,]+/)).map(
    (g) => g.replaceAll('[', '').replaceAll(']', '').replaceAll('"', '').replaceAll("'", ''),
  );
  return (
    typeof claims?.sub === 'string' &&
    Boolean(claims.sub) &&
    groups.some((g) => ['sadhana-super-admin', 'prod-super-admin'].includes(g))
  );
}

export async function handler(event: ControlEvent) {
  const response = (statusCode: number, body: unknown) => ({
    statusCode,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    body: JSON.stringify(body),
  });
  if (process.env.SADHANA_DEV_CONTROL_STAGE !== 'dev')
    return response(404, { error: 'Not found.' });
  if (!isEnvironmentSuperAdmin(event))
    return response(403, { error: 'Super administrator access required.' });
  const table = process.env.DEV_ENVIRONMENT_TABLE;
  const worker = process.env.DEV_ENVIRONMENT_WORKER;
  const machine = process.env.DEV_ENVIRONMENT_STATE_MACHINE;
  if (!table || !worker || !machine)
    return response(503, { error: 'Dev controls are not configured.' });
  try {
    const method = event.requestContext?.http?.method;
    if (method === 'GET') {
      const [result, lock] = await Promise.all([
        lambda.send(
          new InvokeCommand({
            FunctionName: worker,
            Payload: Buffer.from(JSON.stringify({ action: 'status' })),
          }),
        ),
        db.send(new GetCommand({ TableName: table, Key: key, ConsistentRead: true })),
      ]);
      if (result.FunctionError || !result.Payload) throw new Error('Status unavailable.');
      const status = JSON.parse(Buffer.from(result.Payload).toString('utf8'));
      const item = lock.Item;
      return response(200, {
        ...status,
        operation: item
          ? {
              id: item.operationId,
              status:
                item.status === 'running' && item.lockUntil <= Date.now() / 1000
                  ? 'unknown'
                  : item.status,
              message: item.message,
              updatedAt: item.updatedAt,
            }
          : null,
      });
    }
    if (method !== 'POST') return response(405, { error: 'Method not allowed.' });
    const raw = event.body
      ? event.isBase64Encoded
        ? Buffer.from(event.body, 'base64').toString('utf8')
        : event.body
      : '';
    if (Buffer.byteLength(raw) > 1024) return response(413, { error: 'Request too large.' });
    let request: unknown;
    try {
      request = JSON.parse(raw);
    } catch {
      return response(400, { error: 'Invalid request.' });
    }
    if (!validControlRequest(request))
      return response(400, { error: 'Choose a Dev component and an on/off state.' });
    const id = randomUUID();
    const now = Math.floor(Date.now() / 1000);
    const operation = initialOperation(id, request);
    try {
      await db.send(
        new PutCommand({
          TableName: table,
          Item: {
            ...key,
            operationId: id,
            status: 'running',
            message: 'Starting Dev operation…',
            updatedAt: new Date().toISOString(),
            lockUntil: now + 3700,
            expiresAt: now + 86400,
          },
          ConditionExpression: 'attribute_not_exists(pk) OR lockUntil < :now',
          ExpressionAttributeValues: { ':now': now },
        }),
      );
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException')
        return response(409, { error: 'A Dev operation is already running.' });
      throw error;
    }
    try {
      await sfn.send(
        new StartExecutionCommand({
          stateMachineArn: machine,
          name: id,
          input: JSON.stringify(operation),
        }),
      );
    } catch (error) {
      // An ambiguous network failure can occur after execution starts. Retain the lock.
      if (
        error instanceof Error &&
        ['AccessDeniedException', 'ValidationException', 'StateMachineDoesNotExist'].includes(
          error.name,
        )
      )
        await db.send(
          new DeleteCommand({
            TableName: table,
            Key: key,
            ConditionExpression: 'operationId = :id',
            ExpressionAttributeValues: { ':id': id },
          }),
        );
      throw error;
    }
    return response(202, { id, status: 'running' });
  } catch (error) {
    console.error(
      'Dev environment request failed:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return response(503, {
      error: 'Dev controls are temporarily unavailable. Check AWS status before retrying.',
    });
  }
}
