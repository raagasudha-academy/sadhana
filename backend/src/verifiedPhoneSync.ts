import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { entityTable } from './entityTables.mjs';
import { httpError } from './model.ts';

type Row = Record<string, any>;
type Db = { send(command: any): Promise<any> };
const institutions = ['raaga', 'sruti'] as const;
const table = (name: string) => entityTable(name);
const iso = () => new Date().toISOString();
const inheritedPhonePreferences = (person: Row) => {
  const locations = [
    ['studentProfile.contactPreferences', person.studentProfile?.contactPreferences],
    ['contactPreferences', person.contactPreferences],
    [
      'legacyPayload.studentProfile.contactPreferences',
      person.legacyPayload?.studentProfile?.contactPreferences,
    ],
    ['legacyPayload.contactPreferences', person.legacyPayload?.contactPreferences],
  ] as const;
  return locations.find(([, preferences]) => preferences && typeof preferences === 'object');
};

export function makeVerifiedPhoneSync(db: Db) {
  const queryAll = async (name: string, index: string, key: string, value: string) => {
    const rows: Row[] = [];
    let cursor: Row | undefined;
    do {
      const page = await db.send(
        new QueryCommand({
          TableName: table(name),
          IndexName: index,
          KeyConditionExpression: '#key=:value',
          ExpressionAttributeNames: { '#key': key },
          ExpressionAttributeValues: { ':value': value },
          Limit: 100,
          ExclusiveStartKey: cursor,
        }),
      );
      rows.push(...(page.Items || []));
      cursor = page.LastEvaluatedKey;
      if (rows.length > 200)
        throw httpError(413, 'Too many linked contact records; academy review is needed.');
    } while (cursor);
    return rows;
  };
  const get = async (name: string, key: string, id: string) =>
    (
      await db.send(
        new GetCommand({ TableName: table(name), Key: { [key]: id }, ConsistentRead: true }),
      )
    ).Item as Row | undefined;
  const verifiedPeople = async (sub: string, email: string) => {
    const indexed = await queryAll('people', 'CognitoIdentityIndex', 'cognitoSub', sub);
    const records = await Promise.all(
      indexed
        .filter((p) => typeof p.personId === 'string' && p.personId)
        .map((p) => get('people', 'personId', p.personId)),
    );
    return records.filter((p): p is Row =>
      Boolean(
        p &&
        p.cognitoSub === sub &&
        p.status === 'active' &&
        String(p.email || '')
          .trim()
          .toLowerCase() === email &&
        Array.isArray(p.institutionIds) &&
        p.institutionIds.some((i) => institutions.includes(i as (typeof institutions)[number])) &&
        (p.personTypes?.includes('guardian') || p.personTypes?.includes('student')),
      ),
    );
  };

  async function phoneState(sub: string, email: string, phone: string, phoneVerified: boolean) {
    const people = await verifiedPeople(sub, email);
    const guardians = people.filter((p) => p.personTypes?.includes('guardian'));
    let outOfSync = people.some((p) => p.phone !== phone);
    for (const guardian of guardians) {
      const family = guardian.familyId
        ? await get('families', 'familyId', guardian.familyId)
        : undefined;
      if (family?.primaryContactPersonId === guardian.personId) {
        if (
          family.phone !== phone ||
          (family.legacyPayload && family.legacyPayload.phone !== phone)
        )
          outOfSync = true;
        const scoped = (guardian.institutionIds || []).filter(
          (i: string) =>
            institutions.includes(i as (typeof institutions)[number]) &&
            family.institutionIds?.includes(i),
        );
        const links = await queryAll(
          'family-links',
          'FamilyMembersIndex',
          'familyId',
          family.familyId,
        );
        for (const candidate of links) {
          if (!candidate.linkId) continue;
          const link = await get('family-links', 'linkId', candidate.linkId);
          if (
            !link ||
            link.guardianPersonId !== guardian.personId ||
            link.accessStatus !== 'approved' ||
            link.relationshipVerified !== true ||
            !scoped.includes(link.institutionId)
          )
            continue;
          const student = await get('people', 'personId', String(link.studentId || ''));
          const prefs = student ? inheritedPhonePreferences(student)?.[1] : undefined;
          if (
            student &&
            student.familyId === family.familyId &&
            prefs?.phoneSource === 'guardian' &&
            (!prefs.guardianPersonId || prefs.guardianPersonId === guardian.personId) &&
            student.phone !== phone
          )
            outOfSync = true;
        }
      }
    }
    const registeredPhones = [
      ...new Set(guardians.map((p) => String(p.phone || '')).filter(Boolean)),
    ];
    return {
      hasGuardianProfile: guardians.length > 0,
      phoneSyncRequired: guardians.length > 0 && (!phone || !phoneVerified || outOfSync),
      phoneVerificationRequired: !phone || !phoneVerified,
      registeredPhone: registeredPhones.length === 1 ? registeredPhones[0] : '',
    };
  }

  async function sync(sub: string, email: string, phone: string) {
    if (!/^\+[1-9]\d{7,14}$/.test(phone))
      throw httpError(409, 'Verify a valid phone number before syncing it.');
    const people = await verifiedPeople(sub, email);
    if (!people.length) return { updatedFamilies: 0, updatedPeople: 0, eligible: false };
    const familyPlans = new Map<
      string,
      {
        family: Row;
        guardian: Row;
        institutions: Set<string>;
        students: Map<string, { person: Row; institution: string; preferencesPath: string }>;
      }
    >();
    const standalone = new Map<string, Row>();
    for (const person of people) {
      if (person.personTypes?.includes('guardian')) {
        const family = person.familyId
          ? await get('families', 'familyId', person.familyId)
          : undefined;
        if (
          !family ||
          family.status !== 'active' ||
          family.primaryContactPersonId !== person.personId ||
          family.email?.trim().toLowerCase() !== email
        )
          continue;
        const scopedInstitutions = (person.institutionIds || []).filter(
          (i: string) =>
            institutions.includes(i as (typeof institutions)[number]) &&
            family.institutionIds?.includes(i),
        );
        if (!scopedInstitutions.length) continue;
        const indexedLinks = await queryAll(
          'family-links',
          'FamilyMembersIndex',
          'familyId',
          family.familyId,
        );
        const links = await Promise.all(
          indexedLinks.map((x) => get('family-links', 'linkId', String(x.linkId || ''))),
        );
        const planKey = `${family.familyId}#${person.personId}`;
        const plan = familyPlans.get(planKey) ?? {
          family,
          guardian: person,
          institutions: new Set<string>(),
          students: new Map<
            string,
            { person: Row; institution: string; preferencesPath: string }
          >(),
        };
        for (const institution of scopedInstitutions) plan.institutions.add(institution);
        for (const link of links) {
          if (
            !link ||
            link.familyId !== family.familyId ||
            link.guardianPersonId !== person.personId ||
            link.accessStatus !== 'approved' ||
            link.relationshipVerified !== true ||
            !link.studentId ||
            !scopedInstitutions.includes(link.institutionId)
          )
            continue;
          const student = await get('people', 'personId', link.studentId);
          const preferences = student ? inheritedPhonePreferences(student) : undefined;
          const prefs = preferences?.[1];
          if (
            student &&
            student.familyId === family.familyId &&
            student.status === 'active' &&
            student.personTypes?.includes('student') &&
            student.institutionIds?.includes(link.institutionId) &&
            prefs?.phoneSource === 'guardian' &&
            (!prefs.guardianPersonId || prefs.guardianPersonId === person.personId)
          )
            plan.students.set(student.personId, {
              person: student,
              institution: link.institutionId,
              preferencesPath: preferences![0],
            });
        }
        familyPlans.set(planKey, plan);
      } else {
        standalone.set(person.personId, person);
      }
    }

    const plans = [...familyPlans.values()];
    const phoneGuards = new Map<string, { newGuard?: Row; oldGuard?: Row; oldGuardId: string }>();
    for (const plan of plans) {
      const oldPhone = String(plan.family.phone || plan.guardian.phone || '');
      for (const institution of plan.institutions) {
        const guardId = `FAMILY_PHONE#${institution}#${phone}`;
        const newGuard = await get('counters', 'counterId', guardId);
        if (
          newGuard &&
          (newGuard.familyId !== plan.family.familyId ||
            newGuard.personId !== plan.guardian.personId)
        )
          throw httpError(
            409,
            'This verified phone number is already assigned to another family in the academy. Contact the academy team.',
          );
        const oldGuardId =
          oldPhone && oldPhone !== phone ? `FAMILY_PHONE#${institution}#${oldPhone}` : '';
        const oldGuard = oldGuardId ? await get('counters', 'counterId', oldGuardId) : undefined;
        phoneGuards.set(`${plan.family.familyId}#${institution}`, {
          newGuard,
          oldGuard,
          oldGuardId,
        });
      }
    }

    let updatedFamilies = 0;
    let updatedPeople = 0;
    for (const plan of plans) {
      const changedStudents = [...plan.students.values()].filter(
        ({ person }) => person.phone !== phone,
      );
      const familyPhoneChanged = plan.family.phone !== phone;
      const legacyPhoneChanged =
        Boolean(plan.family.legacyPayload) && plan.family.legacyPayload.phone !== phone;
      const guardianPhoneChanged = plan.guardian.phone !== phone;
      const actions: Row[] = [];
      const now = iso();
      const putIfCurrent = (
        entity: string,
        key: string,
        current: Row,
        next: Row,
        condition: string,
        names: Row,
        values: Row,
      ) =>
        actions.push({
          Put: {
            TableName: table(entity),
            Item: next,
            ConditionExpression: condition,
            ExpressionAttributeNames: names,
            ExpressionAttributeValues: values,
          },
        });
      const versionCondition = '((attribute_not_exists(#v) AND :oldv=:zero) OR #v=:oldv)';
      const familyNext = {
        ...plan.family,
        phone,
        ...(plan.family.legacyPayload && typeof plan.family.legacyPayload === 'object'
          ? { legacyPayload: { ...plan.family.legacyPayload, phone } }
          : {}),
        version: (Number.isSafeInteger(plan.family.version) ? plan.family.version : 0) + 1,
        updatedAt: now,
      };
      const guardianNext = {
        ...plan.guardian,
        phone,
        version: (Number.isSafeInteger(plan.guardian.version) ? plan.guardian.version : 0) + 1,
        updatedAt: now,
      };
      let guardChanged = false;
      if (familyPhoneChanged || legacyPhoneChanged) {
        putIfCurrent(
          'families',
          'familyId',
          plan.family,
          familyNext,
          `${versionCondition} AND primaryContactPersonId=:guardian AND #status=:active AND email=:email`,
          { '#v': 'version', '#status': 'status' },
          {
            ':oldv': Number.isSafeInteger(plan.family.version) ? plan.family.version : 0,
            ':zero': 0,
            ':guardian': plan.guardian.personId,
            ':active': 'active',
            ':email': plan.family.email,
          },
        );
      }
      if (guardianPhoneChanged) {
        putIfCurrent(
          'people',
          'personId',
          plan.guardian,
          guardianNext,
          `${versionCondition} AND cognitoSub=:sub AND email=:email AND #status=:active AND familyId=:family`,
          { '#v': 'version', '#status': 'status' },
          {
            ':oldv': Number.isSafeInteger(plan.guardian.version) ? plan.guardian.version : 0,
            ':zero': 0,
            ':sub': sub,
            ':email': plan.guardian.email,
            ':active': 'active',
            ':family': plan.family.familyId,
          },
        );
      }
      for (const { person: student, institution, preferencesPath } of changedStudents) {
        actions.push({
          Put: {
            TableName: table('people'),
            Item: {
              ...student,
              phone,
              ...(student.legacyPayload && typeof student.legacyPayload === 'object'
                ? { legacyPayload: { ...student.legacyPayload, phone } }
                : {}),
              version: (Number.isSafeInteger(student.version) ? student.version : 0) + 1,
              updatedAt: now,
            },
            ConditionExpression: `${versionCondition} AND familyId=:family AND #status=:active AND contains(institutionIds,:institution) AND contains(personTypes,:student) AND ${preferencesPath}.phoneSource=:source AND (${preferencesPath}.guardianPersonId=:guardian OR attribute_not_exists(${preferencesPath}.guardianPersonId))`,
            ExpressionAttributeNames: { '#v': 'version', '#status': 'status' },
            ExpressionAttributeValues: {
              ':oldv': Number.isSafeInteger(student.version) ? student.version : 0,
              ':zero': 0,
              ':family': plan.family.familyId,
              ':active': 'active',
              ':institution': institution,
              ':student': 'student',
              ':source': 'guardian',
              ':guardian': plan.guardian.personId,
            },
          },
        });
      }
      for (const institution of plan.institutions) {
        const guard = phoneGuards.get(`${plan.family.familyId}#${institution}`)!;
        if (!guard.newGuard)
          actions.push({
            Put: {
              TableName: table('counters'),
              Item: {
                counterId: `FAMILY_PHONE#${institution}#${phone}`,
                institutionId: institution,
                familyId: plan.family.familyId,
                personId: plan.guardian.personId,
                sequenceType: 'FAMILY_PHONE_GUARD',
                createdAt: now,
              },
              ConditionExpression: 'attribute_not_exists(counterId)',
            },
          });
        if (!guard.newGuard) guardChanged = true;
        if (
          guard.oldGuard &&
          guard.oldGuard.familyId === plan.family.familyId &&
          guard.oldGuard.personId === plan.guardian.personId
        )
          actions.push({
            Delete: {
              TableName: table('counters'),
              Key: { counterId: guard.oldGuardId },
              ConditionExpression: 'familyId=:family AND personId=:person',
              ExpressionAttributeValues: {
                ':family': plan.family.familyId,
                ':person': plan.guardian.personId,
              },
            },
          });
        if (
          guard.oldGuard &&
          guard.oldGuard.familyId === plan.family.familyId &&
          guard.oldGuard.personId === plan.guardian.personId
        )
          guardChanged = true;
      }
      if (!actions.length) continue;
      const hasChanges =
        familyPhoneChanged ||
        legacyPhoneChanged ||
        guardianPhoneChanged ||
        changedStudents.length > 0 ||
        guardChanged;
      if (!hasChanges) continue;
      const auditInstitutions = [...plan.institutions];
      if (actions.length + auditInstitutions.length > 25)
        throw httpError(
          413,
          'This family has too many linked contact records for a safe update. Contact the academy team.',
        );
      for (const institutionId of auditInstitutions)
        actions.push({
          Put: {
            TableName: table('audit'),
            Item: {
              auditId: `aud_${randomUUID()}`,
              institutionId,
              actorCognitoSub: sub,
              action: 'GUARDIAN_PHONE_VERIFIED_AND_SYNCED',
              resourceType: 'family',
              resourceId: plan.family.familyId,
              result: 'success',
              timestamp: now,
              schemaVersion: 1,
            },
            ConditionExpression: 'attribute_not_exists(auditId)',
          },
        });
      await db.send(new TransactWriteCommand({ TransactItems: actions }));
      if (familyPhoneChanged || legacyPhoneChanged || guardianPhoneChanged || guardChanged)
        updatedFamilies += 1;
      updatedPeople += (guardianPhoneChanged ? 1 : 0) + changedStudents.length;
    }

    for (const person of standalone.values()) {
      if (person.phone === phone) continue;
      await db.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: table('people'),
                Item: {
                  ...person,
                  phone,
                  version: (Number.isSafeInteger(person.version) ? person.version : 0) + 1,
                  updatedAt: iso(),
                },
                ConditionExpression:
                  'cognitoSub=:sub AND email=:email AND #status=:active AND #v=:version',
                ExpressionAttributeNames: { '#status': 'status', '#v': 'version' },
                ExpressionAttributeValues: {
                  ':sub': sub,
                  ':email': person.email,
                  ':active': 'active',
                  ':version': person.version,
                },
              },
            },
          ],
        }),
      );
      updatedPeople += 1;
    }
    return { updatedFamilies, updatedPeople, eligible: true };
  }
  return { phoneState, sync };
}

const db = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }),
  {
    marshallOptions: { removeUndefinedValues: true },
  },
);
const service = makeVerifiedPhoneSync(db);
export const verifiedPhoneState = service.phoneState;
export const syncVerifiedPhone = service.sync;
