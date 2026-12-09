import test from 'node:test';
import assert from 'node:assert/strict';
import { makeM10FinalAttendance } from '../finalAttendance.ts';

test('attendance read joins a student name and academy-specific roll number, and drops foreign people', async () => {
  const previous = {
    SADHANA_ENTITY_TABLE_SET: process.env.SADHANA_ENTITY_TABLE_SET,
    SADHANA_ENTITY_STAGE: process.env.SADHANA_ENTITY_STAGE,
  };
  process.env.SADHANA_ENTITY_TABLE_SET = 'm9';
  process.env.SADHANA_ENTITY_STAGE = 'dev';
  const client = {
    async send(command: any) {
      const table = command.input.TableName as string;
      if (command.input.RequestItems) {
        const [requestedTable, request] = Object.entries(command.input.RequestItems)[0] as [
          string,
          any,
        ];
        const ids = request.Keys.map((key: Record<string, string>) => Object.values(key)[0]);
        if (requestedTable.endsWith('-sessions'))
          return {
            Responses: {
              [requestedTable]: ids.includes('SESSION-1')
                ? [
                    {
                      sessionId: 'SESSION-1',
                      institutionId: 'sruti',
                      date: '2026-12-08',
                      className: 'Children Vedam 1',
                    },
                  ]
                : [],
            },
          };
        if (requestedTable.endsWith('-people'))
          return {
            Responses: {
              [requestedTable]: [
                {
                  personId: 'PERSON-1',
                  status: 'active',
                  personTypes: ['student'],
                  institutionIds: ['sruti'],
                  firstName: 'Taniha',
                  lastName: 'Kanakam',
                  studentProfile: { rollNumbers: { sruti: 'SR-002', raaga: 'RS-002' } },
                },
                {
                  personId: 'PERSON-FOREIGN',
                  status: 'active',
                  personTypes: ['student'],
                  institutionIds: ['raaga'],
                  firstName: 'Raaga',
                  lastName: 'Only',
                },
              ].filter((person) => ids.includes(person.personId)),
            },
          };
        return { Responses: { [requestedTable]: [] } };
      }
      if (table.endsWith('-attendance'))
        return {
          Items: [
            {
              attendanceId: 'ATT-1',
              institutionId: 'sruti',
              studentId: 'PERSON-1',
              sessionId: 'SESSION-1',
              attendanceStatus: 'present',
            },
            {
              attendanceId: 'ATT-2',
              institutionId: 'sruti',
              studentId: 'PERSON-FOREIGN',
              sessionId: 'SESSION-1',
              attendanceStatus: 'absent',
            },
          ],
          LastEvaluatedKey: undefined,
        };
      if (table.endsWith('-sessions')) return { Items: [], LastEvaluatedKey: undefined };
      throw new Error(`Unexpected table ${table}`);
    },
  };
  try {
    const result = await makeM10FinalAttendance(client)('sruti');
    assert.deepEqual(result.records, [
      {
        id: 'ATT-1',
        studentId: 'PERSON-1',
        sessionId: 'SESSION-1',
        status: 'present',
        note: '',
        version: 1,
        institution: 'sruti',
        studentName: 'Taniha Kanakam',
        rollNumber: 'SR-002',
        sessionDate: '2026-12-08',
        className: 'Children Vedam 1',
      },
    ]);
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
