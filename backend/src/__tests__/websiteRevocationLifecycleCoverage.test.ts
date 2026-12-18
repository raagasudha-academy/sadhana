import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { previewWebsiteRevocation } from '../websiteRevocationPreflight.ts';
import {
  revokeWebsiteImport,
  cancelFencedWebsiteRevocation,
} from '../websiteRegistrationRevocation.ts';

const registrationId = 'RS-TEST-REVOKE';
const studentId = 'STUDENT-11111111-1111-4111-8111-111111111111';
const familyId = 'FAMILY-ONE';
const key = (PK: string, SK: string) => PK + '|' + SK;
function fixture(t: any) {
  const env = [
    'SADHANA_TABLE_NAME',
    'SADHANA_DATA_MODE',
    'SADHANA_ENTITY_STAGE',
    'SADHANA_ENABLE_REVOKE_EXECUTION',
    'SADHANA_REVOKE_WRITER_FENCE_VERIFIED',
    'RAAGASUDHA_REGISTRATIONS_API_URL',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_SESSION_TOKEN',
  ];
  const previous = env.map((k) => process.env[k]);
  Object.assign(process.env, {
    SADHANA_TABLE_NAME: 'offline',
    SADHANA_DATA_MODE: 'single',
    SADHANA_ENTITY_STAGE: 'dev',
    SADHANA_ENABLE_REVOKE_EXECUTION: 'true',
    SADHANA_REVOKE_WRITER_FENCE_VERIFIED: 'true',
    RAAGASUDHA_REGISTRATIONS_API_URL: 'https://ruaignd57e.execute-api.us-east-1.amazonaws.com',
    AWS_ACCESS_KEY_ID: 'test-access',
    AWS_SECRET_ACCESS_KEY: 'test-secret',
  });
  delete process.env.AWS_SESSION_TOKEN;
  t.after(() =>
    env.forEach((k, i) => {
      if (previous[i] === undefined) delete process.env[k];
      else process.env[k] = previous[i];
    }),
  );
  const rows = new Map<string, any>();
  const put = (row: any) => rows.set(key(row.PK, row.SK), row);
  const get = (PK: string, SK: string) => rows.get(key(PK, SK));
  const marker = {
    PK: 'OPS#GLOBAL#WEB_IMPORT',
    SK: 'ITEM#' + registrationId,
    familyId,
    studentIds: { child: studentId },
  };
  const student = {
    PK: 'OPS#GLOBAL#STUDENT',
    SK: 'ITEM#' + studentId,
    id: studentId,
    familyId,
    institution: 'raaga',
    sourceWebsiteRegistrationId: registrationId,
    version: 1,
    name: 'Learner',
  };
  const family = {
    PK: 'OPS#GLOBAL#FAMILY',
    SK: 'ITEM#' + familyId,
    id: familyId,
    institution: 'raaga',
    sourceWebsiteRegistrationId: registrationId,
    version: 1,
  };
  const lock = {
    PK: 'OPS#GLOBAL#WEB_IMPORT',
    SK: 'IDENTITY#one',
    sourceRegistrationId: registrationId,
  };
  [marker, student, family, lock].forEach(put);
  const website = {
    registrationId,
    reviewStatus: 'approved',
    sadhanaImport: { status: 'imported', familyId, studentIds: { child: studentId } },
  };
  const writes: any[] = [];
  let resetFails = false,
    conflict = false;
  t.mock.method(globalThis, 'fetch', async (_url: string, options: any) => {
    if (options.method === 'PATCH') return new Response(null, { status: resetFails ? 503 : 204 });
    return Response.json({ registration: website });
  });
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    const i = command.input;
    if (command instanceof GetCommand) return { Item: rows.get(key(i.Key.PK, i.Key.SK)) };
    if (command instanceof ScanCommand) return { Items: [...rows.values()] };
    if (command instanceof QueryCommand)
      return {
        Items: [...rows.values()].filter(
          (r) =>
            r.PK === i.ExpressionAttributeValues[':pk'] &&
            r.SK.startsWith(i.ExpressionAttributeValues[':prefix']),
        ),
      };
    if (command instanceof UpdateCommand) {
      const row = rows.get(key(i.Key.PK, i.Key.SK));
      row.status = 'completed';
      return {};
    }
    if (command instanceof TransactWriteCommand) {
      if (conflict)
        throw Object.assign(Error('conflict'), { name: 'TransactionCanceledException' });
      writes.push(i.TransactItems);
      for (const a of i.TransactItems) {
        if (a.Put) put(a.Put.Item);
        if (a.Delete) rows.delete(key(a.Delete.Key.PK, a.Delete.Key.SK));
        if (a.Update) {
          const u = a.Update,
            row = rows.get(key(u.Key.PK, u.Key.SK)),
            v = u.ExpressionAttributeValues;
          if (u.UpdateExpression.includes('REMOVE revocationState')) {
            row.version = v[':next'];
            delete row.revocationState;
            delete row.revocationOperationId;
          } else if (v[':state'] && v[':next'] !== undefined) {
            row.version = v[':next'];
            row.revocationState = 'fenced';
            row.revocationOperationId = v[':op'];
          } else if (v[':released']) {
            row.status = 'released';
          } else if (v[':deleted']) row.status = 'sadhana-deleted';
        }
      }
      return {};
    }
    throw Error('Unexpected ' + command.constructor.name);
  });
  return {
    rows,
    put,
    get,
    marker,
    student,
    family,
    website,
    writes,
    failReset: () => {
      resetFails = true;
    },
    allowReset: () => {
      resetFails = false;
    },
    failWrite: () => {
      conflict = true;
    },
  };
}

test('revocation checks dependencies, fences and deletes only owned records, then retries website reset', async (t) => {
  const f = fixture(t);
  assert.equal((await previewWebsiteRevocation(registrationId)).canRevoke, true);
  f.put({ PK: 'PRACTICE#one', SK: 'META', studentId });
  assert.match(
    (await previewWebsiteRevocation(registrationId)).blockers.join(' '),
    /Dependent record/,
  );
  await assert.rejects(revokeWebsiteImport(registrationId, 'admin', 'REVOKE'), { status: 409 });
  assert.equal(f.writes.length, 0);
  f.rows.delete(key('PRACTICE#one', 'META'));
  f.failReset();
  const pending = await revokeWebsiteImport(registrationId, 'admin', 'REVOKE');
  assert.equal(pending.status, 'website-reset-pending');
  assert.equal(f.get(f.student.PK, f.student.SK), undefined);
  assert.equal(f.get(f.family.PK, f.family.SK), undefined);
  assert.equal(f.writes.length, 2);
  assert.ok(f.writes[0][1].Update.ConditionExpression.includes('attribute_not_exists'));
  assert.ok(f.writes[1].some((a: any) => a.Put?.Item.type === 'WEBSITE_IMPORT_REVOKED_SADHANA'));
  f.allowReset();
  assert.equal((await revokeWebsiteImport(registrationId, 'admin', 'REVOKE')).status, 'completed');
  const repeated = await revokeWebsiteImport(registrationId, 'admin', 'REVOKE');
  assert.ok('alreadyRevoked' in repeated && repeated.alreadyRevoked);
});

test('interrupted fence can be released only by its owner without deleting records', async (t) => {
  const f = fixture(t);
  const op = 'REVOKE-test';
  f.student.version = 2;
  Object.assign(f.student, { revocationState: 'fenced', revocationOperationId: op });
  f.put({
    PK: 'OPS#GLOBAL#WEB_IMPORT',
    SK: 'REVOKE#' + registrationId,
    status: 'fenced',
    operationId: op,
    actorSub: 'admin',
    familyId,
    studentVersions: { [studentId]: 1 },
  });
  await assert.rejects(cancelFencedWebsiteRevocation(registrationId, 'other', 'CANCEL'), {
    status: 409,
  });
  await assert.rejects(cancelFencedWebsiteRevocation(registrationId, 'admin', 'wrong'), {
    status: 400,
  });
  const result = await cancelFencedWebsiteRevocation(registrationId, 'admin', 'CANCEL');
  assert.equal(result.status, 'released');
  assert.equal(f.student.version, 3);
  assert.equal(f.get(f.student.PK, f.student.SK).revocationState, undefined);
  assert.equal(f.get(f.family.PK, f.family.SK), f.family);
});

test('fails closed on stale mapping, disabled execution and concurrent writes', async (t) => {
  const f = fixture(t);
  f.website.sadhanaImport.familyId = 'OTHER';
  assert.match((await previewWebsiteRevocation(registrationId)).blockers.join(' '), /mapping/);
  await assert.rejects(revokeWebsiteImport(registrationId, 'admin', 'REVOKE'), { status: 409 });
  f.website.sadhanaImport.familyId = familyId;
  process.env.SADHANA_ENABLE_REVOKE_EXECUTION = 'false';
  await assert.rejects(revokeWebsiteImport(registrationId, 'admin', 'REVOKE'), { status: 503 });
  process.env.SADHANA_ENABLE_REVOKE_EXECUTION = 'true';
  f.failWrite();
  await assert.rejects(revokeWebsiteImport(registrationId, 'admin', 'REVOKE'), { status: 409 });
  assert.equal(f.get(f.student.PK, f.student.SK), f.student);
});
