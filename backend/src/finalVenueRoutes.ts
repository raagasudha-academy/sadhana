/** Canonical venue writes for the final entity tables; never uses the PK/SK router. */
import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { entityTable } from './entityTables.mjs';
import {
  demandInstitution,
  httpError,
  newId,
  permittedInstitutions,
  validate,
  ALLOWED_FIELDS,
} from './model.ts';
import type { Claims, InstitutionId } from './model.ts';
import { venueHasReferences } from './venueReferences.ts';

type DB = { send: (command: any) => Promise<any> };
const object = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const validId = (value: unknown) =>
  typeof value === 'string' && /^[A-Za-z0-9_#.:-]{1,180}$/.test(value);

export function makeFinalVenueWriter(db: DB, now = () => new Date().toISOString()) {
  return async function writeVenue(
    institution: InstitutionId,
    claims: Claims,
    id: string | undefined,
    body: any,
  ) {
    demandInstitution(claims, institution);
    const allowedFields = new Set([...ALLOWED_FIELDS.venues, ...(id ? ['expectedVersion'] : [])]);
    if (!object(body) || Object.keys(body).some((key) => !allowedFields.has(key)))
      throw httpError(400, 'Invalid venue details.');
    const timestamp = now();
    const audit = (action: string, resourceId: string) => ({
      auditId: `AUDIT-${randomUUID()}`,
      institutionId: institution,
      action,
      actorCognitoSub: claims.sub,
      resourceType: 'venue',
      resourceId,
      timestamp,
    });

    if (!id) {
      const clean = validate('venues', body);
      if (clean.status === 'archived')
        throw httpError(400, 'Create a venue as active, then archive it if needed.');
      const venueId = newId('VENUE');
      const legacyPayload = {
        ...clean,
        id: venueId,
        version: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
        archived: false,
      };
      const item = {
        venueId,
        institutionId: institution,
        name: clean.name,
        nameSort: clean.name.toLocaleLowerCase('en-GB'),
        status: 'active',
        version: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
        legacyPayload,
      };
      await db.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: entityTable('venues'),
                Item: item,
                ConditionExpression: 'attribute_not_exists(venueId)',
              },
            },
            {
              Put: {
                TableName: entityTable('audit'),
                Item: audit('VENUE_CREATED', venueId),
                ConditionExpression: 'attribute_not_exists(auditId)',
              },
            },
          ],
        }),
      );
      return legacyPayload;
    }

    if (!validId(id) || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 1)
      throw httpError(400, 'Expected venue version required.');
    const { expectedVersion, ...changes } = body;
    const response = await db.send(
      new GetCommand({
        TableName: entityTable('venues'),
        Key: { venueId: id },
        ConsistentRead: true,
      }),
    );
    const previous = response.Item;
    if (!previous) throw httpError(404, 'Venue not found.');
    if (
      previous.institutionId &&
      previous.institutionId !== institution &&
      previous.institutionId !== 'shared' &&
      !previous.institutionIds?.includes(institution)
    )
      throw httpError(403, 'Venue is not available to this institution.');
    const owner = previous.institutionId || previous.legacyPayload?.institution || 'shared';
    const owners =
      owner === 'shared'
        ? ['raaga', 'sruti']
        : [owner, ...(previous.institutionIds || [])].filter(
            (value) => value === 'raaga' || value === 'sruti',
          );
    if (!owners.includes(institution))
      throw httpError(403, 'Venue is not available to this institution.');
    if (owners.some((value) => !permittedInstitutions(claims).includes(value)))
      throw httpError(403, 'A dual-academy administrator is required to edit this shared venue.');
    const priorEntry = [
      ['legacyPayload', previous.legacyPayload],
      ['calendarRecord', previous.calendarRecord],
    ].find(([, payload]) => object(payload) && payload.id === id);
    const priorField = priorEntry?.[0];
    const prior = priorEntry?.[1];
    if (!prior)
      throw httpError(409, 'Venue requires canonical data reconciliation before editing.');
    // Older venue rows keep their revision only in the legacy projection. Use
    // that revision when the canonical top-level attribute has not been backfilled.
    const currentVersion = Number.isSafeInteger(previous.version)
      ? previous.version
      : prior.version;
    if (!Number.isSafeInteger(currentVersion) || currentVersion !== expectedVersion)
      throw httpError(409, 'Venue changed. Refresh and retry.');
    const editable = Object.fromEntries(
      ALLOWED_FIELDS.venues.map((field) => [
        field,
        Object.hasOwn(changes, field) ? changes[field] : prior[field],
      ]),
    );
    const clean = validate('venues', editable, { creating: false });
    const nextVersion = currentVersion + 1;
    const status = clean.status || previous.status || (prior.archived ? 'archived' : 'active');
    const legacyPayload = {
      ...prior,
      ...clean,
      status,
      archived: status === 'archived',
      version: nextVersion,
      updatedAt: timestamp,
    };
    const next = {
      ...previous,
      name: clean.name,
      nameSort: clean.name.toLocaleLowerCase('en-GB'),
      location: clean.location,
      address: clean.address,
      postcode: clean.postcode,
      notes: clean.notes,
      status,
      version: nextVersion,
      updatedAt: timestamp,
      legacyPayload,
      ...(object(previous.calendarRecord)
        ? {
            calendarRecord: {
              ...previous.calendarRecord,
              id,
              ...clean,
              status,
              archived: status === 'archived',
              version: nextVersion,
              updatedAt: timestamp,
            },
          }
        : {}),
    };
    const conditionExpression = Number.isSafeInteger(previous.version)
      ? 'attribute_exists(venueId) AND #version=:expected'
      : `attribute_exists(venueId) AND attribute_not_exists(#version) AND ${priorField}.#version=:expected`;
    await db.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: entityTable('venues'),
              Item: next,
              ConditionExpression: conditionExpression,
              ExpressionAttributeNames: { '#version': 'version' },
              ExpressionAttributeValues: { ':expected': expectedVersion },
            },
          },
          {
            Put: {
              TableName: entityTable('audit'),
              Item: audit('VENUE_UPDATED', id),
              ConditionExpression: 'attribute_not_exists(auditId)',
            },
          },
        ],
      }),
    );
    return legacyPayload;
  };
}

export async function finalVenueRoute(context: any, deps: any, env = process.env) {
  if (env.SADHANA_ENTITY_TABLE_SET !== 'final') return undefined;
  const { parts, method, claims, query = {}, event = {} } = context;
  if (parts?.[0] !== 'venues' || !['POST', 'PATCH', 'DELETE'].includes(method)) return undefined;
  if (!claims?.sub)
    return { status: 401, body: { error: 'Authenticated administrator required.' } };
  if (env.SADHANA_DATA_MODE === 'split' || env.SADHANA_ENTITY_FINAL_ACK !== 'enabled')
    return { status: 503, body: { error: 'Canonical tables not acknowledged.' } };
  if (env.SADHANA_FINAL_VENUE_WRITES !== 'enabled')
    return { status: 503, body: { error: 'Final venue writes are disabled.' } };
  const institution = query.institution ?? context.inst;
  if (institution !== 'raaga' && institution !== 'sruti')
    return { status: 400, body: { error: 'Choose a valid institution.' } };
  demandInstitution(claims, institution);
  if (method === 'POST' && parts.length === 1) {
    const record = await deps.write(institution, claims, undefined, deps.parse(event));
    return { status: 201, body: { record } };
  }
  if (method === 'PATCH' && parts.length === 2) {
    const record = await deps.write(institution, claims, parts[1], deps.parse(event));
    return { status: 200, body: { record } };
  }
  if (method === 'DELETE' && parts.length === 2) {
    const body = deps.parse(event);
    await deps.remove(institution, claims, parts[1], body);
    return { status: 200, body: { deleted: true, id: parts[1] } };
  }
  return { status: 405, body: { error: 'Unsupported venue action.' } };
}

export function makeFinalVenueRemover(db: DB, now = () => new Date().toISOString()) {
  return async function removeVenue(
    institution: InstitutionId,
    claims: Claims,
    id: string,
    body: any,
  ) {
    demandInstitution(claims, institution);
    if (!validId(id)) throw httpError(400, 'Invalid venue ID.');
    if (
      !object(body) ||
      body.confirm !== 'DELETE' ||
      !Number.isSafeInteger(body.expectedVersion) ||
      body.expectedVersion < 1
    )
      throw httpError(400, 'Confirm venue deletion with its current version.');
    const response = await db.send(
      new GetCommand({
        TableName: entityTable('venues'),
        Key: { venueId: id },
        ConsistentRead: true,
      }),
    );
    const current = response.Item;
    if (!current) throw httpError(404, 'Venue not found.');
    const ownerInstitution = current.institutionId || current.legacyPayload?.institution;
    const owners =
      ownerInstitution === 'shared'
        ? ['raaga', 'sruti']
        : [ownerInstitution, ...(current.institutionIds || [])].filter(
            (x) => x === 'raaga' || x === 'sruti',
          );
    if (!owners.includes(institution))
      throw httpError(403, 'Venue is not available to this institution.');
    if (owners.some((owner) => !permittedInstitutions(claims).includes(owner)))
      throw httpError(403, 'A dual-academy administrator is required to remove this shared venue.');
    const currentVersion = Number.isSafeInteger(current.version)
      ? current.version
      : (current.legacyPayload?.version ?? current.calendarRecord?.version);
    if (currentVersion !== body.expectedVersion)
      throw httpError(409, 'Venue changed. Refresh and retry.');
    if (await venueHasReferences(id, String(current.name || current.legacyPayload?.name || '')))
      throw httpError(409, 'This venue is linked to a class or session. Archive it instead.');
    const timestamp = now();
    await db.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Delete: {
              TableName: entityTable('venues'),
              Key: { venueId: id },
              ConditionExpression: Number.isSafeInteger(current.version)
                ? 'attribute_exists(venueId) AND #version=:expected'
                : 'attribute_exists(venueId) AND attribute_not_exists(#version) AND legacyPayload.#version=:expected',
              ExpressionAttributeNames: { '#version': 'version' },
              ExpressionAttributeValues: { ':expected': body.expectedVersion },
            },
          },
          {
            Put: {
              TableName: entityTable('audit'),
              Item: {
                auditId: `AUDIT-${randomUUID()}`,
                institutionId: institution,
                action: 'VENUE_DELETED',
                actorCognitoSub: claims.sub,
                resourceType: 'venue',
                resourceId: id,
                timestamp,
              },
              ConditionExpression: 'attribute_not_exists(auditId)',
            },
          },
        ],
      }),
    );
  };
}

let remover: ReturnType<typeof makeFinalVenueRemover> | undefined;
export function finalVenueRemover() {
  if (!remover)
    remover = makeFinalVenueRemover(
      DynamoDBDocumentClient.from(
        new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }),
        { marshallOptions: { removeUndefinedValues: true } },
      ),
    );
  return remover;
}

let singleton: ReturnType<typeof makeFinalVenueWriter> | undefined;
export function finalVenueWriter() {
  if (!singleton)
    singleton = makeFinalVenueWriter(
      DynamoDBDocumentClient.from(
        new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }),
        {
          marshallOptions: { removeUndefinedValues: true },
        },
      ),
    );
  return singleton;
}
