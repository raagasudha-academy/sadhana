import test from 'node:test';
import assert from 'node:assert/strict';
import { makeM9Homework } from '../legacyHomework.ts';

const classId = 'CLASS-SRUTI-ONE';
const homeworkId = 'HOMEWORK-00000000-0000-4000-8000-000000000001';
const studentId = 'PERSON-STUDENT';
const teacher = { sub: 'teacher-sub' } as any;
const student = { sub: 'student-sub' } as any;

function fixture() {
  const people = [
    {
      personId: 'PERSON-TEACHER',
      cognitoSub: teacher.sub,
      status: 'active',
      personTypes: ['teacher'],
      institutionIds: ['sruti'],
    },
    {
      personId: studentId,
      cognitoSub: student.sub,
      status: 'active',
      personTypes: ['student'],
      institutionIds: ['sruti'],
      studentProfile: { rollNumbers: { sruti: 'S1' } },
    },
  ];
  const classes = [
    { classId, institutionId: 'sruti', status: 'active', teacherPersonIds: ['PERSON-TEACHER'] },
  ];
  const enrolments = [
    {
      enrolmentId: 'ENROL-ONE',
      studentId,
      classId,
      institutionId: 'sruti',
      status: 'active',
      startDate: '2026-01-01',
    },
  ];
  const homework: any[] = [
    {
      homeworkId,
      classId,
      institutionId: 'sruti',
      status: 'active',
      title: 'Scale',
      instructions: 'Sing slowly',
      dueDate: '2099-01-05',
      version: 2,
    },
  ];
  const submissions: any[] = [];
  const links: any[] = [];
  const transactions: any[][] = [];
  const rowsFor = (name: string): any[] => {
    const tables: Record<string, any[]> = {
      people,
      classes,
      enrolments,
      homework,
      submissions,
      'family-links': links,
    };
    return tables[name.replace(/^.*-sadhana-/, '')] || [];
  };
  const db = {
    async send(command: any) {
      const input = command.input;
      if (input.Item?.notificationId) return {};
      if (input.TransactItems) {
        transactions.push(input.TransactItems);
        for (const action of input.TransactItems) {
          const put = action.Put;
          if (put) {
            const key = ['submissionId', 'homeworkId', 'auditId'].find((k) => put.Item[k]);
            if (!key || key === 'auditId') continue;
            const target = key === 'homeworkId' ? homework : submissions;
            const at = target.findIndex((row) => row[key] === put.Item[key]);
            if (at < 0) target.push(put.Item);
            else target[at] = put.Item;
          }
          if (action.Update?.Key?.submissionId) {
            const row = submissions.find((s) => s.submissionId === action.Update.Key.submissionId);
            if (row && action.Update.ExpressionAttributeValues?.[':ready'])
              row.mediaStatus = action.Update.ExpressionAttributeValues[':ready'];
          }
        }
        return {};
      }
      if (input.Key) {
        const [key, value] = Object.entries(input.Key)[0];
        return { Item: rowsFor(input.TableName).find((row) => row[key] === value) };
      }
      if (input.IndexName) {
        const key = input.ExpressionAttributeNames?.['#key'] || 'classId';
        const value =
          input.ExpressionAttributeValues[':value'] ?? input.ExpressionAttributeValues[':classId'];
        return { Items: rowsFor(input.TableName).filter((row) => row[key] === value) };
      }
      throw Error('Unexpected DynamoDB command');
    },
  };
  const media = {
    head: async () => ({ ContentLength: 10, ContentType: 'audio/mpeg', Metadata: {} }),
    signPut: async () => 'https://example.test/upload',
    signGet: async () => 'https://example.test/download',
  };
  return {
    service: makeM9Homework(db as any, media),
    people,
    classes,
    enrolments,
    homework,
    submissions,
    links,
    transactions,
    media,
  };
}

async function withFinal(fn: () => Promise<void>) {
  const previous = { ...process.env };
  Object.assign(process.env, {
    SADHANA_DATA_MODE: 'final',
    SADHANA_ENTITY_TABLE_SET: 'final',
    SADHANA_ENTITY_FINAL_ACK: 'enabled',
    SADHANA_FINAL_HOMEWORK_MEDIA: 'enabled',
    SADHANA_LEARNER_MEDIA_BUCKET: 'test-private-bucket',
  });
  try {
    await fn();
  } finally {
    process.env = previous;
  }
}

test('assigned teacher publishes and edits; enrolled student submits and teacher reviews', () =>
  withFinal(async () => {
    const f = fixture();
    const { service } = f;
    assert.equal((await service.listClass('sruti', teacher, classId)).records.length, 1);
    const edited = await service.edit('sruti', teacher, classId, homeworkId, {
      title: 'Scale revised',
      instructions: 'Sing twice',
      dueDate: '2099-01-06',
      expectedVersion: 2,
    });
    assert.equal(edited.record.version, 3);
    assert.equal(
      (await service.learnerList('sruti', student, studentId)).records[0].title,
      'Scale revised',
    );
    const empty = await service.getSubmission('sruti', student, studentId, homeworkId);
    assert.equal(empty.editable, true);
    assert.equal(empty.record.version, 0);
    const saved = await service.saveSubmission('sruti', student, studentId, homeworkId, {
      text: '  Scale recorded  ',
      status: 'submitted',
      expectedVersion: 0,
      attachmentIds: [],
    });
    assert.equal(saved.record.text, 'Scale recorded');
    assert.equal(saved.record.version, 1);
    assert.equal(
      (await service.teacherSubmissions('sruti', teacher, classId, homeworkId)).records.length,
      1,
    );
    await service.feedback('sruti', teacher, classId, homeworkId, studentId, {
      feedback: 'Well sung',
      expectedVersion: 1,
    });
    const reviewed = await service.getSubmission('sruti', student, studentId, homeworkId);
    assert.equal(reviewed.record.feedback, 'Well sung');
    assert.equal(reviewed.editable, false);
    await assert.rejects(
      () =>
        service.saveSubmission('sruti', student, studentId, homeworkId, {
          text: 'Changed',
          status: 'submitted',
          expectedVersion: 2,
          attachmentIds: [],
        }),
      { status: 409 },
    );
    const published = await service.publish('sruti', teacher, classId, {
      title: 'Rhythm',
      instructions: 'Count to eight',
      dueDate: '2099-01-07',
      gradingEnabled: true,
    });
    assert.match(published.record.id, /^HOMEWORK-/);
    assert.equal(f.homework.length, 2);
    assert.ok(
      f.transactions.some((actions) =>
        actions.some((action) => action.ConditionCheck?.Key?.enrolmentId),
      ),
    );
  }));

test('homework rejects unassigned, cross-academy, stale, invalid and unreleased requests', () =>
  withFinal(async () => {
    const f = fixture();
    const { service } = f;
    await assert.rejects(
      () =>
        service.publish('sruti', teacher, classId, {
          title: '',
          instructions: '',
          dueDate: '2099-01-05',
        }),
      { status: 400 },
    );
    await assert.rejects(
      () =>
        service.edit('sruti', teacher, classId, homeworkId, {
          title: 'T',
          instructions: 'I',
          dueDate: '2099-01-05',
          expectedVersion: 1,
        }),
      { status: 409 },
    );
    await assert.rejects(() => service.getSubmission('raaga', student, studentId, homeworkId), {
      status: 403,
    });
    await assert.rejects(
      () =>
        service.saveSubmission('sruti', student, studentId, homeworkId, {
          text: '',
          status: 'submitted',
          expectedVersion: 0,
          attachmentIds: [],
        }),
      { status: 400 },
    );
    f.classes[0].teacherPersonIds = [];
    await assert.rejects(() => service.listClass('sruti', teacher, classId), { status: 403 });
    f.enrolments[0].status = 'inactive';
    await assert.rejects(() => service.getSubmission('sruti', student, studentId, homeworkId), {
      status: 403,
    });
    f.enrolments[0].status = 'active';
    f.homework[0].releaseAt = '2099-01-01T00:00:00Z';
    assert.equal((await service.learnerList('sruti', student, studentId)).records.length, 0);
    await assert.rejects(
      () =>
        service.saveSubmission('sruti', student, studentId, homeworkId, {
          text: 'Early',
          status: 'submitted',
          expectedVersion: 0,
          attachmentIds: [],
        }),
      { status: 409 },
    );
  }));

test('completion is idempotent and private media rejects unverified uploads', () =>
  withFinal(async () => {
    const f = fixture();
    const { service } = f;
    await service.complete('sruti', student, studentId, { homeworkId, completed: true });
    const count = f.transactions.length;
    await service.complete('sruti', student, studentId, { homeworkId, completed: true });
    assert.equal(f.transactions.length, count);
    const upload = await service.mediaStart('sruti', student, studentId, homeworkId, {
      mime: 'audio/mpeg',
      size: 10,
    });
    assert.match(upload.attachmentId, /^MEDIA-/);
    await assert.rejects(
      () => service.mediaFinish('sruti', student, studentId, homeworkId, { key: upload.key }),
      { status: 409 },
    );
    f.media.head = async () => ({
      ContentLength: 10,
      ContentType: 'audio/mpeg',
      Metadata: {
        institution: 'sruti',
        student: studentId,
        homework: homeworkId,
        receipt: upload.key,
      },
    });
    assert.equal(
      (await service.mediaFinish('sruti', student, studentId, homeworkId, { key: upload.key }))
        .ready,
      true,
    );
    const current = await service.getSubmission('sruti', student, studentId, homeworkId);
    await service.saveSubmission('sruti', student, studentId, homeworkId, {
      text: '',
      status: 'submitted',
      expectedVersion: current.record.version,
      attachmentIds: [upload.key],
    });
    assert.equal(
      (await service.mediaLinks('sruti', student, studentId, homeworkId)).records[0].url,
      'https://example.test/download',
    );
    assert.equal(
      (await service.staffMediaLinks('sruti', teacher, classId, homeworkId, studentId)).records
        .length,
      1,
    );
  }));

test('teacher materials and audio feedback are verified before learners can access them', () =>
  withFinal(async () => {
    const f = fixture();
    const { service } = f;
    const material = await service.beginTeacherMaterial('sruti', teacher, classId, homeworkId, {
      mime: 'application/pdf',
      size: 100,
      fileName: 'lesson.pdf',
    });
    await assert.rejects(
      () =>
        service.selectTeacherMaterials('sruti', teacher, classId, homeworkId, {
          ids: [material.key],
          expectedVersion: 2,
        }),
      { status: 403 },
    );
    f.media.head = async () => ({
      ContentLength: 100,
      ContentType: 'application/pdf',
      Metadata: {
        institution: 'sruti',
        class: classId,
        homework: homeworkId,
        receipt: material.key,
      },
    });
    assert.equal(
      (
        await service.finishTeacherMaterial('sruti', teacher, classId, homeworkId, {
          key: material.key,
        })
      ).record.id,
      material.key,
    );
    await service.selectTeacherMaterials('sruti', teacher, classId, homeworkId, {
      ids: [material.key],
      expectedVersion: 2,
    });
    assert.equal(
      (await service.teacherMaterialLinks('sruti', teacher, classId, homeworkId)).records[0].id,
      material.key,
    );
    assert.equal(
      (await service.learnerMaterialLinks('sruti', student, studentId, homeworkId)).records[0].id,
      material.key,
    );
    await service.saveSubmission('sruti', student, studentId, homeworkId, {
      text: 'Done',
      status: 'submitted',
      expectedVersion: 0,
      attachmentIds: [],
    });
    const audio = await service.beginTeacherFeedbackAudio(
      'sruti',
      teacher,
      classId,
      homeworkId,
      studentId,
      {
        mime: 'audio/mpeg',
        size: 10,
      },
    );
    f.media.head = async () => ({
      ContentLength: 10,
      ContentType: 'audio/mpeg',
      Metadata: {
        institution: 'sruti',
        class: classId,
        homework: homeworkId,
        student: studentId,
        receipt: audio.key,
      },
    });
    assert.equal(
      (
        await service.finishTeacherFeedbackAudio('sruti', teacher, classId, homeworkId, studentId, {
          key: audio.key,
        })
      ).ready,
      true,
    );
    await service.feedback('sruti', teacher, classId, homeworkId, studentId, {
      feedback: 'Listen to the example',
      feedbackAudioId: audio.key,
      expectedVersion: 1,
    });
    const reviewed = (await service.getSubmission('sruti', student, studentId, homeworkId)).record;
    assert.equal('feedbackAudioId' in reviewed ? reviewed.feedbackAudioId : undefined, audio.key);
    await assert.rejects(
      () =>
        service.selectTeacherMaterials('sruti', teacher, classId, homeworkId, {
          ids: [],
          expectedVersion: 2,
        }),
      { status: 409 },
    );
  }));

test('guardian access requires an independently verified academy-specific link', () =>
  withFinal(async () => {
    const f = fixture();
    f.people.push({
      personId: 'PERSON-GUARDIAN',
      cognitoSub: 'guardian-sub',
      status: 'active',
      personTypes: ['guardian'],
      institutionIds: ['sruti'],
    } as any);
    const guardian = { sub: 'guardian-sub' } as any;
    await assert.rejects(() => f.service.learnerList('sruti', guardian, studentId), {
      status: 403,
    });
    const link = {
      linkId: 'LINK-ONE',
      guardianPersonId: 'PERSON-GUARDIAN',
      studentId,
      institutionId: 'sruti',
      accessStatus: 'approved',
      relationshipVerified: false,
    };
    f.links.push(link);
    await assert.rejects(() => f.service.learnerList('sruti', guardian, studentId), {
      status: 403,
    });
    link.relationshipVerified = true;
    assert.equal((await f.service.learnerList('sruti', guardian, studentId)).records.length, 1);
    await f.service.saveSubmission('sruti', guardian, studentId, homeworkId, {
      text: 'Guardian assisted',
      status: 'draft',
      expectedVersion: 0,
      attachmentIds: [],
    });
    assert.ok(
      f.transactions.some((actions) =>
        actions.some((a) => a.ConditionCheck?.Key?.linkId === 'LINK-ONE'),
      ),
    );
  }));
