import test from 'node:test';
import assert from 'node:assert/strict';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import {
  createLearningResourceFolder,
  listLearningResourceFolders,
  updateLearningResourceFolder,
  setLearningResourceFolderArchived,
  deleteLearningResourceFolder,
  createLearningResource,
  updateLearningResource,
  deleteLearningResource,
  listLearningResources,
} from '../learningResources.ts';

const admin = { sub: 'admin', 'cognito:groups': ['sruti-admin'] };
const classId = 'CLASS-ONE1';
function fixture(t: any) {
  const names = ['SADHANA_TABLE_NAME', 'SADHANA_ENTITY_TABLE_SET', 'SADHANA_DATA_MODE'] as const;
  const old = names.map((k) => process.env[k]);
  process.env.SADHANA_TABLE_NAME = 'local-test';
  delete process.env.SADHANA_ENTITY_TABLE_SET;
  delete process.env.SADHANA_DATA_MODE;
  t.after(() =>
    names.forEach((k, i) => {
      if (old[i] === undefined) delete process.env[k];
      else process.env[k] = old[i];
    }),
  );
  const data: any[] = [
    {
      PK: 'SCHEDULE#sruti',
      SK: 'RECORD#' + classId,
      classId,
      name: 'Chanting',
      institution: 'sruti',
      recordType: 'class',
    },
    {
      PK: 'SCHEDULE#raaga',
      SK: 'RECORD#CLASS-OTHER',
      classId: 'CLASS-OTHER',
      institution: 'raaga',
      recordType: 'class',
    },
  ];
  const audits: string[] = [];
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    const i = command.input;
    if (command.constructor.name === 'GetCommand')
      return { Item: data.find((r) => r.PK === i.Key.PK && r.SK === i.Key.SK) };
    if (command.constructor.name === 'QueryCommand') {
      const values = i.ExpressionAttributeValues;
      return {
        Items: data.filter(
          (r) =>
            r.PK === values[':pk'] && (!values[':prefix'] || r.SK.startsWith(values[':prefix'])),
        ),
      };
    }
    if (command.constructor.name === 'TransactWriteCommand') {
      for (const entry of i.TransactItems) {
        if (entry.Put) {
          const item = entry.Put.Item;
          if (item.action) audits.push(item.action);
          const at = data.findIndex((r) => r.PK === item.PK && r.SK === item.SK);
          if (at < 0) data.push(item);
          else data[at] = item;
        } else if (entry.Delete) {
          const key = entry.Delete.Key;
          const at = data.findIndex((r) => r.PK === key.PK && r.SK === key.SK);
          if (at >= 0) data.splice(at, 1);
        } else throw Error('Unexpected transaction');
      }
      return {};
    }
    throw Error('Unexpected command ' + command.constructor.name);
  });
  return { data, audits };
}

test('folder lifecycle checks versions, academy scope and duplicate names', async (t) => {
  const { audits } = fixture(t);
  const { folder } = await createLearningResourceFolder('sruti', admin, {
    name: '  Mantra Pushpam  ',
    classIds: [classId, classId],
  });
  assert.equal(folder.name, 'Mantra Pushpam');
  assert.deepEqual(folder.classIds, [classId]);
  await assert.rejects(
    createLearningResourceFolder('sruti', admin, { name: 'mantra pushpam', classIds: [classId] }),
    /already exists/,
  );
  await assert.rejects(
    createLearningResourceFolder('sruti', admin, { name: 'Wrong', classIds: ['CLASS-OTHER'] }),
    /not active/,
  );
  await assert.rejects(
    createLearningResourceFolder('raaga', admin, { name: 'Wrong', classIds: ['CLASS-OTHER'] }),
    /access/,
  );
  await assert.rejects(
    updateLearningResourceFolder('sruti', admin, folder.id, {
      name: 'New',
      classIds: [classId],
      expectedVersion: 0,
    }),
    /changed/,
  );
  const updated = await updateLearningResourceFolder('sruti', admin, folder.id, {
    name: 'New',
    classIds: [classId],
    expectedVersion: 1,
  });
  assert.equal(updated.folder.version, 2);
  const archived = await setLearningResourceFolderArchived('sruti', admin, folder.id, {
    archived: true,
    expectedVersion: 2,
  });
  assert.equal(archived.folder.status, 'archived');
  await assert.rejects(
    createLearningResource('sruti', admin, { folderId: folder.id, category: 'practice' }),
    /Restore/,
  );
  const restored = await setLearningResourceFolderArchived('sruti', admin, folder.id, {
    archived: false,
    expectedVersion: 3,
  });
  assert.equal(restored.folder.status, 'active');
  assert.deepEqual(await deleteLearningResourceFolder('sruti', admin, folder.id, 4), {
    deleted: true,
  });
  assert.deepEqual((await listLearningResourceFolders('sruti', admin)).folders, []);
  assert.ok(audits.includes('LEARNING_RESOURCE_FOLDER_CREATED'));
});

test('resources inherit folder sharing and prevent deleting a populated folder', async (t) => {
  fixture(t);
  const { folder } = await createLearningResourceFolder('sruti', admin, {
    name: 'Pushpam',
    classIds: [classId],
  });
  const created = await createLearningResource('sruti', admin, {
    folderId: folder.id,
    title: 'Script',
    description: 'Chant text',
    category: 'practice',
    audience: 'all',
    url: 'https://example.test/script',
    status: 'draft',
    classIds: ['CLASS-OTHER'],
  });
  assert.deepEqual(created.record.classIds, [classId]);
  const listing = await listLearningResourceFolders('sruti', admin);
  assert.equal(listing.folders[0].resourceCount, 1);
  assert.equal((await listLearningResources('sruti', admin)).records[0].title, 'Script');
  await assert.rejects(deleteLearningResourceFolder('sruti', admin, folder.id, 1), /resources/);
});

test('resource publication, archival and deletion honor folder scope and versions', async (t) => {
  const { audits } = fixture(t);
  const { folder } = await createLearningResourceFolder('sruti', admin, {
    name: 'Chants',
    classIds: [classId],
  });
  const details = {
    folderId: folder.id,
    title: 'Opening chant',
    description: 'Read and listen',
    category: 'practice',
    audience: 'students',
    url: 'https://example.test/chant',
    status: 'draft',
  };
  const { record } = await createLearningResource('sruti', admin, details);
  await assert.rejects(
    updateLearningResource('sruti', admin, record.id, {
      ...details,
      expectedVersion: 0,
    }),
    /changed/,
  );
  await assert.rejects(
    updateLearningResource('sruti', admin, record.id, {
      ...details,
      expectedVersion: 1,
      url: 'http://example.test/chant',
    }),
    /HTTPS/,
  );
  const published = await updateLearningResource('sruti', admin, record.id, {
    ...details,
    status: 'published',
    expectedVersion: 1,
    classIds: ['CLASS-OTHER'],
  });
  assert.equal(published.record.status, 'published');
  assert.equal(published.record.version, 2);
  assert.deepEqual(published.record.classIds, [classId]);
  assert.ok(audits.includes('LEARNING_RESOURCE_PUBLISHED'));
  const archived = await updateLearningResource('sruti', admin, record.id, {
    ...details,
    status: 'archived',
    expectedVersion: 2,
  });
  assert.equal(archived.record.version, 3);
  await assert.rejects(deleteLearningResource('sruti', admin, record.id, 2), /changed/);
  assert.deepEqual(await deleteLearningResource('sruti', admin, record.id, 3), {
    deleted: true,
    id: record.id,
  });
  assert.deepEqual((await listLearningResources('sruti', admin)).records, []);
});

test('syllabus requires complete curriculum details and rejects class-specific sharing', async (t) => {
  fixture(t);
  const base = {
    title: 'Entry stage',
    category: 'syllabus',
    audience: 'all',
    description: 'Foundations',
  };
  await assert.rejects(createLearningResource('sruti', admin, base), /programme, stage/);
  await assert.rejects(
    createLearningResource('sruti', admin, {
      ...base,
      programme: 'Vedam',
      stage: 'Entry',
      levelNumber: 0,
      classIds: [classId],
    }),
    /not individual classes/,
  );
  const { record } = await createLearningResource('sruti', admin, {
    ...base,
    programme: 'Vedam',
    stage: 'Entry',
    levelNumber: 0,
    status: 'published',
  });
  assert.equal(record.programme, 'Vedam');
  assert.equal(record.levelNumber, 0);
  const result = await listLearningResources('sruti', admin);
  assert.equal(result.stages[0]?.stage, 'Entry');
  await assert.rejects(
    deleteLearningResource(
      'raaga',
      { sub: 'other', 'cognito:groups': ['raagasudha-admin'] },
      record.id,
      1,
    ),
    /not found/,
  );
});
