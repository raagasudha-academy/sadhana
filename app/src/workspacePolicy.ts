/** Pure workspace and timetable visibility rules for the Sadhana portal. */
import type { InstitutionId } from './types';
import type { ScheduleInstitution, ScheduleRecord } from './api/sadhanaClient';

export const adminPages = [
  'Dashboard',
  'Website Registrations',
  'Families & Students',
  'Calendar',
  'Master classes',
  'Class reminders',
  'Classes & Timetable',
  'Student Work',
  'Communications',
  'Teachers',
  'Venues',
  'Administrators',
] as const;

export const adminPeopleTabs = [
  'Families & Students',
  'Website Registrations',
  'Account Access',
] as const;
export const adminWorkspaceTabs = ['Classes & Timetable', 'Communications', 'Settings'] as const;
export const adminRunClassPages = [
  'Calendar',
  'Master classes',
  'Class reminders',
  'Communications',
] as const;
export const adminSidebarPages = [
  'Dashboard',
  'Calendar',
  'Master classes',
  'Class reminders',
  'Communications',
  'Classes & Timetable',
  'Student Work',
  'Syllabus & Resources',
  'Messages',
  'Teachers',
  'Venues',
  'Administrators',
] as const;

export function adminNavigationGroup(page: string): string {
  if ((adminPeopleTabs as readonly string[]).includes(page)) return 'Manage people';
  if (
    (adminRunClassPages as readonly string[]).includes(page) ||
    (adminWorkspaceTabs as readonly string[]).includes(page) ||
    page === 'Classes & Timetable' ||
    page === 'Student Work'
  )
    return 'Run classes';
  if (['Teachers', 'Administrators', 'Venues', 'Syllabus & Resources', 'Messages'].includes(page))
    return 'Academy setup';
  if (page === 'Syllabus & Starter Pack') return 'Syllabus & Resources';
  return page;
}

export function needsAcademySelection(workspace: string, page: string): boolean {
  return (
    workspace === 'combined' &&
    [
      'Website Registrations',
      'Families & Students',
      'Student Work',
      'Syllabus & Resources',
      'Communications',
      'Class reminders',
      'Settings',
      'Messages',
    ].includes(page)
  );
}

export function calendarScopes(
  workspace: string,
  authorised: readonly InstitutionId[],
): ScheduleInstitution[] {
  const permitted = authorised.filter(
    (inst): inst is InstitutionId => inst === 'raaga' || inst === 'sruti',
  );
  const selected =
    workspace === 'combined' ? permitted : permitted.filter((inst) => inst === workspace);
  return selected.length ? [...selected, 'shared'] : [];
}

/** Never render a timetable row outside the selected academy (plus shared, non-class events).
 * A mismatched backend row is discarded even if returned in an unexpected partition.
 */
export function filterCalendarResponses(
  responses: readonly { institution: ScheduleInstitution; records: ScheduleRecord[] }[],
  workspace: string,
  authorised: readonly InstitutionId[],
): ScheduleRecord[] {
  const accepted = new Set(calendarScopes(workspace, authorised));
  return responses.flatMap((response) => {
    if (!accepted.has(response.institution)) return [];
    return (response.records || []).filter(
      (record) =>
        record.institution === response.institution &&
        (record.institution !== 'shared' ||
          record.recordType === 'holiday' ||
          record.recordType === 'special-event'),
    );
  });
}
