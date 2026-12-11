import { entityTable } from './entityTables.mjs';
import { markerId } from './websiteImportCore.mjs';
/** Link an EXISTING verified Cognito user to an imported guardian profile.
 * Does not create accounts or send invitations. Relationship approval comes from
 * the approved web registration; this operation verifies only the account identity.
 */
import { randomUUID } from 'node:crypto';
import {
  CognitoIdentityProviderClient,
  ListUsersCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { demandInstitution, httpError } from './model.ts';
import type { Claims, InstitutionId } from './model.ts';
import { cognitoSubjectGuardId, guardianInstitutionGuardId } from './guardianIdentityKey.mjs';
export interface M9IdentityDb {
  send(command: any): Promise<any>;
}
export interface M9IdentityProvider {
  send(command: any): Promise<any>;
}
const idPattern = /^web_[a-f0-9]{64}$/;
type Row = Record<string, any>;
const validEmail = (s: string) =>
  /^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/.test(s) && s.length <= 254;
const attr = (attrs: Array<{ Name?: string; Value?: string }> | undefined, key: string) =>
  attrs?.find((x) => x.Name === key)?.Value || '';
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
const table = (entity: string) => entityTable(entity);
export function makeM9VerifiedCognitoLink(
  db: M9IdentityDb,
  cognito: M9IdentityProvider,
  poolId: string,
) {
  return async function link(
    registrationId: string,
    institution: InstitutionId,
    claims: Claims,
    execute = false,
    expectedSubject = '',
  ) {
    demandInstitution(claims, institution);
    const finalMode = process.env.SADHANA_ENTITY_TABLE_SET === 'final';
    const finalAllowed =
      finalMode &&
      institution === 'raaga' &&
      process.env.SADHANA_ENTITY_FINAL_ACK === 'enabled' &&
      process.env.SADHANA_DATA_MODE !== 'split';
    if (finalMode && !finalAllowed)
      throw httpError(503, 'Canonical identity linking is not authorised.');
    if (!finalMode && process.env.M95_ONBOARDING_MODE !== 'enabled')
      throw httpError(404, 'M9 onboarding disabled.');
    if (
      execute &&
      (finalMode
        ? process.env.SADHANA_FINAL_RAAGA_PARENT_LINK_WRITES !== 'enabled'
        : process.env.M9_VERIFIED_IDENTITY_LINK_WRITES !== 'enabled')
    )
      throw httpError(403, 'Verified identity linking is disabled.');
    if (!idPattern.test(registrationId))
      throw httpError(400, 'Invalid M9 registration identifier.');
    if (!poolId) throw httpError(503, 'Cognito identity provider not configured.');
    // An explicit subject can be supplied by older flows. The admin-facing
    // cross-institution action may omit it; in that case the verified, exact
    // registration email must resolve to one Cognito account and no other.
    if (expectedSubject && !/^[a-zA-Z0-9-]{8,128}$/.test(expectedSubject))
      throw httpError(400, 'Invalid verified Cognito subject.');
    const reg = (
      await db.send(
        new GetCommand({
          TableName: table('registrations'),
          Key: { registrationId },
          ConsistentRead: true,
        }),
      )
    ).Item;
    if (
      !reg ||
      reg.institutionId !== institution ||
      reg.importStatus !== 'imported' ||
      !reg.familyId ||
      (finalMode &&
        (reg.source !== 'website' ||
          !/^RS-[A-Za-z0-9_-]{1,110}$/.test(reg.externalRegistrationId || '') ||
          reg.registrationId !== markerId('raaga', reg.externalRegistrationId)))
    )
      throw httpError(409, 'Imported registration not found for this academy.');
    const family = (
      await db.send(
        new GetCommand({
          TableName: table('families'),
          Key: { familyId: reg.familyId },
          ConsistentRead: true,
        }),
      )
    ).Item;
    if (!family || !family.primaryContactPersonId || !family.institutionIds?.includes(institution))
      throw httpError(409, 'Family identity requires review.');
    const person = (
      await db.send(
        new GetCommand({
          TableName: table('people'),
          Key: { personId: family.primaryContactPersonId },
          ConsistentRead: true,
        }),
      )
    ).Item;
    const email = String(person?.email || '')
      .trim()
      .toLowerCase();
    if (
      !person ||
      person.status !== 'active' ||
      !person.personTypes?.includes('guardian') ||
      !person.institutionIds?.includes(institution) ||
      person.familyId !== family.familyId ||
      !validEmail(email)
    )
      throw httpError(409, 'Primary contact identity requires administrator review.');
    const list = await cognito.send(
      new ListUsersCommand({ UserPoolId: poolId, Filter: `email = "${email}"`, Limit: 20 }),
    );
    const matchingEmail = (list.Users ?? []).filter(
      (u: any) => String(attr(u.Attributes, 'email')).toLowerCase() === email,
    );
    if (list.PaginationToken || matchingEmail.length !== 1)
      throw httpError(409, 'Cognito email identity is ambiguous; administrator review required.');
    const exact = matchingEmail.filter(
      (u: any) =>
        attr(u.Attributes, 'email_verified') === 'true' &&
        !!attr(u.Attributes, 'sub') &&
        u.Enabled === true &&
        u.UserStatus === 'CONFIRMED' &&
        (!expectedSubject || attr(u.Attributes, 'sub') === expectedSubject),
    );
    if (exact.length !== 1)
      throw httpError(
        409,
        'One verified Cognito identity is required. Do not create duplicate accounts.',
      );
    const subject = attr(exact[0].Attributes, 'sub');
    if ((expectedSubject && subject !== expectedSubject) || subject.length > 128)
      throw httpError(409, 'Unexpected Cognito identity.');
    if (person.cognitoSub && person.cognitoSub !== subject)
      throw httpError(409, 'Primary contact already uses another Cognito identity.');
    // Raagasudha registration details remain authoritative except for a phone
    // number Cognito has already verified. Copy that one value when linking.
    const cognitoPhone = attr(exact[0].Attributes, 'phone_number');
    const phoneToCopy =
      finalMode &&
      institution === 'raaga' &&
      attr(exact[0].Attributes, 'phone_number_verified') === 'true' &&
      /^\+[1-9]\d{7,14}$/.test(cognitoPhone)
        ? cognitoPhone
        : undefined;
    // Guard the identity association with a transaction, not a non-unique GSI.
    const legacyGuardKey = cognitoSubjectGuardId(subject),
      guardKey = guardianInstitutionGuardId(subject, institution);
    const [guardResult, legacyGuardResult, usingSubject] = await Promise.all([
      db.send(
        new GetCommand({
          TableName: table('counters'),
          Key: { counterId: guardKey },
          ConsistentRead: true,
        }),
      ),
      db.send(
        new GetCommand({
          TableName: table('counters'),
          Key: { counterId: legacyGuardKey },
          ConsistentRead: true,
        }),
      ),
      db.send(
        new QueryCommand({
          TableName: table('people'),
          IndexName: 'CognitoIdentityIndex',
          KeyConditionExpression: 'cognitoSub = :sub',
          ExpressionAttributeValues: { ':sub': subject },
          Limit: 20,
        }),
      ),
    ]);
    const guard = guardResult.Item,
      legacyGuard = legacyGuardResult.Item,
      linkedPeople = usingSubject.Items ?? [];
    const foreignPeople = linkedPeople.filter((p: any) => p.personId !== person.personId);
    const safeForeignPeople = foreignPeople.every(
      (p: any) =>
        p.status === 'active' &&
        p.personTypes?.includes('guardian') &&
        String(p.email || '')
          .trim()
          .toLowerCase() === email &&
        Array.isArray(p.institutionIds) &&
        !p.institutionIds.includes(institution),
    );
    if (
      usingSubject.LastEvaluatedKey ||
      !safeForeignPeople ||
      linkedPeople.some(
        (p: any) => p.personId !== person.personId && p.institutionIds?.includes(institution),
      ) ||
      (guard && guard.personId !== person.personId)
    )
      throw httpError(
        409,
        'Cognito account is already linked to another identity in this institution.',
      );
    let phoneGuard: Row | undefined;
    let oldPhoneGuard: Row | undefined;
    const previousPhone = String(family.phone || person.phone || '');
    const phoneGuardId = phoneToCopy ? `FAMILY_PHONE#raaga#${phoneToCopy}` : '';
    const oldPhoneGuardId =
      phoneToCopy && previousPhone && previousPhone !== phoneToCopy
        ? `FAMILY_PHONE#raaga#${previousPhone}`
        : '';
    if (phoneGuardId) {
      phoneGuard = (
        await db.send(
          new GetCommand({
            TableName: table('counters'),
            Key: { counterId: phoneGuardId },
            ConsistentRead: true,
          }),
        )
      ).Item;
      if (
        phoneGuard &&
        (phoneGuard.familyId !== family.familyId || phoneGuard.personId !== person.personId)
      )
        throw httpError(
          409,
          'Verified Cognito phone number is already assigned to another family in the academy.',
        );
    }
    if (oldPhoneGuardId) {
      oldPhoneGuard = (
        await db.send(
          new GetCommand({
            TableName: table('counters'),
            Key: { counterId: oldPhoneGuardId },
            ConsistentRead: true,
          }),
        )
      ).Item;
    }
    const inheritedChildren: Array<{ person: Row; preferencesPath: string }> = [];
    if (phoneToCopy) {
      const candidates: Row[] = [];
      let cursor: Row | undefined;
      do {
        const page = await db.send(
          new QueryCommand({
            TableName: table('family-links'),
            IndexName: 'FamilyMembersIndex',
            KeyConditionExpression: 'familyId=:family',
            ExpressionAttributeValues: { ':family': family.familyId },
            Limit: 100,
            ExclusiveStartKey: cursor,
          }),
        );
        candidates.push(...(page.Items || []));
        cursor = page.LastEvaluatedKey;
        if (candidates.length > 200)
          throw httpError(413, 'Too many linked child contacts; academy review is needed.');
      } while (cursor);
      const childLinks = await Promise.all(
        candidates
          .filter((candidate) => candidate.linkId)
          .map(
            async (candidate) =>
              (
                await db.send(
                  new GetCommand({
                    TableName: table('family-links'),
                    Key: { linkId: candidate.linkId },
                    ConsistentRead: true,
                  }),
                )
              ).Item as Row | undefined,
          ),
      );
      const childIds = new Set<string>();
      for (const link of childLinks) {
        if (
          !link ||
          link.familyId !== family.familyId ||
          link.guardianPersonId !== person.personId ||
          link.institutionId !== 'raaga' ||
          link.accessStatus !== 'approved' ||
          link.relationshipVerified !== true ||
          typeof link.studentId !== 'string' ||
          childIds.has(link.studentId)
        )
          continue;
        childIds.add(link.studentId);
        const child = (
          await db.send(
            new GetCommand({
              TableName: table('people'),
              Key: { personId: link.studentId },
              ConsistentRead: true,
            }),
          )
        ).Item as Row | undefined;
        const preferences = child ? inheritedPhonePreferences(child) : undefined;
        const contact = preferences?.[1];
        if (
          child &&
          child.familyId === family.familyId &&
          child.status === 'active' &&
          child.personTypes?.includes('student') &&
          child.institutionIds?.includes('raaga') &&
          contact?.phoneSource === 'guardian' &&
          (!contact.guardianPersonId || contact.guardianPersonId === person.personId) &&
          child.phone !== phoneToCopy
        )
          inheritedChildren.push({ person: child, preferencesPath: preferences![0] });
      }
      // Keep the link and inherited contact updates in one DynamoDB transaction.
      if (inheritedChildren.length > 90)
        throw httpError(413, 'Too many linked child contacts; academy review is needed.');
    }
    if (legacyGuard && legacyGuard.personId !== person.personId) {
      const legacyOwner = (
        await db.send(
          new GetCommand({
            TableName: table('people'),
            Key: { personId: legacyGuard.personId },
            ConsistentRead: true,
          }),
        )
      ).Item;
      if (
        !legacyOwner ||
        legacyOwner.status !== 'active' ||
        !legacyOwner.personTypes?.includes('guardian') ||
        String(legacyOwner.email || '')
          .trim()
          .toLowerCase() !== email ||
        !Array.isArray(legacyOwner.institutionIds) ||
        legacyOwner.institutionIds.includes(institution)
      )
        throw httpError(409, 'Cognito account is already linked to a non-matching identity.');
    }
    if (person.cognitoSub === subject && guard?.personId === person.personId)
      return { registrationId, linked: true, alreadyLinked: true, guardianAccessGranted: false };
    if (!execute)
      return {
        registrationId,
        readyToLink: true,
        verifiedExistingAccount: true,
        guardianAccessGranted: false,
        invitationSent: false,
      };
    if (
      finalMode &&
      reg.provisioningStatus === 'INVITATION_SENT' &&
      reg.parentAccountSub !== subject
    )
      throw httpError(
        409,
        'Invitation belongs to a different Cognito identity; administrator review required.',
      );
    if (
      finalMode &&
      !['NOT_INVITED', 'NEEDS_VERIFICATION', 'INVITATION_SENT'].includes(reg.provisioningStatus)
    )
      throw httpError(409, 'Account provisioning state changed; administrator review required.');
    const now = new Date().toISOString();
    const familyVersion = Number.isSafeInteger(family.version) ? family.version : 0;
    const familyPhoneChanged =
      !!phoneToCopy &&
      (family.phone !== phoneToCopy ||
        (family.legacyPayload &&
          typeof family.legacyPayload === 'object' &&
          family.legacyPayload.phone !== phoneToCopy));
    try {
      await db.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: table('people'),
                Key: { personId: person.personId },
                UpdateExpression:
                  'SET cognitoSub=:sub,updatedAt=:now,version=:next' +
                  (phoneToCopy ? ',phone=:phone' : ''),
                ConditionExpression:
                  'attribute_exists(personId) AND institutionIds = :insts AND familyId=:family AND #status=:active AND (attribute_not_exists(cognitoSub) OR cognitoSub=:sub) AND version=:previous',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':sub': subject,
                  ...(phoneToCopy ? { ':phone': phoneToCopy } : {}),
                  ':now': now,
                  ':next': Number(person.version) + 1,
                  ':insts': person.institutionIds,
                  ':family': reg.familyId,
                  ':active': 'active',
                  ':previous': Number(person.version),
                },
              },
            },
            ...(familyPhoneChanged
              ? [
                  {
                    Update: {
                      TableName: table('families'),
                      Key: { familyId: family.familyId },
                      UpdateExpression:
                        'SET #phone=:phone,updatedAt=:now,#v=:next' +
                        (family.legacyPayload && typeof family.legacyPayload === 'object'
                          ? ',#legacy.#phone=:phone'
                          : ''),
                      ConditionExpression:
                        'primaryContactPersonId=:guardian AND institutionIds=:institutions AND #status=:active AND (attribute_not_exists(#v) OR #v=:previous)',
                      ExpressionAttributeNames: {
                        '#phone': 'phone',
                        '#v': 'version',
                        '#status': 'status',
                        ...(family.legacyPayload && typeof family.legacyPayload === 'object'
                          ? { '#legacy': 'legacyPayload' }
                          : {}),
                      },
                      ExpressionAttributeValues: {
                        ':phone': phoneToCopy,
                        ':now': now,
                        ':next': familyVersion + 1,
                        ':guardian': person.personId,
                        ':institutions': family.institutionIds,
                        ':active': 'active',
                        ':previous': familyVersion,
                      },
                    },
                  },
                ]
              : []),
            ...(phoneToCopy && !phoneGuard
              ? [
                  {
                    Put: {
                      TableName: table('counters'),
                      Item: {
                        counterId: phoneGuardId,
                        institutionId: 'raaga',
                        familyId: family.familyId,
                        personId: person.personId,
                        sequenceType: 'FAMILY_PHONE_GUARD',
                        createdAt: now,
                      },
                      ConditionExpression: 'attribute_not_exists(counterId)',
                    },
                  },
                ]
              : []),
            ...(oldPhoneGuard?.familyId === family.familyId &&
            oldPhoneGuard?.personId === person.personId
              ? [
                  {
                    Delete: {
                      TableName: table('counters'),
                      Key: { counterId: oldPhoneGuardId },
                      ConditionExpression: 'familyId=:family AND personId=:person',
                      ExpressionAttributeValues: {
                        ':family': family.familyId,
                        ':person': person.personId,
                      },
                    },
                  },
                ]
              : []),
            ...inheritedChildren.map(({ person: child, preferencesPath }) => ({
              Update: {
                TableName: table('people'),
                Key: { personId: child.personId },
                UpdateExpression:
                  'SET phone=:phone,updatedAt=:now,#v=:next' +
                  (child.legacyPayload && typeof child.legacyPayload === 'object'
                    ? ',#legacy.#phone=:phone'
                    : ''),
                ConditionExpression: `attribute_exists(personId) AND familyId=:family AND #status=:active AND contains(institutionIds,:institution) AND contains(personTypes,:student) AND ${preferencesPath}.phoneSource=:source AND (${preferencesPath}.guardianPersonId=:guardian OR attribute_not_exists(${preferencesPath}.guardianPersonId)) AND version=:previous`,
                ExpressionAttributeNames: {
                  '#v': 'version',
                  '#status': 'status',
                  ...(child.legacyPayload && typeof child.legacyPayload === 'object'
                    ? { '#legacy': 'legacyPayload', '#phone': 'phone' }
                    : {}),
                },
                ExpressionAttributeValues: {
                  ':phone': phoneToCopy,
                  ':now': now,
                  ':next': Number(child.version) + 1,
                  ':family': family.familyId,
                  ':active': 'active',
                  ':institution': 'raaga',
                  ':student': 'student',
                  ':source': 'guardian',
                  ':guardian': person.personId,
                  ':previous': Number(child.version),
                },
              },
            })),
            {
              Put: {
                TableName: table('counters'),
                Item: {
                  counterId: guardKey,
                  personId: person.personId,
                  institutionId: institution,
                  sequenceType: 'COGNITO_SUB_GUARD',
                  createdAt: now,
                },
                ConditionExpression: 'attribute_not_exists(counterId)',
              },
            },
            ...(!legacyGuard
              ? [
                  {
                    Put: {
                      TableName: table('counters'),
                      Item: {
                        counterId: legacyGuardKey,
                        personId: person.personId,
                        institutionId: institution,
                        sequenceType: 'COGNITO_SUB_GUARD',
                        createdAt: now,
                      },
                      ConditionExpression: 'attribute_not_exists(counterId)',
                    },
                  },
                ]
              : []),
            {
              Update: {
                TableName: table('registrations'),
                Key: { registrationId },
                UpdateExpression: 'SET provisioningStatus=:linked,updatedAt=:now',
                ConditionExpression:
                  'institutionId=:inst AND importStatus=:imported AND familyId=:family' +
                  (finalMode ? ' AND provisioningStatus=:previous' : '') +
                  (finalMode && reg.provisioningStatus === 'INVITATION_SENT'
                    ? ' AND parentAccountSub=:invitedSubject'
                    : ''),
                ExpressionAttributeValues: {
                  ':linked': 'EXISTING_ACCOUNT_LINKED',
                  ':now': now,
                  ':inst': institution,
                  ':imported': 'imported',
                  ':family': reg.familyId,
                  ...(finalMode
                    ? {
                        ':previous': reg.provisioningStatus,
                        ...(reg.provisioningStatus === 'INVITATION_SENT'
                          ? { ':invitedSubject': subject }
                          : {}),
                      }
                    : {}),
                },
              },
            },
            {
              Put: {
                TableName: table('audit'),
                Item: {
                  auditId: `m9identity_${randomUUID()}`,
                  institutionId: institution,
                  actorCognitoSub: claims.sub,
                  action: 'VERIFIED_EXISTING_COGNITO_LINK',
                  resourceType: 'person',
                  resourceId: person.personId,
                  result: 'success',
                  timestamp: now,
                  schemaVersion: 1,
                },
                ConditionExpression: 'attribute_not_exists(auditId)',
              },
            },
          ],
        }),
      );
    } catch (e: any) {
      if (['TransactionCanceledException', 'ConditionalCheckFailedException'].includes(e?.name))
        throw httpError(409, 'Identity link changed; refresh and review.');
      throw e;
    }
    return {
      registrationId,
      linked: true,
      alreadyLinked: false,
      guardianAccessGranted: false,
      invitationSent: false,
    };
  };
}
let singleton: ReturnType<typeof makeM9VerifiedCognitoLink> | undefined;
export function m9VerifiedCognitoLink() {
  const pool = process.env.SADHANA_COGNITO_USER_POOL_ID || '';
  return (singleton ??= makeM9VerifiedCognitoLink(
    DynamoDBDocumentClient.from(
      new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }),
      { marshallOptions: { removeUndefinedValues: true } },
    ),
    new CognitoIdentityProviderClient({ region: process.env.AWS_REGION || 'us-east-1' }),
    pool,
  ));
}
