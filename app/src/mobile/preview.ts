import type { MobileApi } from './model';
import { ukDate } from './model';

// Synthetic, in-memory fixtures. Never included in a production mobile build.
export function previewApi(multi = false): MobileApi {
  const today = ukDate();
  const session = {
    sessionId: 'demo-session',
    classId: 'demo-class',
    className: 'Carnatic Vocal — Online Beginners',
    date: today,
    startTime: '18:00',
    timezone: 'Europe/London' as const,
    intention: 'unknown',
  };
  return {
    currentStaff: async () => ({ subject: 'demo', role: 'learner', institutions: ['raaga'] }),
    myLinkedStudents: async (institution) => ({
      records:
        institution === 'raaga'
          ? [
              {
                id: 'demo-learner',
                name: 'Mohana (demo)',
                rollNumber: 'DEMO-01',
                kind: 'student',
                relationship: 'self',
              },
            ]
          : multi
            ? [
                {
                  id: 'demo-sruti-learner',
                  name: 'Mohana (demo)',
                  rollNumber: 'DEMO-02',
                  kind: 'student',
                  relationship: 'self',
                },
              ]
            : [],
    }),
    learnerDashboard: async () => ({
      student: { id: 'demo-learner', name: 'Mohana (demo)', rollNumber: 'DEMO-01' },
      classes: [
        { classId: 'demo-class', className: session.className, startDate: today, endDate: '' },
      ],
      nextSessions: [session],
      calendarSessions: [session],
      practice: [],
      attendance: { marks: [], byClass: [], attended: 0, counted: 0, percent: null },
    }),
    learnerHomework: async () => ({
      records: [
        {
          id: 'demo-homework',
          classId: 'demo-class',
          title: 'Practise the opening phrase',
          instructions: 'Practise slowly.',
          dueDate: today,
          completed: false,
        },
      ],
    }),
    listLearningResources: async () => ({
      records: [
        {
          id: 'demo-resource',
          title: 'Beginner practice guide',
          description: 'A guide to the opening phrase.',
          folderId: '',
          folderName: '',
          category: 'practice',
          audience: 'all',
          url: 'https://example.com/practice',
          classIds: ['demo-class'],
          programme: '',
          stage: '',
          levelNumber: null,
          studentMessage: '',
          objective: '',
          duration: '',
          expectedOutcome: '',
          fileName: '',
          mimeType: '',
          fileSize: 0,
          hasFile: false,
          versionLabel: '',
          status: 'published',
          createdAt: '',
          updatedAt: '',
          version: 1,
          canManage: false,
        },
      ],
      stages: [],
      folders: [],
    }),
    saveLearnerRsvp: async (_institution, _id, _session, intention) => {
      session.intention = intention;
      return { record: {} };
    },
    saveLearnerPractice: async () => ({ record: {} }),
  };
}
