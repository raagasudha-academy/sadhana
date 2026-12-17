import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { changeScheduleSeries, listSchedule } from '../scheduleStore.ts';
import type { ScheduleRecord } from '../scheduleModel.ts';

test('a dated class change moves future sessions and preserves history and individual overrides', async (t) => {
  const keys = ['SADHANA_TABLE_NAME', 'SADHANA_ENTITY_TABLE_SET', 'SADHANA_DATA_MODE'];
  const old = keys.map((key) => process.env[key]);
  process.env.SADHANA_TABLE_NAME = 'offline-test';
  delete process.env.SADHANA_ENTITY_TABLE_SET;
  delete process.env.SADHANA_DATA_MODE;
  t.after(() =>
    keys.forEach((key, i) => {
      if (old[i] === undefined) delete process.env[key];
      else process.env[key] = old[i];
    }),
  );
  const date = '2099-01-05';
  const day = new Date(date + 'T12:00:00Z').getUTCDay();
  const nextDay = (day + 1) % 7;
  const master: ScheduleRecord = {
    id: 'CLASS-ONE1',
    recordType: 'class',
    institution: 'sruti',
    name: 'Chanting',
    programme: 'Vedic',
    teacher: 'Teacher A',
    mode: 'Online',
    location: 'Online',
    startTime: '10:00',
    endTime: '11:00',
    timezone: 'Europe/London',
    recurrence: { frequency: 'weekly', interval: 1, weekdays: [day] },
    version: 1,
  };
  const session = (
    id: string,
    on: string,
    extra: Partial<ScheduleRecord> = {},
  ): ScheduleRecord => ({
    ...master,
    id,
    recordType: 'class-session',
    classId: master.id,
    date: on,
    endDate: on,
    status: 'confirmed',
    version: 1,
    ...extra,
  });
  const sessions = [
    session('SESSION-OLD', '2098-12-29'),
    session('SESSION-NEW', date),
    session('SESSION-OVERRIDE', '2099-01-12', {
      teacher: 'Substitute',
      sessionOverrideFields: ['teacher'],
    }),
  ];
  const rules: any[] = [];
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    if (command instanceof GetCommand)
      return { Item: command.input.Key.SK === 'RECORD#' + master.id ? master : undefined };
    if (command instanceof QueryCommand) {
      const pk = command.input.ExpressionAttributeValues[':pk'];
      return { Items: pk === 'SCHEDULE#sruti' ? [master, ...sessions] : rules };
    }
    if (command instanceof TransactWriteCommand) {
      const [update, rule, audit] = command.input.TransactItems;
      assert.equal(update.Update.ExpressionAttributeValues[':old'], 1);
      assert.equal(audit.Put.Item.action, 'changeClassSeries');
      master.version = update.Update.ExpressionAttributeValues[':new'];
      rules.push(rule.Put.Item);
      return {};
    }
    throw Error('Unexpected command');
  });
  const claims = { sub: 'admin', 'cognito:groups': ['sruti-admin'] };
  const result = await changeScheduleSeries(
    'sruti',
    master.id,
    {
      effectiveFrom: date,
      expectedVersion: 1,
      changes: {
        weekday: String(nextDay),
        teacher: 'Teacher B',
        startTime: '12:00',
        endTime: '13:00',
      },
    },
    claims,
  );
  assert.equal(result.masterVersion, 2);
  const { records } = await listSchedule('sruti', claims);
  const oldSession = records.find((r) => r.id === 'SESSION-OLD')!;
  const moved = records.find((r) => r.id === 'SESSION-NEW')!;
  const override = records.find((r) => r.id === 'SESSION-OVERRIDE')!;
  assert.equal(oldSession.teacher, 'Teacher A');
  assert.equal(oldSession.startTime, '10:00');
  assert.equal(moved.teacher, 'Teacher B');
  assert.equal(moved.startTime, '12:00');
  assert.equal(moved.endTime, '13:00');
  assert.equal(moved.date, '2099-01-06');
  assert.equal(override.teacher, 'Substitute');
  assert.equal(override.startTime, '12:00');
});
