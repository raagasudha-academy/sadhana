import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { entityTable } from './entityTables.mjs';
import { makeRoutedClient } from './tableRouter.ts';

const db = makeRoutedClient();
const entityDb = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }),
  { marshallOptions: { removeUndefinedValues: true } },
);
const institutions = ['raaga', 'sruti'] as const;
const directoryIndexes = {
  classes: 'InstitutionClassesIndex',
  sessions: 'InstitutionSessionsIndex',
  events: 'InstitutionEventsIndex',
} as const;

function matchesVenue(row: Record<string, any>, venueId: string, venueName: string) {
  const legacy = row.legacyPayload || {};
  return (
    [row.venueId, row.defaultVenueId, legacy.venueId, legacy.defaultVenueId].includes(venueId) ||
    [row.location, row.venue, legacy.location, legacy.venue].some(
      (location) => typeof location === 'string' && location.trim() === venueName,
    )
  );
}

async function queryEntity(
  entity: keyof typeof directoryIndexes,
  inst: string,
  venueId: string,
  venueName: string,
) {
  let next: Record<string, unknown> | undefined;
  do {
    const response = await entityDb.send(
      new QueryCommand({
        TableName: entityTable(entity),
        IndexName: directoryIndexes[entity],
        KeyConditionExpression: 'institutionId=:institution',
        ExpressionAttributeValues: { ':institution': inst },
        ExclusiveStartKey: next,
        Limit: 100,
      }),
    );
    if ((response.Items || []).some((row) => matchesVenue(row, venueId, venueName))) return true;
    next = response.LastEvaluatedKey;
  } while (next);
  return false;
}

async function querySchedule(inst: string, venueId: string, venueName: string) {
  const tableName = process.env.SADHANA_TABLE_NAME;
  if (!tableName) throw new Error('Missing Sadhana table name for venue reference check.');
  let next: Record<string, unknown> | undefined;
  do {
    const response = await db.send(
      new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: 'PK=:pk',
        ExpressionAttributeValues: { ':pk': `SCHEDULE#${inst}` },
        ExclusiveStartKey: next,
        Limit: 250,
      }),
    );
    if ((response.Items || []).some((row) => matchesVenue(row, venueId, venueName))) return true;
    next = response.LastEvaluatedKey;
  } while (next);
  return false;
}

/** Check every academy's canonical directory records and timetable history before deletion. */
export async function venueHasReferences(venueId: string, venueName: string) {
  for (const inst of institutions) {
    for (const entity of ['classes', 'sessions', 'events'] as const)
      if (await queryEntity(entity, inst, venueId, venueName)) return true;
    if (await querySchedule(inst, venueId, venueName)) return true;
  }
  return querySchedule('shared', venueId, venueName);
}
