import type { SadhanaApiClient } from '../api/sadhanaClient';
import type { InstitutionId } from '../types';

export type MobileApi = Pick<
  SadhanaApiClient,
  | 'currentStaff'
  | 'myLinkedStudents'
  | 'learnerDashboard'
  | 'learnerHomework'
  | 'saveLearnerRsvp'
  | 'saveLearnerPractice'
  | 'listLearningResources'
>;
export type LinkedLearner = Awaited<
  ReturnType<MobileApi['myLinkedStudents']>
>['records'][number] & {
  institution: InstitutionId;
};
export const learnerKey = (learner: Pick<LinkedLearner, 'institution' | 'id'>) =>
  JSON.stringify([learner.institution, learner.id]);

export async function loadLinkedLearners(api: MobileApi) {
  const institutions: InstitutionId[] = ['raaga', 'sruti'];
  const results = await Promise.allSettled(
    institutions.map((institution) => api.myLinkedStudents(institution)),
  );
  const learners = results.flatMap((result, index) =>
    result.status === 'fulfilled'
      ? result.value.records.map((record) => ({ ...record, institution: institutions[index] }))
      : [],
  );
  const failed = institutions.filter((_, index) => results[index].status === 'rejected');
  return {
    learners: [...new Map(learners.map((learner) => [learnerKey(learner), learner])).values()],
    failed,
  };
}

export const academyName = (institution: InstitutionId) =>
  institution === 'raaga' ? 'Raaga Sudha' : 'Śruti';

export function formatSessionDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'Date to be confirmed';
  const parsed = new Date(date + 'T12:00:00Z');
  return Number.isNaN(parsed.getTime())
    ? 'Date to be confirmed'
    : new Intl.DateTimeFormat('en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      }).format(parsed);
}

export function ukDate(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function sessionTimeZoneLabel(date: string, zone?: string) {
  if (zone === 'Asia/Kolkata') return 'IST';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'UK time';
  const instant = new Date(date + 'T12:00:00Z');
  if (Number.isNaN(instant.getTime())) return 'UK time';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    timeZoneName: 'short',
  }).formatToParts(instant);
  const label = parts.find((part) => part.type === 'timeZoneName')?.value;
  if (label === 'GMT+1' || label === 'GMT+01:00') return 'BST';
  if (label === 'GMT+0' || label === 'GMT+00:00' || label === 'UTC') return 'GMT';
  return label || 'UK time';
}
