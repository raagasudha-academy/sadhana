import test from 'node:test';
import assert from 'node:assert/strict';
import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { makeVerifiedPhoneSync } from '../verifiedPhoneSync.ts';

process.env.SADHANA_ENTITY_STAGE = 'test';
process.env.SADHANA_ENTITY_TABLE_SET = 'm9';

const sub = 'a458b498-d081-701f-5f50-0ba44d362069';
const email = 'parent@example.com';
const phone = '+447700900999';
const guardian = {
  personId: 'per_guardian',
  cognitoSub: sub,
  email,
  phone: '+447700900111',
  familyId: 'fam_one',
  status: 'active',
  personTypes: ['guardian'],
  institutionIds: ['sruti'],
  version: 3,
};
const family = {
  familyId: 'fam_one',
  primaryContactPersonId: guardian.personId,
  institutionIds: ['sruti'],
  email,
  phone: '',
  status: 'active',
  version: 4,
};
const inheritedStudent = {
  personId: 'per_child_guardian_phone',
  familyId: family.familyId,
  phone: guardian.phone,
  status: 'active',
  personTypes: ['student'],
  institutionIds: ['sruti'],
  version: 2,
  studentProfile: { contactPreferences: { phoneSource: 'guardian' } },
};
const ownPhoneStudent = {
  personId: 'per_child_own_phone',
  familyId: family.familyId,
  phone: '+447700900222',
  status: 'active',
  personTypes: ['student'],
  institutionIds: ['sruti'],
  version: 2,
  studentProfile: { contactPreferences: { phoneSource: 'student' } },
};
const links = [
  {
    linkId: 'link_guardian_phone',
    familyId: family.familyId,
    guardianPersonId: guardian.personId,
    studentId: inheritedStudent.personId,
    institutionId: 'sruti',
    accessStatus: 'approved',
    relationshipVerified: true,
  },
  {
    linkId: 'link_student_phone',
    familyId: family.familyId,
    guardianPersonId: guardian.personId,
    studentId: ownPhoneStudent.personId,
    institutionId: 'sruti',
    accessStatus: 'approved',
    relationshipVerified: true,
  },
];

function fixture(occupied = false, memberships = ['sruti']) {
  const transactions: any[] = [];
  const testGuardian = { ...guardian, institutionIds: memberships };
  const testFamily = { ...family, institutionIds: memberships };
  const testInheritedStudent = { ...inheritedStudent, institutionIds: memberships };
  const testOwnPhoneStudent = { ...ownPhoneStudent, institutionIds: memberships };
  const testLinks = memberships.flatMap((institutionId) =>
    links.map((link) => ({ ...link, linkId: `${link.linkId}_${institutionId}`, institutionId })),
  );
  const db = {
    async send(command: any) {
      if (command instanceof QueryCommand) {
        if (command.input.IndexName === 'CognitoIdentityIndex')
          return { Items: [{ personId: guardian.personId }] };
        if (command.input.IndexName === 'FamilyMembersIndex') return { Items: testLinks };
      }
      if (command instanceof GetCommand) {
        const key = command.input.Key;
        if (key.personId === guardian.personId) return { Item: testGuardian };
        if (key.personId === inheritedStudent.personId) return { Item: testInheritedStudent };
        if (key.personId === ownPhoneStudent.personId) return { Item: testOwnPhoneStudent };
        if (key.familyId === family.familyId) return { Item: testFamily };
        if (testLinks.some((l) => key.linkId === l.linkId))
          return { Item: testLinks.find((l) => key.linkId === l.linkId) };
        if (key.counterId === `FAMILY_PHONE#sruti#${phone}` && occupied)
          return { Item: { familyId: 'fam_other', personId: 'per_other' } };
        return {};
      }
      if (command instanceof TransactWriteCommand) {
        transactions.push(command.input.TransactItems);
        return {};
      }
      throw Error(`Unexpected command ${command.constructor.name}`);
    },
  };
  return { service: makeVerifiedPhoneSync(db), transactions };
}

test('phone state flags a guardian profile with unsynced family contact', async () => {
  const { service } = fixture();
  assert.deepEqual(await service.phoneState(sub, email, guardian.phone, true), {
    hasGuardianProfile: true,
    phoneSyncRequired: true,
    phoneVerificationRequired: false,
    registeredPhone: guardian.phone,
  });
});

test('new sign-ins without an imported family can still be prompted to verify their phone', async () => {
  const service = makeVerifiedPhoneSync({
    async send(command: any) {
      if (command instanceof QueryCommand) return { Items: [] };
      throw Error(`Unexpected command ${command.constructor.name}`);
    },
  });
  assert.deepEqual(await service.phoneState(sub, email, '', false), {
    hasGuardianProfile: false,
    phoneSyncRequired: false,
    phoneVerificationRequired: true,
    registeredPhone: '',
  });
});

test('verified sync updates guardian, family, and inherited child but preserves student-owned phone', async () => {
  const { service, transactions } = fixture();
  const result = await service.sync(sub, email, phone);
  assert.deepEqual(result, { updatedFamilies: 1, updatedPeople: 2, eligible: true });
  const writes = transactions.flat();
  const people = writes.filter((x) => x.Put?.TableName.endsWith('-people'));
  const families = writes.filter((x) => x.Put?.TableName.endsWith('-families'));
  assert.equal(people.length, 2);
  assert.deepEqual(
    people.map((x) => x.Put.Item.personId).sort(),
    [guardian.personId, inheritedStudent.personId].sort(),
  );
  assert.equal(
    people.find((x) => x.Put.Item.personId === inheritedStudent.personId).Put.Item.phone,
    phone,
  );
  assert.equal(
    people.some((x) => x.Put?.Item.personId === ownPhoneStudent.personId),
    false,
  );
  assert.equal(families.length, 1);
  assert.equal(families[0].Put.Item.phone, phone);
  assert.ok(writes.some((x) => x.Put?.Item.sequenceType === 'FAMILY_PHONE_GUARD'));
  assert.ok(writes.some((x) => x.Put?.Item.action === 'GUARDIAN_PHONE_VERIFIED_AND_SYNCED'));
});

test('verified sync updates a family shared across both academies only once', async () => {
  const { service, transactions } = fixture(false, ['raaga', 'sruti']);
  const result = await service.sync(sub, email, phone);
  assert.deepEqual(result, { updatedFamilies: 1, updatedPeople: 2, eligible: true });
  assert.equal(transactions.length, 1);
  const writes = transactions.flat();
  const people = writes.filter((x) => x.Put?.TableName.endsWith('-people'));
  const families = writes.filter((x) => x.Put?.TableName.endsWith('-families'));
  assert.equal(people.length, 2);
  assert.equal(families.length, 1);
  assert.deepEqual(
    writes
      .filter((x) => x.Put?.Item.sequenceType === 'FAMILY_PHONE_GUARD')
      .map((x) => x.Put.Item.institutionId)
      .sort(),
    ['raaga', 'sruti'],
  );
  assert.deepEqual(
    writes
      .filter((x) => x.Put?.Item.action === 'GUARDIAN_PHONE_VERIFIED_AND_SYNCED')
      .map((x) => x.Put.Item.institutionId)
      .sort(),
    ['raaga', 'sruti'],
  );
});

test('phone sync refuses an academy phone already guarded by another family before writing', async () => {
  const { service, transactions } = fixture(true);
  await assert.rejects(
    () => service.sync(sub, email, phone),
    (error: any) => error.status === 409,
  );
  assert.equal(transactions.length, 0);
});
