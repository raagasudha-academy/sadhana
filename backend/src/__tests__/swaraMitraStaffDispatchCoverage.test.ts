import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import {
  CognitoIdentityProviderClient,
  ListUsersCommand,
  AdminListGroupsForUserCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { SSMClient } from '@aws-sdk/client-ssm';
import { createHandler } from '../lambda.ts';

const teacherSub = '11111111-1111-4111-8111-111111111111';
const adminSub = '22222222-2222-4222-8222-222222222222';
const teacherId = 'TEACHER-33333333-3333-4333-8333-333333333333';
const teacher = {
  personId: 'teacher-person',
  cognitoSub: teacherSub,
  personTypes: ['teacher'],
  institutionIds: ['sruti'],
  status: 'active',
  legacyPayload: {
    id: teacherId,
    active: true,
    cognitoSub: teacherSub,
    displayName: 'Anita Teacher',
    institutions: ['sruti'],
  },
};
const student = {
  personId: 'student-person',
  personTypes: ['student'],
  institutionIds: ['sruti'],
  status: 'active',
  familyId: 'family-one',
  firstName: 'Sam',
  lastName: 'Learner',
  studentProfile: { rollNumbers: { sruti: 'S-001' } },
};
const cls = {
  classId: 'class-one',
  institutionId: 'sruti',
  recordType: 'class',
  legacyPayload: {
    id: 'class-one',
    recordType: 'class',
    institution: 'sruti',
    name: 'Chanting',
    teacherId,
    teacher: 'Anita Teacher',
    programme: 'Vedam',
    mode: 'Online',
    startTime: '10:00',
    endTime: '11:00',
  },
};
const otherClass = {
  ...cls,
  classId: 'class-two',
  legacyPayload: {
    ...cls.legacyPayload,
    id: 'class-two',
    name: 'Other Class',
    teacherId: 'other-teacher',
    teacher: 'Other Teacher',
  },
};
const session = {
  sessionId: 'session-one',
  institutionId: 'sruti',
  classId: 'class-one',
  recordType: 'class-session',
  legacyPayload: {
    id: 'session-one',
    classId: 'class-one',
    recordType: 'class-session',
    institution: 'sruti',
    name: 'Chanting',
    teacherId,
    teacher: 'Anita Teacher',
    date: '2027-01-04',
    endDate: '2027-01-04',
    startTime: '10:00',
    endTime: '11:00',
    status: 'confirmed',
    mode: 'Online',
  },
};
const enrolment = {
  enrolmentId: 'enrol-one',
  institutionId: 'sruti',
  classId: 'class-one',
  studentId: student.personId,
  status: 'active',
  startDate: '2020-01-01',
};
const tables: Record<string, any[]> = {
  people: [teacher, student],
  classes: [cls, otherClass],
  sessions: [session],
  events: [],
  venues: [],
  enrolments: [enrolment],
  families: [],
  'family-links': [],
  rsvps: [
    {
      rsvpId: 'rsvp-one',
      institutionId: 'sruti',
      studentId: student.personId,
      sessionId: 'session-one',
      intention: 'yes',
    },
  ],
  attendance: [
    {
      attendanceId: 'att-one',
      institutionId: 'sruti',
      studentId: student.personId,
      sessionId: 'session-one',
      status: 'present',
    },
  ],
  homework: [
    {
      homeworkId: 'homework-one',
      institutionId: 'sruti',
      classId: 'class-one',
      title: 'Scales',
      dueDate: '2027-01-10',
    },
  ],
  submissions: [
    {
      submissionId: 'submission-one',
      homeworkId: 'homework-one',
      institutionId: 'sruti',
      classId: 'class-one',
      studentId: student.personId,
      status: 'submitted',
      submittedAt: '2027-01-05',
    },
  ],
};
function signed(action: string, who: 'admin' | 'teacher', extra: Record<string, unknown> = {}) {
  const body = JSON.stringify({
    phone: '+447700900123',
    institution: 'sruti',
    staffRead: { action, ...extra },
  });
  const timestamp = String(Date.now()),
    nonce = randomUUID();
  return {
    rawPath: '/api/integrations/swaramitra/whatsapp',
    httpMethod: 'POST',
    body,
    headers: {
      'X-SwaraMitra-Timestamp': timestamp,
      'X-SwaraMitra-Nonce': nonce,
      'X-SwaraMitra-Signature': createHmac('sha256', 'offline-key')
        .update(timestamp + '.' + nonce + '.' + body)
        .digest('hex'),
    },
    queryStringParameters: { who },
  };
}
test('Charu dispatch projects scoped staff data and denies cross-role access', async (t) => {
  const original = { ...process.env };
  Object.assign(process.env, {
    SADHANA_SWARAMITRA_WHATSAPP: 'enabled',
    SADHANA_ENTITY_STAGE: 'test',
    SADHANA_ENTITY_TABLE_SET: 'final',
    SADHANA_ENTITY_FINAL_ACK: 'enabled',
    SADHANA_DATA_MODE: 'final',
    SADHANA_FINAL_FAMILY_READS: 'enabled',
    SADHANA_FINAL_LEARNER_READS: 'enabled',
    SADHANA_FINAL_LEARNER_EXTRAS_READS: 'enabled',
    SADHANA_FINAL_LEARNER_PREFERENCES_PARITY: 'enabled',
    SADHANA_COGNITO_USER_POOL_ID: 'test-pool',
    SWARAMITRA_SERVICE_CREDENTIAL_PARAMETER: 'test-param',
    AWS_REGION: 'us-east-1',
  });
  t.after(() => {
    process.env = original;
  });
  t.mock.method(SSMClient.prototype, 'send', async () => ({ Parameter: { Value: 'offline-key' } }));
  let role: 'admin' | 'teacher' = 'admin';
  t.mock.method(CognitoIdentityProviderClient.prototype, 'send', async (cmd: any) => {
    if (cmd instanceof ListUsersCommand)
      return {
        Users: [
          {
            Username: 'test-user',
            Enabled: true,
            UserStatus: 'CONFIRMED',
            Attributes: [
              { Name: 'sub', Value: role === 'admin' ? adminSub : teacherSub },
              { Name: 'phone_number', Value: '+447700900123' },
              { Name: 'phone_number_verified', Value: 'true' },
            ],
          },
        ],
      };
    if (cmd instanceof AdminListGroupsForUserCommand)
      return { Groups: role === 'admin' ? [{ GroupName: 'sruti-admin' }] : [] };
    throw Error('Unexpected Cognito ' + cmd.constructor.name);
  });
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (cmd: any) => {
    const input = cmd.input;
    if (cmd.constructor.name === 'QueryCommand') {
      const value =
        input.ExpressionAttributeValues[':value'] ??
        input.ExpressionAttributeValues[':sub'] ??
        input.ExpressionAttributeValues[':classId'];
      if (input.IndexName === 'CognitoIdentityIndex')
        return { Items: tables.people.filter((p) => p.cognitoSub === value) };
      if (input.IndexName === 'ClassEnrolmentsIndex')
        return { Items: tables.enrolments.filter((e) => e.classId === value) };
      if (input.IndexName === 'ClassHomeworkIndex')
        return { Items: tables.homework.filter((h) => h.classId === value) };
      if (input.IndexName === 'HomeworkSubmissionsIndex')
        return { Items: tables.submissions.filter((s) => s.homeworkId === value) };
      if (input.IndexName === 'GuardianAccessIndex') return { Items: [] };
      throw Error('Unexpected index ' + input.IndexName);
    }
    if (cmd.constructor.name === 'ScanCommand') {
      const entity = String(input.TableName).replace('test-sadhana-', '');
      if (!(entity in tables)) throw Error('Unexpected table ' + entity);
      return { Items: tables[entity] };
    }
    if (cmd.constructor.name === 'GetCommand') {
      const [key, value] = Object.entries(input.Key)[0];
      return {
        Item: Object.values(tables)
          .flat()
          .find((row) => row[key] === value),
      };
    }
    if (cmd.constructor.name === 'BatchGetCommand') {
      const [table, request] = Object.entries(input.RequestItems)[0] as [string, any];
      const entity = table.replace('test-sadhana-', '');
      return {
        Responses: {
          [table]: tables[entity].filter((row) =>
            request.Keys.some((k: any) =>
              Object.entries(k).every(([key, value]) => row[key] === value),
            ),
          ),
        },
      };
    }
    throw Error('Unexpected Dynamo ' + cmd.constructor.name);
  });
  const handler = createHandler({} as any);
  const call = async (action: string, extra: Record<string, unknown> = {}) => {
    const response = await handler(signed(action, role, extra) as any);
    assert.equal(response.statusCode, 200, action + ': ' + response.body);
    const body = JSON.parse(response.body);
    if (!['pendingWebsiteRegistrations', 'families'].includes(action))
      assert.equal(body.status, 'staff_data', action + ': ' + response.body);
    return body;
  };
  assert.equal((await call('fees')).data.available, false);
  assert.equal((await call('classes')).data.records.length, 2);
  assert.deepEqual((await call('students')).data.records, [
    { name: 'Sam Learner', rollNumber: 'S-001' },
  ]);
  assert.equal((await call('enrolments')).data.records[0].studentName, 'Sam Learner');
  assert.equal((await call('attendance')).data.records[0].studentName, 'Sam Learner');
  assert.equal((await call('rsvp')).data.records[0].intention, 'yes');
  assert.equal((await call('homework')).data.records[0].title, 'Scales');
  assert.equal((await call('homeworkSubmissions')).data.records[0].studentName, 'Sam Learner');
  assert.equal((await call('schedule')).data.records.length, 3);
  role = 'teacher';
  const classes = (await call('classes')).data.records;
  assert.deepEqual(
    classes.map((r: any) => r.id),
    ['class-one'],
  );
  assert.equal(
    (await call('schedule')).data.records.filter((r: any) => r.recordType === 'class-session')
      .length,
    1,
  );
  assert.equal((await call('students')).data.records.length, 1);
  assert.equal((await call('enrolments')).data.records[0].studentName, 'Sam Learner');
  assert.equal((await call('rsvp')).data.records[0].intention, 'yes');
  assert.equal((await call('pendingWebsiteRegistrations')).status, 'staff_permission_denied');
  const restricted = await handler(signed('families', role) as any);
  assert.equal(restricted.statusCode, 403);
});
