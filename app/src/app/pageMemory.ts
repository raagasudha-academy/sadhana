import { adminSidebarPages, adminPeopleTabs, adminRunClassPages } from '../workspacePolicy';
export type ViewRole = 'admin' | 'teacher' | 'student';
const pages: Record<ViewRole, readonly string[]> = {
  admin: [...adminSidebarPages, ...adminPeopleTabs, ...adminRunClassPages, 'Fees', 'My Profile'],
  teacher: [
    'Dashboard',
    'My Classes',
    'My Students',
    'Student Work',
    'Syllabus & Resources',
    'Messages',
    'Teachers',
    'Administrators',
    'Venues',
    'My Profile',
  ],
  student: [
    'Dashboard',
    'My classes',
    'My learning',
    'My Syllabus',
    'Messages',
    'My academy',
    'My profile',
  ],
};
export function pageForView(current: string, role: ViewRole, saved: string | null) {
  const requestedPage = current === 'Dashboard' && saved ? saved : current || saved || '';
  if (pages[role].includes(requestedPage)) return requestedPage;
  const equivalent =
    role === 'teacher'
      ? (
          {
            'Classes & Timetable': 'My Classes',
            'My Timetable': 'My Classes',
            'Families & Students': 'My Students',
            'Practice & Reports': 'Student Work',
          } as Record<string, string>
        )[requestedPage]
      : role === 'admin'
        ? (
            {
              'My Classes': 'Classes & Timetable',
              'Academy Workspace': 'Calendar',
              'Classes & Timetable': 'Calendar',
              Settings: 'Class reminders',
              'My Students': 'Families & Students',
              'Practice & Reports': 'Student Work',
            } as Record<string, string>
          )[requestedPage]
        : undefined;
  if (equivalent) return equivalent;
  return saved && pages[role].includes(saved) ? saved : 'Dashboard';
}
export function savedPage(role: ViewRole) {
  try {
    return pageForView(
      '',
      role,
      sessionStorage.getItem(`sadhana:page:${role}`) || sessionStorage.getItem('sadhana:v095:page'),
    );
  } catch {
    return 'Dashboard';
  }
}
