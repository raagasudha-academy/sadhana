import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  advanceOperation,
  environmentStatus,
  operationMessage,
  type Operation,
} from './environment.ts';

const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }));
const key = { pk: 'dev-environment' };

async function record(op: Operation, error?: string) {
  const table = process.env.DEV_ENVIRONMENT_TABLE;
  if (!table) throw new Error('Dev operation storage is not configured.');
  const status = error ? 'failed' : op.done ? 'completed' : 'running';
  await db.send(
    new UpdateCommand({
      TableName: table,
      Key: key,
      ConditionExpression: 'operationId = :id',
      UpdateExpression:
        'SET #status = :status, message = :message, updatedAt = :now, lockUntil = :lock, expiresAt = :expiry',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: {
        ':id': op.id,
        ':status': status,
        ':message': error || operationMessage(op),
        ':now': new Date().toISOString(),
        ':lock': status === 'running' ? Math.floor(Date.now() / 1000) + 3700 : 0,
        ':expiry': Math.floor(Date.now() / 1000) + 86400,
      },
    }),
  );
}

export async function handler(event: { action: string; operation?: Operation }) {
  if (process.env.SADHANA_DEV_CONTROL_STAGE !== 'dev') throw new Error('Dev only.');
  if (event.action === 'status') return environmentStatus();
  const op = event.operation;
  if (!op?.id) throw new Error('Missing Dev operation.');
  if (event.action === 'failed') {
    await record(op, 'The Dev operation failed. Check AWS status before retrying.');
    return op;
  }
  if (event.action !== 'advance') throw new Error('Invalid Dev operation.');
  try {
    const next = await advanceOperation(op);
    await record(next);
    return next;
  } catch (error) {
    const message =
      error instanceof Error && error.name === 'DevEnvironmentError'
        ? error.message
        : 'The Dev operation failed. Check AWS permissions and resource status before retrying.';
    await record(op, message);
    return { ...op, done: true, failure: true };
  }
}
