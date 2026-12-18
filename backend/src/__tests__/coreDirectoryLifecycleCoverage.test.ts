import test from 'node:test';
import assert from 'node:assert/strict';
import { GetCommand, QueryCommand, ScanCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { makeM10CoreWriteService } from '../coreWriteService.ts';

const admin = { sub: 'admin-test', 'cognito:groups': ['raagasudha-admin'] };
function fixture() {
  const family = {
    familyId: 'family_test',
    institutionIds: ['raaga'],
    status: 'active',
    version: 2,
    primaryContactPersonId: 'guardian_test',
  };
  const guardian: any = {
    personId: 'guardian_test',
    familyId: family.familyId,
    institutionIds: ['raaga'],
    personTypes: ['guardian'],
    status: 'active',
    version: 3,
    displayName: 'Parent Test',
    phone: '+447700900111',
    email: 'parent@example.test',
  };
  const student: any = {
    personId: 'student_test',
    familyId: family.familyId,
    institutionIds: ['raaga'],
    personTypes: ['student'],
    status: 'active',
    version: 2,
    displayName: 'Student Test',
    phone: guardian.phone,
    studentProfile: { rollNumbers: { raaga: 'RS-004' } },
  };
  const cls = {
    classId: 'class_test',
    institutionId: 'raaga',
    status: 'active',
    version: 2,
    name: 'Music',
  };
  const state: any = {
    family,
    guardian,
    student,
    cls,
    people: [guardian, student],
    counters: {},
    enrolments: [],
    links: [],
    transactions: [],
    fail: false,
  };
  const db = {
    async send(command: any) {
      const input = command.input;
      if (command instanceof GetCommand) {
        const key = input.Key;
        if (key.familyId) return { Item: key.familyId === family.familyId ? family : undefined };
        if (key.personId)
          return { Item: state.people.find((p: any) => p.personId === key.personId) };
        if (key.classId) return { Item: key.classId === cls.classId ? cls : undefined };
        if (key.counterId) return { Item: state.counters[key.counterId] };
        throw Error('Unexpected key ' + JSON.stringify(key));
      }
      if (command instanceof ScanCommand) return { Items: state.people };
      if (command instanceof QueryCommand)
        return {
          Items:
            input.IndexName === 'FamilyMembersIndex' || input.IndexName === 'StudentGuardiansIndex'
              ? state.links
              : state.enrolments,
        };
      if (command instanceof TransactWriteCommand) {
        if (state.fail)
          throw Object.assign(Error('conditional race'), { name: 'TransactionCanceledException' });
        state.transactions.push(input.TransactItems);
        return {};
      }
      throw Error('Unexpected ' + command.constructor.name);
    },
  };
  return { state, service: makeM10CoreWriteService(db) };
}

test('family registration creates inherited and independent contacts plus pending links atomically', async () => {
  const { state, service } = fixture();
  const result = await service.registerFamily('raaga', admin, {
    parentName: 'New Parent',
    email: 'NEW@example.test',
    phone: '+447700900222',
    location: 'Durham',
    members: [
      { name: 'Child One', relationship: 'child' },
      {
        name: 'Child Two',
        relationship: 'child',
        phone: '+447700900333',
        email: 'child@example.test',
      },
      {
        name: 'New Parent',
        relationship: 'parent_guardian',
        phone: '+447700900222',
        email: 'new@example.test',
      },
    ],
  });
  assert.equal(result.students.length, 3);
  const writes = state.transactions[0];
  const people = writes
    .filter((a: any) => a.Put?.TableName.endsWith('-people'))
    .map((a: any) => a.Put.Item);
  assert.equal(people.length, 3);
  assert.equal(
    people.find((p: any) => p.displayName === 'Child One').studentProfile.contactPreferences
      .phoneSource,
    'guardian',
  );
  assert.equal(people.find((p: any) => p.displayName === 'Child Two').phone, '+447700900333');
  assert.deepEqual(people.find((p: any) => p.displayName === 'New Parent').personTypes, [
    'guardian',
    'student',
  ]);
  assert.equal(writes.filter((a: any) => a.Put?.Item?.accessStatus === 'pending').length, 2);
  assert.equal(
    writes.find((a: any) => a.Update?.Key.counterId === 'raaga#STUDENT_ROLL').Update
      .ExpressionAttributeValues[':next'],
    3,
  );
  assert.ok(writes.some((a: any) => a.Put?.Item?.action === 'ACADEMY_FAMILY_CREATED'));
});

test('family registration rejects duplicates and mismatched adult identity before writing', async () => {
  for (const members of [
    [{ name: 'Child One' }, { name: ' child   one ' }],
    [
      {
        name: 'Other Parent',
        relationship: 'parent_guardian',
        email: 'new@example.test',
        phone: '+447700900222',
      },
    ],
    [{ name: 'Child One', email: 'parent@example.test' }],
  ]) {
    const { state, service } = fixture();
    await assert.rejects(
      service.registerFamily('raaga', admin, {
        parentName: 'New Parent',
        email: 'new@example.test',
        phone: '+447700900222',
        members,
      }),
      (error: any) => [400, 409].includes(error.status),
    );
    assert.equal(state.transactions.length, 0);
  }
});

test('adding an existing guardian as a learner preserves identity and reconciles academy rolls', async () => {
  const { state, service } = fixture();
  const selection = {
    familyId: 'family_test',
    existingPersonRole: 'primary_guardian',
    relationship: 'parent_guardian',
  };
  const added = await service.registerExistingGuardianAsStudent('raaga', admin, selection);
  assert.equal(added.id, state.guardian.personId);
  assert.equal(added.rollNumber, 'RS-001');
  assert.equal(added.alreadyRegistered, false);
  const updated = state.transactions[0].find(
    (a: any) =>
      a.Put?.TableName.endsWith('-people') && a.Put?.Item?.personId === state.guardian.personId,
  ).Put.Item;
  assert.deepEqual(updated.personTypes, ['guardian', 'student']);
  state.people[0] = updated;
  assert.equal(
    (await service.registerExistingGuardianAsStudent('raaga', admin, selection)).alreadyRegistered,
    true,
  );
  assert.equal(state.transactions.length, 1);
  updated.studentProfile.rollNumbers = { sruti: 'RS-001' };
  const reconciled = await service.registerExistingGuardianAsStudent('raaga', admin, selection);
  assert.equal(reconciled.alreadyRegistered, false);
  assert.equal(state.transactions[1].length, 3);
  updated.studentProfile.rollNumbers = { sruti: 'SR-999' };
  await assert.rejects(service.registerExistingGuardianAsStudent('raaga', admin, selection), {
    status: 409,
  });
});

test('independent adult intake creates a separate family and rejects existing contacts', async () => {
  const { state, service } = fixture();
  const draft = {
    name: 'Adult Learner',
    email: 'adult@example.test',
    phone: '+447700900444',
    registrationType: 'independent',
    adultConfirmed: true,
    createdIn: 'raaga',
  };
  const result = await service.create('students', 'raaga', admin, draft);
  assert.ok('rollNumber' in result);
  assert.equal(result.rollNumber, 'RS-001');
  const writes = state.transactions[0];
  const person = writes.find((a: any) => a.Put?.TableName.endsWith('-people')).Put.Item;
  assert.deepEqual(person.personTypes, ['guardian', 'student']);
  assert.ok(writes.some((a: any) => a.Put?.TableName.endsWith('-families')));
  assert.equal(
    writes.some((a: any) => a.Put?.TableName.endsWith('-family-links')),
    false,
  );
  await assert.rejects(
    service.create('students', 'raaga', admin, { ...draft, email: 'parent@example.test' }),
    { status: 409 },
  );
  assert.equal(state.transactions.length, 1);
});

test('canonical student edits preserve roles and opt out of inherited phone when changed', async () => {
  const { state, service } = fixture();
  state.student.studentProfile.contactPreferences = {
    phoneSource: 'guardian',
    guardianPersonId: 'guardian_test',
  };
  const result = await service.update('students', 'raaga', admin, 'student_test', {
    expectedVersion: 2,
    name: 'Updated Student',
    phone: '+447700900555',
    email: 'NEW@example.test',
    relationship: 'child',
  });
  assert.equal(result.version, 3);
  assert.equal(result.email, 'new@example.test');
  assert.equal(result.studentProfile.contactPreferences.phoneSource, 'student');
  assert.deepEqual(result.personTypes, ['student']);
  assert.equal(state.transactions[0][1].Put.Item.action, 'ACADEMY_STUDENTS_UPDATED');
  await assert.rejects(
    service.update('students', 'raaga', admin, 'student_test', {
      expectedVersion: 2,
      relationship: 'parent_guardian',
      name: 'Other',
    }),
    { status: 409 },
  );
  state.fail = true;
  await assert.rejects(
    service.update('students', 'raaga', admin, 'student_test', {
      expectedVersion: 2,
      name: 'Other',
    }),
    { status: 409 },
  );
});

test('enrolment dates can change while student and class identities remain immutable', async () => {
  const { state, service } = fixture();
  state.enrolment = {
    enrolmentId: 'enrol_test',
    institutionId: 'raaga',
    studentId: 'student_test',
    classId: 'class_test',
    startDate: '2027-01-01',
    endDate: '',
    status: 'active',
    version: 2,
  };
  const original = state.enrolment;
  // Supply the canonical enrolment through the same injected storage interface.
  const db = {
    async send(command: any) {
      if (command instanceof GetCommand) return { Item: original };
      if (command instanceof TransactWriteCommand) {
        state.transactions.push(command.input.TransactItems);
        return {};
      }
      throw Error('Unexpected command');
    },
  };
  const writer = makeM10CoreWriteService(db);
  const result = await writer.update('enrolments', 'raaga', admin, 'enrol_test', {
    expectedVersion: 2,
    endDate: '2027-12-31',
  });
  assert.equal(result.endDate, '2027-12-31');
  assert.equal(state.transactions[0][0].Put.Item.version, 3);
  await assert.rejects(
    writer.update('enrolments', 'raaga', admin, 'enrol_test', {
      expectedVersion: 2,
      studentId: 'another_student',
    }),
    { status: 409 },
  );
  assert.equal(state.transactions.length, 1);
});
