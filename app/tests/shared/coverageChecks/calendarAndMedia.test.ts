import { describe, expect, test } from 'vitest';
import {
  classTimeZone,
  classTimeZoneForName,
  classTimeZoneLabel,
  ukCalendarTime,
} from '../../../src/classTimeZones';
import { scheduleAttentionIssues } from '../../../src/scheduleAttention';
import {
  homeworkFileAllowed,
  homeworkMimeForFile,
  homeworkMediaMaxBytes,
  homeworkSelectionAllowed,
  teacherHomeworkFileAllowed,
  teacherHomeworkSelectionAllowed,
  learnerHomeworkSelectionAllowed,
} from '../../../src/homeworkMediaPolicy';

describe('class time zones', () => {
  test('keeps India wall time fixed across UK winter and summer', () => {
    expect(classTimeZoneForName('Vedic Chanting — ATP Adult Group 1')).toBe('Asia/Kolkata');
    expect(classTimeZoneForName('Vedic Chanting — Mysore Adult Group')).toBe('Asia/Kolkata');
    expect(classTimeZoneForName('Other class')).toBe('Europe/London');
    expect(classTimeZone({ timezone: 'Asia/Kolkata' })).toBe('Asia/Kolkata');
    expect(ukCalendarTime('2027-01-24', '16:00', 'Asia/Kolkata')).toEqual({
      dateISO: '2027-01-24',
      time: '10:30',
    });
    expect(ukCalendarTime('2027-07-24', '16:00', 'Asia/Kolkata')).toEqual({
      dateISO: '2027-07-24',
      time: '11:30',
    });
    expect(ukCalendarTime('2027-01-24', '02:00', 'Asia/Kolkata')).toEqual({
      dateISO: '2027-01-23',
      time: '20:30',
    });
    expect(ukCalendarTime('2027-07-24', '16:00', 'Europe/London')).toEqual({
      dateISO: '2027-07-24',
      time: '16:00',
    });
    expect(classTimeZoneLabel('Asia/Kolkata')).toContain('IST');
    expect(classTimeZoneLabel('Europe/London', '2027-01-24')).toContain('GMT');
    expect(classTimeZoneLabel('Europe/London', '2027-07-24')).toContain('BST');
    expect(classTimeZoneLabel('Europe/London')).toContain('GMT/BST');
  });
});

test('schedule warnings distinguish classes, online sessions and unlinked venues', () => {
  expect(scheduleAttentionIssues({ recordType: 'special-event' })).toEqual([]);
  expect(scheduleAttentionIssues({ recordType: 'class' })).toEqual([
    'Class name is missing',
    'Programme is missing',
    'Teacher is not assigned',
    'Delivery mode is missing',
    'Class time is incomplete',
  ]);
  const record = {
    recordType: 'class',
    name: 'Class',
    programme: 'Music',
    teacher: 'Teacher',
    mode: 'In Person',
    location: 'Hall',
    startTime: '10:00',
    endTime: '11:00',
  };
  expect(scheduleAttentionIssues(record)).toEqual([
    'Teacher is not linked to the Teacher Registry',
    'Venue is not linked to the Venue Directory',
  ]);
  expect(scheduleAttentionIssues({ ...record, teacherId: 't', venueId: 'v' }, new Set())).toEqual([
    'Linked venue is not in the Venue Directory',
  ]);
  expect(
    scheduleAttentionIssues({ ...record, teacherId: 't', venueId: 'v' }, new Set(['v'])),
  ).toEqual([]);
  expect(
    scheduleAttentionIssues({
      ...record,
      recordType: 'class-session',
      mode: 'Online',
      location: '',
    }),
  ).toEqual([]);
});

test('homework media rules enforce file type, size and role limits', () => {
  const file = (name: string, type: string, size: number) => ({ name, type, size }) as File;
  expect(homeworkMimeForFile(file('recording.M4A', 'application/octet-stream', 3))).toBe(
    'audio/mp4',
  );
  expect(homeworkFileAllowed(file('recording.M4A', '', 20_000_000))).toBe(true);
  expect(homeworkFileAllowed(file('recording.M4A', '', 20_000_001))).toBe(false);
  expect(homeworkFileAllowed(file('lesson.pdf', 'application/pdf', 10))).toBe(false);
  expect(teacherHomeworkFileAllowed(file('lesson.pdf', 'application/pdf', 10))).toBe(true);
  expect(teacherHomeworkFileAllowed(file('lesson.pdf', 'application/pdf', 0))).toBe(false);
  expect(homeworkMimeForFile(file('bad.exe', '', 10))).toBe('');
  expect(homeworkMediaMaxBytes('video/mp4')).toBe(100_000_000);
  expect(homeworkMediaMaxBytes('unknown')).toBe(0);
  expect(homeworkSelectionAllowed(Array(5).fill('image/png'))).toBe(false);
  expect(teacherHomeworkSelectionAllowed(['application/pdf'])).toBe(true);
  expect(learnerHomeworkSelectionAllowed(['application/pdf'])).toBe(false);
});
