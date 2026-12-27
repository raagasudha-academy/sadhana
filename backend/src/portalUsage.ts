import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { AnalyticsRange } from './websiteAnalytics.ts';

export type PortalAcademy = 'sruti' | 'raaga';
export const portalAcademies: PortalAcademy[] = ['sruti', 'raaga'];
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const partition = (academy: PortalAcademy) => `USAGE#PORTAL#${academy}`;

// Only daily counters are stored. No account, URL, device or session identifier.
export function usageDay(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function tableName() {
  if (!process.env.SADHANA_TABLE_NAME) throw new Error('Usage storage is not configured.');
  return process.env.SADHANA_TABLE_NAME;
}

export async function incrementPortalUsage(academy: PortalAcademy, now = new Date()) {
  await db.send(
    new UpdateCommand({
      TableName: tableName(),
      Key: { PK: partition(academy), SK: `DAY#${usageDay(now)}` },
      UpdateExpression: 'SET #kind = :kind ADD #views :one',
      ExpressionAttributeNames: { '#kind': 'recordType', '#views': 'views' },
      ExpressionAttributeValues: { ':kind': 'portal-usage-counter', ':one': 1 },
    }),
  );
}

export async function readPortalUsage(
  academy: PortalAcademy,
  range: AnalyticsRange,
  now = new Date(),
) {
  const today = usageDay(now);
  // Calendar-day arithmetic on the London date avoids daylight-saving offsets.
  const start = new Date(`${today}T12:00:00Z`);
  start.setUTCDate(start.getUTCDate() - (range === 'week' ? 6 : range === 'month' ? 29 : 0));
  const first = range === 'total' ? '0000-01-01' : start.toISOString().slice(0, 10);
  let total = 0;
  let cursor: Record<string, any> | undefined;
  do {
    const result = await db.send(
      new QueryCommand({
        TableName: tableName(),
        KeyConditionExpression: 'PK = :pk AND SK BETWEEN :start AND :end',
        ExpressionAttributeValues: {
          ':pk': partition(academy),
          ':start': `DAY#${first}`,
          ':end': `DAY#${today}`,
        },
        ProjectionExpression: '#views',
        ExpressionAttributeNames: { '#views': 'views' },
        ExclusiveStartKey: cursor,
        ConsistentRead: true,
      }),
    );
    for (const item of result.Items || []) total += Number(item.views || 0);
    cursor = result.LastEvaluatedKey;
  } while (cursor);
  return total;
}
