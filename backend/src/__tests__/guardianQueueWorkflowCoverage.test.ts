import test from 'node:test';
import assert from 'node:assert/strict';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import {
  enqueueImportedGuardianReviews,
  isVerifiedSelfCandidate,
  matchesImportedPerson,
} from '../guardianQueue.ts';

const registrationId = 'RS-TEST-ONE';
const sub = '11111111-1111-4111-8111-111111111111';
const adultId = 'STUDENT-22222222-2222-4222-8222-222222222222';
const childId = 'STUDENT-33333333-3333-4333-8333-333333333333';
function fixture(t: any) {
  const keys = [
    'SADHANA_TABLE_NAME',
    'SADHANA_ENTITY_STAGE',
    'RAAGASUDHA_REGISTRATIONS_API_URL',
    'SADHANA_COGNITO_USER_POOL_ID',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_SESSION_TOKEN',
  ];
  const old = keys.map((k) => process.env[k]);
  Object.assign(process.env, {
    SADHANA_TABLE_NAME: 'offline',
    SADHANA_ENTITY_STAGE: 'dev',
    RAAGASUDHA_REGISTRATIONS_API_URL: 'https://ruaignd57e.execute-api.us-east-1.amazonaws.com',
    SADHANA_COGNITO_USER_POOL_ID: 'test-pool',
    AWS_ACCESS_KEY_ID: 'test',
    AWS_SECRET_ACCESS_KEY: 'test',
  });
  delete process.env.AWS_SESSION_TOKEN;
  t.after(() =>
    keys.forEach((k, i) =>
      old[i] === undefined ? delete process.env[k] : (process.env[k] = old[i]),
    ),
  );
  const website: any = {
    registrationId,
    reviewStatus: 'approved',
    primaryContactPersonId: 'adult',
    applicantPersonIds: ['adult'],
    people: [
      {
        personId: 'adult',
        fullName: 'Alex Parent',
        email: 'alex@example.org',
        dateOfBirth: '1985-02-03',
      },
      { personId: 'child', fullName: 'Sam Child', dateOfBirth: '2015-02-03' },
    ],
    students: [
      { personId: 'adult', studentType: 'adult' },
      { personId: 'child', studentType: 'child' },
    ],
    sadhanaImport: {
      status: 'imported',
      familyId: 'FAMILY-ONE',
      studentIds: { adult: adultId, child: childId },
    },
  };
  const students: any[] = [
    {
      id: adultId,
      name: 'Alex Parent',
      email: 'alex@example.org',
      familyId: 'FAMILY-ONE',
      dateOfBirth: '1985-02-03',
      sourceWebsiteRegistrationId: registrationId,
      sourcePersonId: 'adult',
      relationship: 'self',
      adultConfirmed: true,
    },
    {
      id: childId,
      name: 'Sam Child',
      familyId: 'FAMILY-ONE',
      dateOfBirth: '2015-02-03',
      sourceWebsiteRegistrationId: registrationId,
      sourcePersonId: 'child',
      relationship: 'parent_guardian',
    },
  ];
  const marker = {
    parentAccountSub: sub,
    parentAccessStatus: 'ACTIVE',
    familyId: 'FAMILY-ONE',
    studentIds: { adult: adultId, child: childId },
  };
  const links: any[] = [];
  const audit: any[] = [];
  let verified = true;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ registration: website }));
  t.mock.method(CognitoIdentityProviderClient.prototype, 'send', async (c: any) => {
    assert.equal(c.input.UserPoolId, 'test-pool');
    return {
      Users: [
        {
          Enabled: true,
          Attributes: [
            { Name: 'sub', Value: sub },
            { Name: 'email', Value: 'alex@example.org' },
            { Name: 'email_verified', Value: String(verified) },
          ],
        },
      ],
    };
  });
  const add = (r: any) => {
    if (r.PK.startsWith('ACCESS#')) {
      if (links.some((x) => x.PK === r.PK && x.SK === r.SK))
        throw Object.assign(Error('exists'), { name: 'ConditionalCheckFailedException' });
      links.push(r);
    } else audit.push(r);
  };
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (c: any) => {
    const i = c.input;
    switch (c.constructor.name) {
      case 'GetCommand':
        if (i.Key.PK.includes('WEB_IMPORT')) return { Item: marker };
        if (i.Key.PK.includes('GLOBAL#STUDENT'))
          return { Item: students.find((s) => 'ITEM#' + s.id === i.Key.SK) };
        return { Item: links.find((r) => r.PK === i.Key.PK && r.SK === i.Key.SK) };
      case 'PutCommand':
        add(i.Item);
        return {};
      case 'TransactWriteCommand':
        for (const a of i.TransactItems) {
          if (a.Put) add(a.Put.Item);
          if (a.Update) {
            const row = links.find((r) => r.PK === a.Update.Key.PK && r.SK === a.Update.Key.SK);
            const v = a.Update.ExpressionAttributeValues;
            Object.assign(row, {
              status: v[':approved'],
              kind: v[':student'],
              version: v[':next'],
            });
          }
        }
        return {};
      default:
        throw Error(c.constructor.name);
    }
  });
  return {
    website,
    students,
    marker,
    links,
    audit,
    unverify: () => {
      verified = false;
    },
  };
}

test('verified adult gets self access while child waits for independent review; retry is idempotent', async (t) => {
  const f = fixture(t);
  const first = await enqueueImportedGuardianReviews(registrationId);
  assert.equal(first.selfApproved, 1);
  assert.equal(first.queued, 1);
  assert.deepEqual(
    f.links.map((r) => [r.studentId, r.kind, r.status]),
    [
      [adultId, 'student', 'approved'],
      [childId, 'guardian', 'pending'],
    ],
  );
  assert.equal(f.audit[0].action, 'verifiedSelfStudentAccess');
  const retry = await enqueueImportedGuardianReviews(registrationId);
  assert.equal(retry.alreadyExists, 2);
  assert.equal(f.links.length, 2);
});

test('unverified email and changed import ownership fail closed', async (t) => {
  const f = fixture(t);
  f.unverify();
  const result = await enqueueImportedGuardianReviews(registrationId);
  assert.equal(result.selfApproved, 0);
  assert.equal(result.queued, 2);
  assert.ok(f.links.every((r) => r.status === 'pending'));
  f.website.sadhanaImport.familyId = 'FAMILY-OTHER';
  await assert.rejects(enqueueImportedGuardianReviews(registrationId), /mapping differs/);
  assert.equal(f.links.length, 2);
  f.website.sadhanaImport.familyId = 'FAMILY-ONE';
  f.students[1].sourcePersonId = 'another-person';
  await assert.rejects(enqueueImportedGuardianReviews(registrationId), /ownership mismatch/);
});

test('identity evidence rejects names-only matches, mismatched email and unapproved parent accounts', async (t) => {
  const f = fixture(t);
  assert.equal(isVerifiedSelfCandidate(f.students[0], f.website, 'other@example.org'), false);
  assert.equal(
    matchesImportedPerson(
      f.students[1],
      f.website,
      registrationId,
      'FAMILY-OTHER',
      'child',
      childId,
      null,
    ),
    false,
  );
  f.marker.parentAccessStatus = 'PENDING';
  await assert.rejects(enqueueImportedGuardianReviews(registrationId), /not ready/);
  await assert.rejects(enqueueImportedGuardianReviews('../bad'), /Invalid registration/);
  assert.equal(f.links.length, 0);
});

test('a pending system guardian request can be upgraded but a manual decision is protected', async (t) => {
  const f = fixture(t);
  const key = { PK: 'ACCESS#raaga#' + sub, SK: 'STUDENT#' + adultId };
  f.links.push({
    ...key,
    status: 'pending',
    kind: 'guardian',
    version: 3,
    requestedBy: 'system:website-import',
  });
  const result = await enqueueImportedGuardianReviews(registrationId);
  assert.equal(result.selfApproved, 1);
  assert.equal(f.links[0].version, 4);
  f.links[0].status = 'revoked';
  const retry = await enqueueImportedGuardianReviews(registrationId);
  assert.equal(retry.diagnostics[0].result, 'existing-request-protected');
  assert.equal(f.links[0].status, 'revoked');
});
