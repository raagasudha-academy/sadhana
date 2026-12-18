import test from 'node:test';
import assert from 'node:assert/strict';
import { makeFinalClassNotes } from '../finalClassNotes.ts';

function fixture(t: any) {
  const old = process.env.SADHANA_ENTITY_TABLE_SET;
  process.env.SADHANA_ENTITY_TABLE_SET = 'm9';
  t.after(() => {
    if (old === undefined) delete process.env.SADHANA_ENTITY_TABLE_SET;
    else process.env.SADHANA_ENTITY_TABLE_SET = old;
  });
  const tables: Record<string, any[]> = {
    people: [
      {
        personId: 'PERSON-STUDENT',
        cognitoSub: 'student-sub',
        status: 'active',
        personTypes: ['student'],
        institutionIds: ['sruti'],
        studentProfile: { rollNumbers: { sruti: 'S1' } },
      },
      {
        personId: 'PERSON-GUARDIAN',
        cognitoSub: 'guardian-sub',
        status: 'active',
        personTypes: ['guardian'],
        institutionIds: ['raaga'],
      },
    ],
    classes: [
      { classId: 'CLASS-ONE', institutionId: 'sruti', name: 'Chanting' },
      { classId: 'CLASS-OTHER', institutionId: 'raaga', name: 'Other' },
      { classId: 'CLASS-ARCHIVED', institutionId: 'sruti', archived: true },
    ],
    enrolments: [
      {
        studentId: 'PERSON-STUDENT',
        classId: 'CLASS-ONE',
        institutionId: 'sruti',
        status: 'active',
      },
      {
        studentId: 'PERSON-STUDENT',
        classId: 'CLASS-ARCHIVED',
        institutionId: 'sruti',
        status: 'active',
      },
    ],
    'family-links': [
      {
        linkId: 'LINK-ONE',
        guardianPersonId: 'PERSON-GUARDIAN',
        studentId: 'PERSON-STUDENT',
        institutionId: 'sruti',
        accessStatus: 'approved',
        relationshipVerified: true,
      },
    ],
    practice: [],
    audit: [],
  };
  let conflict = false;
  const service = makeFinalClassNotes({
    async send(command: any) {
      const i = command.input;
      const entity = (i.TableName || '').replace(/^sadhana-[^-]+-m9-/, '');
      const rows = tables[entity];
      if (command.constructor.name !== 'TransactWriteCommand')
        assert.ok(rows, 'unknown table ' + entity);
      switch (command.constructor.name) {
        case 'GetCommand':
          return { Item: rows.find((r) => Object.entries(i.Key).every(([k, v]) => r[k] === v)) };
        case 'ScanCommand':
          return { Items: rows };
        case 'QueryCommand':
          return {
            Items: rows.filter(
              (r) =>
                r.cognitoSub === i.ExpressionAttributeValues[':sub'] ||
                r.guardianPersonId === i.ExpressionAttributeValues[':guardian'],
            ),
          };
        case 'TransactWriteCommand':
          if (conflict)
            throw Object.assign(new Error('conflict'), { name: 'TransactionCanceledException' });
          for (const { Put } of i.TransactItems) {
            const name = Put.TableName.replace(/^sadhana-[^-]+-m9-/, '');
            const key = name === 'practice' ? 'practiceId' : 'auditId';
            const index = tables[name].findIndex((r) => r[key] === Put.Item[key]);
            if (index < 0) tables[name].push(Put.Item);
            else tables[name][index] = Put.Item;
          }
          return {};
        default:
          throw Error(command.constructor.name);
      }
    },
  });
  return {
    service,
    tables,
    failWrites: () => {
      conflict = true;
    },
  };
}

test('class notes create, edit and remain scoped to approved learners and guardians', async (t) => {
  const { service, tables } = fixture(t);
  const data = { classId: 'CLASS-ONE', date: '2027-01-05', note: '  Practise verse one  ' };
  const created = await service.save('sruti', 'teacher-sub', data);
  assert.equal(created.record.note, 'Practise verse one');
  assert.equal(tables.audit[0].action, 'classNoteCreate');
  await assert.rejects(service.save('sruti', 'teacher-sub', data), { status: 409 });
  const edited = await service.save(
    'sruti',
    'teacher-sub',
    { ...data, note: 'Verse two', expectedVersion: 1 },
    created.record.id,
  );
  assert.equal(edited.record.version, 2);
  assert.equal(tables.audit[1].action, 'classNoteEdit');
  assert.equal((await service.get('sruti', created.record.id))?.note, 'Verse two');
  assert.equal(await service.get('raaga', created.record.id), null);
  assert.equal(
    (await service.forLearner('sruti', { sub: 'student-sub' }, 'PERSON-STUDENT')).records[0]
      .className,
    'Chanting',
  );
  assert.equal(
    (await service.forLearner('sruti', { sub: 'guardian-sub' }, 'PERSON-STUDENT')).records.length,
    1,
  );
  tables['family-links'][0].accessStatus = 'revoked';
  await assert.rejects(service.forLearner('sruti', { sub: 'guardian-sub' }, 'PERSON-STUDENT'), {
    status: 403,
  });
});

test('class note validation, academy isolation and concurrent edit failures', async (t) => {
  const { service, failWrites } = fixture(t);
  const data = { classId: 'CLASS-ONE', date: '2027-01-05', note: 'Note' };
  await assert.rejects(service.save('sruti', '', data), { status: 401 });
  await assert.rejects(service.save('sruti', 'teacher-sub', { ...data, date: '2027-02-30' }), {
    status: 400,
  });
  await assert.rejects(service.save('sruti', 'teacher-sub', { ...data, note: '' }), {
    status: 400,
  });
  await assert.rejects(service.save('sruti', 'teacher-sub', { ...data, classId: 'CLASS-OTHER' }), {
    status: 404,
  });
  await assert.rejects(
    service.save('sruti', 'teacher-sub', { ...data, classId: 'CLASS-ARCHIVED' }),
    { status: 404 },
  );
  const created = await service.save('sruti', 'teacher-sub', data);
  await assert.rejects(
    service.save('sruti', 'teacher-sub', { ...data, expectedVersion: 0 }, created.record.id),
    { status: 409 },
  );
  await assert.rejects(
    service.save(
      'sruti',
      'teacher-sub',
      { ...data, date: '2027-01-06', expectedVersion: 1 },
      created.record.id,
    ),
    { status: 400 },
  );
  failWrites();
  await assert.rejects(
    service.save('sruti', 'teacher-sub', { ...data, expectedVersion: 1 }, created.record.id),
    { status: 409 },
  );
});
