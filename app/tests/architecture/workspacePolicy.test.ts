import { test, expect } from 'vitest';
import {
  adminNavigationGroup,
  adminPages,
  adminPeoplePages,
  adminSidebarPages,
  adminWorkspacePages,
  adminRunClassPages,
  calendarScopes,
  filterCalendarResponses,
  needsAcademySelection,
} from '../../src/workspacePolicy';
import type { ScheduleInstitution, ScheduleRecord } from '../../src/api/sadhanaClient';

const make = (
  institution: ScheduleInstitution,
  recordType: ScheduleRecord['recordType'],
  name: string,
): ScheduleRecord => ({
  id: name,
  recordType,
  institution,
  name,
  programme: '',
  teacher: '',
  mode: '',
  location: '',
  date: '2026-10-16',
  startTime: '',
  endTime: '',
  timezone: 'Europe/London',
});

const responses: [
  { institution: ScheduleInstitution; records: ScheduleRecord[] },
  { institution: ScheduleInstitution; records: ScheduleRecord[] },
  { institution: ScheduleInstitution; records: ScheduleRecord[] },
] = [
  { institution: 'raaga', records: [make('raaga', 'class-session', 'Raaga lesson')] },
  {
    institution: 'sruti',
    records: [
      make('sruti', 'class-session', 'Sruti lesson'),
      make('raaga', 'class-session', 'Unexpected Raaga class'),
    ],
  },
  {
    institution: 'shared',
    records: [
      make('shared', 'holiday', 'Bank holiday'),
      make('shared', 'class-session', 'Misclassified shared class'),
    ],
  },
];

test('all workspaces have visible navigation beyond Dashboard', () => {
  expect(adminPages).toContain('Calendar');
  expect(adminPages).toContain('Venues');
  expect(adminPages).toContain('Families & Students');
  expect(adminPages).not.toContain('Classes & Timetable');
  expect(adminPeoplePages).toEqual([
    'Families & Students',
    'Website Registrations',
    'Account Access',
  ]);
  expect(adminWorkspacePages).toEqual(['Settings']);
  expect(adminRunClassPages).toEqual([
    'Calendar',
    'Master classes',
    'Class reminders',
    'Communications',
  ]);
  expect(
    ['Student Work', 'Teachers', 'Venues', 'Administrators'].every((page) =>
      adminSidebarPages.includes(page as any),
    ),
  ).toBe(true);
  expect(adminNavigationGroup('Student Work')).toBe('Student Work');
  expect(adminNavigationGroup('Account Access')).toBe('People & access');
  expect(adminNavigationGroup('Practice & Reports')).toBe('Practice & Reports');
  expect(needsAcademySelection('combined', 'Website Registrations')).toBe(true);
  expect(needsAcademySelection('combined', 'Calendar')).toBe(false);
  expect(needsAcademySelection('combined', 'Families & Students')).toBe(true);
  expect(needsAcademySelection('sruti', 'Families & Students')).toBe(false);
});

test('Sruti calendar excludes Raaga classes but includes shared holidays', () => {
  expect(calendarScopes('sruti', ['raaga', 'sruti'])).toEqual(['sruti', 'shared']);
  expect(
    filterCalendarResponses(responses, 'sruti', ['raaga', 'sruti']).map((record) => record.name),
  ).toEqual(['Sruti lesson', 'Bank holiday']);
});

test('Raaga and combined calendars use selected authorised academies only', () => {
  expect(
    filterCalendarResponses(responses, 'raaga', ['raaga', 'sruti']).map((record) => record.name),
  ).toEqual(['Raaga lesson', 'Bank holiday']);
  expect(
    filterCalendarResponses(responses, 'combined', ['raaga', 'sruti']).map((record) => record.name),
  ).toEqual(['Raaga lesson', 'Sruti lesson', 'Bank holiday']);
  expect(
    filterCalendarResponses(responses, 'combined', ['sruti']).map((record) => record.name),
  ).toEqual(['Sruti lesson', 'Bank holiday']);
  expect(calendarScopes('raaga', ['sruti'])).toEqual([]);
});
