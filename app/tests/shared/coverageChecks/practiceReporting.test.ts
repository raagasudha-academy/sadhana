import { expect, test } from 'vitest';
import { aggregate, reportForStudent, shiftDate, weeksWindow } from '../../../src/practiceMath';
import type { ClassRecord, EnrolmentRecord, PracticeRecord } from '../../../src/types';

const cls: ClassRecord = {
  id: 'c1',
  institution: 'sruti',
  name: 'Music',
  teacher: 'Teacher',
  day: 2,
  time: '10:00',
  duration: 60,
  mode: 'Online',
  venue: '',
  startDate: '2026-12-14',
  endDate: '',
};
const enrolment: EnrolmentRecord = {
  id: 'e1',
  institution: 'sruti',
  studentId: 's1',
  classId: 'c1',
  startDate: '2026-12-14',
  endDate: '',
};
const log: PracticeRecord = {
  id: 'p1',
  institution: 'sruti',
  studentId: 's1',
  date: '2026-12-14',
  didPractice: true,
  minutes: 20,
  comments: '',
  reason: '',
  source: 'student',
  status: 'Active',
  history: [],
};

test('practice reports exclude class days, Sundays, voided entries and other learners', () => {
  const result = reportForStudent(
    's1',
    'sruti',
    '2026-12-14',
    '2026-12-20',
    [enrolment],
    [cls],
    [
      log,
      { ...log, id: 'p2', date: '2026-12-16', didPractice: false, minutes: 0 },
      { ...log, id: 'p3', date: '2026-12-17', status: 'Voided' },
      { ...log, id: 'p4', studentId: 'other' },
      { ...log, id: 'p5', institution: 'raaga' },
    ],
  );
  expect(result).toMatchObject({
    expected: 5,
    submitted: 2,
    practised: 1,
    notPractised: 1,
    missing: 3,
    minutes: 20,
    practiceRate: 50,
    submissionRate: 40,
  });
  expect(aggregate([result, result])).toMatchObject({
    expected: 10,
    submitted: 4,
    missing: 6,
    minutes: 40,
  });
});

test('reporting respects service periods and handles empty data and date boundaries', () => {
  const result = reportForStudent(
    's1',
    'sruti',
    '2026-12-14',
    '2026-12-20',
    [enrolment],
    [cls],
    [],
    {
      'sruti:s1': [{ start: '2026-12-16', end: '2026-12-17' }],
    },
  );
  expect(result).toMatchObject({
    expected: 2,
    submitted: 0,
    missing: 2,
    practiceRate: null,
    submissionRate: 0,
  });
  expect(
    reportForStudent('s2', 'sruti', '2026-12-14', '2026-12-20', [enrolment], [cls], []),
  ).toMatchObject({ expected: 0, submissionRate: null });
  expect(shiftDate('2026-12-31', 1)).toBe('2027-01-01');
  expect(weeksWindow(4, '2026-12-20')).toEqual({ from: '2026-11-23', to: '2026-12-20' });
});
