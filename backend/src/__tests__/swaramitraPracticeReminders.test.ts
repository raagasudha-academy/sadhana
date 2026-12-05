import test from 'node:test';
import assert from 'node:assert/strict';
import { PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import {
  makeSwaraMitraPracticeReminderRunner,
  nextPracticeReminderRunAt,
} from '../swaramitraPracticeReminders.ts';
import { makeSwaraMitraOutbox } from '../swaramitraOutbox.ts';

test('practice reminders use UK local time during British Summer Time', () => {
  assert.equal(
    nextPracticeReminderRunAt(new Date('2026-06-01T15:00:00.000Z'), [1], '18:00'),
    '2026-06-01T17:00:00.000Z',
  );
});

test('a skipped UK spring-forward wall time advances to the first valid minute', () => {
  assert.equal(
    nextPracticeReminderRunAt(new Date('2026-03-29T00:30:00.000Z'), [0], '01:30'),
    '2026-03-29T01:00:00.000Z',
  );
});

test('a repeated UK fall-back wall time can run at its second occurrence', () => {
  assert.equal(
    nextPracticeReminderRunAt(new Date('2026-10-25T00:45:00.000Z'), [0], '01:30'),
    '2026-10-25T01:30:00.000Z',
  );
});

test('practice reminders notify active learners in-app and queue WhatsApp only for eligible learners', async (t) => {
  const previousTable = process.env.SWARAMITRA_PRACTICE_REMINDERS_TABLE;
  const previousWhatsapp = process.env.SADHANA_SWARAMITRA_WHATSAPP;
  process.env.SWARAMITRA_PRACTICE_REMINDERS_TABLE = 'test-practice-reminders';
  process.env.SADHANA_SWARAMITRA_WHATSAPP = 'enabled';
  t.after(() => {
    if (previousTable === undefined) delete process.env.SWARAMITRA_PRACTICE_REMINDERS_TABLE;
    else process.env.SWARAMITRA_PRACTICE_REMINDERS_TABLE = previousTable;
    if (previousWhatsapp === undefined) delete process.env.SADHANA_SWARAMITRA_WHATSAPP;
    else process.env.SADHANA_SWARAMITRA_WHATSAPP = previousWhatsapp;
  });

  const now = new Date('2026-06-01T17:10:00.000Z');
  const reminder = {
    reminderId: 'raaga#class-1',
    institution: 'raaga',
    classId: 'class-1',
    className: 'Test class',
    enabled: true,
    nextRunAt: '2026-06-01T17:00:00.000Z',
    daysOfWeek: [1],
    time: '18:00',
    sendWhatsApp: true,
    message: 'Practise this week.',
  };
  const enrolments = [
    { institutionId: 'raaga', studentId: 'student-allowed', status: 'active' },
    { institutionId: 'raaga', studentId: 'student-denied', status: 'active' },
    { institutionId: 'raaga', studentId: 'student-archived', status: 'active', archived: true },
    { institutionId: 'sruti', studentId: 'student-other-academy', status: 'active' },
  ];
  const notifications: Record<string, any>[] = [];
  const queued: Record<string, any>[] = [];
  const db = {
    async send(command: any) {
      if (command instanceof QueryCommand && command.input.IndexName === 'DueReminders')
        return { Items: [reminder] };
      if (command instanceof QueryCommand && command.input.IndexName === 'ClassEnrolmentsIndex')
        return { Items: enrolments };
      if (command instanceof PutCommand && command.input.TableName.includes('notifications')) {
        notifications.push(command.input.Item);
        return {};
      }
      return {};
    },
  };
  const runner = makeSwaraMitraPracticeReminderRunner(
    db,
    {
      preferences: {
        async listRecipients(_institution: string, studentIds: string[]) {
          assert.deepEqual(studentIds, ['student-allowed', 'student-denied']);
          return [
            {
              studentId: 'student-allowed',
              phone: '+441234567890',
              whatsappAllowed: true,
              whatsappReady: true,
            },
            {
              studentId: 'student-denied',
              phone: '+449876543210',
              whatsappAllowed: false,
              whatsappReady: true,
            },
            {
              studentId: 'student-not-ready',
              phone: '',
              whatsappAllowed: true,
              whatsappReady: false,
            },
          ];
        },
      },
      outbox: {
        async enqueue(input: Record<string, any>) {
          queued.push(input);
          return { queued: input.recipientGroups.length };
        },
      },
    },
    () => now,
  );

  const result = await runner();

  assert.equal(result.completed, 1);
  assert.equal(notifications.length, 2);
  assert.deepEqual(queued[0].recipientGroups, [
    { groupId: 'student-allowed', studentIds: ['student-allowed'] },
  ]);
});

test('delivery history groups sent, failed and suppressed outcomes by request', async (t) => {
  const previousTable = process.env.SWARAMITRA_WHATSAPP_OUTBOX_TABLE;
  process.env.SWARAMITRA_WHATSAPP_OUTBOX_TABLE = 'test-swaramitra-outbox';
  t.after(() => {
    if (previousTable === undefined) delete process.env.SWARAMITRA_WHATSAPP_OUTBOX_TABLE;
    else process.env.SWARAMITRA_WHATSAPP_OUTBOX_TABLE = previousTable;
  });

  const rows = [
    {
      deliveryId: '1',
      requestId: 'request-1',
      institutionId: 'raaga',
      classId: 'class-1',
      title: 'Practice',
      status: 'sent',
      requestedRecipientCount: 3,
      createdAt: '2026-06-01T17:00:00.000Z',
      updatedAt: '2026-06-01T17:01:00.000Z',
    },
    {
      deliveryId: '2',
      requestId: 'request-1',
      institutionId: 'raaga',
      classId: 'class-1',
      title: 'Practice',
      status: 'failed',
      failureReason: 'Temporary test failure',
      requestedRecipientCount: 3,
      createdAt: '2026-06-01T17:00:00.000Z',
      updatedAt: '2026-06-01T17:02:00.000Z',
    },
    {
      deliveryId: '3',
      requestId: 'request-1',
      institutionId: 'raaga',
      classId: 'class-1',
      title: 'Practice',
      status: 'suppressed',
      requestedRecipientCount: 3,
      createdAt: '2026-06-01T17:00:00.000Z',
      updatedAt: '2026-06-01T17:02:00.000Z',
    },
  ];
  const outbox = makeSwaraMitraOutbox({
    async send(command: any) {
      const state = command.input.ExpressionAttributeValues[':state'];
      return {
        Items:
          state === 'sent' || state === 'failed' || state === 'suppressed'
            ? rows.filter((row) => row.status === state)
            : [],
      };
    },
  });

  const result = await outbox.history('raaga', 20, ['class-1']);

  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].status, 'partial');
  assert.equal(result.records[0].recipientCount, 3);
  assert.equal(result.records[0].sentCount, 1);
  assert.equal(result.records[0].failedCount, 1);
  assert.equal(result.records[0].notSentCount, 1);
  assert.equal(result.records[0].failureReason, 'Temporary test failure');
});
