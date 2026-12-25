import { pageForView, savedPage } from './app/pageMemory';
import './sharedShell.css';
import './roleWorkspace.css';
import './workspaceVisualConsistency.css';
import './phoneVerificationGate.css';
import { learnerPageMap } from './app/learnerNavigation';
import './learnerContent.css';
import './sessionFooter.css';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  Bell,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  GraduationCap,
  LogOut,
  MessageCircle,
  Menu,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { institutions } from './institutions';
import { ClassFormDialog, VenueFormDialog, VenueManager } from './ClassManagement';
import { initialEnrolments, initialFamilies, initialMembers } from './registry';
import AcademyBrandIcon from './AcademyBrandIcon';
import type { CloudSession } from './CloudAuth';
import SadhanaAnalytics from './SadhanaAnalytics';
import WebsiteAnalytics from './WebsiteAnalytics';
import type { InstitutionId } from './types';
import MessagesWidget from './MessagesWidget';
import MessagesPage from './MessagesPage';
import SwaramitraPairing from './SwaramitraPairing';
import SwaraMitraGroupSources from './SwaraMitraGroupSources';
import { messageThreadNotifications } from './messageNotifications';
import { teacherPortraitFallbackUrl } from './teacherPortraits';
import {
  adminNavigationGroup,
  adminPeoplePages,
  adminRunClassPages,
  adminSidebarPages,
  needsAcademySelection,
} from './workspacePolicy';

import { ICONS } from './app/appShared';
import { Dashboard } from './app/AppOverview';
import { Timetable } from './app/AppTimetable';
import { ClassRemindersPage, CommsPage, ProfileScreen } from './app/AppRecords';
import {
  AcademySelection,
  NotificationDrawer,
  SessionDrawer,
  StaffPortrait,
} from './app/AppDrawers';

const StudentHome = lazy(() => import('./StudentHome'));
const SadhanaMyProfile = lazy(() => import('./SadhanaMyProfile'));
const FeesComingSoon = lazy(() => import('./features/sadhanaCoreStarter/FeesComingSoon'));
const TeacherManagement = lazy(() => import('./TeacherManagement'));
const AdminManagement = lazy(() => import('./AdminManagement'));
const TeacherAdministrators = lazy(() => import('./TeacherAdministrators'));
const AccountAccess = lazy(() => import('./AccountAccess'));
const AcademyOperations = lazy(() => import('./AcademyOperations'));
const PersistentRegistration = lazy(() => import('./PersistentRegistration'));
const LiveDashboard = lazy(() => import('./LiveDashboard'));
const WebsiteRegistrations = lazy(() => import('./WebsiteRegistrations'));
const SrutiWebsiteRegistrations = lazy(() => import('./SrutiWebsiteRegistrations'));
const AdminStudentWork = lazy(() => import('./AdminStudentWork'));
const TeacherWorkspace = lazy(() => import('./TeacherWorkspace'));

function registrationRows(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value.filter((row) => !!row && typeof row === 'object');
  if (!value || typeof value !== 'object') return [];
  const record = value as Record<string, unknown>;
  for (const key of ['records', 'registrations', 'items', 'results', 'data']) {
    const rows = registrationRows(record[key]);
    if (rows.length) return rows;
  }
  return [];
}

function pendingRegistrationCount(value: unknown) {
  const rows = registrationRows(value);
  const more =
    !!value && typeof value === 'object' && Boolean((value as Record<string, unknown>).more);
  const pending = rows.filter(
    (row) => String(row.reviewStatus ?? row.status ?? 'pending').toLowerCase() === 'pending',
  ).length;
  return { count: pending, more };
}
const SyllabusLibrary = lazy(() => import('./features/learning/SyllabusLibrary'));

export default function App({ cloud }: { cloud?: CloudSession } = {}) {
  const [ownPhotoUrl, setOwnPhotoUrl] = useState(
    cloud?.staff.photoUrl || teacherPortraitFallbackUrl(cloud?.staff.displayName || ''),
  );
  const [phoneSyncPrompt, setPhoneSyncPrompt] = useState(false);
  const [analyticsGuardian, setAnalyticsGuardian] = useState<{
    subject: string;
    verified: boolean;
  } | null>(null);
  const [phoneGateRetry, setPhoneGateRetry] = useState(0);
  const [phoneGate, setPhoneGate] = useState<{
    subject: string;
    status: 'checking' | 'required' | 'error' | 'clear';
  }>({ subject: '', status: 'checking' });
  // Signed photo URLs are temporary; refresh the account's OWN portrait at bootstrap.
  // Never derive this avatar from the selected learner/child record.
  useEffect(() => {
    if (!cloud?.api) return;
    let active = true;
    const fallbackPhoto = teacherPortraitFallbackUrl(cloud.staff.displayName || '');
    setOwnPhotoUrl(cloud.staff.photoUrl || fallbackPhoto);
    void cloud.api
      .getMyProfile()
      .then((profile) => {
        if (active) {
          setOwnPhotoUrl(profile.photoUrl || fallbackPhoto);
          setAnalyticsGuardian({
            subject: cloud.staff.subject,
            verified: profile.hasGuardianProfile === true,
          });
          const requiresPhoneSetup =
            (profile.hasGuardianProfile || cloud.staff.role === 'learner') &&
            (profile.phoneVerificationRequired || profile.phoneSyncRequired);
          setPhoneSyncPrompt(requiresPhoneSetup);
          setPhoneGate({
            subject: cloud.staff.subject,
            status: requiresPhoneSetup ? 'required' : 'clear',
          });
        }
      })
      .catch(() => {
        if (active) {
          setPhoneGate({ subject: cloud.staff.subject, status: 'error' });
        }
      });
    return () => {
      active = false;
    };
  }, [
    cloud?.api,
    cloud?.staff.displayName,
    cloud?.staff.role,
    cloud?.staff.subject,
    phoneGateRetry,
  ]);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [syncError, setSyncError] = useState('');
  const [workspace, setWorkspace] = useState(() => {
    try {
      const saved = sessionStorage.getItem('sadhana:v095:workspace');
      const savedView = sessionStorage.getItem('sadhana:view-as');
      if (cloud?.staff.role === 'admin' && savedView !== 'teacher' && savedView !== 'student') {
        if (cloud.staff.institutions.length > 1) return 'combined';
        return cloud.staff.institutions[0] || 'raaga';
      }
      return saved || 'combined';
    } catch {
      return 'combined';
    }
  });
  const [workspaceExpanded, setWorkspaceExpanded] = useState(false);
  const [role, setRole] = useState<'admin' | 'teacher' | 'student'>(() => {
    try {
      const saved = sessionStorage.getItem('sadhana:view-as');
      return saved === 'teacher' || saved === 'student' ? saved : 'admin';
    } catch {
      return 'admin';
    }
  });
  const [learnerInstitutions, setLearnerInstitutions] = useState<InstitutionId[]>([]);
  const [studentHasActiveEnrollment, setStudentHasActiveEnrollment] = useState<boolean | null>(
    null,
  );
  const [familyChoices, setFamilyChoices] = useState<
    Array<{
      institution: InstitutionId;
      id: string;
      name: string;
      rollNumber: string;
      kind: string;
    }>
  >([]);
  const [chosenStudent, setChosenStudent] = useState(() => {
    try {
      return sessionStorage.getItem('sadhana:selected-student') || '';
    } catch {
      return '';
    }
  });
  const [familyAccessError, setFamilyAccessError] = useState('');
  const [familyAccessRetry, setFamilyAccessRetry] = useState(0);
  // Do not treat an in-flight or failed family lookup as a confirmed access revocation.
  const [familyAccessResolved, setFamilyAccessResolved] = useState(false);
  useEffect(() => {
    if (!cloud) return;
    let active = true;
    // A failed guardian lookup is not proof that the family has no approved children.
    Promise.allSettled(
      (['raaga', 'sruti'] as InstitutionId[]).map(async (institution) => ({
        institution,
        records: (await cloud.api.myLinkedStudents(institution)).records,
      })),
    ).then((results) => {
      if (!active) return;
      const institutions: InstitutionId[] = ['raaga', 'sruti'];
      const success = results.flatMap((result) =>
        result.status === 'fulfilled' ? [result.value] : [],
      );
      const failed = results.flatMap((result, index) =>
        result.status === 'rejected' ? [institutions[index]] : [],
      );
      setFamilyAccessError(
        failed.length
          ? `Could not verify approved family access for ${failed.map((i) => (i === 'raaga' ? 'Raagasudha' : 'Śruti Vedam')).join(' and ')}. Please retry; this does not mean your approvals were removed.`
          : '',
      );
      // Replace only verified academies. Failed academy lookups must not clear
      // previously approved choices or force a View As role transition.
      setLearnerInstitutions((previous) => {
        const verified = new Set(success.map((r) => r.institution));
        return [
          ...previous.filter((i) => !verified.has(i)),
          ...success.filter((r) => r.records.length).map((r) => r.institution),
        ];
      });
      setFamilyChoices((previous) => {
        const verified = new Set(success.map((r) => r.institution));
        return [
          ...previous.filter((c) => !verified.has(c.institution)),
          ...success.flatMap((r) =>
            r.records.map((s) => ({
              institution: r.institution,
              id: s.id,
              name: s.name,
              rollNumber: s.rollNumber,
              kind: s.kind,
            })),
          ),
        ];
      });
      if (!failed.length) setFamilyAccessResolved(true);
    });
    return () => {
      active = false;
    };
  }, [cloud?.api, familyAccessRetry]);
  const [page, setPage] = useState(() =>
    cloud?.staff.role === 'admin' && role === 'admin'
      ? 'Dashboard'
      : savedPage(
          cloud?.staff.role === 'learner'
            ? 'student'
            : cloud?.staff.role === 'viewer'
              ? 'teacher'
              : role,
        ),
  );
  const [teacherInitialArea, setTeacherInitialArea] = useState('students');
  const historyPopRef = useRef(false);
  useEffect(() => {
    const currentState = window.history.state;
    if (!currentState?.sadhanaPage) {
      window.history.replaceState({ ...currentState, sadhanaPage: page }, '', window.location.href);
    }
  }, []);
  useEffect(() => {
    if (historyPopRef.current) {
      historyPopRef.current = false;
      return;
    }
    if (window.history.state?.sadhanaPage === page) return;
    window.history.pushState(
      { ...window.history.state, sadhanaPage: page },
      '',
      window.location.href,
    );
  }, [page]);
  useEffect(() => {
    const restorePage = (event: PopStateEvent) => {
      const target = event.state?.sadhanaPage;
      if (typeof target !== 'string') return;
      historyPopRef.current = true;
      setPage(target);
      setStudent(null);
      setClassProfile(null);
      setSession(null);
      setMobileNav(false);
    };
    window.addEventListener('popstate', restorePage);
    return () => window.removeEventListener('popstate', restorePage);
  }, []);
  const [mobileNav, setMobileNav] = useState(false);
  const [teacherOpenGroups, setTeacherOpenGroups] = useState<Set<string>>(() =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 980px)').matches
      ? new Set()
      : new Set(['teaching', 'academy', 'connect']),
  );
  const [studentConnectOpen, setStudentConnectOpen] = useState(
    () => typeof window === 'undefined' || !window.matchMedia('(max-width: 980px)').matches,
  );
  const [studentLearningOpen, setStudentLearningOpen] = useState(
    () => typeof window === 'undefined' || !window.matchMedia('(max-width: 980px)').matches,
  );
  const [adminOpenGroups, setAdminOpenGroups] = useState<Set<string>>(() => {
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 980px)').matches) {
      return new Set();
    }
    return new Set(['people', 'classes', 'academy', 'systems']);
  });
  useEffect(() => {
    try {
      sessionStorage.setItem('sadhana:v095:page', page);
      sessionStorage.setItem(
        `sadhana:page:${cloud?.staff.role === 'learner' ? 'student' : cloud?.staff.role === 'viewer' ? 'teacher' : role}`,
        page,
      );
      sessionStorage.setItem('sadhana:v095:workspace', workspace);
    } catch {
      /* private mode */
    }
  }, [page, workspace, role, cloud?.staff.role]);
  const [student, setStudent] = useState(null);
  const [classProfile, setClassProfile] = useState(null);
  const [profileTab, setProfileTab] = useState('Overview');
  const [session, setSession] = useState(null);
  const [additionalSessionsRequest, setAdditionalSessionsRequest] = useState<any>(null);
  const [scheduleRevision, setScheduleRevision] = useState(0);
  const [studentFilter, setStudentFilter] = useState('All');
  const [studentQuery, setStudentQuery] = useState('');
  const [classView, setClassView] = useState('week');
  const [weekOffset, setWeekOffset] = useState(0);
  const [notifsOpen, setNotifsOpen] = useState(false);
  const [notifFilter, setNotifFilter] = useState('all');
  const [notifications, setNotifications] = useState<any[]>([]);
  const [pendingWebsiteRegistrations, setPendingWebsiteRegistrations] = useState<{
    count: number;
    more: boolean;
  } | null>(null);
  const [initialMessageThread, setInitialMessageThread] = useState<any>(null);
  const [families, setFamilies] = useState(initialFamilies);
  const [members, setMembers] = useState(initialMembers);
  const [enrolments, setEnrolments] = useState(initialEnrolments);
  const [classes, setClasses] = useState<any[]>([]);
  const [venues, setVenues] = useState<any[]>([]);
  const [venueLinks, setVenueLinks] = useState<
    Record<string, { masters: number; sessions: number; events: number }>
  >({});
  const [venueError, setVenueError] = useState('');
  const [venueSuccess, setVenueSuccess] = useState('');
  const refreshLiveData = async () => {
    if (!cloud || cloud.staff.role === 'learner') return;
    const allowed = cloud.staff.institutions.filter(
      (inst): inst is InstitutionId => inst === 'raaga' || inst === 'sruti',
    );
    if (!allowed.length) return;
    const [directory, schedules, sharedSchedule] = await Promise.all([
      cloud.api.list('venues', allowed[0]),
      Promise.all(allowed.map((institution) => cloud.api.listSchedule(institution))),
      cloud.api.listSchedule('shared'),
    ]);
    const links: Record<string, { masters: number; sessions: number; events: number }> = {};
    for (const [i, schedule] of schedules.entries())
      for (const record of schedule.records || []) {
        // Count only records belonging to the requested institution.
        if (record.institution !== allowed[i] || !record.venueId) continue;
        if (!links[record.venueId]) links[record.venueId] = { masters: 0, sessions: 0, events: 0 };
        if (record.recordType === 'class') links[record.venueId].masters++;
        else if (record.recordType === 'class-session') links[record.venueId].sessions++;
        else if (record.recordType === 'special-event') links[record.venueId].events++;
      }
    for (const record of sharedSchedule.records || []) {
      if (record.recordType !== 'special-event' || !record.venueId) continue;
      if (!links[record.venueId]) links[record.venueId] = { masters: 0, sessions: 0, events: 0 };
      links[record.venueId].events++;
    }
    setVenues(directory.records || []);
    setVenueLinks(links);
    setVenueError('');
  };
  useEffect(() => {
    if (!cloud || cloud.staff.role === 'learner') {
      setVenues([]);
      setVenueLinks({});
      return;
    }
    let alive = true;
    // Only update state while mounted; future reloads are triggered by the Sync button.
    const allowed = cloud.staff.institutions.filter(
      (inst): inst is InstitutionId => inst === 'raaga' || inst === 'sruti',
    );
    if (!allowed.length) return;
    Promise.all([
      cloud.api.list('venues', allowed[0]),
      Promise.all(allowed.map((inst) => cloud.api.listSchedule(inst))),
      cloud.api.listSchedule('shared'),
    ])
      .then(([directory, schedules, sharedSchedule]) => {
        if (!alive) return;
        setVenues(directory.records || []);
        const links: Record<string, { masters: number; sessions: number; events: number }> = {};
        schedules.forEach((schedule, i) => {
          for (const r of schedule.records || []) {
            if (r.institution !== allowed[i] || !r.venueId) continue;
            if (!links[r.venueId]) links[r.venueId] = { masters: 0, sessions: 0, events: 0 };
            if (r.recordType === 'class') links[r.venueId].masters++;
            else if (r.recordType === 'class-session') links[r.venueId].sessions++;
            else if (r.recordType === 'special-event') links[r.venueId].events++;
          }
        });
        for (const r of sharedSchedule.records || []) {
          if (r.recordType !== 'special-event' || !r.venueId) continue;
          if (!links[r.venueId]) links[r.venueId] = { masters: 0, sessions: 0, events: 0 };
          links[r.venueId].events++;
        }
        setVenueLinks(links);
      })
      .catch((error: Error) => {
        if (alive) setVenueError(error.message);
      });
    return () => {
      alive = false;
    };
  }, [cloud?.api, cloud?.staff.role, cloud?.staff.subject]);
  const syncNow = async () => {
    if (!cloud || syncing) return;
    setSyncing(true);
    setSyncError('');
    setSyncMessage('');
    try {
      await refreshLiveData();
      setScheduleRevision((n) => n + 1); // Force timetable to re-read Sadhana records.
      setSyncMessage(
        `Live data updated at ${new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Europe/London',
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date())}`,
      );
    } catch (e) {
      setSyncError(e instanceof Error ? e.message : 'Could not sync live data.');
    } finally {
      setSyncing(false);
    }
  };
  const [practiceLogs, setPracticeLogs] = useState<any[]>([]);
  const [deletePrompt, setDeletePrompt] = useState(null);
  const [classDialog, setClassDialog] = useState(null);
  const [venueDialog, setVenueDialog] = useState(null);
  const [changeNotice, setChangeNotice] = useState('');
  const [enrolClass, setEnrolClass] = useState('');
  const [registerOpenStudent, setRegisterOpenStudent] = useState('');
  const rawName = cloud?.staff.displayName?.trim() || 'Administrator';
  const displayName = rawName[0].toLocaleUpperCase('en-GB') + rawName.slice(1);
  const person = {
    label: displayName,
    initial: (displayName[0] || 'A').toLocaleUpperCase('en-GB'),
    institutions: cloud?.staff.institutions ?? [],
    admin: cloud?.staff.role === 'admin',
    teacher: !!cloud?.staff.teacherInstitutions?.length || cloud?.staff.role === 'viewer',
  };
  const availableInstitutions: InstitutionId[] = person.institutions;
  const verifiedTeachingInstitutions = (cloud?.staff.teacherInstitutions || []).filter((i) =>
    availableInstitutions.includes(i),
  );
  // A selected view cannot create a permission; it only changes navigation.
  const currentRole =
    cloud?.staff.role === 'learner'
      ? 'student'
      : cloud?.staff.role === 'viewer'
        ? 'teacher'
        : person.admin
          ? role
          : verifiedTeachingInstitutions.length
            ? 'teacher'
            : learnerInstitutions.length
              ? 'student'
              : 'teacher';
  const studentMode = currentRole === 'student';
  useEffect(() => {
    if (studentMode && studentHasActiveEnrollment === false && page !== 'Dashboard') {
      setPage('Dashboard');
      setStudent(null);
      setClassProfile(null);
    }
  }, [page, studentHasActiveEnrollment, studentMode]);
  const teacherMode = currentRole === 'teacher';
  const allowedWorkspaces = studentMode
    ? learnerInstitutions
    : teacherMode
      ? verifiedTeachingInstitutions.length
        ? verifiedTeachingInstitutions
        : availableInstitutions
      : person.admin && person.institutions.length > 1
        ? ['combined', ...person.institutions]
        : person.institutions;
  const currentWorkspace = allowedWorkspaces.includes(workspace)
    ? workspace
    : allowedWorkspaces[0] || 'sruti';
  const academyFamilyChoices = familyChoices.filter((c) => c.institution === currentWorkspace);
  const visibleStudentId = academyFamilyChoices.some((c) => c.id === chosenStudent)
    ? chosenStudent
    : academyFamilyChoices[0]?.id || '';
  const visibleStudentChoice = academyFamilyChoices.find((c) => c.id === visibleStudentId);
  // The API resolves a directly signed-in learner from their Cognito identity.
  // Supplying studentId means "act for this child" and intentionally requires
  // an approved guardian link, so only send it for guardian/admin proxy views.
  const messageActingStudentId =
    studentMode && visibleStudentId && (person.admin || visibleStudentChoice?.kind !== 'student')
      ? visibleStudentId
      : undefined;
  const nav = (
    studentMode
      ? [
          'Dashboard',
          'My classes',
          'My learning',
          'My Syllabus',
          'Messages',
          'My academy',
          'My profile',
        ]
      : teacherMode
        ? [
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
          ]
        : [
            ...adminSidebarPages.filter(
              (item) =>
                !['WhatsApp pairing', 'WhatsApp Group Sources', 'Website analytics'].includes(
                  item,
                ) || cloud?.staff.isSuperAdmin === true,
            ),
            ...(currentWorkspace === 'raaga' ? ['Fees'] : []),
            'My Profile',
          ]
  ).filter(
    (item) =>
      item !== 'Website Registrations' ||
      ((currentWorkspace === 'raaga' || currentWorkspace === 'sruti') &&
        person.admin &&
        !teacherMode),
  );
  const isAdminPage =
    person.admin &&
    !teacherMode &&
    ((adminPeoplePages as readonly string[]).includes(page) ||
      (adminRunClassPages as readonly string[]).includes(page));
  const activePage =
    page === 'My Profile' || nav.includes(page) || isAdminPage ? page : 'Dashboard';
  const activeNavPage = adminNavigationGroup(activePage);
  const adminMode = !studentMode && !teacherMode && !!person.admin;
  const teacherActiveGroup = [
    'My Classes',
    'My Students',
    'Student Work',
    'Syllabus & Resources',
  ].includes(activeNavPage)
    ? 'teaching'
    : ['Teachers', 'Administrators', 'Venues'].includes(activeNavPage)
      ? 'academy'
      : '';
  const adminActiveGroup = (adminPeoplePages as readonly string[]).includes(activePage)
    ? 'people'
    : (adminRunClassPages as readonly string[]).includes(activePage) ||
        activePage === 'Student Work'
      ? 'classes'
      : [
            'Teachers',
            'Administrators',
            'Venues',
            'Syllabus & Resources',
            'Messages',
            'Fees',
          ].includes(activePage)
        ? 'academy'
        : ['WhatsApp pairing', 'WhatsApp Group Sources', 'Website analytics'].includes(activePage)
          ? 'systems'
          : '';
  useEffect(() => {
    if (!adminMode || !adminActiveGroup) return;
    setAdminOpenGroups((groups) => new Set(groups).add(adminActiveGroup));
  }, [adminMode, adminActiveGroup]);
  useEffect(() => {
    if (!teacherMode || !teacherActiveGroup) return;
    setTeacherOpenGroups((groups) => new Set(groups).add(teacherActiveGroup));
  }, [teacherMode, teacherActiveGroup]);
  const adminTabPages = (adminRunClassPages as readonly string[]).includes(activePage)
    ? adminRunClassPages
    : undefined;
  const notificationInstitutions: InstitutionId[] =
    person.admin && currentRole === 'admin'
      ? availableInstitutions
      : teacherMode
        ? verifiedTeachingInstitutions
        : studentMode
          ? [
              ...new Set(
                familyChoices.filter((c) => c.id === visibleStudentId).map((c) => c.institution),
              ),
            ]
          : [];
  const notificationScopeKey = notificationInstitutions.join('|');
  useEffect(() => {
    let active = true;
    const scopes = notificationScopeKey ? (notificationScopeKey.split('|') as InstitutionId[]) : [];
    if (!cloud || !scopes.length) {
      setNotifications([]);
      setPendingWebsiteRegistrations(null);
      return () => {
        active = false;
      };
    }
    const refreshMessageActivity = async () => {
      const results = await Promise.allSettled(
        scopes.map((institution) =>
          cloud.api.listMessageThreads(institution, messageActingStudentId),
        ),
      );
      if (!active) return;
      const activity = results.flatMap((result, index) =>
        result.status === 'fulfilled'
          ? messageThreadNotifications(scopes[index], result.value.records, messageActingStudentId)
          : [],
      );
      const learnerResults = await Promise.allSettled(
        scopes.map((institution) =>
          cloud.api.listLearnerNotifications(institution, messageActingStudentId),
        ),
      );
      if (!active) return;
      const learnerActivity = learnerResults.flatMap((result) =>
        result.status === 'fulfilled'
          ? result.value.records.map((item) => ({
              ...item,
              sortAt: item.age,
              age: new Date(item.age).toLocaleString(undefined, {
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
              }),
              unreadCount: item.read ? 0 : 1,
            }))
          : [],
      );
      setNotifications(
        [...learnerActivity, ...activity].sort((a, b) => {
          const aTime = Date.parse(a.sortAt || '');
          const bTime = Date.parse(b.sortAt || '');
          if (Number.isNaN(aTime)) return Number.isNaN(bTime) ? 0 : 1;
          if (Number.isNaN(bTime)) return -1;
          return bTime - aTime;
        }),
      );
      if (person.admin && currentRole === 'admin' && currentWorkspace === 'raaga') {
        const registrationResults = await Promise.allSettled([
          cloud.api.listWebsiteRegistrations({
            institution: 'raaga',
            status: 'pending',
            limit: '100',
          }),
        ]);
        if (!active) return;
        if (registrationResults.every((result) => result.status === 'fulfilled')) {
          const totals = registrationResults.map((result) =>
            pendingRegistrationCount((result as PromiseFulfilledResult<unknown>).value),
          );
          setPendingWebsiteRegistrations({
            count: totals.reduce((total, item) => total + item.count, 0),
            more: totals.some((item) => item.more),
          });
        } else {
          setPendingWebsiteRegistrations(null);
        }
      } else {
        setPendingWebsiteRegistrations(null);
      }
    };
    void refreshMessageActivity();
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refreshMessageActivity();
    };
    const timer = window.setInterval(refreshWhenVisible, 30000);
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [
    cloud?.api,
    notificationScopeKey,
    studentMode,
    visibleStudentId,
    messageActingStudentId,
    person.admin,
    currentRole,
    currentWorkspace,
  ]);
  const unread = notifications
    .filter((n) => !n.read && notificationInstitutions.includes(n.institution))
    .reduce((total, n) => total + Math.max(1, Number(n.unreadCount) || 0), 0);
  const unreadMessageCount = notifications
    .filter((n) => n.messageThread && !n.read && notificationInstitutions.includes(n.institution))
    .reduce((total, n) => total + Math.max(1, Number(n.unreadCount) || 0), 0);
  const markNotificationsRead = async (items: any[]) => {
    if (!cloud) return { succeeded: 0, failed: items.length };
    const results = await Promise.allSettled(
      items.map((notification) => {
        if (notification.activityId)
          return cloud.api.markLearnerNotificationRead(
            notification.institution,
            notification.id,
            messageActingStudentId,
          );
        const thread = notification.messageThread;
        if (thread)
          return cloud.api.markMessageThreadRead(
            notification.institution,
            thread.threadId,
            thread.peerId,
            thread.classId,
            thread.studentId,
          );
        return Promise.reject(new Error('Unsupported notification type.'));
      }),
    );
    const readIds = new Set(
      items
        .filter((_, index) => results[index].status === 'fulfilled')
        .map((notification) => notification.id),
    );
    setNotifications((previous) =>
      previous.map((item) =>
        readIds.has(item.id) ? { ...item, read: true, unreadCount: 0 } : item,
      ),
    );
    return { succeeded: readIds.size, failed: items.length - readIds.size };
  };
  const selectNotification = async (notification: any) => {
    if (notification.activityId && cloud) {
      try {
        await cloud.api.markLearnerNotificationRead(
          notification.institution,
          notification.id,
          messageActingStudentId,
        );
      } catch {
        return;
      }
      setNotifications((previous) =>
        previous.map((item) =>
          item.id === notification.id ? { ...item, read: true, unreadCount: 0 } : item,
        ),
      );
      if (notification.category === 'Practice' && (teacherMode || person.admin)) {
        setNotifsOpen(false);
        goPage('Student Work');
      }
      return;
    }
    const thread = notification.messageThread;
    if (thread && cloud) {
      try {
        await cloud.api.markMessageThreadRead(
          notification.institution,
          thread.threadId,
          thread.peerId,
          thread.classId,
          thread.studentId,
        );
      } catch {
        return;
      }
    }
    setNotifications((previous) =>
      previous.map((item) =>
        item.id === notification.id ? { ...item, read: true, unreadCount: 0 } : item,
      ),
    );
    if (thread) {
      setInitialMessageThread(thread);
      switchWorkspace(notification.institution);
      goPage('Messages');
      setNotifsOpen(false);
    }
  };
  // Keep View As scoped to the academy; preserve the selected student only
  // when that same student has an authorised membership in the new academy.
  const switchWorkspace = (w) => {
    setStudentHasActiveEnrollment(null);
    if (studentMode && (w === 'raaga' || w === 'sruti')) {
      const choices = familyChoices.filter((c) => c.institution === w);
      const next = choices.find((c) => c.id === chosenStudent) || choices[0];
      const nextId = next?.id || '';
      setChosenStudent(nextId);
      try {
        sessionStorage.setItem('sadhana:selected-student', nextId);
      } catch {
        /* private mode */
      }
    }
    setWorkspace(w);
    if (w !== 'raaga' && page === 'Fees') setPage('Dashboard');

    setStudent(null);
    setClassProfile(null);
    setMobileNav(false);
  };
  const switchRole = (r: 'admin' | 'teacher') => {
    if (r === 'admin' && !person.admin) return;
    if (r === 'teacher' && !verifiedTeachingInstitutions.length) return;
    setRole(r);
    setStudentHasActiveEnrollment(null);
    try {
      sessionStorage.setItem('sadhana:view-as', r);
    } catch {
      /* private mode */
    }
    if (r === 'teacher' && !verifiedTeachingInstitutions.includes(workspace as InstitutionId))
      setWorkspace(verifiedTeachingInstitutions[0]);
    setPage(pageForView(page, r, savedPage(r)));
    setStudent(null);
    setClassProfile(null);
    setMobileNav(false);
  };
  // One explicit View As action selects both the student identity and its academy.
  const switchToStudent = (choice: { institution: InstitutionId; id: string }) => {
    if (!familyChoices.some((c) => c.institution === choice.institution && c.id === choice.id))
      return;
    setChosenStudent(choice.id);
    setStudentHasActiveEnrollment(null);
    setWorkspace(choice.institution);
    setRole('student');
    try {
      sessionStorage.setItem('sadhana:view-as', 'student');
      sessionStorage.setItem('sadhana:selected-student', choice.id);
    } catch {
      /* private mode */
    }
    setPage(pageForView(page, 'student', savedPage('student')));
    setStudent(null);
    setClassProfile(null);
    setMobileNav(false);
  };
  const goPage = (p) => {
    const destination = p === 'Assign Homework' ? 'My Students' : p;
    if (teacherMode && (p === 'My Students' || p === 'Assign Homework'))
      setTeacherInitialArea(p === 'Assign Homework' ? 'homework' : 'students');
    setEnrolClass('');
    setRegisterOpenStudent('');
    setPage(
      destination === 'People & Access'
        ? 'Families & Students'
        : destination === 'Classes & Timetable' && adminMode
          ? 'Calendar'
          : destination === 'Academy Workspace' || (destination === 'My Classes' && !teacherMode)
            ? 'Calendar'
            : destination === 'Syllabus & Starter Pack'
              ? 'Syllabus & Resources'
              : destination,
    );
    setStudent(null);
    setClassProfile(null);
    setMobileNav(false);
    if (p === 'Families & Students' || p === 'My Students') {
      setStudentFilter('All');
      setStudentQuery('');
    }
  };
  const openStudent = (s) => {
    setWorkspace(s.institution);
    setStudent(teacherMode ? s : null);
    setRegisterOpenStudent(teacherMode ? '' : s.id);
    setEnrolClass('');
    setClassProfile(null);
    setProfileTab('Overview');
    setPage(teacherMode ? 'My Students' : 'Families & Students');
  };
  const openClass = (c) => {
    setClassProfile(c);
    setStudent(null);
    setSession(null);
    setProfileTab('Overview');
    setPage(teacherMode ? 'My Classes' : 'Calendar');
  };
  const enrolFromClass = (id) => {
    setRegisterOpenStudent('');
    setEnrolClass(id);
    setClassProfile(null);
    setStudent(null);
    setPage('Families & Students');
  };
  const editClass = (c) => setClassDialog({ record: c });
  const saveClass = (draft, id) => {
    if (id) {
      setClasses((prev) => prev.map((c) => (c.id === id ? { ...c, ...draft } : c)));
      setClassProfile((prev) => (prev?.id === id ? { ...prev, ...draft } : prev));
    } else
      setClasses((prev) => [
        ...prev,
        {
          ...draft,
          id: `${currentWorkspace === 'raaga' ? 'R' : 'S'}-${String(Math.max(100, ...prev.filter((c) => c.institution === currentWorkspace).map((c) => Number(c.id.match(/(\d+)$/)?.[1] || 0))) + 1)}`,
          institution: currentWorkspace,
          studentCount: 0,
          status: 'Scheduled',
        },
      ]);
    setClassDialog(null);
    setChangeNotice(id ? 'Class updated locally.' : 'Class created locally.');
  };
  const saveVenue = async (draft: any, id?: string) => {
    if (!cloud || cloud.staff.role !== 'admin' || teacherMode)
      throw new Error('Administrator access is required to edit venues.');
    const institution: InstitutionId =
      (currentWorkspace === 'raaga' || currentWorkspace === 'sruti') &&
      cloud.staff.institutions.includes(currentWorkspace)
        ? currentWorkspace
        : cloud.staff.institutions[0];
    if (!institution)
      throw new Error('An authorised academy administrator role is required to edit venues.');
    setVenueError('');
    setVenueSuccess('');
    try {
      if (id) {
        const existing = venues.find((v) => v.id === id);
        if (!existing || !Number.isInteger(existing.version))
          throw new Error('Venue version missing. Refresh before editing.');
        const result = await cloud.api.update('venues', id, institution, draft, existing.version);
        setVenues((prev) => prev.map((v) => (v.id === id ? result.record : v)));
      } else {
        const result = await cloud.api.create('venues', institution, draft);
        setVenues((prev) =>
          [...prev, result.record].sort((a, b) => String(a.name).localeCompare(String(b.name))),
        );
        venueDialog?.onCreated?.(result.record);
      }
      setVenueDialog(null);
      setVenueSuccess(
        id
          ? 'Venue details saved. Linked calendar sessions now show the updated details.'
          : 'New venue saved.',
      );
    } catch (error) {
      if (error instanceof Error && /changed|refresh/i.test(error.message)) {
        try {
          const latest = await cloud.api.list('venues', institution);
          setVenues(latest.records || []);
          setVenueError('');
          setVenueDialog(null);
          setVenueSuccess(
            'This venue changed after you opened it. The latest details are loaded; reopen the venue and reapply your edit.',
          );
          return;
        } catch {
          setVenueError('The venue changed, but its latest details could not be refreshed.');
        }
      }
      throw error;
    }
  };
  const setVenueArchived = async (record: any, archived: boolean) => {
    if (!cloud || cloud.staff.role !== 'admin' || teacherMode)
      throw new Error('Administrator access is required to manage venues.');
    const institution: InstitutionId =
      (currentWorkspace === 'raaga' || currentWorkspace === 'sruti') &&
      cloud.staff.institutions.includes(currentWorkspace)
        ? currentWorkspace
        : cloud.staff.institutions[0];
    if (!institution) throw new Error('An authorised academy administrator role is required.');
    const result = await cloud.api.update(
      'venues',
      record.id,
      institution,
      { status: archived ? 'archived' : 'active' },
      record.version,
    );
    setVenues((prev) => prev.map((venue) => (venue.id === record.id ? result.record : venue)));
    setVenueSuccess(archived ? 'Venue archived.' : 'Venue restored.');
  };
  const deleteVenue = async (record: any) => {
    if (!cloud || cloud.staff.role !== 'admin' || teacherMode)
      throw new Error('Administrator access is required to manage venues.');
    const institution: InstitutionId =
      (currentWorkspace === 'raaga' || currentWorkspace === 'sruti') &&
      cloud.staff.institutions.includes(currentWorkspace)
        ? currentWorkspace
        : cloud.staff.institutions[0];
    if (!institution) throw new Error('An authorised academy administrator role is required.');
    await cloud.api.deleteVenue(institution, record.id, record.version);
    setVenues((prev) => prev.filter((venue) => venue.id !== record.id));
    setVenueSuccess('Venue deleted.');
  };
  const chooseAcademyForPage = (institution: InstitutionId) => {
    if (!availableInstitutions.includes(institution)) return;
    setWorkspace(institution);
    setStudent(null);
    setClassProfile(null);
    setMobileNav(false);
    // Keep the selected page: it becomes available in the chosen academy.
  };
  const requestDeleteClass = (record) => setDeletePrompt({ type: 'class', record });
  const performDelete = () => {
    const { record } = deletePrompt;
    {
      const linked = enrolments.some((e) => e.classId === record.id);
      if (linked) {
        setClasses((prev) => prev.map((c) => (c.id === record.id ? { ...c, archived: true } : c)));
        setChangeNotice(
          'Class archived because linked student enrolments exist. Historical records preserved.',
        );
      } else {
        setClasses((prev) => prev.filter((c) => c.id !== record.id));
        setChangeNotice('Unlinked local class deleted.');
      }
      setClassProfile(null);
      setSession(null);
    }
    setDeletePrompt(null);
  };
  const phoneGateStatus = !cloud
    ? 'clear'
    : phoneGate.subject === cloud.staff.subject
      ? phoneGate.status
      : 'checking';
  if (cloud && phoneGateStatus !== 'clear') {
    return (
      <main className="phone-verification-gate" aria-live="polite">
        <section className="phone-verification-gate-content">
          <div className="phone-verification-gate-brand">
            <AcademyBrandIcon />
            <span>Sadhana</span>
          </div>
          {phoneGateStatus === 'checking' ? (
            <div role="status">
              <h1>Checking your account</h1>
              <p>One moment while we check your phone verification.</p>
            </div>
          ) : phoneGateStatus === 'error' ? (
            <div>
              <h1>We couldn’t check your phone details</h1>
              <p>Please retry before continuing to Sadhana.</p>
              <div className="phone-verification-gate-actions">
                <button
                  type="button"
                  onClick={() => {
                    setPhoneGate({ subject: cloud.staff.subject, status: 'checking' });
                    setPhoneGateRetry((n) => n + 1);
                  }}
                >
                  Try again
                </button>
                <button type="button" className="secondary" onClick={() => void cloud.signOut()}>
                  Sign out
                </button>
              </div>
            </div>
          ) : (
            <>
              <header>
                <h1>Verify your phone number to continue</h1>
                <p>
                  Enter a mobile number and confirm the SMS code. This is required for existing
                  parent accounts too. You can use Sadhana after verification is complete.
                </p>
              </header>
              <Suspense fallback={<p role="status">Loading phone verification…</p>}>
                <SadhanaMyProfile
                  key={phoneGateRetry}
                  cloud={cloud}
                  phoneVerificationOnly
                  onPhoneSyncResolved={() => {
                    setPhoneSyncPrompt(false);
                    setPhoneGate({ subject: cloud.staff.subject, status: 'clear' });
                  }}
                />
              </Suspense>
              <div className="phone-verification-gate-actions">
                <button type="button" className="secondary" onClick={() => void cloud.signOut()}>
                  Sign out
                </button>
              </div>
            </>
          )}
        </section>
      </main>
    );
  }
  // Derive the visible selection from the currently verified academy choices.
  // This prevents one frame of another academy's student being passed to StudentHome.
  const workspaceName =
    currentWorkspace === 'combined' ? 'All Institutions' : institutions[currentWorkspace].name;
  const renderNavLink = (p: string, label = p) => {
    const Icon = ICONS[p] || Sparkles;
    const pendingCount = pendingWebsiteRegistrations?.count ?? 0;
    const active = adminMode ? activePage === p : activeNavPage === p;
    return (
      <button
        key={p}
        type="button"
        onClick={() => goPage(p)}
        disabled={studentMode && studentHasActiveEnrollment === false}
        className={`nav-link ${active ? 'nav-active' : ''}`}
        aria-label={
          p === 'Messages' && unreadMessageCount > 0
            ? `Messages, ${unreadMessageCount} unread`
            : p === 'Website Registrations' && pendingCount > 0
              ? `${label}, ${pendingCount}${pendingWebsiteRegistrations!.more ? ' or more' : ''} pending`
              : undefined
        }
      >
        <Icon size={18} />
        <span>{label}</span>
        {p === 'Website Registrations' && pendingCount > 0 && (
          <span className="nav-unread-badge" aria-hidden="true">
            {pendingCount > 99
              ? '99+'
              : pendingWebsiteRegistrations!.more
                ? `${pendingCount}+`
                : pendingCount}
          </span>
        )}
        {p === 'Messages' && unreadMessageCount > 0 && (
          <span className="nav-unread-badge" aria-hidden="true">
            {unreadMessageCount > 99 ? '99+' : unreadMessageCount}
          </span>
        )}
        {p === 'Dashboard' && <span className="nav-tiny-dot" />}
      </button>
    );
  };
  const toggleAdminGroup = (group: string) =>
    setAdminOpenGroups((current) => {
      const next = new Set(current);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  const toggleTeacherGroup = (group: string) =>
    setTeacherOpenGroups((current) => {
      const next = new Set(current);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? 'sidebar-show' : ''}`}>
        <div className="brand">
          <div className="brand-symbol">
            <AcademyBrandIcon />
          </div>
          <div>
            <strong>Sadhana</strong>
            <small>ACADEMY &amp; LEARNING PORTAL</small>
          </div>
        </div>
        <div className="sidebar-section-label">WORKSPACE</div>
        <div className="sidebar-workspace sadhana-workspace-dropdown">
          <button
            type="button"
            className="sadhana-workspace-button"
            aria-label="Choose workspace"
            aria-expanded={workspaceExpanded}
            onClick={() => setWorkspaceExpanded((v) => !v)}
          >
            <span className="sidebar-work-icon">
              {currentWorkspace === 'sruti' ? (
                <AcademyBrandIcon academy="sruti" />
              ) : currentWorkspace === 'raaga' ? (
                <AcademyBrandIcon academy="raaga" />
              ) : (
                <AcademyBrandIcon />
              )}
            </span>
            <span className="sadhana-workspace-text">
              <strong>{workspaceName}</strong>
              <small>
                {studentMode ? 'Learning portal' : teacherMode ? 'My Teaching' : 'Administration'}
              </small>
            </span>
            <ChevronDown
              size={17}
              className={
                workspaceExpanded ? 'sadhana-workspace-chevron open' : 'sadhana-workspace-chevron'
              }
            />
          </button>

          {workspaceExpanded && (
            <div
              className="sadhana-workspace-options"
              role="group"
              aria-label="Select an institution"
            >
              {studentMode && familyAccessError && (
                <div role="alert" style={{ padding: 10, fontSize: 12 }}>
                  {familyAccessError}
                  <button type="button" onClick={() => setFamilyAccessRetry((n) => n + 1)}>
                    Retry verification
                  </button>
                </div>
              )}
              {allowedWorkspaces.map((w) => (
                <button
                  type="button"
                  key={w}
                  className={
                    w === currentWorkspace
                      ? 'sadhana-workspace-option active'
                      : 'sadhana-workspace-option'
                  }
                  onClick={() => {
                    switchWorkspace(w);
                    setWorkspaceExpanded(false);
                  }}
                >
                  {w === 'combined' ? (
                    <AcademyBrandIcon size={19} />
                  ) : w === 'sruti' ? (
                    <AcademyBrandIcon academy="sruti" size={19} />
                  ) : (
                    <AcademyBrandIcon academy="raaga" size={19} />
                  )}
                  <span>{w === 'combined' ? 'All Institutions' : institutions[w].name}</span>
                  {w === currentWorkspace && <Check size={15} />}
                </button>
              ))}
            </div>
          )}
        </div>
        {(studentMode ||
          (person.admin &&
            (verifiedTeachingInstitutions.length > 0 || familyChoices.length > 0))) && (
          <fieldset
            className="sadhana-view-as"
            aria-label="View as"
            style={{
              margin: '12px 16px 16px',
              padding: '11px 13px',
              border: '1px solid #536781',
              borderRadius: 11,
              display: 'grid',
              gap: 9,
              color: '#eef3fb',
              fontSize: 13,
            }}
          >
            <legend
              style={{
                padding: '0 5px',
                fontSize: 10,
                letterSpacing: '.13em',
                fontWeight: 700,
                color: '#c5d1e2',
              }}
            >
              VIEW AS
            </legend>
            {person.admin && (
              <label style={{ display: 'flex', gap: 9, alignItems: 'center', cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="sadhana-view-as"
                  checked={currentRole === 'admin'}
                  onChange={() => switchRole('admin')}
                />{' '}
                Administrator
              </label>
            )}
            {person.admin && verifiedTeachingInstitutions.length > 0 && (
              <label style={{ display: 'flex', gap: 9, alignItems: 'center', cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="sadhana-view-as"
                  checked={currentRole === 'teacher'}
                  onChange={() => switchRole('teacher')}
                />{' '}
                Teacher
              </label>
            )}
            {(currentWorkspace === 'combined' ? familyChoices : academyFamilyChoices).map(
              (child) => (
                <label
                  key={`${child.institution}:${child.id}`}
                  style={{ display: 'flex', gap: 9, alignItems: 'center', cursor: 'pointer' }}
                >
                  <input
                    type="radio"
                    name="sadhana-view-as"
                    checked={
                      studentMode &&
                      currentWorkspace === child.institution &&
                      visibleStudentId === child.id
                    }
                    onChange={() => switchToStudent(child)}
                  />
                  <span>{child.name}</span>
                </label>
              ),
            )}
            {studentMode && !academyFamilyChoices.length && (
              <span>
                {familyAccessError
                  ? 'Family access could not be verified.'
                  : 'No approved students available.'}
              </span>
            )}
          </fieldset>
        )}
        <div
          className="sidebar-nav-scroll"
          tabIndex={0}
          aria-label="Sidebar menu, scroll for more options"
        >
          {adminMode ? (
            <>
              <div className="sidebar-section-label">OVERVIEW</div>
              <nav aria-label="Overview navigation">{renderNavLink('Dashboard')}</nav>
              <section className="admin-task-section" data-open={adminOpenGroups.has('people')}>
                <button
                  type="button"
                  className={`admin-task-heading ${adminActiveGroup === 'people' ? 'active' : ''}`}
                  aria-expanded={adminOpenGroups.has('people')}
                  onClick={() => toggleAdminGroup('people')}
                >
                  <span>People &amp; access</span>
                  <ChevronDown size={15} aria-hidden="true" />
                </button>
                {adminOpenGroups.has('people') && (
                  <nav aria-label="People & access navigation" className="admin-task-links">
                    {[
                      ['Families & Students', 'Families'],
                      ['Website Registrations', 'Registrations'],
                      ['Account Access', 'Access'],
                    ].map(([page, label]) => renderNavLink(page, label))}
                  </nav>
                )}
              </section>
              <section className="admin-task-section" data-open={adminOpenGroups.has('classes')}>
                <button
                  type="button"
                  className={`admin-task-heading ${adminActiveGroup === 'classes' ? 'active' : ''}`}
                  aria-expanded={adminOpenGroups.has('classes')}
                  onClick={() => toggleAdminGroup('classes')}
                >
                  <span>Run classes</span>
                  <ChevronDown size={15} aria-hidden="true" />
                </button>
                {adminOpenGroups.has('classes') && (
                  <nav aria-label="Run classes navigation" className="admin-task-links">
                    {[
                      'Calendar',
                      'Master classes',
                      'Class reminders',
                      'Communications',
                      'Student Work',
                    ].map((p) => renderNavLink(p))}
                  </nav>
                )}
              </section>
              <section className="admin-task-section" data-open={adminOpenGroups.has('academy')}>
                <button
                  type="button"
                  className={`admin-task-heading ${adminActiveGroup === 'academy' ? 'active' : ''}`}
                  aria-expanded={adminOpenGroups.has('academy')}
                  onClick={() => toggleAdminGroup('academy')}
                >
                  <span>Academy setup</span>
                  <ChevronDown size={15} aria-hidden="true" />
                </button>
                {adminOpenGroups.has('academy') && (
                  <nav aria-label="Academy setup navigation" className="admin-task-links">
                    {[
                      'Teachers',
                      'Administrators',
                      'Venues',
                      'Syllabus & Resources',
                      'Messages',
                      ...(currentWorkspace === 'raaga' ? ['Fees'] : []),
                    ].map((p) => renderNavLink(p))}
                  </nav>
                )}
              </section>
              {cloud?.staff.isSuperAdmin && (
                <section className="admin-task-section" data-open={adminOpenGroups.has('systems')}>
                  <button
                    type="button"
                    className={`admin-task-heading ${adminActiveGroup === 'systems' ? 'active' : ''}`}
                    aria-expanded={adminOpenGroups.has('systems')}
                    onClick={() => toggleAdminGroup('systems')}
                  >
                    <span>Systems</span>
                    <ChevronDown size={15} aria-hidden="true" />
                  </button>
                  {adminOpenGroups.has('systems') && (
                    <nav aria-label="Systems navigation" className="admin-task-links">
                      {renderNavLink('WhatsApp pairing')}
                      {renderNavLink('WhatsApp Group Sources', 'Group Resources')}
                      {renderNavLink('Website analytics')}
                    </nav>
                  )}
                </section>
              )}
              <div className="admin-profile-link">{renderNavLink('My Profile')}</div>
            </>
          ) : studentMode ? (
            <>
              <section className="student-nav-section">
                <div className="sidebar-section-label">HOME</div>
                <nav aria-label="Home navigation">{renderNavLink('Dashboard')}</nav>
              </section>
              <section className="student-nav-section">
                <button
                  type="button"
                  className="teacher-nav-heading"
                  aria-expanded={studentLearningOpen}
                  onClick={() => setStudentLearningOpen((open) => !open)}
                >
                  <span>Learning</span>
                  <ChevronDown size={15} aria-hidden="true" />
                </button>
                {studentLearningOpen && (
                  <nav aria-label="Learning navigation" className="teacher-nav-links">
                    {['My classes', 'My learning', 'My Syllabus'].map((p) => renderNavLink(p))}
                  </nav>
                )}
              </section>
              <section className="teacher-nav-section">
                <button
                  type="button"
                  className="teacher-nav-heading"
                  aria-expanded={studentConnectOpen}
                  onClick={() => setStudentConnectOpen((open) => !open)}
                >
                  <span>Connect</span>
                  <ChevronDown size={15} aria-hidden="true" />
                </button>
                {studentConnectOpen && (
                  <nav aria-label="Connect navigation" className="teacher-nav-links">
                    {['Messages', 'My academy'].map((p) => renderNavLink(p))}
                  </nav>
                )}
              </section>
              <section className="student-nav-section student-account-section">
                <div className="sidebar-section-label">ACCOUNT</div>
                <nav aria-label="Account navigation">{renderNavLink('My profile')}</nav>
              </section>
            </>
          ) : teacherMode ? (
            <>
              <section className="student-nav-section">
                <div className="sidebar-section-label">OVERVIEW</div>
                <nav aria-label="Overview navigation">{renderNavLink('Dashboard')}</nav>
              </section>
              <section className="teacher-nav-section">
                <button
                  type="button"
                  className="teacher-nav-heading"
                  aria-expanded={teacherOpenGroups.has('teaching')}
                  onClick={() => toggleTeacherGroup('teaching')}
                >
                  <span>My Teaching</span>
                  <ChevronDown size={15} aria-hidden="true" />
                </button>
                {teacherOpenGroups.has('teaching') && (
                  <nav aria-label="My Teaching navigation" className="teacher-nav-links">
                    {['My Classes', 'My Students', 'Student Work', 'Syllabus & Resources'].map(
                      (p) => renderNavLink(p),
                    )}
                  </nav>
                )}
              </section>
              <section className="teacher-nav-section">
                <button
                  type="button"
                  className="teacher-nav-heading"
                  aria-expanded={teacherOpenGroups.has('academy')}
                  onClick={() => toggleTeacherGroup('academy')}
                >
                  <span>My Academy</span>
                  <ChevronDown size={15} aria-hidden="true" />
                </button>
                {teacherOpenGroups.has('academy') && (
                  <nav aria-label="My Academy navigation" className="teacher-nav-links">
                    {['Teachers', 'Administrators', 'Venues'].map((p) => renderNavLink(p))}
                  </nav>
                )}
              </section>
              <section className="teacher-nav-section">
                <button
                  type="button"
                  className="teacher-nav-heading"
                  aria-expanded={teacherOpenGroups.has('connect')}
                  onClick={() => toggleTeacherGroup('connect')}
                >
                  <span>Connect</span>
                  <ChevronDown size={15} aria-hidden="true" />
                </button>
                {teacherOpenGroups.has('connect') && (
                  <nav aria-label="Connect navigation" className="teacher-nav-links">
                    {renderNavLink('Messages')}
                  </nav>
                )}
              </section>
              <div className="teacher-profile-link">{renderNavLink('My Profile')}</div>
            </>
          ) : (
            <>
              <div className="sidebar-section-label">MENU</div>
              <nav aria-label="Primary navigation">{nav.map((p) => renderNavLink(p))}</nav>
            </>
          )}
          <div className="sidebar-bottom">
            <div className="sidebar-help">
              <Sparkles size={20} />
              <strong>Thoughtfully built, step by step.</strong>
              <span>Academy and Learning Portal</span>
            </div>
            <span className="sidebar-foot">Raagasudha × Śruti Vedam</span>
          </div>
        </div>
      </aside>
      {mobileNav && (
        <button
          className="mobile-backdrop"
          aria-label="Close navigation"
          onClick={() => setMobileNav(false)}
        />
      )}
      <div className="app-main">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="mobile-menu"
              onClick={() => setMobileNav((v) => !v)}
              aria-label="Toggle menu"
            >
              <Menu size={21} />
            </button>
          </div>
          <div className="topbar-actions">
            <div className="topbar-account">
              <button
                type="button"
                className="user-avatar sadhana-profile-avatar"
                onClick={() => goPage(studentMode ? 'My profile' : 'My Profile')}
                title="My Profile"
                aria-label="Open My Profile"
              >
                <StaffPortrait
                  name={person.label}
                  initial={person.initial}
                  photoUrl={ownPhotoUrl}
                />
              </button>

              <div className="topbar-account-details">
                <button
                  type="button"
                  className="topbar-account-name"
                  onClick={() => goPage(studentMode ? 'My profile' : 'My Profile')}
                  title="Open My Profile"
                >
                  {person.label}
                </button>

                <div className="topbar-account-tools">
                  {cloud && (
                    <button
                      type="button"
                      className="notification-trigger topbar-tool"
                      title="Notifications"
                      aria-label="Open notifications"
                      onClick={() => setNotifsOpen(true)}
                    >
                      <Bell size={17} />
                      {unread > 0 && <span>{unread}</span>}
                    </button>
                  )}

                  {cloud && (
                    <button
                      type="button"
                      className="cloud-topbar-btn sync-button topbar-tool"
                      onClick={() => void syncNow()}
                      disabled={syncing}
                      title={syncing ? 'Syncing…' : 'Sync live data'}
                      aria-label={syncing ? 'Syncing live data' : 'Sync live data'}
                    >
                      <RefreshCw size={17} className={syncing ? 'sync-spinning' : ''} />
                    </button>
                  )}

                  {cloud && (
                    <button
                      type="button"
                      className="cloud-logout topbar-tool"
                      onClick={() => void cloud.signOut()}
                      title="Sign out of Sadhana"
                      aria-label="Sign out of Sadhana"
                    >
                      <LogOut size={17} />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </header>
        {(syncMessage || syncError) && (
          <div className={`sync-notice ${syncError ? 'sync-notice-error' : ''}`} role="status">
            {syncError || syncMessage}
            <button
              type="button"
              onClick={() => {
                setSyncMessage('');
                setSyncError('');
              }}
              aria-label="Dismiss sync message"
            >
              <X size={14} />
            </button>
          </div>
        )}
        {cloud && phoneSyncPrompt && (
          <div className="sync-notice phone-sync-prompt" role="status">
            <span>
              Please verify your phone number to keep your Sadhana contact details up to date.
            </span>
            <button type="button" onClick={() => goPage(studentMode ? 'My profile' : 'My Profile')}>
              Verify phone
            </button>
          </div>
        )}
        <main className="content">
          {!studentMode && !teacherMode && person.admin && adminTabPages && (
            <nav className="admin-page-tabs" role="tablist" aria-label={activeNavPage}>
              {adminTabPages.map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={activePage === tab}
                  aria-controls="admin-page-tab-panel"
                  onClick={() => goPage(tab)}
                >
                  {tab === 'Calendar' && <CalendarDays size={16} aria-hidden="true" />}
                  {tab === 'Master classes' && <GraduationCap size={16} aria-hidden="true" />}
                  {tab === 'Class reminders' && <Bell size={16} aria-hidden="true" />}
                  {tab === 'Communications' && <MessageCircle size={16} aria-hidden="true" />}
                  {tab}
                </button>
              ))}
            </nav>
          )}
          <div
            {...(adminTabPages ? { role: 'tabpanel' as const, id: 'admin-page-tab-panel' } : {})}
          >
            <Suspense fallback={<p role="status">Loading section…</p>}>
              {studentMode && cloud && activePage === 'My profile' ? (
                <SadhanaMyProfile
                  cloud={cloud}
                  onPhotoChange={setOwnPhotoUrl}
                  onPhoneSyncResolved={() => setPhoneSyncPrompt(false)}
                  familyStudents={familyChoices.filter((c) => c.kind === 'guardian')}
                />
              ) : studentMode && cloud ? (
                <StudentHome
                  key={currentWorkspace}
                  cloud={cloud}
                  initialInstitution={currentWorkspace as InstitutionId}
                  embedded
                  page={learnerPageMap[activePage] || 'overview'}
                  selectedStudentId={visibleStudentId}
                  onStudentChange={(id) => {
                    if (
                      familyChoices.some((c) => c.institution === currentWorkspace && c.id === id)
                    )
                      switchToStudent({
                        institution: currentWorkspace as InstitutionId,
                        id,
                      });
                  }}
                  onEnrollmentStateChange={setStudentHasActiveEnrollment}
                  onNavigate={(destination) => {
                    const section: Record<import('./StudentHome').LearnerPage, string> = {
                      overview: 'Dashboard',
                      classes: 'My classes',
                      calendar: 'My classes',
                      attendance: 'My classes',
                      venues: 'My classes',
                      homework: 'My learning',
                      practice: 'My learning',
                      classNotes: 'My learning',
                      resources: 'My Syllabus',
                      teachers: 'My academy',
                      profile: 'My profile',
                      privacy: 'My profile',
                      messages: 'Messages',
                    };

                    goPage(section[destination]);
                  }}
                />
              ) : (
                <>
                  {venueSuccess && (
                    <div className="reg-success" role="status">
                      <CheckCircle2 size={17} />
                      <span>{venueSuccess}</span>
                      <button aria-label="Dismiss" onClick={() => setVenueSuccess('')}>
                        <X size={15} />
                      </button>
                    </div>
                  )}
                  {changeNotice && (
                    <div className="reg-success" role="status">
                      <CheckCircle2 size={17} />
                      <span>{changeNotice} These changes are local only and reset on refresh.</span>
                      <button aria-label="Dismiss" onClick={() => setChangeNotice('')}>
                        <X size={15} />
                      </button>
                    </div>
                  )}
                  {student ? (
                    <ProfileScreen
                      student={student}
                      activeTab={profileTab}
                      setTab={setProfileTab}
                      onBack={() => setStudent(null)}
                      enrolments={enrolments}
                      members={members}
                      isTeacher={teacherMode}
                      cloud={cloud}
                    />
                  ) : classProfile ? (
                    <ProfileScreen
                      classItem={classProfile}
                      activeTab={profileTab}
                      setTab={setProfileTab}
                      onBack={() => setClassProfile(null)}
                      enrolments={enrolments}
                      members={members}
                      isTeacher={teacherMode}
                      onEnrolFromClass={enrolFromClass}
                      onEditClass={editClass}
                      onDeleteClass={requestDeleteClass}
                      cloud={cloud}
                    />
                  ) : needsAcademySelection(currentWorkspace, activePage) ? (
                    <AcademySelection
                      page={activePage}
                      allowed={teacherMode ? verifiedTeachingInstitutions : availableInstitutions}
                      onSelect={chooseAcademyForPage}
                    />
                  ) : activePage === 'My Profile' && cloud ? (
                    <SadhanaMyProfile
                      cloud={cloud}
                      onPhotoChange={setOwnPhotoUrl}
                      onPhoneSyncResolved={() => setPhoneSyncPrompt(false)}
                    />
                  ) : activePage === 'Fees' && person.admin && !teacherMode ? (
                    <FeesComingSoon />
                  ) : activePage === 'Website analytics' &&
                    cloud?.staff.isSuperAdmin &&
                    !teacherMode ? (
                    <WebsiteAnalytics cloud={cloud} />
                  ) : activePage === 'WhatsApp pairing' &&
                    cloud &&
                    cloud.staff.isSuperAdmin &&
                    !teacherMode ? (
                    <SwaramitraPairing cloud={cloud} />
                  ) : activePage === 'WhatsApp Group Sources' &&
                    cloud &&
                    cloud.staff.isSuperAdmin &&
                    !teacherMode ? (
                    <SwaraMitraGroupSources cloud={cloud} />
                  ) : activePage === 'Website Registrations' &&
                    person.admin &&
                    currentWorkspace === 'combined' ? (
                    <AcademySelection
                      page="Website Registrations"
                      allowed={availableInstitutions}
                      onSelect={chooseAcademyForPage}
                    />
                  ) : activePage === 'Website Registrations' &&
                    cloud &&
                    person.admin &&
                    !teacherMode &&
                    currentWorkspace === 'sruti' ? (
                    <SrutiWebsiteRegistrations cloud={cloud} />
                  ) : activePage === 'Website Registrations' &&
                    cloud &&
                    currentWorkspace === 'raaga' &&
                    person.admin &&
                    !teacherMode ? (
                    <WebsiteRegistrations cloud={cloud} />
                  ) : activePage === 'Dashboard' && cloud ? (
                    <LiveDashboard
                      cloud={cloud}
                      workspace={currentWorkspace}
                      teacherMode={teacherMode}
                      onChangePage={goPage}
                    />
                  ) : activePage === 'Dashboard' ? (
                    <Dashboard
                      workspace={currentWorkspace}
                      isTeacher={teacherMode}
                      onOpenStudent={openStudent}
                      onChangePage={goPage}
                      onSelectInstitution={switchWorkspace}
                      allClasses={classes}
                      members={members}
                      enrolments={enrolments}
                      practiceLogs={practiceLogs}
                    />
                  ) : activePage === 'Messages' && cloud ? (
                    <MessagesPage
                      cloud={cloud}
                      workspace={currentWorkspace as InstitutionId}
                      initialThread={initialMessageThread}
                      onInitialThreadOpened={() => setInitialMessageThread(null)}
                    />
                  ) : activePage === 'My Students' && teacherMode && cloud ? (
                    <TeacherWorkspace
                      cloud={cloud}
                      workspace={currentWorkspace as InstitutionId}
                      initialArea={teacherInitialArea}
                    />
                  ) : activePage === 'Families & Students' || activePage === 'My Students' ? (
                    teacherMode ? (
                      <AcademyOperations
                        cloud={cloud}
                        workspace={currentWorkspace as InstitutionId}
                        teacherMode={true}
                        initialArea="enrolment"
                      />
                    ) : (
                      <PersistentRegistration
                        cloud={cloud!}
                        workspace={currentWorkspace as InstitutionId}
                        initialClass={enrolClass}
                        initialStudent={registerOpenStudent}
                        initialArea="students"
                        initialFilter="All"
                        initialView="list"
                      />
                    )
                  ) : activePage === 'Classes & Timetable' ||
                    activePage === 'My Classes' ||
                    activePage === 'Calendar' ||
                    activePage === 'Master classes' ? (
                    <Timetable
                      workspace={currentWorkspace}
                      isTeacher={teacherMode}
                      initialSection={activePage === 'Master classes' ? 'classes' : 'calendar'}
                      showSectionTabs={teacherMode}
                      classView={classView}
                      setClassView={setClassView}
                      weekOffset={weekOffset}
                      setWeekOffset={setWeekOffset}
                      onSession={setSession}
                      additionalSessionsRequest={additionalSessionsRequest}
                      onAdditionalSessionsRequestHandled={() => setAdditionalSessionsRequest(null)}
                      onClass={openClass}
                      allClasses={classes}
                      onCreateClass={() => setClassDialog({ record: null })}
                      onEditClass={editClass}
                      onDeleteClass={requestDeleteClass}
                      cloud={cloud}
                      revision={scheduleRevision}
                      venues={venues}
                      onAddVenue={
                        person.admin && !teacherMode
                          ? (onCreated: (venue: any) => void) =>
                              setVenueDialog({ record: null, onCreated })
                          : undefined
                      }
                    />
                  ) : activePage === 'Syllabus & Resources' && cloud ? (
                    <SyllabusLibrary
                      cloud={cloud}
                      institution={currentWorkspace as InstitutionId}
                      canEditSyllabus={person.admin && !teacherMode}
                      canManageResources={(person.admin && !teacherMode) || teacherMode}
                      showHeading
                    />
                  ) : activePage === 'Student Work' && cloud && (person.admin || teacherMode) ? (
                    <AdminStudentWork
                      cloud={cloud}
                      institution={currentWorkspace as InstitutionId}
                      teacherMode={teacherMode}
                    />
                  ) : activePage === 'Communications' ? (
                    <CommsPage
                      workspace={currentWorkspace}
                      cloud={cloud}
                      teacherMode={teacherMode}
                    />
                  ) : activePage === 'Venues' ? (
                    <VenueManager
                      venues={venues}
                      canEdit={!!cloud && person.admin && !teacherMode}
                      linkedCounts={venueLinks}
                      error={venueError}
                      onAdd={() => setVenueDialog({ record: null })}
                      onEdit={(v) => setVenueDialog({ record: v })}
                      onArchive={(v) => setVenueArchived(v, true)}
                      onRestore={(v) => setVenueArchived(v, false)}
                      onDelete={deleteVenue}
                    />
                  ) : activePage === 'Teachers' ? (
                    <TeacherManagement
                      cloud={cloud}
                      workspace={currentWorkspace}
                      readOnly={teacherMode}
                    />
                  ) : activePage === 'Administrators' && teacherMode && cloud ? (
                    <TeacherAdministrators
                      cloud={cloud}
                      institution={currentWorkspace as InstitutionId}
                    />
                  ) : activePage === 'Administrators' ? (
                    <AdminManagement cloud={cloud} workspace={currentWorkspace} />
                  ) : activePage === 'Account Access' && cloud ? (
                    currentWorkspace === 'combined' ? (
                      <AcademySelection
                        page="Account Access"
                        allowed={availableInstitutions}
                        onSelect={switchWorkspace}
                      />
                    ) : (
                      <AccountAccess
                        cloud={cloud}
                        institution={currentWorkspace as InstitutionId}
                      />
                    )
                  ) : activePage === 'Class reminders' ? (
                    <ClassRemindersPage
                      workspace={currentWorkspace}
                      cloud={cloud}
                      availableInstitutions={availableInstitutions}
                    />
                  ) : null}
                </>
              )}
            </Suspense>
          </div>
        </main>
        <SadhanaAnalytics
          key={`${cloud?.staff.subject || 'anonymous'}:${currentWorkspace}:${currentRole}:${visibleStudentChoice?.kind || ''}`}
          workspace={currentWorkspace}
          accessRole={
            !cloud
              ? undefined
              : studentMode
                ? cloud.staff.role === 'learner' &&
                  analyticsGuardian?.subject === cloud.staff.subject &&
                  analyticsGuardian.verified &&
                  visibleStudentChoice?.kind === 'guardian'
                  ? 'parent'
                  : undefined
                : cloud.staff.role === 'admin'
                  ? teacherMode
                    ? 'teacher'
                    : 'admin'
                  : cloud.staff.role === 'viewer'
                    ? verifiedTeachingInstitutions.length
                      ? 'teacher'
                      : 'viewer'
                    : verifiedTeachingInstitutions.length
                      ? 'teacher'
                      : undefined
          }
          page={activePage}
        />
        <footer className="main-footer">
          <span>Sadhana · Academy & Learning Portal</span>
          <span>
            {cloud
              ? 'Live timetable and venues · other records awaiting import'
              : 'No backend session'}
          </span>
        </footer>
      </div>
      {deletePrompt && (
        <div
          className="reg-shade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDeletePrompt(null);
          }}
        >
          <section
            className="reg-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Confirm delete or archive"
          >
            <div className="reg-modal-head">
              <div>
                <h2>Delete or archive class</h2>
                <p>{deletePrompt.record.name}</p>
              </div>
              <button className="reg-icon-btn" onClick={() => setDeletePrompt(null)}>
                <X size={18} />
              </button>
            </div>
            <div className="reg-form">
              <div className="reg-warning">
                <CircleAlert size={17} />
                <span>
                  {enrolments.some((e) => e.classId === deletePrompt.record.id)
                    ? 'This class has student enrolments and will be archived to preserve history. It will no longer appear in active timetables.'
                    : 'This locally created class has no enrolments and can be removed.'}
                </span>
              </div>
              <div className="reg-modal-actions">
                <button className="reg-secondary" onClick={() => setDeletePrompt(null)}>
                  Cancel
                </button>
                <button className="reg-danger" onClick={performDelete}>
                  <Trash2 size={16} />
                  {enrolments.some((e) => e.classId === deletePrompt.record.id)
                    ? 'Archive class'
                    : 'Delete class'}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
      {classDialog && (
        <ClassFormDialog
          workspace={currentWorkspace}
          record={classDialog.record}
          classes={classes}
          venues={venues}
          onSave={saveClass}
          onClose={() => setClassDialog(null)}
        />
      )}
      {venueDialog && (
        <VenueFormDialog
          record={venueDialog.record}
          venues={venues}
          onSave={saveVenue}
          onClose={() => setVenueDialog(null)}
        />
      )}
      {session && (
        <SessionDrawer
          session={session}
          isTeacher={teacherMode}
          canEdit={
            !!cloud && (person.admin || (teacherMode && session.recordType === 'class-session'))
          }
          canDelete={
            !!cloud && (person.admin || (teacherMode && session.recordType === 'class-session'))
          }
          cloud={cloud}
          onSaved={() => {
            setSession(null);
            setScheduleRevision((n) => n + 1);
          }}
          onClose={() => setSession(null)}
          onClass={openClass}
          onAddSessions={(selectedSession: any) => {
            setSession(null);
            setAdditionalSessionsRequest({
              eventKind: 'additional',
              classId: selectedSession.classId,
              institution: selectedSession.institution,
            });
          }}
        />
      )}
      {notifsOpen && (
        <NotificationDrawer
          notifications={notifications}
          onSelect={selectNotification}
          allowed={notificationInstitutions}
          filter={notifFilter}
          setFilter={setNotifFilter}
          onMarkAllRead={markNotificationsRead}
          onClose={() => setNotifsOpen(false)}
        />
      )}
      {activePage !== 'Messages' &&
        cloud &&
        (teacherMode || studentMode || (person.admin && currentRole === 'admin')) && (
          <MessagesWidget
            cloud={cloud}
            institutions={
              teacherMode
                ? verifiedTeachingInstitutions
                : studentMode
                  ? learnerInstitutions
                  : availableInstitutions
            }
            studentId={messageActingStudentId}
            studentChoices={familyChoices
              .filter((choice) => choice.kind !== 'student')
              .map(({ institution, id, name }) => ({ institution, id, name }))}
            defaultInstitution={
              currentWorkspace === 'raaga' || currentWorkspace === 'sruti'
                ? currentWorkspace
                : undefined
            }
            canChooseInstitution={!teacherMode}
          />
        )}
    </div>
  );
}
