import { entityTable } from './entityTables.mjs';
/** M10 guarded core-directory writes. M9 tables only. No Cognito grants, no PK/SK bridge. */
import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { ALLOWED_FIELDS, httpError, newId, permittedInstitutions, validate } from './model.ts';
import { guardianLinkId } from './websiteImportCore.mjs';
import { academyRoll } from './academyRoll.mjs';
import { makeLearnerActivityNotifications } from './learnerActivityNotifications.ts';
import { contactPreferenceLocation, legacyInheritedPhone } from './guardianPhoneInheritance.ts';
import type { InstitutionId, Claims } from './model.ts';

export type CoreEntity = 'families' | 'students' | 'enrolments';
type RecordValue = Record<string, any>;
export interface CoreDb {
  send(command: any): Promise<any>;
}
const table = (domain: string) => entityTable(domain);
const scope = (r: RecordValue, inst: InstitutionId) =>
  Array.isArray(r?.institutionIds) && r.institutionIds.includes(inst);
const text = (v: any) => typeof v === 'string' && v.length > 0;
const only = (x: RecordValue, keys: string[]) => {
  if (
    !x ||
    typeof x !== 'object' ||
    Array.isArray(x) ||
    Object.keys(x).some((k) => !keys.includes(k))
  )
    throw httpError(400, 'Unsupported or protected field.');
};
const names = (full: string) => {
  const pieces = full.trim().split(/\s+/);
  return { firstName: pieces[0], lastName: pieces.slice(1).join(' '), displayName: full };
};
const version = (v: unknown) => Number.isSafeInteger(v) && typeof v === 'number' && v >= 1;
const idok = (v: string) => typeof v === 'string' && /^[a-zA-Z0-9_#.:-]{1,180}$/.test(v);
const audit = (
  inst: InstitutionId,
  actor: string,
  action: string,
  resourceType: string,
  resourceId: string,
  now: string,
) => ({
  auditId: `aud_${randomUUID()}`,
  institutionId: inst,
  actorCognitoSub: actor,
  action,
  resourceType,
  resourceId,
  result: 'success',
  timestamp: now,
  schemaVersion: 1,
});
const put = (domain: string, item: RecordValue, key: string) => ({
  Put: {
    TableName: table(domain),
    Item: item,
    ConditionExpression: 'attribute_not_exists(#id)',
    ExpressionAttributeNames: { '#id': key },
  },
});
const check = (
  domain: string,
  key: RecordValue,
  condition: string,
  names: Record<string, string>,
  values: Record<string, any>,
) => ({
  ConditionCheck: {
    TableName: table(domain),
    Key: key,
    ConditionExpression: condition,
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
  },
});
const replace = (
  domain: string,
  key: RecordValue,
  item: RecordValue,
  condition: string,
  attrs: Record<string, string>,
  values: Record<string, any>,
) => ({
  Put: {
    TableName: table(domain),
    Item: item,
    ConditionExpression: condition,
    ExpressionAttributeNames: attrs,
    ExpressionAttributeValues: values,
  },
});
async function counter(db: CoreDb, inst: InstitutionId, name: 'FAMILY_NUMBER' | 'STUDENT_ROLL') {
  const previous =
    (
      await db.send(
        new GetCommand({
          TableName: table('counters'),
          Key: { counterId: `${inst}#${name}` },
          ConsistentRead: true,
        }),
      )
    ).Item?.lastAllocated ?? 0;
  if (!Number.isSafeInteger(previous) || previous < 0)
    throw httpError(409, 'Counter sequence requires review.');
  return {
    previous,
    write: {
      Update: {
        TableName: table('counters'),
        Key: { counterId: `${inst}#${name}` },
        UpdateExpression:
          'SET lastAllocated=:next, institutionId=:inst, sequenceType=:kind, updatedAt=:now',
        ConditionExpression:
          previous === 0
            ? 'attribute_not_exists(counterId) OR lastAllocated=:previous'
            : 'lastAllocated=:previous',
        ExpressionAttributeValues: {
          ':next': previous + 1,
          ':previous': previous,
          ':inst': inst,
          ':kind': name,
          ':now': new Date().toISOString(),
        },
      },
    },
  };
}
const validEmail = (v: any) =>
  typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 180;
const rollFrom = (p: RecordValue) => {
  const profile = p?.studentProfile || {};
  const values = [profile.rollNumber, ...Object.values(profile.rollNumbers || {})].filter(
    (v) => typeof v === 'string',
  );
  const unique = [...new Set(values)];
  if (unique.length > 1 || unique.some((v) => !/^(RS|SR)-\d{3,}$/.test(v)))
    throw httpError(409, 'Existing student roll requires reconciliation.');
  return unique[0] || '';
};
const legacy = (item: RecordValue) => {
  if (item?.legacyPayload?.id) return item.legacyPayload;
  return null;
};
export function makeM10CoreWriteService(db: CoreDb) {
  const activity = makeLearnerActivityNotifications(db);
  async function get(domain: string, key: string, id: string) {
    return (
      await db.send(
        new GetCommand({ TableName: table(domain), Key: { [key]: id }, ConsistentRead: true }),
      )
    ).Item as RecordValue | undefined;
  }
  async function tx(actions: any[]) {
    try {
      await db.send(new TransactWriteCommand({ TransactItems: actions }));
    } catch (e: any) {
      if (['TransactionCanceledException', 'ConditionalCheckFailedException'].includes(e?.name))
        throw httpError(
          409,
          'Record changed, duplicate, or relationship mismatch. Refresh and retry.',
        );
      throw e;
    }
  }
  async function notifyEnrolmentChange(
    inst: InstitutionId,
    student: RecordValue,
    enrolmentId: string,
    title: string,
    detail: string,
  ) {
    try {
      const recipients = new Set<string>([student.personId]);
      if (student.familyId) {
        let cursor: any;
        do {
          const page = await db.send(
            new QueryCommand({
              TableName: table('family-links'),
              IndexName: 'StudentGuardiansIndex',
              KeyConditionExpression: '#student=:student',
              ExpressionAttributeNames: { '#student': 'studentId' },
              ExpressionAttributeValues: { ':student': student.personId },
              ...(cursor ? { ExclusiveStartKey: cursor } : {}),
            }),
          );
          for (const link of page.Items || [])
            if (
              link.institutionId === inst &&
              link.familyId === student.familyId &&
              link.recordType === 'guardian-access' &&
              link.studentId === student.personId &&
              link.relationshipVerified === true &&
              link.accessStatus === 'approved' &&
              typeof link.guardianPersonId === 'string'
            )
              recipients.add(link.guardianPersonId);
          cursor = page.LastEvaluatedKey;
        } while (cursor);
      }
      await activity.notify({
        institution: inst,
        recipientPersonIds: [...recipients],
        title,
        detail,
        category: 'Classes',
        resourceId: enrolmentId,
      });
    } catch {
      // Enrolment writes must succeed even when activity notifications are unavailable.
    }
  }
  return {
    /** Explicitly add student role to an existing family primary contact. Never name/email-match. */
    async registerExistingGuardianAsStudent(inst: InstitutionId, claims: Claims, raw: RecordValue) {
      if (!text(claims.sub)) throw httpError(401, 'Authenticated administrator required.');
      only(raw, ['existingPersonId', 'existingPersonRole', 'familyId', 'relationship']);
      if (
        raw.relationship !== 'parent_guardian' ||
        !idok(raw.familyId) ||
        !(idok(raw.existingPersonId) || raw.existingPersonRole === 'primary_guardian')
      )
        throw httpError(400, 'Select an existing parent/guardian and their family.');
      const family = await get('families', 'familyId', raw.familyId);
      const wanted = raw.existingPersonId || family?.primaryContactPersonId;
      const person = idok(wanted) ? await get('people', 'personId', wanted) : null;
      if (
        !person ||
        !family ||
        person.status !== 'active' ||
        family.status !== 'active' ||
        person.familyId !== family.familyId ||
        family.primaryContactPersonId !== person.personId ||
        !scope(person, inst) ||
        !scope(family, inst) ||
        !person.personTypes?.includes('guardian') ||
        !version(person.version) ||
        !version(family.version)
      )
        throw httpError(409, 'Verified same-family primary guardian required.');
      const currentRoll = rollFrom(person);
      if (person.personTypes.includes('student')) {
        if (!currentRoll) throw httpError(409, 'Existing student roll requires reconciliation.');
        const currentInstitutionRoll = person.studentProfile?.rollNumbers?.[inst];
        if (currentInstitutionRoll === currentRoll)
          return {
            id: person.personId,
            name:
              person.displayName || [person.firstName, person.lastName].filter(Boolean).join(' '),
            rollNumber: currentRoll,
            familyId: family.familyId,
            relationship: 'parent_guardian',
            alreadyRegistered: true,
          };
        if (currentInstitutionRoll)
          throw httpError(409, 'Conflicting student rolls require reconciliation.');
        const now = new Date().toISOString();
        const updated = {
          ...person,
          studentProfile: {
            ...person.studentProfile,
            rollNumber: currentRoll,
            rollNumbers: { ...(person.studentProfile?.rollNumbers || {}), [inst]: currentRoll },
          },
          version: person.version + 1,
          updatedAt: now,
        };
        await tx([
          replace(
            'people',
            { personId: person.personId },
            updated,
            '#v=:v AND #f=:f',
            { '#v': 'version', '#f': 'familyId' },
            { ':v': person.version, ':f': family.familyId },
          ),
          check(
            'families',
            { familyId: family.familyId },
            '#v=:v AND #c=:c',
            { '#v': 'version', '#c': 'primaryContactPersonId' },
            { ':v': family.version, ':c': person.personId },
          ),
          put(
            'audit',
            audit(
              inst,
              claims.sub,
              'EXISTING_STUDENT_MEMBERSHIP_CONFIRMED',
              'person',
              person.personId,
              now,
            ),
            'auditId',
          ),
        ]);
        return {
          id: person.personId,
          name: person.displayName || [person.firstName, person.lastName].filter(Boolean).join(' '),
          rollNumber: currentRoll,
          familyId: family.familyId,
          relationship: 'parent_guardian',
          alreadyRegistered: false,
        };
      }
      if (currentRoll) throw httpError(409, 'Unassigned roll requires reconciliation.');
      const seq = await counter(db, inst, 'STUDENT_ROLL'),
        rollNumber = academyRoll(inst, seq.previous + 1);
      const now = new Date().toISOString();
      const updated = {
        ...person,
        personTypes: [...person.personTypes, 'student'],
        studentProfile: {
          ...(person.studentProfile || {}),
          rollNumber,
          rollNumbers: { ...(person.studentProfile?.rollNumbers || {}), [inst]: rollNumber },
        },
        version: person.version + 1,
        updatedAt: now,
      };
      await tx([
        seq.write,
        put(
          'counters',
          {
            counterId: `ROLL_GLOBAL#${rollNumber}`,
            institutionId: inst,
            sequenceType: 'ROLL_UNIQUE',
            personId: person.personId,
            createdAt: now,
          },
          'counterId',
        ),
        check(
          'families',
          { familyId: family.familyId },
          '#v=:v AND #c=:c AND contains(#i,:inst)',
          { '#v': 'version', '#c': 'primaryContactPersonId', '#i': 'institutionIds' },
          { ':v': family.version, ':c': person.personId, ':inst': inst },
        ),
        replace(
          'people',
          { personId: person.personId },
          updated,
          '#v=:v AND #f=:f AND contains(#t,:guardian) AND contains(#i,:inst)',
          { '#v': 'version', '#f': 'familyId', '#t': 'personTypes', '#i': 'institutionIds' },
          { ':v': person.version, ':f': family.familyId, ':guardian': 'guardian', ':inst': inst },
        ),
        put(
          'audit',
          audit(
            inst,
            claims.sub,
            'EXISTING_GUARDIAN_STUDENT_ROLE_ADDED',
            'person',
            person.personId,
            now,
          ),
          'auditId',
        ),
      ]);
      return {
        id: person.personId,
        name: person.displayName || [person.firstName, person.lastName].filter(Boolean).join(' '),
        rollNumber,
        familyId: family.familyId,
        relationship: 'parent_guardian',
        alreadyRegistered: false,
      };
    },
    async registerFamily(inst: InstitutionId, claims: Claims, raw: RecordValue) {
      if (!text(claims.sub)) throw httpError(401, 'Verified administrator required.');
      only(raw, ['parentName', 'phone', 'gender', 'location', 'email', 'members']);
      const details = validate('families', {
        parentName: raw.parentName,
        phone: raw.phone,
        gender: raw.gender || '',
        createdIn: inst,
      });
      const email = String(raw.email || '')
        .trim()
        .toLowerCase();
      if (!validEmail(email)) throw httpError(400, 'Guardian email required.');
      if (!Array.isArray(raw.members) || !raw.members.length || raw.members.length > 20)
        throw httpError(400, 'Choose 1–20 learners per family.');

      const familyId = newId('FAMILY');
      const guardianId = newId('PERSON');
      const now = new Date().toISOString();
      const common = {
        familyId,
        institutionIds: [inst],
        status: 'active',
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      const location = String(raw.location || '')
        .trim()
        .slice(0, 120);
      const guardian: RecordValue = {
        ...common,
        personId: guardianId,
        ...names(details.parentName),
        phone: details.phone,
        gender: details.gender,
        email,
        location,
        personTypes: ['guardian'],
      };
      const [familySeq, rollSeq] = await Promise.all([
        counter(db, inst, 'FAMILY_NUMBER'),
        counter(db, inst, 'STUDENT_ROLL'),
      ]);
      const familyNumber = String(familySeq.previous + 1).padStart(3, '0');
      const record = {
        ...details,
        id: familyId,
        email,
        location,
        familyNumber,
        archived: false,
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      const family = {
        ...common,
        familyNumber,
        primaryContactPersonId: guardianId,
        legacyPayload: record,
      };
      const actions: any[] = [familySeq.write, rollSeq.write, put('families', family, 'familyId')];
      const guard = (counterId: string, personId: string, sequenceType: string) =>
        put(
          'counters',
          { counterId, institutionId: inst, familyId, personId, sequenceType, createdAt: now },
          'counterId',
        );
      actions.push(
        guard(`FAMILY_PHONE#${inst}#${details.phone}`, guardianId, 'FAMILY_PHONE_GUARD'),
      );
      const emails = new Set([email]);
      const learnerNames = new Set<string>();
      const students: RecordValue[] = [];
      for (const member of raw.members) {
        only(member, ['name', 'phone', 'email', 'relationship', 'gender']);
        const learner = validate('students', {
          name: member.name,
          phone: member.phone || '',
          email: member.email || '',
          location,
          familyId,
          createdIn: inst,
          registrationType: 'family',
        });
        const relationship = member.relationship || 'child';
        if (!['other', 'child', 'parent_guardian'].includes(relationship))
          throw httpError(400, 'Invalid family relationship.');
        const key = learner.name.trim().replace(/\s+/g, ' ').toLowerCase();
        if (learnerNames.has(key)) throw httpError(400, 'Duplicate learner name in family.');
        learnerNames.add(key);
        const isGuardian = relationship === 'parent_guardian' && learner.email === email;
        if (relationship === 'parent_guardian' && (!learner.email || !learner.phone))
          throw httpError(400, 'Adult family learners require email and phone.');
        if (
          isGuardian &&
          (learner.phone !== guardian.phone ||
            key !== details.parentName.trim().replace(/\s+/g, ' ').toLowerCase())
        )
          throw httpError(409, 'Guardian details do not match.');
        const personId = isGuardian ? guardianId : newId('PERSON');
        if (!isGuardian && learner.email) {
          if (emails.has(learner.email)) throw httpError(409, 'Duplicate email in family.');
          emails.add(learner.email);
          actions.push(guard(`STUDENT_EMAIL#${learner.email}`, personId, 'STUDENT_EMAIL_GUARD'));
        }
        const rollNumber = academyRoll(inst, rollSeq.previous + students.length + 1);
        const inheritsPhone = relationship === 'child' && !learner.phone;
        const studentProfile = {
          rollNumber,
          rollNumbers: { [inst]: rollNumber },
          ...(relationship === 'child'
            ? {
                contactPreferences: inheritsPhone
                  ? { phoneSource: 'guardian', guardianPersonId: guardianId }
                  : { phoneSource: 'student' },
              }
            : {}),
        };
        const row = {
          ...learner,
          phone: inheritsPhone ? details.phone : learner.phone,
          id: personId,
          relationship,
          rollNumber,
          version: 1,
          createdAt: now,
          updatedAt: now,
          archived: false,
        };
        students.push(row);
        actions.push(guard(`ROLL_GLOBAL#${rollNumber}`, personId, 'ROLL_UNIQUE'));
        if (isGuardian)
          Object.assign(guardian, {
            studentProfile,
            personTypes: ['guardian', 'student'],
            legacyPayload: row,
          });
        else {
          actions.push(
            put(
              'people',
              {
                ...common,
                personId,
                ...names(learner.name),
                email: learner.email,
                phone: inheritsPhone ? details.phone : learner.phone,
                location,
                studentProfile,
                personTypes: ['student'],
                legacyPayload: row,
              },
              'personId',
            ),
          );
          actions.push(
            put(
              'family-links',
              {
                linkId: guardianLinkId(inst, guardianId, personId),
                institutionId: inst,
                familyId,
                recordType: 'guardian-access',
                guardianPersonId: guardianId,
                personId: guardianId,
                studentId: personId,
                relationship: 'unverified',
                relationshipVerified: false,
                accessStatus: 'pending',
                version: 1,
                createdAt: now,
                updatedAt: now,
              },
              'linkId',
            ),
          );
        }
      }
      let cursor;
      do {
        const page = await db.send(
          new ScanCommand({
            TableName: table('people'),
            ProjectionExpression: 'email',
            ConsistentRead: true,
            ExclusiveStartKey: cursor,
          }),
        );
        if (
          page.Items?.some(
            (person) =>
              typeof person.email === 'string' && emails.has(person.email.trim().toLowerCase()),
          )
        )
          throw httpError(409, 'An existing person uses this email. Review the family directory.');
        cursor = page.LastEvaluatedKey;
      } while (cursor);
      rollSeq.write.Update.ExpressionAttributeValues[':next'] = rollSeq.previous + students.length;
      actions.push(
        guard(`STUDENT_EMAIL#${email}`, guardianId, 'PERSON_EMAIL_GUARD'),
        put('people', guardian, 'personId'),
        put(
          'audit',
          audit(inst, claims.sub!, 'ACADEMY_FAMILY_CREATED', 'family', familyId, now),
          'auditId',
        ),
      );
      await tx(actions);
      return { record, students };
    },
    async create(entity: CoreEntity, inst: InstitutionId, claims: Claims, raw: RecordValue) {
      const actor = claims.sub;
      if (!text(actor)) throw httpError(401, 'Verified administrator required.');
      const body = validate(entity, raw),
        now = new Date().toISOString();
      if (entity === 'families') {
        if (body.createdIn !== inst) throw httpError(403, 'Institution mismatch.');
        const familyId = newId('FAMILY'),
          guardianId = newId('PERSON');
        const seq = await counter(db, inst, 'FAMILY_NUMBER');
        const familyNumber = String(seq.previous + 1).padStart(3, '0');
        const family = {
          familyId,
          familyNumber,
          gender: body.gender || '',
          primaryContactPersonId: guardianId,
          institutionIds: [inst],
          status: 'active',
          createdAt: now,
          updatedAt: now,
          version: 1,
          legacyPayload: {
            ...body,
            id: familyId,
            createdIn: inst,
            visibleIn: [inst],
            archived: false,
            version: 1,
            createdAt: now,
            updatedAt: now,
          },
        };
        const guardian = {
          personId: guardianId,
          ...names(body.parentName),
          phone: body.phone,
          ...(body.gender ? { gender: body.gender } : {}),
          personTypes: ['guardian'],
          institutionIds: [inst],
          familyId,
          status: 'active',
          createdAt: now,
          updatedAt: now,
          version: 1,
        };
        const phoneGuard = {
          counterId: `FAMILY_PHONE#${inst}#${body.phone}`,
          institutionId: inst,
          sequenceType: 'FAMILY_PHONE_GUARD',
          familyId,
          personId: guardianId,
          createdAt: now,
        };
        await tx([
          seq.write,
          put('families', family, 'familyId'),
          put('people', guardian, 'personId'),
          put('counters', phoneGuard, 'counterId'),
          put(
            'audit',
            audit(inst, actor, 'ACADEMY_FAMILY_CREATED', 'family', familyId, now),
            'auditId',
          ),
        ]);
        return { ...family.legacyPayload, familyNumber };
      }
      if (entity === 'students') {
        if (body.createdIn !== inst) throw httpError(403, 'Institution mismatch.');
        // Independent adults create an independent learner identity and family;
        // they never get attached to an existing guardian on the basis of names/contact.
        if (body.registrationType === 'independent') {
          if (!validEmail(raw.email))
            throw httpError(400, 'A verified-format email is required for adult student intake.');
          const email = raw.email.trim().toLowerCase(),
            phone = body.phone;
          let cursor: any = undefined;
          do {
            const result = await db.send(
              new ScanCommand({
                TableName: table('people'),
                ConsistentRead: true,
                ProjectionExpression: 'personId,email,phone',
                ...(cursor ? { ExclusiveStartKey: cursor } : {}),
              }),
            );
            if (
              (result.Items || []).some(
                (p: any) =>
                  (p.email && p.email.toLowerCase() === email) || (phone && p.phone === phone),
              )
            )
              throw httpError(
                409,
                'Existing person found. Select that person instead of creating a duplicate.',
              );
            cursor = result.LastEvaluatedKey;
          } while (cursor);
          const familySeq = await counter(db, inst, 'FAMILY_NUMBER');
          const rollSeq = await counter(db, inst, 'STUDENT_ROLL');
          const familyId = newId('FAMILY'),
            personId = newId('PERSON');
          const rollNumber = academyRoll(inst, rollSeq.previous + 1);
          const familyNumber = String(familySeq.previous + 1).padStart(3, '0');
          const family = {
            familyId,
            familyNumber,
            primaryContactPersonId: personId,
            institutionIds: [inst],
            status: 'active',
            createdAt: now,
            updatedAt: now,
            version: 1,
          };
          const student = {
            personId,
            ...names(body.name),
            email,
            phone,
            familyId,
            personTypes: ['guardian', 'student'],
            institutionIds: [inst],
            status: 'active',
            createdAt: now,
            updatedAt: now,
            version: 1,
            studentProfile: { rollNumber, rollNumbers: { [inst]: rollNumber } },
            legacyPayload: {
              ...body,
              email,
              id: personId,
              relationship: 'self',
              createdIn: inst,
              visibleIn: [inst],
              version: 1,
              archived: false,
              createdAt: now,
              updatedAt: now,
            },
          };
          await tx([
            familySeq.write,
            rollSeq.write,
            put('families', family, 'familyId'),
            put('people', student, 'personId'),
            put(
              'counters',
              {
                counterId: `ROLL_GLOBAL#${rollNumber}`,
                institutionId: inst,
                sequenceType: 'ROLL_UNIQUE',
                personId,
                createdAt: now,
              },
              'counterId',
            ),
            put(
              'counters',
              {
                counterId: `STUDENT_EMAIL#${email}`,
                sequenceType: 'STUDENT_EMAIL_GUARD',
                personId,
                createdAt: now,
              },
              'counterId',
            ),
            put(
              'audit',
              audit(inst, actor, 'INDEPENDENT_ADULT_STUDENT_CREATED', 'person', personId, now),
              'auditId',
            ),
          ]);
          return { ...student.legacyPayload, rollNumber, familyId };
        }
        if (body.registrationType !== 'family')
          throw httpError(400, 'Choose a valid registration type.');
        const family = await get('families', 'familyId', body.familyId);
        if (
          !family ||
          !scope(family, inst) ||
          family.status !== 'active' ||
          !idok(family.primaryContactPersonId)
        )
          throw httpError(409, 'Valid same-institution family required.');
        const guardian = await get('people', 'personId', family.primaryContactPersonId);
        if (
          !guardian ||
          !scope(guardian, inst) ||
          guardian.familyId !== family.familyId ||
          !guardian.personTypes?.includes('guardian')
        )
          throw httpError(409, 'Family primary contact requires verification.');
        const email = typeof raw.email === 'string' ? raw.email.trim().toLowerCase() : '';
        if (email && !validEmail(email)) throw httpError(400, 'Invalid student email.');
        const candidateName = body.name.trim().replace(/\s+/g, ' ').toLowerCase();
        let cursor: any = undefined;
        do {
          const result = await db.send(
            new ScanCommand({
              TableName: table('people'),
              ConsistentRead: true,
              ProjectionExpression: 'personId,familyId,email,displayName,firstName,lastName',
              ...(cursor ? { ExclusiveStartKey: cursor } : {}),
            }),
          );
          if (
            (result.Items || []).some(
              (p: any) =>
                (email && typeof p.email === 'string' && p.email.toLowerCase() === email) ||
                (p.familyId === family.familyId &&
                  String(p.displayName || [p.firstName, p.lastName].filter(Boolean).join(' '))
                    .trim()
                    .replace(/\s+/g, ' ')
                    .toLowerCase() === candidateName),
            )
          )
            throw httpError(409, 'Person already exists. Select the existing person instead.');
          cursor = result.LastEvaluatedKey;
        } while (cursor);
        const seq = await counter(db, inst, 'STUDENT_ROLL');
        const rollNumber = academyRoll(inst, seq.previous + 1);
        const personId = newId('PERSON');
        const inheritsPhone = !body.phone;
        const student = {
          personId,
          ...names(body.name),
          email,
          phone: inheritsPhone ? guardian.phone : body.phone,
          personTypes: ['student'],
          institutionIds: [inst],
          familyId: family.familyId,
          status: 'active',
          createdAt: now,
          updatedAt: now,
          version: 1,
          studentProfile: {
            rollNumber,
            rollNumbers: { [inst]: rollNumber },
            contactPreferences: inheritsPhone
              ? { phoneSource: 'guardian', guardianPersonId: guardian.personId }
              : { phoneSource: 'student' },
          },
          legacyPayload: {
            ...body,
            phone: inheritsPhone ? guardian.phone : body.phone,
            email,
            id: personId,
            createdIn: inst,
            visibleIn: [inst],
            version: 1,
            archived: false,
            createdAt: now,
            updatedAt: now,
          },
        };
        const linkId = guardianLinkId(inst, guardian.personId, personId);
        const link = {
          linkId,
          recordType: 'guardian-access',
          institutionId: inst,
          familyId: family.familyId,
          personId: guardian.personId,
          guardianPersonId: guardian.personId,
          studentId: personId,
          relationship: 'unverified',
          accessStatus: 'pending',
          relationshipVerified: false,
          createdAt: now,
          updatedAt: now,
          version: 1,
        };
        await tx([
          seq.write,
          ...(email
            ? [
                put(
                  'counters',
                  {
                    counterId: `STUDENT_EMAIL#${email}`,
                    sequenceType: 'STUDENT_EMAIL_GUARD',
                    personId,
                    createdAt: now,
                  },
                  'counterId',
                ),
              ]
            : []),
          put(
            'counters',
            {
              counterId: `ROLL_GLOBAL#${rollNumber}`,
              institutionId: inst,
              sequenceType: 'ROLL_UNIQUE',
              personId,
              createdAt: now,
            },
            'counterId',
          ),
          check(
            'families',
            { familyId: family.familyId },
            '#v=:v AND #s=:s AND contains(#i,:inst)',
            { '#v': 'version', '#s': 'status', '#i': 'institutionIds' },
            { ':v': family.version, ':s': 'active', ':inst': inst },
          ),
          check(
            'people',
            { personId: guardian.personId },
            '#v=:v AND #f=:f AND contains(#i,:inst)',
            { '#v': 'version', '#f': 'familyId', '#i': 'institutionIds' },
            { ':v': guardian.version, ':f': family.familyId, ':inst': inst },
          ),
          put('people', student, 'personId'),
          put('family-links', link, 'linkId'),
          put(
            'audit',
            audit(inst, actor, 'ACADEMY_STUDENT_CREATED', 'person', personId, now),
            'auditId',
          ),
        ]);
        return { ...student.legacyPayload, rollNumber };
      }
      if (body.institution !== inst) throw httpError(403, 'Institution mismatch.');
      const student = await get('people', 'personId', body.studentId);
      const cls = await get('classes', 'classId', body.classId);
      if (
        !student ||
        !scope(student, inst) ||
        !student.personTypes?.includes('student') ||
        student.status !== 'active' ||
        !cls ||
        cls.institutionId !== inst ||
        cls.status === 'archived'
      )
        throw httpError(409, 'Student and class must belong to this institution.');
      // Stronger than a scan-only overlap check: allow only one enrollment per student/class.
      // Existing records must be checked before the lock is created.
      const existing = await db.send(
        new QueryCommand({
          TableName: table('enrolments'),
          IndexName: 'StudentEnrolmentsIndex',
          KeyConditionExpression: '#s=:s',
          ExpressionAttributeNames: { '#s': 'studentId' },
          ExpressionAttributeValues: { ':s': body.studentId },
        }),
      );
      if (existing.LastEvaluatedKey)
        throw httpError(409, 'Enrolment history requires administrator review.');
      if (
        (existing.Items || []).some(
          (r: any) => r.classId === body.classId && r.status !== 'archived',
        )
      )
        throw httpError(409, 'Student already enrolled in this class.');
      const enrolmentId = newId('ENROLMENT');
      const record = {
        enrolmentId,
        institutionId: inst,
        studentId: body.studentId,
        classId: body.classId,
        startDate: body.startDate,
        endDate: body.endDate || '',
        status: 'active',
        version: 1,
        createdAt: now,
        updatedAt: now,
        legacyPayload: {
          ...body,
          id: enrolmentId,
          version: 1,
          archived: false,
          createdAt: now,
          updatedAt: now,
        },
      };
      const lock = {
        counterId: `ENROLMENT_PAIR#${inst}#${body.studentId}#${body.classId}`,
        institutionId: inst,
        sequenceType: 'ENROLMENT_PAIR_GUARD',
        enrolmentId,
        createdAt: now,
      };
      await tx([
        check(
          'people',
          { personId: body.studentId },
          '#v=:v AND #s=:s AND contains(#i,:inst)',
          { '#v': 'version', '#s': 'status', '#i': 'institutionIds' },
          { ':v': student.version, ':s': 'active', ':inst': inst },
        ),
        check(
          'classes',
          { classId: body.classId },
          '#v=:v AND #i=:inst',
          { '#v': 'version', '#i': 'institutionId' },
          { ':v': cls.version, ':inst': inst },
        ),
        put('counters', lock, 'counterId'),
        put('enrolments', record, 'enrolmentId'),
        put(
          'audit',
          audit(inst, actor, 'ACADEMY_ENROLMENT_CREATED', 'enrolment', enrolmentId, now),
          'auditId',
        ),
      ]);
      const className = String(cls.name || cls.className || cls.title || 'class');
      await notifyEnrolmentChange(
        inst,
        student,
        enrolmentId,
        'Class enrolment added',
        `You have been enrolled in ${className} from ${body.startDate}. Open Sadhana to view class details.`,
      );
      return record.legacyPayload;
    },
    async endEnrolment(inst: InstitutionId, claims: Claims, id: string, raw: RecordValue) {
      if (!idok(id)) throw httpError(400, 'Invalid enrolment ID.');
      if (!text(claims.sub)) throw httpError(401, 'Verified administrator required.');
      if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        throw httpError(400, 'Invalid removal confirmation.');
      only(raw, ['confirm', 'expectedVersion']);
      if (raw.confirm !== 'DELETE' || !version(raw.expectedVersion))
        throw httpError(400, 'Confirm DELETE with the current enrolment version.');
      const current = await get('enrolments', 'enrolmentId', id);
      if (!current) throw httpError(404, 'Enrolment not found.');
      if (current.institutionId !== inst) throw httpError(403, 'Institution mismatch.');
      if (current.status === 'archived')
        throw httpError(409, 'Enrolment already ended. Refresh the list.');
      if (current.version !== raw.expectedVersion)
        throw httpError(409, 'Enrolment changed. Refresh and retry.');
      if (!idok(current.studentId) || !idok(current.classId))
        throw httpError(409, 'Invalid enrolment relationship.');
      const now = new Date().toISOString();
      const prior = legacy(current);
      const next = {
        ...current,
        status: 'archived',
        version: current.version + 1,
        updatedAt: now,
        ...(prior
          ? {
              legacyPayload: {
                ...prior,
                archived: true,
                version: current.version + 1,
                updatedAt: now,
              },
            }
          : {}),
      };
      const lockId = `ENROLMENT_PAIR#${inst}#${current.studentId}#${current.classId}`;
      const lock = await get('counters', 'counterId', lockId);
      if (lock && lock.enrolmentId !== id)
        throw httpError(409, 'Enrolment pair is reserved by another record.');
      const actions: any[] = [
        replace(
          'enrolments',
          { enrolmentId: id },
          next,
          '#v=:v AND #i=:inst AND #s=:active',
          { '#v': 'version', '#i': 'institutionId', '#s': 'status' },
          { ':v': current.version, ':inst': inst, ':active': 'active' },
        ),
        put(
          'audit',
          audit(inst, claims.sub!, 'ACADEMY_ENROLMENT_ENDED', 'enrolment', id, now),
          'auditId',
        ),
      ];
      // The paired lock is deleted only when it belongs to this exact enrolment.
      // Older imported enrolments can legitimately lack a lock.
      if (lock)
        actions.push({
          Delete: {
            TableName: table('counters'),
            Key: { counterId: lockId },
            ConditionExpression: '#e=:id',
            ExpressionAttributeNames: { '#e': 'enrolmentId' },
            ExpressionAttributeValues: { ':id': id },
          },
        });
      await tx(actions);
      try {
        const [student, cls] = await Promise.all([
          get('people', 'personId', current.studentId),
          get('classes', 'classId', current.classId),
        ]);
        if (student && scope(student, inst)) {
          const className = String(cls?.name || cls?.className || cls?.title || 'class');
          await notifyEnrolmentChange(
            inst,
            student,
            current.enrolmentId,
            'Class enrolment ended',
            `Your enrolment in ${className} has ended. Contact the academy if you have questions.`,
          );
        }
      } catch {
        // A post-commit read must not make a successful unenrolment look unsuccessful.
      }
      return { deleted: true, enrolmentId: id };
    },
    async update(
      entity: CoreEntity,
      inst: InstitutionId,
      claims: Claims,
      id: string,
      raw: RecordValue,
      expectedContactVersion?: number,
    ): Promise<RecordValue> {
      if (!idok(id)) throw httpError(400, 'Invalid ID.');
      if (!text(claims.sub)) throw httpError(401, 'Verified administrator required.');
      if (!raw || !version(raw.expectedVersion)) throw httpError(400, 'Expected version required.');
      const { expectedVersion, ...changes } = raw;
      // The form echoes relationship for display; never treat it as permission
      // to change the canonical family link.
      const requestedRelationship = entity === 'students' ? changes.relationship : undefined;
      if (entity === 'students') delete changes.relationship;
      const allowed: Record<CoreEntity, string[]> = {
        families: ['parentName', 'email', 'phone', 'gender', 'location'],
        students: ['name', 'email', 'phone', 'location'],
        enrolments: ['studentId', 'classId', 'startDate', 'endDate'],
      };
      only(changes, allowed[entity]);
      if (!Object.keys(changes).length) throw httpError(400, 'No changes provided.');
      const domain = entity === 'students' ? 'people' : entity;
      const key =
        entity === 'students' ? 'personId' : entity === 'families' ? 'familyId' : 'enrolmentId';
      const current = await get(domain, key, id);
      if (!current) throw httpError(404, 'Record not found. Refresh the list.');
      if (current.status === 'archived')
        throw httpError(
          409,
          entity === 'enrolments'
            ? 'This enrolment has already ended. Refresh the list.'
            : 'This record is archived. Refresh the list.',
        );
      if (current.version !== expectedVersion)
        throw httpError(
          409,
          entity === 'enrolments'
            ? 'This enrolment changed after it was loaded. Refresh and retry.'
            : 'This record changed after it was loaded. Refresh and retry.',
        );
      if (entity === 'enrolments' ? current.institutionId !== inst : !scope(current, inst))
        throw httpError(403, 'Institution mismatch.');
      if (entity !== 'enrolments' && current.institutionIds.length > 1) {
        const writable = permittedInstitutions(claims);
        if (current.institutionIds.some((linked: InstitutionId) => !writable.includes(linked)))
          throw httpError(
            409,
            'Shared identity updates require administrator access to every linked academy.',
          );
      }
      // A parent can also be a student. Editing their phone from the student
      // card must use the same family transaction as the family editor.
      if (
        entity === 'students' &&
        current.personTypes?.includes('guardian') &&
        changes.phone !== undefined &&
        changes.phone !== current.phone
      ) {
        const family = current.familyId
          ? await get('families', 'familyId', current.familyId)
          : undefined;
        if (!family || family.primaryContactPersonId !== id || !scope(family, inst))
          throw httpError(409, 'Primary contact requires separate review.');
        const familyChanges: RecordValue = {
          expectedVersion: family.version,
          phone: changes.phone,
        };
        if (
          changes.name !== undefined &&
          changes.name !== (current.legacyPayload?.name || current.displayName)
        )
          familyChanges.parentName = changes.name;
        if (changes.email !== undefined && changes.email !== (current.email || ''))
          familyChanges.email = changes.email;
        if (changes.location !== undefined && changes.location !== (current.location || ''))
          familyChanges.location = changes.location;
        await this.update(
          'families',
          inst,
          claims,
          family.familyId,
          familyChanges,
          expectedVersion,
        );
        return { ...current, ...changes, version: expectedVersion + 1 };
      }
      if (entity === 'students' && !current.legacyPayload) {
        if (!Array.isArray(current.personTypes) || !current.personTypes.includes('student'))
          throw httpError(409, 'This person is not enrolled as a student.');
        const canonicalRelationship = current.personTypes.includes('guardian')
          ? 'parent_guardian'
          : 'child';
        if (requestedRelationship !== undefined && requestedRelationship !== canonicalRelationship)
          throw httpError(409, 'Changing a family relationship requires separate review.');

        const next = { ...current };
        if (changes.name !== undefined) {
          if (typeof changes.name !== 'string' || !changes.name.trim() || changes.name.length > 100)
            throw httpError(400, 'Enter a valid student name.');
          Object.assign(next, names(changes.name.trim()));
        }
        if (changes.email !== undefined) {
          if (
            typeof changes.email !== 'string' ||
            changes.email.length > 180 ||
            (changes.email !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(changes.email))
          )
            throw httpError(400, 'Enter a valid email address.');
          next.email = changes.email.trim().toLowerCase();
        }
        if (changes.phone !== undefined) {
          if (
            typeof changes.phone !== 'string' ||
            changes.phone.length > 32 ||
            (changes.phone !== '' && !/^\+[1-9]\d{7,14}$/.test(changes.phone))
          )
            throw httpError(400, 'Enter a valid international phone number.');
          next.phone = changes.phone;
          if (changes.phone !== current.phone && !current.personTypes.includes('guardian')) {
            const prefs = contactPreferenceLocation(current)?.[1] || {};
            next.studentProfile = {
              ...current.studentProfile,
              contactPreferences: { ...prefs, phoneSource: 'student' },
            };
          }
        }
        if (changes.location !== undefined) {
          if (typeof changes.location !== 'string' || changes.location.length > 120)
            throw httpError(400, 'Enter a valid location.');
          next.location = changes.location.trim();
        }

        const now = new Date().toISOString();
        next.version = expectedVersion + 1;
        next.updatedAt = now;
        await tx([
          replace(
            'people',
            { personId: id },
            next,
            '#v=:v AND contains(#i,:inst) AND #s=:active',
            { '#v': 'version', '#i': 'institutionIds', '#s': 'status' },
            { ':v': expectedVersion, ':inst': inst, ':active': 'active' },
          ),
          put(
            'audit',
            audit(inst, claims.sub!, 'ACADEMY_STUDENTS_UPDATED', 'student', id, now),
            'auditId',
          ),
        ]);
        return next;
      }
      const old =
        legacy(current) ??
        (entity === 'families'
          ? await (async () => {
              const contact = current.primaryContactPersonId
                ? await get('people', 'personId', current.primaryContactPersonId)
                : null;
              if (
                !contact ||
                contact.familyId !== id ||
                !contact.personTypes?.includes('guardian') ||
                !scope(contact, inst)
              )
                throw httpError(409, 'Primary contact mismatch.');
              return {
                id,
                parentName:
                  contact.displayName ||
                  [contact.firstName, contact.lastName].filter(Boolean).join(' '),
                email: current.email || contact.email || '',
                phone: current.phone || contact.phone || '',
                gender: current.gender || contact.gender || '',
                location: current.location || contact.location || '',
                createdIn: inst,
              };
            })()
          : entity === 'enrolments'
            ? {
                id: current.enrolmentId,
                institution: inst,
                studentId: current.studentId,
                classId: current.classId,
                startDate: current.startDate,
                endDate: current.endDate || '',
              }
            : null);
      if (!old) throw httpError(409, 'This record requires a canonical data edit workflow.');
      if (requestedRelationship !== undefined) {
        if (requestedRelationship !== 'child' && requestedRelationship !== 'parent_guardian')
          throw httpError(400, 'Invalid family relationship.');
        if (!(
          old.relationship === requestedRelationship ||
          (requestedRelationship === 'child' && !old.relationship && current.familyId)
        ))
          throw httpError(409, 'Changing a family relationship requires separate review.');
      }
      const base = Object.fromEntries(
        Object.entries(old).filter(([k]) => ALLOWED_FIELDS[entity].includes(k)),
      );
      const updated = validate(entity, {
        ...base,
        ...(entity === 'enrolments'
          ? {
              institution: inst,
              studentId: current.studentId,
              classId: current.classId,
              startDate: current.startDate,
              endDate: current.endDate || '',
            }
          : {}),
        ...changes,
      });
      if (entity === 'families' && current.primaryContactPersonId) {
        const contact = await get('people', 'personId', current.primaryContactPersonId);
        if (!contact || contact.familyId !== id || !scope(contact, inst))
          throw httpError(409, 'Primary contact mismatch.');
        if (expectedContactVersion !== undefined && contact.version !== expectedContactVersion)
          throw httpError(409, 'This record changed after it was loaded. Refresh and retry.');
        const writable = permittedInstitutions(claims);
        if (
          Array.isArray(contact.institutionIds) &&
          contact.institutionIds.length > 1 &&
          contact.institutionIds.some((linked: InstitutionId) => !writable.includes(linked))
        )
          throw httpError(
            409,
            'Shared identity updates require administrator access to every linked academy.',
          );
        const requestedEmail = updated.email || '';
        const currentEmail = String(old.email || contact.email || '')
          .trim()
          .toLowerCase();
        if (
          requestedEmail !== currentEmail &&
          (contact.cognitoSub ||
            contact.legacyPayload?.cognitoSub ||
            contact.staffProfile?.cognitoSub)
        )
          throw httpError(
            409,
            'This parent email is linked to a sign-in account. Use account reconciliation before changing it.',
          );
        const now = new Date().toISOString();
        const newContact: RecordValue = {
          ...contact,
          ...names(updated.parentName),
          email: requestedEmail,
          phone: updated.phone,
          location: updated.location || '',
          version: contact.version + 1,
          updatedAt: now,
          ...(contact.personTypes?.includes('student') && contact.legacyPayload
            ? {
                legacyPayload: {
                  ...contact.legacyPayload,
                  name: updated.parentName,
                  phone: updated.phone,
                  email: requestedEmail,
                  location: updated.location || '',
                  version: contact.version + 1,
                  updatedAt: now,
                },
              }
            : {}),
        };
        if (updated.gender) newContact.gender = updated.gender;
        else delete newContact.gender;
        const newFamily = {
          ...current,
          email: requestedEmail,
          phone: updated.phone,
          location: updated.location || '',
          gender: updated.gender || '',
          version: expectedVersion + 1,
          updatedAt: now,
          legacyPayload: { ...old, ...updated, version: expectedVersion + 1, updatedAt: now },
        };
        const writes: any[] = [
          replace(
            'families',
            { familyId: id },
            newFamily,
            '#v=:v AND contains(#i,:inst)',
            { '#v': 'version', '#i': 'institutionIds' },
            { ':v': expectedVersion, ':inst': inst },
          ),
          replace(
            'people',
            { personId: contact.personId },
            newContact,
            '#v=:v AND #f=:f',
            { '#v': 'version', '#f': 'familyId' },
            { ':v': contact.version, ':f': id },
          ),
        ];
        const emailChanged = requestedEmail !== currentEmail;
        if (emailChanged && requestedEmail) {
          let cursor: RecordValue | undefined;
          do {
            const page = await db.send(
              new ScanCommand({
                TableName: table('people'),
                ProjectionExpression: 'personId,email',
                ConsistentRead: true,
                ExclusiveStartKey: cursor,
              }),
            );
            if (
              page.Items?.some(
                (person: RecordValue) =>
                  person.personId !== contact.personId &&
                  typeof person.email === 'string' &&
                  person.email.trim().toLowerCase() === requestedEmail,
              )
            )
              throw httpError(409, 'That parent email is already used by another person.');
            cursor = page.LastEvaluatedKey;
          } while (cursor);
          const nextEmailGuardId = `STUDENT_EMAIL#${requestedEmail}`;
          const nextEmailGuard = await get('counters', 'counterId', nextEmailGuardId);
          if (nextEmailGuard && nextEmailGuard.personId !== contact.personId)
            throw httpError(409, 'That parent email is already used by another person.');
          if (!nextEmailGuard)
            writes.push(
              put(
                'counters',
                {
                  counterId: nextEmailGuardId,
                  institutionId: old.createdIn || inst,
                  familyId: id,
                  personId: contact.personId,
                  sequenceType: 'PERSON_EMAIL_GUARD',
                  createdAt: now,
                },
                'counterId',
              ),
            );
        }
        const oldEmailGuardId = currentEmail ? `STUDENT_EMAIL#${currentEmail}` : '';
        if (emailChanged && oldEmailGuardId) {
          const oldEmailGuard = await get('counters', 'counterId', oldEmailGuardId);
          if (oldEmailGuard?.personId === contact.personId)
            writes.push({
              Delete: {
                TableName: table('counters'),
                Key: { counterId: oldEmailGuardId },
                ConditionExpression: '#p=:p',
                ExpressionAttributeNames: { '#p': 'personId' },
                ExpressionAttributeValues: { ':p': contact.personId },
              },
            });
        }
        const currentPhone = String(old.phone || contact.phone || '');
        const phoneChanged = updated.phone !== currentPhone;
        const guardInstitutions: InstitutionId[] = Array.isArray(current.institutionIds)
          ? current.institutionIds
          : [inst];
        if (phoneChanged) {
          for (const guardInstitution of guardInstitutions) {
            const nextPhoneGuardId = `FAMILY_PHONE#${guardInstitution}#${updated.phone}`;
            const nextPhoneGuard = await get('counters', 'counterId', nextPhoneGuardId);
            if (
              nextPhoneGuard &&
              (nextPhoneGuard.familyId !== id || nextPhoneGuard.personId !== contact.personId)
            )
              throw httpError(409, 'That parent phone number is already used by another family.');
            if (!nextPhoneGuard)
              writes.push(
                put(
                  'counters',
                  {
                    counterId: nextPhoneGuardId,
                    institutionId: guardInstitution,
                    familyId: id,
                    personId: contact.personId,
                    sequenceType: 'FAMILY_PHONE_GUARD',
                    createdAt: now,
                  },
                  'counterId',
                ),
              );
            const oldPhoneGuardId = currentPhone
              ? `FAMILY_PHONE#${guardInstitution}#${currentPhone}`
              : '';
            if (oldPhoneGuardId) {
              const oldPhoneGuard = await get('counters', 'counterId', oldPhoneGuardId);
              if (oldPhoneGuard?.familyId === id && oldPhoneGuard.personId === contact.personId)
                writes.push({
                  Delete: {
                    TableName: table('counters'),
                    Key: { counterId: oldPhoneGuardId },
                    ConditionExpression: '#f=:f AND #p=:p',
                    ExpressionAttributeNames: { '#f': 'familyId', '#p': 'personId' },
                    ExpressionAttributeValues: { ':f': id, ':p': contact.personId },
                  },
                });
            }
          }
        }
        if (changes.phone !== undefined) {
          // The family editor is separate from the signed-in phone verification
          // flow. Update only contacts explicitly inherited from this guardian,
          // plus older child records whose empty phone already means family contact.
          const seenStudents = new Set<string>();
          let linkCursor: RecordValue | undefined;
          let linkCount = 0;
          do {
            const page = await db.send(
              new QueryCommand({
                TableName: table('family-links'),
                IndexName: 'FamilyMembersIndex',
                KeyConditionExpression: '#f=:f',
                ExpressionAttributeNames: { '#f': 'familyId' },
                ExpressionAttributeValues: { ':f': id },
                ExclusiveStartKey: linkCursor,
              }),
            );
            linkCount += (page.Items || []).length;
            if (linkCount > 200) throw httpError(413, 'Too many family links to update safely.');
            for (const candidate of page.Items || []) {
              if (!candidate.linkId) continue;
              const link = await get('family-links', 'linkId', candidate.linkId);
              if (
                !link ||
                link.familyId !== id ||
                link.guardianPersonId !== contact.personId ||
                !current.institutionIds.includes(link.institutionId) ||
                !writable.includes(link.institutionId) ||
                !link.studentId ||
                seenStudents.has(link.studentId) ||
                !(
                  (link.accessStatus === 'approved' && link.relationshipVerified === true) ||
                  link.accessStatus === 'pending'
                )
              )
                continue;
              const student = await get('people', 'personId', link.studentId);
              if (
                !student ||
                student.familyId !== id ||
                student.status !== 'active' ||
                !student.personTypes?.includes('student') ||
                student.personTypes?.includes('guardian') ||
                !student.institutionIds?.includes(link.institutionId) ||
                student.institutionIds.some((i: InstitutionId) => !writable.includes(i))
              )
                continue;
              const preference = contactPreferenceLocation(student);
              const prefs = preference?.[1];
              const inherits =
                prefs?.phoneSource === 'guardian' &&
                (!prefs.guardianPersonId || prefs.guardianPersonId === contact.personId);
              // Older admin-created children had no preference flag. A blank
              // number or the previous guardian number was displayed as the
              // family contact. Never infer this for adults or explicit overrides.
              const legacyFamilyChild = legacyInheritedPhone(student, currentPhone);
              if ((!inherits && !legacyFamilyChild) || student.phone === updated.phone) continue;
              seenStudents.add(student.personId);
              const nextStudent = {
                ...student,
                phone: updated.phone,
                studentProfile: {
                  ...student.studentProfile,
                  ...(legacyFamilyChild
                    ? {
                        contactPreferences: {
                          ...prefs,
                          phoneSource: 'guardian',
                          guardianPersonId: contact.personId,
                        },
                      }
                    : {}),
                },
                ...(student.legacyPayload && typeof student.legacyPayload === 'object'
                  ? { legacyPayload: { ...student.legacyPayload, phone: updated.phone } }
                  : {}),
                version: (Number.isSafeInteger(student.version) ? student.version : 0) + 1,
                updatedAt: now,
              };
              const studentVersion = Number.isSafeInteger(student.version) ? student.version : 0;
              writes.push(
                replace(
                  'people',
                  { personId: student.personId },
                  nextStudent,
                  '((attribute_not_exists(#v) AND :v=:zero) OR #v=:v) AND familyId=:f AND #s=:active',
                  { '#v': 'version', '#s': 'status' },
                  { ':v': studentVersion, ':zero': 0, ':f': id, ':active': 'active' },
                ),
              );
              writes.push(
                check(
                  'family-links',
                  { linkId: link.linkId },
                  'familyId=:f AND guardianPersonId=:g AND studentId=:s AND institutionId=:i AND #a=:a AND relationshipVerified=:r',
                  { '#a': 'accessStatus' },
                  {
                    ':f': id,
                    ':g': contact.personId,
                    ':s': student.personId,
                    ':i': link.institutionId,
                    ':a': link.accessStatus,
                    ':r': link.relationshipVerified === true,
                  },
                ),
              );
              // Pending legacy links may not have a verification attribute.
              if (link.relationshipVerified === undefined) {
                const action = writes[writes.length - 1].ConditionCheck;
                action.ConditionExpression = action.ConditionExpression.replace(
                  'relationshipVerified=:r',
                  'attribute_not_exists(relationshipVerified)',
                );
                delete action.ExpressionAttributeValues[':r'];
              }
            }
            linkCursor = page.LastEvaluatedKey;
          } while (linkCursor);
        }
        writes.push(
          put(
            'audit',
            audit(inst, claims.sub!, 'ACADEMY_FAMILY_UPDATED', 'family', id, now),
            'auditId',
          ),
        );
        if (writes.length > 25)
          throw httpError(413, 'This family has too many linked contacts to update safely.');
        await tx(writes);
        return newFamily.legacyPayload;
      }
      if (
        entity === 'enrolments' &&
        (updated.studentId !== current.studentId || updated.classId !== current.classId)
      )
        throw httpError(409, 'Enrolment identity immutable.');
      const now = new Date().toISOString();
      const next: RecordValue = {
        ...current,
        version: expectedVersion + 1,
        updatedAt: now,
        legacyPayload: { ...old, ...updated, version: expectedVersion + 1, updatedAt: now },
      };
      if (entity === 'students') {
        Object.assign(next, names(updated.name), {
          email: updated.email || '',
          phone: updated.phone || '',
          location: updated.location || '',
        });
        if (updated.phone !== current.phone && !current.personTypes?.includes('guardian')) {
          const prefs = contactPreferenceLocation(current)?.[1] || {};
          next.studentProfile = {
            ...current.studentProfile,
            contactPreferences: { ...prefs, phoneSource: 'student' },
          };
        }
      }
      if (entity === 'enrolments') {
        next.startDate = updated.startDate;
        next.endDate = updated.endDate || '';
      }
      await tx([
        replace(
          domain,
          { [key]: id },
          next,
          entity === 'enrolments' ? '#v=:v AND #i=:inst' : '#v=:v AND contains(#i,:inst)',
          { '#v': 'version', '#i': entity === 'enrolments' ? 'institutionId' : 'institutionIds' },
          { ':v': expectedVersion, ':inst': inst },
        ),
        put(
          'audit',
          audit(inst, claims.sub!, `ACADEMY_${entity.toUpperCase()}_UPDATED`, entity, id, now),
          'auditId',
        ),
      ]);
      return next.legacyPayload;
    },
  };
}
let singleton: ReturnType<typeof makeM10CoreWriteService> | undefined;
export function m10CoreWriteService() {
  if (!singleton) {
    const db = DynamoDBDocumentClient.from(
      new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }),
      { marshallOptions: { removeUndefinedValues: true } },
    );
    singleton = makeM10CoreWriteService(db);
  }
  return singleton;
}
