import test from 'node:test';
import assert from 'node:assert/strict';
import { DynamoDBDocumentClient, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { academyDirectory, publicAdmin, publicTeacher, publicVenue } from '../academyDirectory.ts';

test('academy directory resolves active enrolments and publishes only safe scoped contact fields', async (t) => {
  const keys = ['SADHANA_TABLE_NAME', 'SADHANA_DATA_MODE', 'SADHANA_COGNITO_USER_POOL_ID'];
  const old = keys.map((k) => process.env[k]);
  Object.assign(process.env, {
    SADHANA_TABLE_NAME: 'offline',
    SADHANA_DATA_MODE: 'single',
    SADHANA_COGNITO_USER_POOL_ID: 'offline-pool',
  });
  t.after(() =>
    keys.forEach((k, i) => {
      if (old[i] === undefined) delete process.env[k];
      else process.env[k] = old[i];
    }),
  );
  const teacher = {
    id: 'teacher-1',
    displayName: 'Teacher One',
    active: true,
    institutions: ['sruti'],
    subjects: ['Vedic Chanting', 1],
    email: 'private@example.test',
  };
  const venues = [
    { id: 'v1', name: 'Hall', address: 'Main Street', location: 'Durham', status: 'active' },
    { id: 'v2', name: 'Old Hall', status: 'archived' },
  ];
  const enrolments: any[] = [
    { id: 'e1', studentId: 's1', classId: 'c1', institution: 'sruti', startDate: '2000-01-01' },
    { id: 'e2', studentId: 's1', classId: 'c2', institution: 'raaga', startDate: '2000-01-01' },
    {
      id: 'e3',
      studentId: 's1',
      classId: 'c3',
      institution: 'sruti',
      startDate: '2000-01-01',
      archived: true,
    },
  ];
  let overflow = false;
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (cmd: any) => {
    const x = cmd.input;
    if (cmd instanceof QueryCommand) {
      if (x.IndexName === 'GSI1')
        return { Items: enrolments, ...(overflow ? { LastEvaluatedKey: { PK: 'more' } } : {}) };
      const pk = x.ExpressionAttributeValues[':pk'];
      if (pk === 'TEACHER_REGISTRY')
        return {
          Items: [
            teacher,
            { ...teacher, id: 'other', displayName: 'Other Academy', institutions: ['raaga'] },
            { ...teacher, id: 'inactive', displayName: 'Inactive', active: false },
          ],
        };
      if (pk === 'DIRECTORY#VENUE') return { Items: venues };
    }
    if (cmd instanceof GetCommand) {
      if (x.Key.PK.startsWith('ENROLMENT#'))
        return { Item: enrolments.find((e) => 'ENROLMENT#' + e.id === x.Key.PK) };
      if (x.Key.PK === 'SCHEDULE#sruti')
        return { Item: { id: 'c1', recordType: 'class', institution: 'sruti', venueId: 'v1' } };
    }
    throw Error('Unexpected command ' + cmd.constructor.name);
  });
  let page = 0;
  t.mock.method(CognitoIdentityProviderClient.prototype, 'send', async (cmd: any) => {
    assert.equal(cmd.input.GroupName, 'sruti-admin');
    if (!page++)
      return {
        Users: [
          {
            Enabled: true,
            Attributes: [
              { Name: 'name', Value: 'Admin One' },
              { Name: 'email', Value: 'private@example.test' },
            ],
          },
          { Enabled: false, Attributes: [] },
        ],
        NextToken: 'next',
      };
    return {
      Users: [
        {
          Attributes: [
            { Name: 'given_name', Value: 'Admin' },
            { Name: 'family_name', Value: 'Two' },
          ],
        },
      ],
    };
  });
  const result = await academyDirectory('sruti', 's1');
  assert.deepEqual(
    result.teachers.map((t) => t.name),
    ['Teacher One'],
  );
  assert.deepEqual(result.teachers[0].subjects, ['Vedic Chanting']);
  assert.deepEqual(
    result.administrators.map((a) => a.name),
    ['Admin One', 'Admin Two'],
  );
  assert.ok(!JSON.stringify(result).includes('private@example.test'));
  assert.deepEqual(
    result.venues.map((v) => v.name),
    ['Hall'],
  );
  overflow = true;
  await assert.rejects(academyDirectory('sruti', 's1'), { status: 413 });
  await assert.rejects(academyDirectory('invalid' as any, 's1'), { status: 400 });
});

test('public directory serializers allowlist fields and handle missing values', () => {
  assert.deepEqual(publicTeacher({ displayName: ' T ', subjects: null, email: 'private' }), {
    name: 'T',
    subjects: [],
  });
  assert.deepEqual(publicAdmin({ Attributes: [{ Name: 'given_name', Value: ' A ' }] }), {
    name: 'A',
  });
  assert.deepEqual(publicVenue({ name: ' Hall ', secret: 'hidden' }), {
    name: 'Hall',
    address: '',
    location: '',
  });
});
