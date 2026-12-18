import test from 'node:test';
import assert from 'node:assert/strict';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { importApprovedWebsiteRegistration } from '../websiteRegistrationImport.ts';
import { getParentAccessStatus } from '../parentAccessProvisioning.ts';

function fixture(t: any) {
  const keys = [
    'SADHANA_TABLE_NAME',
    'SADHANA_DATA_MODE',
    'SADHANA_ENTITY_STAGE',
    'RAAGASUDHA_REGISTRATIONS_API_URL',
    'SADHANA_PARENT_PROVISIONING_ENABLED',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_SESSION_TOKEN',
  ] as const;
  const previous = keys.map((k) => process.env[k]);
  Object.assign(process.env, {
    SADHANA_TABLE_NAME: 'offline',
    SADHANA_DATA_MODE: 'single',
    SADHANA_ENTITY_STAGE: 'dev',
    RAAGASUDHA_REGISTRATIONS_API_URL: 'https://ruaignd57e.execute-api.us-east-1.amazonaws.com',
    SADHANA_PARENT_PROVISIONING_ENABLED: 'false',
    AWS_ACCESS_KEY_ID: 'test-access',
    AWS_SECRET_ACCESS_KEY: 'test-secret',
  });
  delete process.env.AWS_SESSION_TOKEN;
  t.after(() =>
    keys.forEach((key, i) => {
      if (previous[i] === undefined) delete process.env[key];
      else process.env[key] = previous[i];
    }),
  );
  const registration: any = {
    registrationId: 'RS-TEST-ONE',
    reviewStatus: 'approved',
    primaryContactPersonId: 'parent',
    preferredLocationId: 'LOC-NEWCASTLE',
    people: [
      {
        personId: 'parent',
        fullName: 'Parent One',
        email: 'PARENT@example.test',
        phone: '+447700900123',
        roles: ['guardian'],
        address: { city: 'Durham' },
      },
      { personId: 'child', fullName: 'Child One', dateOfBirth: '2015-02-03', roles: ['student'] },
    ],
    students: [
      {
        personId: 'child',
        studentType: 'child',
        contactPreferences: { phoneSource: 'guardian', addressSource: 'guardian' },
        foodAllergies: { status: 'none' },
      },
    ],
  };
  const rows: any[] = [];
  const requests: { url: string; options: any }[] = [];
  const transactions: any[][] = [];
  const counters = new Map<string, number>();
  let syncFails = false,
    conflict = false;
  t.mock.method(globalThis, 'fetch', async (url: string, options: any) => {
    requests.push({ url, options });
    if (options.method === 'PATCH') {
      if (syncFails) return new Response('{}', { status: 503 });
      registration.sadhanaImport = JSON.parse(new TextDecoder().decode(options.body)).sadhanaImport;
      return new Response(null, { status: 204 });
    }
    return Response.json({ registration });
  });
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    const i = command.input;
    if (command.constructor.name === 'GetCommand')
      return { Item: rows.find((r) => r.PK === i.Key.PK && r.SK === i.Key.SK) };
    if (command.constructor.name === 'QueryCommand')
      return { Items: rows.filter((r) => r.PK === i.ExpressionAttributeValues[':pk']) };
    if (command.constructor.name === 'UpdateCommand') {
      if (i.Key.PK === 'OPS#raaga#COUNTERS') {
        const value = (counters.get(i.Key.SK) || 0) + 1;
        counters.set(i.Key.SK, value);
        return { Attributes: { value } };
      }
      const row = rows.find((r) => r.PK === i.Key.PK && r.SK === i.Key.SK);
      if (row && !row.parentAccessStatus)
        row.parentAccessStatus = i.ExpressionAttributeValues[':queued'];
      return {};
    }
    if (command.constructor.name === 'TransactWriteCommand') {
      if (conflict)
        throw Object.assign(Error('conflict'), { name: 'TransactionCanceledException' });
      transactions.push(i.TransactItems);
      for (const action of i.TransactItems) if (action.Put) rows.push(action.Put.Item);
      return {};
    }
    throw Error('Unexpected command ' + command.constructor.name);
  });
  return {
    registration,
    rows,
    requests,
    transactions,
    counters,
    failSync: () => {
      syncFails = true;
    },
    failTransaction: () => {
      conflict = true;
    },
  };
}

test('approved website intake imports once, preserves contact inheritance and retries sync only', async (t) => {
  const f = fixture(t);
  const preview = await importApprovedWebsiteRegistration('RS-TEST-ONE', 'admin', {
    preview: true,
  });
  assert.equal(
    'requiresFamilyConfirmation' in preview && preview.requiresFamilyConfirmation,
    false,
  );
  assert.equal(f.counters.size, 0);
  f.failSync();
  t.mock.method(console, 'error', () => {});
  const result = await importApprovedWebsiteRegistration('RS-TEST-ONE', 'admin');
  assert.ok('alreadyImported' in result);
  assert.equal(result.alreadyImported, false);
  assert.equal(result.websiteSynced, false);
  assert.equal(f.transactions.length, 1);
  const child = f.rows.find((r) => r.PK === 'OPS#GLOBAL#STUDENT');
  assert.equal(child.email, 'parent@example.test');
  assert.equal(child.phone, '+447700900123');
  assert.equal(child.location, 'Newcastle');
  assert.equal(child.rollNumber, '001-001');
  assert.equal(child.contactAddress.city, 'Durham');
  const retry = await importApprovedWebsiteRegistration('RS-TEST-ONE', 'admin');
  assert.ok('alreadyImported' in retry);
  assert.equal(retry.alreadyImported, true);
  assert.equal(f.transactions.length, 1);
  assert.equal((await getParentAccessStatus('RS-TEST-ONE')).imported, true);
  assert.ok(f.requests.every((r) => r.options.redirect === 'error'));
});

test('unapproved, duplicate, invalid and ambiguous intake stops before allocation', async (t) => {
  const f = fixture(t);
  await assert.rejects(() => importApprovedWebsiteRegistration('../bad', 'admin'), { status: 400 });
  f.registration.reviewStatus = 'pending';
  await assert.rejects(() => importApprovedWebsiteRegistration('RS-TEST-ONE', 'admin'), {
    status: 409,
  });
  f.registration.reviewStatus = 'approved';
  f.registration.people[0].phone = 'not a phone';
  await assert.rejects(() => importApprovedWebsiteRegistration('RS-TEST-ONE', 'admin'), {
    status: 422,
  });
  f.registration.people[0].phone = '+447700900123';
  f.rows.push({
    PK: 'OPS#GLOBAL#STUDENT',
    SK: 'ITEM#existing',
    name: 'Child One',
    dateOfBirth: '2015-02-03',
  });
  await assert.rejects(
    () => importApprovedWebsiteRegistration('RS-TEST-ONE', 'admin'),
    /Possible existing student/,
  );
  f.rows.pop();
  f.rows.push({
    PK: 'OPS#GLOBAL#FAMILY',
    SK: 'ITEM#family',
    id: 'FAMILY-ONE',
    familyNumber: '012',
    phone: '+447700900123',
    institution: 'raaga',
    version: 1,
    parentName: 'Parent One',
  });
  const preview = await importApprovedWebsiteRegistration('RS-TEST-ONE', 'admin', {
    preview: true,
  });
  assert.ok('requiresFamilyConfirmation' in preview && preview.requiresFamilyConfirmation);
  await assert.rejects(
    () => importApprovedWebsiteRegistration('RS-TEST-ONE', 'admin'),
    /confirm the family/,
  );
  assert.equal(f.counters.size, 0);
  assert.equal(f.transactions.length, 0);
});

test('confirmed family reuse and transactional conflicts remain guarded', async (t) => {
  const f = fixture(t);
  f.rows.push({
    PK: 'OPS#GLOBAL#FAMILY',
    SK: 'ITEM#family',
    id: 'FAMILY-ONE',
    familyNumber: '012',
    phone: '+447700900123',
    institution: 'raaga',
    version: 3,
  });
  f.failTransaction();
  await assert.rejects(
    () => importApprovedWebsiteRegistration('RS-TEST-ONE', 'admin', { linkFamilyId: 'FAMILY-ONE' }),
    { status: 409 },
  );
  assert.equal(f.counters.get('FAMILY'), undefined);
  assert.equal(f.counters.get('STUDENT'), 1);
  assert.equal(f.transactions.length, 0);
});
