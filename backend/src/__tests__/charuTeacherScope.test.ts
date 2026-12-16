import test from 'node:test';
import assert from 'node:assert/strict';
import { scopeSwaraMitraTeacherSchedule } from '../swaramitraTeacherScope.ts';

test('Charu follows dated teacher assignments and excludes other teachers sessions', () => {
  const classes = [
    { id: 'C1', teacherId: 'T1', teacher: 'Teacher One' },
    { id: 'C2', teacherId: 'T2', teacher: 'Teacher Two' },
    { id: 'C3', teacherId: 'T1', teacher: 'Teacher One', archived: true },
  ];
  const rows = [
    { id: 'S1', recordType: 'class-session', classId: 'C1', teacherId: 'T1' },
    { id: 'S2', recordType: 'class-session', classId: 'C1', teacherId: 'T2' },
    { id: 'S3', recordType: 'class-session', classId: 'C2', teacherId: 'T1' },
    { id: 'S4', recordType: 'class-session', classId: 'C1', teacher: ' teacher one ' },
    { id: 'S5', recordType: 'class-session', classId: 'C1', teacher: 'Teacher Two' },
    { id: 'S6', recordType: 'class-session', classId: 'C3', teacherId: 'T1' },
    { id: 'S7', recordType: 'class-session', classId: 'missing', teacherId: 'T1' },
    { id: 'S8', recordType: 'class', classId: 'C1', teacherId: 'T1' },
    { id: 'S9', recordType: 'class-session', classId: 'C1', sessionOverrideFields: ['teacher'] },
    {
      id: 'S10',
      recordType: 'class-session',
      classId: 'C1',
      teacherId: 'T1',
      teacher: 'Teacher Two',
    },
  ];
  assert.deepEqual(
    scopeSwaraMitraTeacherSchedule(rows, classes, 'T1').map((row) => row.id),
    ['S1', 'S3', 'S4'],
  );
});
