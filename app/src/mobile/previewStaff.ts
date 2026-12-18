import type { ScheduleRecord, StaffResponse } from '../api/sadhanaClient';
import type { MobileStaffApi, StaffRole } from './MobileStaff';
import { ukDate } from './model';

// Offline, synthetic examples for the Vite development preview only.
export function previewStaff(
  role: StaffRole,
  multi = false,
): { api: MobileStaffApi; staff: StaffResponse } {
  const today = ukDate(new Date(Date.now() + 86400000));
  const tomorrow = ukDate(new Date(Date.now() + 172800000));
  const base = {
    institution: 'raaga' as const,
    programme: 'Carnatic Music',
    teacher: 'Ananya Rao',
    teacherId: 'demo-teacher',
    mode: 'Online',
    location: 'Online',
    startTime: '17:00',
    endTime: '18:00',
    timezone: 'Europe/London' as const,
    status: 'confirmed' as const,
  };
  const schedule: ScheduleRecord[] = [
    { ...base, id: 'class-1', recordType: 'class', name: 'Carnatic Vocal — Online Beginners' },
    {
      ...base,
      id: 'class-2',
      recordType: 'class',
      name: 'Carnatic Vocal — Durham',
      location: 'The Glasshouse',
    },
    {
      ...base,
      id: 'session-1',
      recordType: 'class-session',
      classId: 'class-1',
      name: 'Carnatic Vocal — Online Beginners',
      date: today,
    },
    {
      ...base,
      id: 'session-2',
      recordType: 'class-session',
      classId: 'class-2',
      name: 'Carnatic Vocal — Durham',
      date: tomorrow,
    },
    {
      ...base,
      id: 'event-1',
      recordType: 'special-event',
      name: 'Community Music Evening',
      date: tomorrow,
      location: 'The Glasshouse',
    },
    {
      ...base,
      id: 'class-other',
      recordType: 'class',
      name: 'Vedic Chanting',
      teacherId: 'other-teacher',
      teacher: 'Other teacher',
    },
  ];
  const students = [
    { id: 'student-1', name: 'Asha Rao', rollNumber: 'DEMO-01' },
    { id: 'student-2', name: 'Ravi Menon', rollNumber: 'DEMO-02' },
    { id: 'student-3', name: 'Meera Iyer', rollNumber: 'DEMO-03' },
  ];
  const enrolments = [
    { id: 'en-1', classId: 'class-1', studentId: 'student-1' },
    { id: 'en-2', classId: 'class-1', studentId: 'student-2' },
    { id: 'en-3', classId: 'class-2', studentId: 'student-3' },
  ];
  let feedback = '';
  const api: MobileStaffApi = {
    myTeacherIdentity: async () => ({ linked: true, teacherId: 'demo-teacher' }),
    listSchedule: async (institution) => ({
      records:
        institution === 'shared'
          ? schedule
              .filter((r) => r.recordType === 'special-event')
              .map((r) => ({ ...r, institution: 'shared' as const }))
          : institution === 'sruti'
            ? schedule
                .filter((r) => r.recordType !== 'special-event')
                .map((r) => ({ ...r, institution, name: 'Śruti · ' + r.name }))
            : schedule,
      more: false,
      source: 'demo',
    }),
    listOperations: async (kind) => ({
      records: kind === 'student' ? students : kind === 'enrolment' ? enrolments : [],
    }),
    listTeachers: async () => ({ records: [], more: false }),
    listAdministrators: async () => ({ records: [], canManage: true }),
    list: async () => ({
      records: [{ id: 'venue-1', name: 'The Glasshouse', location: 'Gateshead' }],
      more: false,
    }),
    listClassHomework: async (_institution, classId) => ({
      records: [
        {
          id: 'hw-1',
          classId,
          title: 'Practise the opening phrase',
          instructions: 'Practise slowly.',
          dueDate: tomorrow,
        },
      ],
    }),
    teacherHomeworkSubmissions: async () => ({
      records: [
        {
          studentId: 'student-1',
          homeworkId: 'hw-1',
          text: 'Practised the opening phrase.',
          status: 'submitted',
          version: 1,
          attachmentIds: [],
          feedback,
        },
      ],
    }),
    teacherHomeworkFeedback: async (_i, _c, _h, _s, text) => {
      feedback = text;
      return { saved: true };
    },
    listWebsiteRegistrations: async () => ({ records: [] }),
    listSrutiWebsiteRegistrations: async () => ({ records: [] }),
  };
  const staff: StaffResponse = {
    subject: 'demo',
    displayName: role === 'teacher' ? 'Ananya Rao' : 'Mohana Kamanooru',
    role: role === 'admin' ? 'admin' : 'viewer',
    institutions: multi ? ['raaga', 'sruti'] : ['raaga'],
    adminInstitutions: role === 'admin' ? (multi ? ['raaga', 'sruti'] : ['raaga']) : [],
    teacherInstitutions: role === 'teacher' ? (multi ? ['raaga', 'sruti'] : ['raaga']) : [],
  };
  return { api, staff };
}
