import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { makeSwaraMitraOutbox } from '../swaramitraOutbox.ts';

const now = () => '2026-12-17T09:00:00.000Z';
const input = {
  institution: 'sruti' as const,
  classId: 'class-1',
  className: 'Test class',
  studentIds: ['student-1', 'student-1', 'student-2'],
  resourceId: 'resource',
  title: 'Reminder',
  message: 'Practice today',
  requestId: 'request-1',
};

test('outbox deduplicates recipients and treats duplicate writes as already queued', async (t) => {
  const old = process.env.SWARAMITRA_WHATSAPP_OUTBOX_TABLE;
  process.env.SWARAMITRA_WHATSAPP_OUTBOX_TABLE = 'test-outbox';
  t.after(() => {
    if (old === undefined) delete process.env.SWARAMITRA_WHATSAPP_OUTBOX_TABLE;
    else process.env.SWARAMITRA_WHATSAPP_OUTBOX_TABLE = old;
  });
  const puts: any[] = [];
  const outbox = makeSwaraMitraOutbox(
    {
      async send(command) {
        assert.ok(command instanceof PutCommand);
        puts.push(command.input.Item);
        if (puts.length === 2)
          throw Object.assign(new Error('duplicate'), { name: 'ConditionalCheckFailedException' });
        return {};
      },
    },
    now,
  );
  assert.deepEqual(await outbox.enqueue(input), { queued: 1 });
  assert.equal(puts.length, 2);
  assert.equal(puts[0].requestedRecipientCount, 2);
  assert.equal(puts[0].status, 'pending');
  assert.notEqual(puts[0].deliveryId, puts[1].deliveryId);
});

test('lease acknowledgement rejects wrong tokens and retries failed deliveries', async (t) => {
  const old = process.env.SWARAMITRA_WHATSAPP_OUTBOX_TABLE;
  process.env.SWARAMITRA_WHATSAPP_OUTBOX_TABLE = 'test-outbox';
  t.after(() => {
    if (old === undefined) delete process.env.SWARAMITRA_WHATSAPP_OUTBOX_TABLE;
    else process.env.SWARAMITRA_WHATSAPP_OUTBOX_TABLE = old;
  });
  const updates: any[] = [];
  let row = { status: 'leased', leaseToken: 'lease', attempts: 1 };
  const outbox = makeSwaraMitraOutbox(
    {
      async send(command) {
        if (command instanceof GetCommand) return { Item: row };
        if (command instanceof UpdateCommand) {
          updates.push(command.input);
          return {};
        }
        throw Error('Unexpected command');
      },
    },
    now,
  );
  assert.deepEqual(await outbox.acknowledge('id', 'wrong', 'sent'), { ok: false });
  assert.equal(updates.length, 0);
  assert.deepEqual(await outbox.acknowledge('id', 'lease', 'failed', 'temporary'), { ok: true });
  assert.equal(updates[0].ExpressionAttributeValues[':status'], 'pending');
  row = { ...row, attempts: 3 };
  await outbox.acknowledge('id', 'lease', 'failed');
  assert.equal(updates[1].ExpressionAttributeValues[':status'], 'failed');
  await outbox.acknowledge('id', 'lease', 'sent', undefined, {
    messageId: 'msg',
    recipientPhone: '+447700900123',
  });
  assert.equal(
    updates[2].ExpressionAttributeValues[':recipientHash'],
    createHash('sha256').update('+447700900123').digest('hex'),
  );
});

test('notification context isolates recipient and asks for clarification across deliveries', async (t) => {
  const old = process.env.SWARAMITRA_WHATSAPP_OUTBOX_TABLE;
  process.env.SWARAMITRA_WHATSAPP_OUTBOX_TABLE = 'test-outbox';
  t.after(() => {
    if (old === undefined) delete process.env.SWARAMITRA_WHATSAPP_OUTBOX_TABLE;
    else process.env.SWARAMITRA_WHATSAPP_OUTBOX_TABLE = old;
  });
  const hash = (phone: string) => createHash('sha256').update(phone).digest('hex');
  const rows = [
    {
      recipientHash: hash('+447700900123'),
      institutionId: 'sruti',
      requestId: '1',
      classId: 'c1',
      whatsappMessageId: 'm1',
      studentId: 's1',
      message: 'Hello {{studentNames}}',
    },
    {
      recipientHash: hash('+447700900123'),
      institutionId: 'raaga',
      requestId: '2',
      classId: 'c2',
      whatsappMessageId: 'm2',
      studentId: 's2',
    },
    {
      recipientHash: hash('+447700900999'),
      institutionId: 'sruti',
      requestId: '3',
      classId: 'c3',
      whatsappMessageId: 'm3',
      studentId: 'secret',
    },
  ];
  const outbox = makeSwaraMitraOutbox(
    {
      async send(command) {
        assert.ok(command instanceof QueryCommand);
        return { Items: rows };
      },
    },
    now,
  );
  assert.equal((await outbox.notificationContext('+447700900123'))?.choices?.length, 2);
  assert.deepEqual((await outbox.notificationContext('+447700900123', 'm1'))?.context?.studentIds, [
    's1',
  ]);
  assert.equal(await outbox.notificationContext('+447700900123', 'm3'), undefined);
});
