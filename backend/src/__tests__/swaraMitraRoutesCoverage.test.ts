import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  CognitoIdentityProviderClient,
  AdminListGroupsForUserCommand,
  ListUsersCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';
import { swaraMitraWhatsappRoute, swaraMitraWhatsappOutboxRoute } from '../swaramitraWhatsapp.ts';

const secret = 'synthetic-test-key';
const phone = '+447700900123';
const actor = {
  personId: 'person_test',
  cognitoSub: 'subject_test',
  displayName: 'Test Learner',
  status: 'active',
  institutionIds: ['sruti'],
  personTypes: ['student'],
  studentProfile: { rollNumbers: { sruti: 'S-001' }, swaraMitra: { whatsappAllowed: true } },
};
const classRow = {
  classId: 'class_test',
  institutionId: 'sruti',
  name: 'Test Class',
  location: 'Online',
};
const enrolment = {
  enrolmentId: 'enrol_test',
  studentId: actor.personId,
  classId: classRow.classId,
  institutionId: 'sruti',
  status: 'active',
};

function signed(body: unknown, outbox = false, raw = false) {
  const payload = raw ? String(body) : JSON.stringify(body);
  const timestamp = String(Date.now());
  const nonce = randomUUID();
  return {
    rawPath: '/api/integrations/swaramitra/whatsapp' + (outbox ? '/outbox' : ''),
    httpMethod: 'POST',
    body: payload,
    headers: {
      'X-SwaraMitra-Timestamp': timestamp,
      'X-SwaraMitra-Nonce': nonce,
      'X-SwaraMitra-Signature': createHmac('sha256', secret)
        .update(timestamp + '.' + nonce + '.' + payload)
        .digest('hex'),
    },
  };
}
const parsed = (result: any) => JSON.parse(result.body);

function setup(t: any) {
  const env = {
    SADHANA_SWARAMITRA_WHATSAPP: 'enabled',
    SADHANA_ENTITY_TABLE_SET: 'final',
    SADHANA_ENTITY_FINAL_ACK: 'enabled',
    SADHANA_DATA_MODE: 'final',
    SADHANA_FINAL_FAMILY_READS: 'enabled',
    SADHANA_FINAL_LEARNER_READS: 'enabled',
    SADHANA_FINAL_LEARNER_EXTRAS_READS: 'enabled',
    SADHANA_FINAL_LEARNER_PREFERENCES_PARITY: 'enabled',
    SADHANA_COGNITO_USER_POOL_ID: 'test-pool',
    SWARAMITRA_SERVICE_CREDENTIAL_PARAMETER: 'test-param',
    SWARAMITRA_WHATSAPP_OUTBOX_TABLE: 'test-outbox',
    SADHANA_ENTITY_STAGE: 'dev',
  };
  const original = { ...process.env };
  Object.assign(process.env, env);
  delete process.env.SADHANA_LEARNER_MEDIA_BUCKET;
  t.after(() => {
    process.env = original;
  });
  const state: any = {
    people: [structuredClone(actor)],
    groups: [],
    users: [
      {
        Username: 'test-user',
        Enabled: true,
        UserStatus: 'CONFIRMED',
        Attributes: [
          { Name: 'sub', Value: 'subject_test' },
          { Name: 'phone_number', Value: phone },
          { Name: 'phone_number_verified', Value: 'true' },
          { Name: 'name', Value: 'Test Learner' },
        ],
      },
    ],
    enrolments: [structuredClone(enrolment)],
    classes: [classRow],
    links: [],
    jobs: [],
    nonces: new Set(),
    updates: [],
  };
  t.mock.method(SSMClient.prototype, 'send', async (cmd: any) => {
    assert.ok(cmd instanceof GetParameterCommand);
    assert.equal(cmd.input.Name, 'test-param');
    return { Parameter: { Value: secret } };
  });
  t.mock.method(CognitoIdentityProviderClient.prototype, 'send', async (cmd: any) => {
    if (cmd instanceof ListUsersCommand) return { Users: state.users };
    if (cmd instanceof AdminListGroupsForUserCommand)
      return { Groups: state.groups.map((GroupName: string) => ({ GroupName })) };
    throw Error('Unexpected Cognito operation: ' + cmd.constructor.name);
  });
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (cmd: any) => {
    const x = cmd.input;
    if (cmd instanceof PutCommand && x.Item?.recordType === 'request-nonce') {
      if (state.nonces.has(x.Item.deliveryId))
        throw Object.assign(Error('replayed'), { name: 'ConditionalCheckFailedException' });
      state.nonces.add(x.Item.deliveryId);
      return {};
    }
    if (cmd instanceof QueryCommand) {
      switch (x.IndexName) {
        case 'CognitoIdentityIndex':
          return {
            Items: state.people.filter(
              (p: any) => p.cognitoSub === x.ExpressionAttributeValues[':value'],
            ),
          };
        case 'GuardianAccessIndex':
          return { Items: state.links };
        case 'StudentEnrolmentsIndex':
        case 'ClassEnrolmentsIndex':
          return { Items: state.enrolments };
        case 'QueueByStatus':
          return { Items: x.ExpressionAttributeValues[':pending'] ? state.jobs : [] };
        case 'QueueByLease':
          return { Items: [] };
        default:
          return { Items: [] };
      }
    }
    if (cmd instanceof GetCommand) {
      const key = x.Key;
      if (key.personId) return { Item: state.people.find((p: any) => p.personId === key.personId) };
      if (key.enrolmentId)
        return { Item: state.enrolments.find((p: any) => p.enrolmentId === key.enrolmentId) };
      if (key.linkId) return { Item: state.links.find((p: any) => p.linkId === key.linkId) };
      if (key.deliveryId)
        return { Item: state.jobs.find((p: any) => p.deliveryId === key.deliveryId) };
      if (key.classId) return { Item: state.classes.find((p: any) => p.classId === key.classId) };
      return {};
    }
    if (cmd.constructor.name === 'BatchGetCommand') {
      const [table, req] = Object.entries(x.RequestItems)[0] as [string, any];
      return {
        Responses: {
          [table]: state.classes.filter((c: any) =>
            req.Keys.some((k: any) => k.classId === c.classId),
          ),
        },
      };
    }
    if (cmd instanceof UpdateCommand) {
      state.updates.push(x);
      const row = state.jobs.find((p: any) => p.deliveryId === x.Key.deliveryId);
      if (!row) throw Error('Unknown delivery');
      const values = x.ExpressionAttributeValues;
      Object.assign(row, {
        status: values[':status'] || values[':leased'],
        leaseToken: values[':status'] ? undefined : values[':leaseToken'],
      });
      return { Attributes: row };
    }
    throw Error('Unexpected DynamoDB operation: ' + cmd.constructor.name);
  });
  return state;
}

test('WhatsApp route rejects unsigned, malformed and disabled requests before identity reads', async (t) => {
  setup(t);
  assert.equal(await swaraMitraWhatsappRoute({ rawPath: '/api/other' }), undefined);
  const request = signed({ phone, institution: 'sruti' });
  assert.equal((await swaraMitraWhatsappRoute({ ...request, httpMethod: 'GET' }))?.statusCode, 405);
  assert.equal(
    (await swaraMitraWhatsappRoute({ ...request, body: 'x'.repeat(4001) }))?.statusCode,
    413,
  );
  assert.equal((await swaraMitraWhatsappRoute({ ...request, headers: {} }))?.statusCode, 401);
  assert.equal((await swaraMitraWhatsappRoute({ ...request, body: '{}' }))?.statusCode, 401);
  assert.equal((await swaraMitraWhatsappRoute(signed('{', false, true)))?.statusCode, 400);
  assert.equal((await swaraMitraWhatsappRoute(signed([])))?.statusCode, 400);
  assert.equal(
    (await swaraMitraWhatsappRoute(signed({ phone: '12', institution: 'sruti' })))?.statusCode,
    400,
  );
  assert.equal(
    (await swaraMitraWhatsappRoute(signed({ phone, institution: 'sruti', studentId: '../other' })))
      ?.statusCode,
    400,
  );
  assert.equal(
    (
      await swaraMitraWhatsappRoute(
        signed({
          phone,
          institution: 'sruti',
          staffRead: { action: 'homeworkSubmissions', classId: 'bad' },
        }),
      )
    )?.statusCode,
    400,
  );
  process.env.SADHANA_SWARAMITRA_WHATSAPP = 'disabled';
  assert.equal((await swaraMitraWhatsappRoute(request))?.statusCode, 404);
  process.env.SADHANA_SWARAMITRA_WHATSAPP = 'enabled';
  process.env.SADHANA_FINAL_FAMILY_READS = 'disabled';
  assert.equal((await swaraMitraWhatsappRoute(request))?.statusCode, 503);
});

test('verified learner gets scoped class details and can lose access when permission is revoked', async (t) => {
  const state = setup(t);
  const base = { phone, institution: 'sruti' };
  const identity = parsed(await swaraMitraWhatsappRoute(signed(base)));
  assert.equal(identity.status, 'linked');
  assert.deepEqual(identity.learners, [
    { id: actor.personId, name: actor.displayName, relationship: 'self' },
  ]);
  const detail = parsed(
    await swaraMitraWhatsappRoute(signed({ ...base, studentId: actor.personId })),
  );
  assert.equal(detail.dashboard.student.name, actor.displayName);
  assert.equal(detail.dashboard.classes[0].className, classRow.name);
  assert.equal(detail.dashboard.classDetails[0].venue, 'Online');
  assert.equal(JSON.stringify(detail).includes('cognitoSub'), false);
  assert.equal(
    (await swaraMitraWhatsappRoute(signed({ ...base, studentId: 'other_person' })))?.statusCode,
    403,
  );
  state.people[0].studentProfile.swaraMitra.whatsappAllowed = false;
  assert.equal(parsed(await swaraMitraWhatsappRoute(signed(base))).status, 'permission_required');
  state.users[0].Attributes[2].Value = 'false';
  assert.equal(parsed(await swaraMitraWhatsappRoute(signed(base))).status, 'unmatched');
});

test('staff lookup requires the matching academy role and validates each requested scope', async (t) => {
  const state = setup(t);
  const request = (action: string, institution = 'sruti') =>
    signed({ phone, institution, staffRead: { action } });
  let calls = 0;
  const reader = async (institution: any, subject: string, groups: string[], lookup: any) => {
    calls++;
    assert.equal(subject, 'subject_test');
    return { status: 200, body: { institution, lookup, groups } };
  };
  assert.equal(
    parsed(await swaraMitraWhatsappRoute(request('fees'), reader)).status,
    'staff_permission_denied',
  );
  assert.equal(calls, 0);
  state.groups = ['sruti-admin'];
  const result = parsed(await swaraMitraWhatsappRoute(request('fees'), reader));
  assert.equal(result.status, 'staff_data');
  assert.deepEqual(result.staffRoles, ['admin']);
  assert.equal(
    parsed(await swaraMitraWhatsappRoute(request('fees', 'raaga'), reader)).status,
    'staff_permission_denied',
  );
  assert.equal((await swaraMitraWhatsappRoute(request('classes')))?.statusCode, 503);
  assert.equal(
    parsed(
      await swaraMitraWhatsappRoute(request('classes'), async () => ({ status: 403, body: {} })),
    ).status,
    'staff_permission_denied',
  );
  assert.equal(
    parsed(
      await swaraMitraWhatsappRoute(request('classes'), async () => ({ status: 500, body: {} })),
    ).status,
    'staff_read_unavailable',
  );
});

test('teacher scope comes from a current academy profile, not a stale index', async (t) => {
  const state = setup(t);
  state.people = [
    {
      personId: 'teacher_test',
      cognitoSub: 'subject_test',
      status: 'active',
      institutionIds: ['sruti'],
      personTypes: ['teacher'],
      legacyPayload: { active: true, institutions: ['sruti'] },
    },
  ];
  const request = (action: string, institution = 'sruti') =>
    signed({
      phone,
      institution,
      staffRead: { action, ...(action === 'homework' ? { classId: 'class_test' } : {}) },
    });
  const reader = async (_institution: any, _subject: string, groups: string[], lookup: any) => ({
    status: 200,
    body: { groups, lookup },
  });
  const result = parsed(await swaraMitraWhatsappRoute(request('homework'), reader));
  assert.deepEqual(result.staffRoles, ['teacher']);
  assert.deepEqual(result.data.groups, ['sruti-viewer']);
  assert.equal(result.data.lookup.classId, 'class_test');
  assert.equal(
    parsed(await swaraMitraWhatsappRoute(request('pendingWebsiteRegistrations'), reader)).status,
    'staff_permission_denied',
  );
  assert.equal(
    parsed(await swaraMitraWhatsappRoute(request('classes', 'raaga'), reader)).status,
    'staff_permission_denied',
  );
  state.people[0].legacyPayload.active = false;
  assert.equal(
    parsed(await swaraMitraWhatsappRoute(request('classes'), reader)).status,
    'staff_permission_denied',
  );
});

test('outbox claims only current consenting recipients and suppresses changed enrolments', async (t) => {
  const state = setup(t);
  const token = randomUUID();
  const job = {
    deliveryId: 'a'.repeat(64),
    leaseToken: token,
    status: 'pending',
    attempts: 1,
    studentId: actor.personId,
    enrolmentId: enrolment.enrolmentId,
    expectedStatus: 'active',
    institutionId: 'sruti',
    classId: classRow.classId,
    className: classRow.name,
    requestId: 'request_test',
    message: 'Reminder for Test Learner: Please practise.',
  };
  state.jobs = [job];
  state.people[0].phone = phone;
  const request = signed({ action: 'poll', limit: 5 }, true);
  const result = parsed(await swaraMitraWhatsappOutboxRoute(request));
  assert.equal(result.messages.length, 1);
  assert.equal(result.messages[0].recipientPhone, phone);
  assert.match(result.messages[0].message, /Test Learner/);
  assert.match(result.messages[0].message, /Please practise/);
  assert.doesNotMatch(result.messages[0].message, /Reminder for/);
  assert.equal((await swaraMitraWhatsappOutboxRoute(request))?.statusCode, 401);
  const leaseToken = job.leaseToken;
  assert.deepEqual(
    parsed(
      await swaraMitraWhatsappOutboxRoute(
        signed(
          {
            action: 'ack',
            deliveryId: job.deliveryId,
            leaseToken,
            outcome: 'sent',
            whatsappMessageId: 'message_test',
            recipientPhone: phone,
          },
          true,
        ),
      ),
    ),
    { ok: true },
  );
  assert.equal(
    (
      await swaraMitraWhatsappOutboxRoute(
        signed(
          {
            action: 'ack',
            deliveryId: job.deliveryId,
            leaseToken,
            outcome: 'sent',
            whatsappMessageId: 'message_test',
          },
          true,
        ),
      )
    )?.statusCode,
    400,
  );
  state.enrolments[0].status = 'archived';
  const suppressed = parsed(await swaraMitraWhatsappOutboxRoute(signed({ action: 'poll' }, true)));
  assert.deepEqual(suppressed.messages, []);
  assert.equal(state.jobs[0].status, 'suppressed');
  assert.equal(
    (await swaraMitraWhatsappOutboxRoute(signed({ action: 'context', phone: 'bad' }, true)))
      ?.statusCode,
    400,
  );
  assert.equal(
    (await swaraMitraWhatsappOutboxRoute(signed({ action: 'unknown' }, true)))?.statusCode,
    400,
  );
});

test('shared-contact outbox does not disclose names when contacts have diverged', async (t) => {
  const state = setup(t);
  const other = {
    ...structuredClone(actor),
    personId: 'person_other',
    displayName: 'Other Learner',
    phone: '+447700900999',
  };
  state.people[0].phone = phone;
  state.people.push(other);
  state.enrolments.push({ ...enrolment, enrolmentId: 'enrol_other', studentId: other.personId });
  state.jobs = [
    {
      deliveryId: 'b'.repeat(64),
      status: 'pending',
      attempts: 1,
      groupStudentIds: [actor.personId, other.personId],
      institutionId: 'sruti',
      classId: classRow.classId,
      className: classRow.name,
      message: 'Hello {{studentNames}}',
    },
  ];
  const result = parsed(await swaraMitraWhatsappOutboxRoute(signed({ action: 'poll' }, true)));
  assert.deepEqual(result.messages, []);
  assert.equal(state.jobs[0].status, 'suppressed');
});
