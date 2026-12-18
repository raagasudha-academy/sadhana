import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  ScanCommand,
  PutCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { S3Client, HeadObjectCommand } from '@aws-sdk/client-s3';
import {
  beginLearningResourceUpload,
  createLearningResource,
  createLearningResourceFolder,
  deleteLearningResource,
  listLearningResourceClasses,
  listLearningResourceFolders,
  listLearningResources,
  updateLearningResource,
} from '../learningResources.ts';

const admin = { sub: 'admin', 'cognito:groups': ['sruti-admin'] };
const teacher = { sub: 'teacher-sub', 'cognito:groups': ['sruti-viewer'] };
const student = { sub: 'student-sub' };
const guardian = { sub: 'guardian-sub' };
const classOne = 'CLASS-ONE1',
  classTwo = 'CLASS-TWO2';
const status = (n: number) => (e: unknown) => (e as { status?: number }).status === n;
function fixture(t: any) {
  const env = [
    'SADHANA_ENTITY_TABLE_SET',
    'SADHANA_ENTITY_FINAL_ACK',
    'SADHANA_DATA_MODE',
    'SADHANA_ENTITY_STAGE',
    'SADHANA_LEARNER_MEDIA_BUCKET',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_SESSION_TOKEN',
  ];
  const old = env.map((k) => process.env[k]);
  Object.assign(process.env, {
    SADHANA_ENTITY_TABLE_SET: 'final',
    SADHANA_ENTITY_FINAL_ACK: 'enabled',
    SADHANA_ENTITY_STAGE: 'dev',
    SADHANA_LEARNER_MEDIA_BUCKET: 'offline-bucket',
    AWS_ACCESS_KEY_ID: 'offline-test',
    AWS_SECRET_ACCESS_KEY: 'offline-test',
  });
  delete process.env.SADHANA_DATA_MODE;
  delete process.env.AWS_SESSION_TOKEN;
  t.after(() =>
    env.forEach((k, i) => {
      if (old[i] === undefined) delete process.env[k];
      else process.env[k] = old[i];
    }),
  );
  const people = [
    {
      personId: 'teacher_1',
      cognitoSub: teacher.sub,
      personTypes: ['teacher'],
      institutionIds: ['sruti'],
      status: 'active',
    },
    {
      personId: 'student_1',
      cognitoSub: student.sub,
      personTypes: ['student'],
      institutionIds: ['sruti'],
      status: 'active',
    },
    {
      personId: 'guardian_1',
      cognitoSub: guardian.sub,
      personTypes: ['guardian'],
      institutionIds: ['sruti'],
      status: 'active',
    },
  ];
  const classes = [
    {
      classId: classOne,
      institutionId: 'sruti',
      name: 'Chanting',
      status: 'active',
      teacherPersonIds: ['teacher_1'],
    },
    {
      classId: classTwo,
      institutionId: 'sruti',
      name: 'Music',
      status: 'active',
      teacherPersonIds: ['teacher_2'],
    },
    { classId: 'CLASS-OTHER', institutionId: 'raaga', name: 'Other', status: 'active' },
  ];
  const enrolments = [
    { classId: classOne, studentId: 'student_1', institutionId: 'sruti', status: 'active' },
    { classId: classTwo, studentId: 'student_1', institutionId: 'sruti', status: 'ended' },
  ];
  const links = [
    {
      guardianPersonId: 'guardian_1',
      studentId: 'student_1',
      institutionId: 'sruti',
      accessStatus: 'approved',
      relationshipVerified: true,
    },
  ];
  const resources: any[] = [
    {
      homeworkId: 'folder_1',
      id: 'folder_1',
      classId: 'LIBRARY-FOLDER#sruti',
      recordType: 'learning-resource-folder',
      institutionId: 'sruti',
      name: 'Chants',
      classIds: [classOne],
      status: 'active',
      version: 1,
    },
    {
      homeworkId: 'folder_2',
      id: 'folder_2',
      classId: 'LIBRARY-FOLDER#sruti',
      recordType: 'learning-resource-folder',
      institutionId: 'sruti',
      name: 'Music',
      classIds: [classTwo],
      status: 'active',
      version: 1,
    },
    ...['students', 'families', 'all'].map((audience) => ({
      homeworkId: 'resource_' + audience,
      classId: 'LIBRARY#sruti',
      recordType: 'learning-resource',
      institutionId: 'sruti',
      title: audience,
      description: '',
      folderId: 'folder_1',
      category: 'practice',
      audience,
      classIds: [classOne],
      url: 'https://example.test/file',
      status: 'published',
      version: 1,
      createdBy: teacher.sub,
    })),
    {
      homeworkId: 'resource_draft',
      classId: 'LIBRARY#sruti',
      recordType: 'learning-resource',
      institutionId: 'sruti',
      title: 'Draft',
      folderId: 'folder_1',
      category: 'practice',
      audience: 'all',
      classIds: [classOne],
      url: 'https://example.test/draft',
      status: 'draft',
      version: 1,
      createdBy: 'other',
    },
    {
      homeworkId: 'resource_syllabus',
      classId: 'LIBRARY#sruti',
      recordType: 'learning-resource',
      institutionId: 'sruti',
      title: 'Syllabus',
      category: 'syllabus',
      audience: 'all',
      classIds: [],
      description: 'Basics',
      programme: 'Vedic',
      stage: 'Entry',
      levelNumber: 1,
      status: 'published',
      version: 1,
    },
  ];
  const writes: any[] = [],
    notifications: any[] = [];
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    const i = command.input,
      table = i.TableName || '';
    if (command instanceof GetCommand) {
      if (i.Key.classId) return { Item: classes.find((x) => x.classId === i.Key.classId) };
      if (i.Key.homeworkId)
        return { Item: resources.find((x) => x.homeworkId === i.Key.homeworkId) };
    }
    if (command instanceof QueryCommand) {
      const v = i.ExpressionAttributeValues;
      if (i.IndexName === 'CognitoIdentityIndex')
        return { Items: people.filter((p) => p.cognitoSub === v[':sub']) };
      if (i.IndexName === 'GuardianAccessIndex')
        return { Items: links.filter((p) => p.guardianPersonId === v[':guardian']) };
      if (i.IndexName === 'StudentEnrolmentsIndex')
        return { Items: enrolments.filter((p) => p.studentId === v[':student']) };
      if (i.IndexName === 'ClassEnrolmentsIndex')
        return { Items: enrolments.filter((p) => p.classId === v[':classId']) };
      if (i.IndexName === 'ClassHomeworkIndex')
        return { Items: resources.filter((p) => p.classId === v[':classId']) };
    }
    if (command instanceof ScanCommand && table.endsWith('-classes'))
      return {
        Items: classes.filter((p) => p.institutionId === i.ExpressionAttributeValues[':inst']),
      };
    if (command instanceof PutCommand && table.endsWith('-notifications')) {
      notifications.push(i.Item);
      return {};
    }
    if (command instanceof TransactWriteCommand) {
      writes.push(i.TransactItems);
      for (const action of i.TransactItems) {
        if (action.Put?.Item?.homeworkId) {
          const item = action.Put.Item,
            at = resources.findIndex((x) => x.homeworkId === item.homeworkId);
          if (at < 0) resources.push(item);
          else resources[at] = item;
        } else if (action.Delete?.Key?.homeworkId) {
          const at = resources.findIndex((x) => x.homeworkId === action.Delete.Key.homeworkId);
          if (at >= 0) resources.splice(at, 1);
        }
      }
      return {};
    }
    throw Error('Unexpected DynamoDB operation ' + command.constructor.name + ' ' + table);
  });
  return { people, classes, enrolments, links, resources, writes, notifications };
}

test('canonical resource visibility follows verified identity, audience and active enrolment', async (t) => {
  const { links } = fixture(t);
  assert.deepEqual(
    (await listLearningResourceClasses('sruti', student, 'student_1')).records.map(
      (r) => r.classId,
    ),
    [classOne],
  );
  assert.deepEqual(
    (await listLearningResourceClasses('sruti', teacher)).records.map((r) => r.classId),
    [classOne],
  );
  const studentList = await listLearningResources('sruti', student, 'student_1');
  assert.deepEqual(studentList.records.map((r) => r.title).sort(), ['Syllabus', 'all', 'students']);
  assert.ok(studentList.records.every((r) => !r.canManage));
  const familyList = await listLearningResources('sruti', guardian, 'student_1');
  assert.deepEqual(familyList.records.map((r) => r.title).sort(), ['Syllabus', 'all', 'families']);
  const folders = (await listLearningResourceFolders('sruti', guardian, 'student_1')).folders;
  assert.ok(folders.some((f) => f.id === 'folder_1' && f.resourceCount === 2));
  assert.ok(!folders.some((f) => f.id === 'folder_2'));
  await assert.rejects(listLearningResources('sruti', student, 'student_other'), status(403));
  links[0].relationshipVerified = false;
  await assert.rejects(listLearningResources('sruti', guardian, 'student_1'), status(403));
  await assert.rejects(listLearningResources('raaga', teacher), status(403));
});

test('teacher publication is scoped to assigned classes and uploader ownership', async (t) => {
  const { writes, notifications } = fixture(t);
  await assert.rejects(
    createLearningResourceFolder('sruti', teacher, { name: 'Other', classIds: [classTwo] }),
    status(403),
  );
  const folder = (
    await createLearningResourceFolder('sruti', teacher, {
      name: 'Teacher notes',
      classIds: [classOne],
    })
  ).folder;
  const input = {
    folderId: folder.id,
    title: 'Practice',
    description: 'Read',
    category: 'practice',
    audience: 'students',
    url: 'https://example.test/notes',
    classIds: [classTwo],
    status: 'published',
  };
  const created = (await createLearningResource('sruti', teacher, input)).record;
  assert.deepEqual(created.classIds, [classOne]);
  assert.equal(created.version, 1);
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].recipientPersonId, 'student_1');
  await assert.rejects(
    updateLearningResource('sruti', teacher, 'resource_draft', {
      ...input,
      folderId: 'folder_1',
      expectedVersion: 1,
    }),
    status(403),
  );
  await assert.rejects(deleteLearningResource('sruti', teacher, 'resource_draft', 1), status(403));
  await assert.rejects(
    updateLearningResource('sruti', teacher, created.id, { ...input, expectedVersion: 0 }),
    status(409),
  );
  const updated = (
    await updateLearningResource('sruti', teacher, created.id, {
      ...input,
      status: 'archived',
      expectedVersion: 1,
    })
  ).record;
  assert.equal(updated.version, 2);
  assert.deepEqual(await deleteLearningResource('sruti', teacher, created.id, 2), {
    deleted: true,
    id: created.id,
  });
  assert.ok(writes.some((a) => a[1].Put?.Item?.action === 'LEARNING_RESOURCE_ARCHIVED'));
  await assert.rejects(
    createLearningResource('sruti', teacher, {
      title: 'Syllabus',
      description: 'Text',
      category: 'syllabus',
      audience: 'all',
      classIds: [],
      programme: 'Vedic',
      stage: 'Entry',
      levelNumber: 1,
    }),
    status(403),
  );
});

test('private upload checks file limits, folder scope and S3 ownership before publication', async (t) => {
  fixture(t);
  const file = {
    fileName: 'chant.pdf',
    mimeType: 'application/pdf',
    fileSize: 123,
    category: 'practice',
    folderId: 'folder_1',
    classIds: [classOne],
  };
  await assert.rejects(
    beginLearningResourceUpload('sruti', teacher, { ...file, fileSize: 100000001 }),
    status(400),
  );
  await assert.rejects(
    beginLearningResourceUpload('sruti', teacher, { ...file, fileName: 'script.exe' }),
    status(400),
  );
  await assert.rejects(
    beginLearningResourceUpload('sruti', teacher, { ...file, folderId: 'folder_2' }),
    status(403),
  );
  const upload = await beginLearningResourceUpload('sruti', teacher, file);
  assert.equal(upload.expiresIn, 300);
  assert.match(upload.key, /^homework-private\/sruti\/resources\/[a-f0-9]{64}\//);
  assert.equal(new URL(upload.uploadUrl).searchParams.get('X-Amz-Expires'), '300');
  const owner = upload.headers['x-amz-meta-owner'];
  let length = 123;
  t.mock.method(S3Client.prototype, 'send', async (command: any) => {
    assert.ok(command instanceof HeadObjectCommand);
    assert.equal(command.input.Key, upload.key);
    return {
      ContentLength: length,
      ContentType: 'application/pdf',
      Metadata: { owner, institution: 'sruti' },
    };
  });
  const input = {
    folderId: 'folder_1',
    title: 'Chant',
    description: 'Practice',
    category: 'practice',
    audience: 'all',
    url: '',
    classIds: [classOne],
    status: 'draft',
    mediaKey: upload.key,
    fileName: file.fileName,
    mimeType: file.mimeType,
    fileSize: file.fileSize,
  };
  await assert.rejects(createLearningResource('sruti', admin, input), status(403));
  length = 122;
  await assert.rejects(createLearningResource('sruti', teacher, input), status(400));
  length = 123;
  const created = (await createLearningResource('sruti', teacher, input)).record;
  assert.equal(created.hasFile, true);
  assert.equal(new URL(created.url).searchParams.get('X-Amz-Expires'), '300');
});
