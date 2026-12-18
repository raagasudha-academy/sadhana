import { useEffect, useState } from 'react';
import {
  BookOpen,
  CalendarDays,
  ChevronRight,
  Home,
  MapPin,
  Users,
  UserRound,
  Layers,
} from 'lucide-react';
import type { SadhanaApiClient, StaffResponse, ScheduleRecord } from '../api/sadhanaClient';
import type { InstitutionId } from '../types';
import { academyName, formatSessionDate, sessionTimeZoneLabel, ukDate } from './model';
import { enrolledStudentIds, type OpsRow } from '../operationsSelectors';
import { MobileAccount } from './MobileAuthUI';
import { MobileAcademyPicker } from './MobileAcademyPicker';

export type MobileStaffApi = Pick<
  SadhanaApiClient,
  | 'myTeacherIdentity'
  | 'listSchedule'
  | 'listOperations'
  | 'list'
  | 'listTeachers'
  | 'listAdministrators'
  | 'listClassHomework'
  | 'teacherHomeworkSubmissions'
  | 'teacherHomeworkFeedback'
  | 'listWebsiteRegistrations'
  | 'listSrutiWebsiteRegistrations'
>;
export type StaffRole = 'admin' | 'teacher';
type Tab = 'home' | 'classes' | 'students' | 'work' | 'calendar' | 'people' | 'manage' | 'account';
type Row = { id?: string; name?: string; archived?: boolean; [key: string]: unknown };
type Data = {
  scope: string;
  schedule: ScheduleRecord[];
  students: Row[];
  enrolments: OpsRow[];
  more: boolean;
  teacherId: string | null;
};
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Please try again.');

export function mobileStaffRoles(
  staff: StaffResponse,
): Array<{ role: StaffRole; institutions: InstitutionId[] }> {
  const valid = (values: InstitutionId[] | undefined) =>
    [...new Set(values || [])].filter((i) => i === 'raaga' || i === 'sruti');
  return [
    { role: 'admin' as const, institutions: valid(staff.adminInstitutions) },
    { role: 'teacher' as const, institutions: valid(staff.teacherInstitutions) },
  ].filter((item) => item.institutions.length);
}

export function staffClasses(
  schedule: ScheduleRecord[],
  role: StaffRole,
  teacherId: string | null,
) {
  return schedule.filter(
    (s) =>
      s.recordType === 'class' &&
      s.lifecycleStatus !== 'archived' &&
      (role === 'admin' || (!!teacherId && s.teacherId === teacherId)),
  );
}

// Compare the session's local date and end time in its own timezone.
export function isUpcomingStaffSession(row: ScheduleRecord, now = new Date()) {
  if (!row.date) return false;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: row.timezone === 'Asia/Kolkata' ? 'Asia/Kolkata' : 'Europe/London',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const today = parts.year + '-' + parts.month + '-' + parts.day;
  if (row.date !== today) return row.date > today;
  const end = row.endTime || row.startTime;
  return row.allDay || !end || end > parts.hour + ':' + parts.minute;
}

// Interpret the stored wall time in the class timezone for cross-zone ordering.
export function staffSessionInstant(row: ScheduleRecord): number {
  if (!row.date || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) return Number.MAX_SAFE_INTEGER;
  const time = /^\d{2}:\d{2}/.test(row.startTime || '') ? row.startTime.slice(0, 5) : '00:00';
  const wall = Date.parse(row.date + 'T' + time + ':00Z');
  if (!Number.isFinite(wall)) return Number.MAX_SAFE_INTEGER;
  const zone = row.timezone === 'Asia/Kolkata' ? 'Asia/Kolkata' : 'Europe/London';
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    timeZoneName: 'longOffset',
  });
  const offset = (instant: number) => {
    const label =
      formatter.formatToParts(new Date(instant)).find((p) => p.type === 'timeZoneName')?.value ||
      'GMT';
    const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(label);
    return match
      ? (match[1] === '+' ? 1 : -1) * (Number(match[2]) * 60 + Number(match[3])) * 60000
      : 0;
  };
  let instant = wall;
  for (let n = 0; n < 2; n++) instant = wall - offset(instant);
  return instant;
}

export function staffSessions(
  schedule: ScheduleRecord[],
  classes: ScheduleRecord[],
  role: StaffRole,
  teacherId: string | null,
) {
  const ids = new Set(classes.map((c) => c.id));
  return schedule
    .filter(
      (s) =>
        s.date &&
        s.lifecycleStatus !== 'archived' &&
        s.status !== 'cancelled' &&
        (role === 'admin'
          ? s.recordType !== 'class'
          : s.recordType === 'class-session' &&
            ((!!s.classId && ids.has(s.classId)) || (!!teacherId && s.teacherId === teacherId))),
    )
    .sort((a, b) => staffSessionInstant(a) - staffSessionInstant(b));
}

const teacherTabs = [
  { id: 'home', label: 'Home', Icon: Home },
  { id: 'classes', label: 'Classes', Icon: CalendarDays },
  { id: 'students', label: 'Students', Icon: Users },
  { id: 'work', label: 'Work', Icon: BookOpen },
] as const;
const adminTabs = [
  { id: 'home', label: 'Home', Icon: Home },
  { id: 'calendar', label: 'Calendar', Icon: CalendarDays },
  { id: 'people', label: 'People', Icon: Users },
  { id: 'manage', label: 'Manage', Icon: Layers },
] as const;

function SessionCard({ row }: { row: ScheduleRecord }) {
  return (
    <article className="mobile-card mobile-session">
      <span className="mobile-kicker">
        <CalendarDays size={15} /> {formatSessionDate(row.date || '')}
      </span>
      <h2>{row.name}</h2>
      <p>
        {row.allDay ? 'All day' : [row.startTime, row.endTime].filter(Boolean).join('–')} ·{' '}
        {sessionTimeZoneLabel(row.date || '', row.timezone)}
      </p>
      {row.teacher && <p>Teacher · {row.teacher}</p>}
      {row.location && (
        <p>
          <MapPin size={16} /> {row.location}
        </p>
      )}
    </article>
  );
}

function LinkRow({
  title,
  description,
  onClick,
}: {
  title: string;
  description: string;
  onClick: () => void;
}) {
  return (
    <button className="mobile-action-row" onClick={onClick}>
      <span>
        <strong>{title}</strong>
        <small>{description}</small>
      </span>
      <ChevronRight size={19} />
    </button>
  );
}

export function MobileStaff({
  api,
  staff,
  onSignOut,
  initialConfirm = false,
}: {
  api: MobileStaffApi;
  staff: StaffResponse;
  onSignOut: () => Promise<void>;
  initialConfirm?: boolean;
}) {
  const roles = mobileStaffRoles(staff);
  const [role, setRole] = useState<StaffRole>(roles[0]?.role || 'admin');
  const institutions = roles.find((r) => r.role === role)?.institutions || [];
  const [chosen, setChosen] = useState<InstitutionId | ''>('');
  const institution = institutions.includes(chosen as InstitutionId)
    ? (chosen as InstitutionId)
    : institutions[0];
  const [tab, setTab] = useState<Tab>(initialConfirm ? 'account' : 'home');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [classId, setClassId] = useState('');
  const [peopleView, setPeopleView] = useState<'students' | 'teachers' | 'admins'>('students');
  const [manageView, setManageView] = useState<
    'menu' | 'venues' | 'registrations' | 'rsvp' | 'fees'
  >('menu');
  useEffect(() => {
    let active = true;
    setData(null);
    setError('');
    setClassId('');
    if (!institution) return;
    void (async () => {
      let id: string | null = null;
      if (role === 'teacher') {
        const identity = await api.myTeacherIdentity(institution);
        if (!identity.linked || !identity.teacherId)
          throw new Error('Your teacher profile is not linked in this academy.');
        id = identity.teacherId;
      }
      const [schedule, students, enrolments, shared] = await Promise.all([
        api.listSchedule(institution),
        api.listOperations('student', institution),
        api.listOperations('enrolment', institution),
        role === 'admin'
          ? api.listSchedule('shared')
          : Promise.resolve({ records: [], more: false }),
      ]);
      if (!active) return;
      setData({
        scope: role + ':' + institution,
        teacherId: id,
        schedule: [
          ...new Map([...schedule.records, ...shared.records].map((r) => [r.id, r])).values(),
        ],
        students: students.records,
        enrolments: enrolments.records,
        more: schedule.more || shared.more,
      });
    })().catch((e) => {
      if (active) setError(errorText(e));
    });
    return () => {
      active = false;
    };
  }, [api, institution, role, revision]);
  const current = data?.scope === role + ':' + institution ? data : null;
  const classes = staffClasses(current?.schedule || [], role, current?.teacherId || null);
  const sessions = staffSessions(
    current?.schedule || [],
    classes,
    role,
    current?.teacherId || null,
  ).filter((s) => isUpcomingStaffSession(s));
  const classIds = new Set(classes.map((c) => c.id));
  const rosterIds = new Set(
    classes.flatMap((c) => [...enrolledStudentIds(current?.enrolments || [], c.id, ukDate())]),
  );
  const students = (current?.students || []).filter(
    (s) => !s.archived && !!s.id && (role === 'admin' || rosterIds.has(s.id)),
  );
  const selectedClass = classes.find((c) => c.id === classId) || classes[0];
  const tabs = role === 'teacher' ? teacherTabs : adminTabs;
  const navigate = (next: Tab) => {
    setTab(next);
    setManageView('menu');
  };
  const changeRole = (next: StaffRole) => {
    setRole(next);
    setChosen('');
    setTab('home');
    setManageView('menu');
    setPeopleView('students');
  };
  if (!roles.length || !institution)
    return (
      <div className="mobile-login">
        <MobileAccount
          name={staff.displayName}
          role="No verified staff role"
          onSignOut={onSignOut}
        />
      </div>
    );
  return (
    <div className="mobile-app">
      <header className="mobile-header">
        <div className="mobile-brand">
          <img src="/branding/sadhana.webp" alt="" />
          <div>
            <strong>Sadhana</strong>
            <small>{role === 'admin' ? 'Admin workspace' : 'Teacher workspace'}</small>
          </div>
        </div>
        <button
          className="mobile-account-button"
          aria-label="Account"
          onClick={() => navigate('account')}
        >
          <UserRound size={21} />
        </button>
      </header>
      <main className="mobile-content">
        {tab === 'account' ? (
          <MobileAccount
            name={staff.displayName}
            role={role === 'admin' ? 'Administrator' : 'Teacher'}
            detail={academyName(institution)}
            onSignOut={onSignOut}
            initialConfirm={initialConfirm}
          />
        ) : (
          <>
            <div className="mobile-scope">
              {roles.length > 1 && (
                <label className="mobile-profile-select">
                  Workspace
                  <select value={role} onChange={(e) => changeRole(e.target.value as StaffRole)}>
                    {roles.map((r) => (
                      <option key={r.role} value={r.role}>
                        {r.role === 'admin' ? 'Administrator' : 'Teacher'}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <MobileAcademyPicker
                institutions={institutions}
                selected={institution}
                onChange={(next) => {
                  setChosen(next);
                  setPeopleView('students');
                  setManageView('menu');
                }}
              />
            </div>
            {error ? (
              <div className="mobile-alert" role="alert">
                {error} <button onClick={() => setRevision((n) => n + 1)}>Retry</button>
              </div>
            ) : !current ? (
              <p role="status">Loading workspace…</p>
            ) : (
              <>
                {current.more && (
                  <p className="mobile-alert">
                    Some calendar records were not returned. Open the web portal for the full list.
                  </p>
                )}
                {tab === 'home' && (
                  <>
                    <div className="mobile-heading">
                      <span>{role === 'admin' ? 'ADMINISTRATOR' : 'TEACHER'}</span>
                      <h1>Hello, {staff.displayName || 'there'}</h1>
                      <p>
                        {role === 'admin' ? 'Your academy overview.' : 'Your teaching overview.'}
                      </p>
                    </div>
                    <div className="mobile-stats">
                      <div>
                        <strong>{classes.length}</strong>
                        <span>Classes</span>
                      </div>
                      <div>
                        <strong>{students.length}</strong>
                        <span>Students</span>
                      </div>
                      <div>
                        <strong>{sessions.length}</strong>
                        <span>Upcoming</span>
                      </div>
                    </div>
                    <div className="mobile-section-title">
                      <h2>Next {role === 'admin' ? 'calendar entry' : 'session'}</h2>
                    </div>
                    {sessions[0] ? (
                      <SessionCard row={sessions[0]} />
                    ) : (
                      <p>No upcoming sessions listed.</p>
                    )}
                    <LinkRow
                      title={role === 'admin' ? 'Open calendar' : 'My classes'}
                      description={
                        role === 'admin' ? 'Classes and events' : 'View your teaching schedule'
                      }
                      onClick={() => navigate(role === 'admin' ? 'calendar' : 'classes')}
                    />
                    <LinkRow
                      title={role === 'admin' ? 'Manage academy' : 'Homework'}
                      description={
                        role === 'admin'
                          ? 'Venues, registrations and responses'
                          : 'Review learner submissions'
                      }
                      onClick={() => navigate(role === 'admin' ? 'manage' : 'work')}
                    />
                  </>
                )}
                {(tab === 'classes' || tab === 'calendar') && (
                  <>
                    <div className="mobile-heading">
                      <span>WORKSPACE</span>
                      <h1>{tab === 'classes' ? 'My classes' : 'Calendar'}</h1>
                    </div>
                    {tab === 'classes' &&
                      classes.map((c) => (
                        <article className="mobile-card" key={c.id}>
                          <span className="mobile-kicker">CLASS</span>
                          <h2>{c.name}</h2>
                          <p>{c.teacher || 'Teacher to be confirmed'}</p>
                        </article>
                      ))}
                    <h2>Upcoming sessions</h2>
                    {sessions.slice(0, 5).map((s) => (
                      <SessionCard row={s} key={s.id} />
                    ))}
                    {!sessions.length && <p>No upcoming sessions listed.</p>}
                    {sessions.length > 5 && (
                      <p>
                        Showing the next 5 of {sessions.length} entries. View the web calendar for
                        more.
                      </p>
                    )}
                  </>
                )}
                {(tab === 'students' || tab === 'people') && (
                  <>
                    <div className="mobile-heading">
                      <span>WORKSPACE</span>
                      <h1>{tab === 'students' ? 'My students' : 'People'}</h1>
                      <p>
                        {students.length}{' '}
                        {role === 'teacher'
                          ? 'students in your classes'
                          : 'students in this academy'}
                      </p>
                    </div>
                    {tab === 'people' && (
                      <div className="mobile-segment" aria-label="People categories">
                        {(['students', 'teachers', 'admins'] as const).map((kind) => (
                          <button
                            key={kind}
                            aria-pressed={peopleView === kind}
                            onClick={() => setPeopleView(kind)}
                          >
                            {kind === 'admins'
                              ? 'Admins'
                              : kind === 'teachers'
                                ? 'Teachers'
                                : 'Students'}
                          </button>
                        ))}
                      </div>
                    )}
                    {tab === 'people' && peopleView !== 'students' ? (
                      <StaffDirectory
                        key={institution + peopleView}
                        api={api}
                        institution={institution}
                        kind={peopleView}
                      />
                    ) : (
                      <>
                        {students.map((s) => (
                          <article className="mobile-card mobile-list-row" key={s.id}>
                            <h2>{s.name || 'Student'}</h2>
                            {typeof s.rollNumber === 'string' && <p>{s.rollNumber}</p>}
                          </article>
                        ))}
                        {!students.length && <p>No students listed.</p>}
                      </>
                    )}
                  </>
                )}
                {tab === 'work' && (
                  <>
                    <div className="mobile-heading">
                      <span>TEACHING</span>
                      <h1>Homework</h1>
                      <p>Review assignments and learner submissions.</p>
                    </div>
                    {selectedClass && classIds.has(selectedClass.id) ? (
                      <>
                        <label className="mobile-profile-select">
                          Class
                          <select
                            value={selectedClass.id}
                            onChange={(e) => setClassId(e.target.value)}
                          >
                            {classes.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <HomeworkPanel
                          key={institution + selectedClass.id}
                          api={api}
                          institution={institution}
                          classId={selectedClass.id}
                          students={students}
                        />
                      </>
                    ) : (
                      <p>No assigned classes.</p>
                    )}
                  </>
                )}
                {tab === 'manage' && (
                  <>
                    <div className="mobile-heading">
                      <span>ADMINISTRATION</span>
                      <h1>Manage</h1>
                    </div>
                    {manageView === 'menu' || (manageView === 'fees' && institution !== 'raaga') ? (
                      <>
                        <LinkRow
                          title="Venues"
                          description="Teaching and event locations"
                          onClick={() => setManageView('venues')}
                        />
                        <LinkRow
                          title="Registrations"
                          description="Pending website registrations"
                          onClick={() => setManageView('registrations')}
                        />
                        <LinkRow
                          title="RSVPs"
                          description="Class and event responses"
                          onClick={() => setManageView('rsvp')}
                        />
                        {institution === 'raaga' && (
                          <LinkRow
                            title="Fees"
                            description="Fee workspace"
                            onClick={() => setManageView('fees')}
                          />
                        )}
                      </>
                    ) : (
                      <>
                        <button onClick={() => setManageView('menu')}>← Back to Manage</button>
                        <ManagePanel
                          key={institution + manageView}
                          api={api}
                          institution={institution}
                          view={manageView}
                        />
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
      </main>
      <nav className="mobile-tabs" aria-label="Workspace navigation">
        {tabs.map(({ id, label, Icon }) => (
          <button
            key={id}
            aria-current={tab === id ? 'page' : undefined}
            onClick={() => navigate(id)}
          >
            <Icon size={21} />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

function HomeworkPanel({
  api,
  institution,
  classId,
  students,
}: {
  api: MobileStaffApi;
  institution: InstitutionId;
  classId: string;
  students: Row[];
}) {
  type Assignment = Awaited<ReturnType<MobileStaffApi['listClassHomework']>>['records'][number];
  type Submission = Awaited<
    ReturnType<MobileStaffApi['teacherHomeworkSubmissions']>
  >['records'][number];
  const [assignments, setAssignments] = useState<Assignment[] | null>(null);
  const [selected, setSelected] = useState('');
  const [rows, setRows] = useState<Submission[] | null>(null);
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    setRows(null);
    setAssignments(null);
    void api
      .listClassHomework(institution, classId)
      .then((result) => {
        if (active) setAssignments(result.records);
      })
      .catch((e) => {
        if (active) setError(errorText(e));
      });
    return () => {
      active = false;
    };
  }, [api, institution, classId, revision]);
  useEffect(() => {
    let active = true;
    setRows(null);
    setFeedback({});
    setError('');
    setNotice('');
    if (selected)
      void api
        .teacherHomeworkSubmissions(institution, classId, selected)
        .then((result) => {
          if (!active) return;
          setRows(result.records);
          setFeedback(
            Object.fromEntries(result.records.map((r) => [r.studentId, r.feedback || ''])),
          );
        })
        .catch((e) => {
          if (active) setError(errorText(e));
        });
    return () => {
      active = false;
    };
  }, [api, institution, classId, selected, revision]);
  const save = async (row: Submission) => {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api.teacherHomeworkFeedback(
        institution,
        classId,
        selected,
        row.studentId,
        feedback[row.studentId] || '',
        row.version,
      );
      if (!result.saved) throw new Error('Feedback was not saved. Please retry.');
      const refreshed = await api.teacherHomeworkSubmissions(institution, classId, selected);
      setRows(refreshed.records);
      setNotice('Feedback saved.');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {error && (
        <div className="mobile-alert" role="alert">
          {error}{' '}
          <button
            onClick={() => {
              setSelected('');
              setRevision((n) => n + 1);
            }}
          >
            Reload
          </button>
        </div>
      )}
      {notice && (
        <p className="mobile-notice" role="status">
          {notice}
        </p>
      )}
      {!selected ? (
        <>
          {assignments?.map((a) => (
            <LinkRow
              key={a.id}
              title={a.title}
              description={
                'Due ' + (a.dueDate ? formatSessionDate(a.dueDate) : 'date to be confirmed')
              }
              onClick={() => setSelected(a.id)}
            />
          ))}
          {!assignments && !error && <p role="status">Loading homework…</p>}
          {assignments?.length === 0 && <p>No homework listed for this class.</p>}
        </>
      ) : (
        <>
          <button disabled={busy} onClick={() => setSelected('')}>
            ← Back to homework
          </button>
          <h2>{assignments?.find((a) => a.id === selected)?.title}</h2>
          {!rows && !error && <p role="status">Loading submissions…</p>}
          {rows?.length === 0 && <p>No submissions listed.</p>}
          {rows?.map((r) => (
            <article className="mobile-card" key={r.studentId}>
              <h2>{students.find((s) => s.id === r.studentId)?.name || 'Learner'}</h2>
              <p>
                {r.status} · {r.text || 'No written submission'}
              </p>
              <label className="mobile-profile-select">
                Written feedback
                <textarea
                  maxLength={2000}
                  disabled={Boolean(r.reviewedAt) || r.status !== 'submitted'}
                  value={feedback[r.studentId] || ''}
                  onChange={(e) =>
                    setFeedback((old) => ({ ...old, [r.studentId]: e.target.value }))
                  }
                />
              </label>
              {r.reviewedAt ? (
                <p>Reviewed</p>
              ) : (
                <button disabled={busy || r.status !== 'submitted'} onClick={() => void save(r)}>
                  Save feedback
                </button>
              )}
            </article>
          ))}
        </>
      )}
    </>
  );
}

function registrationRows(value: unknown): Row[] {
  if (Array.isArray(value)) return value as Row[];
  if (!value || typeof value !== 'object') return [];
  const obj = value as Record<string, unknown>;
  for (const key of ['registrations', 'records', 'items', 'results', 'data']) {
    if (Array.isArray(obj[key])) return obj[key] as Row[];
    if (obj[key] && typeof obj[key] === 'object') {
      const rows = registrationRows(obj[key]);
      if (rows.length) return rows;
    }
  }
  return [];
}

function ManagePanel({
  api,
  institution,
  view,
}: {
  api: MobileStaffApi;
  institution: InstitutionId;
  view: 'venues' | 'registrations' | 'rsvp' | 'fees';
}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setRows(null);
    setError('');
    if (view === 'fees') return;
    const load = async () => {
      if (view === 'venues') return (await api.list('venues', institution)).records;
      if (view === 'rsvp') return (await api.listOperations('rsvp', institution)).records as Row[];
      const result =
        institution === 'sruti'
          ? await api.listSrutiWebsiteRegistrations()
          : await api.listWebsiteRegistrations({ status: 'pending' });
      const rows = registrationRows(result);
      if (
        institution === 'sruti' &&
        rows.some((r) => r.institutionId !== 'sruti' || typeof r.registrationId !== 'string')
      )
        throw new Error('Unexpected Śruti registration response. Please check the web portal.');
      return rows.filter(
        (r) => String(r.reviewStatus || r.status || 'pending').toLowerCase() === 'pending',
      );
    };
    void load()
      .then((result) => {
        if (active) setRows(result);
      })
      .catch((e) => {
        if (active) setError(errorText(e));
      });
    return () => {
      active = false;
    };
  }, [api, institution, view, revision]);
  const title = {
    venues: 'Venues',
    registrations: 'Pending registrations',
    rsvp: 'RSVP responses',
    fees: 'Fees',
  }[view];
  return (
    <section className="mobile-card">
      <h2>{title}</h2>
      {view === 'fees' ? (
        <p>Fee management is not available in this mobile release.</p>
      ) : error ? (
        <div className="mobile-alert" role="alert">
          {error} <button onClick={() => setRevision((n) => n + 1)}>Retry</button>
        </div>
      ) : !rows ? (
        <p role="status">Loading…</p>
      ) : (
        <>
          <p>{rows.length} records returned</p>
          {rows.slice(0, 5).map((r, index) => (
            <div className="mobile-list-row" key={r.id || String(r.registrationId || index)}>
              {view === 'registrations'
                ? String(r.registrationId || 'Registration')
                : view === 'rsvp'
                  ? String(r.intention || r.status || 'Response')
                  : String(r.name || 'Venue')}
              {view === 'venues' && typeof r.location === 'string' && <p>{r.location}</p>}
            </div>
          ))}
          {rows.length > 5 && <p>Showing the first 5. Open the web portal for the full list.</p>}
        </>
      )}
    </section>
  );
}

function StaffDirectory({
  api,
  institution,
  kind,
}: {
  api: MobileStaffApi;
  institution: InstitutionId;
  kind: 'teachers' | 'admins';
}) {
  const [rows, setRows] = useState<Array<{ id: string; name: string }> | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setRows(null);
    setError('');
    const load = async () =>
      kind === 'teachers'
        ? (await api.listTeachers(institution)).records
            .filter((r) => r.active)
            .map((r) => ({ id: r.id, name: r.displayName }))
        : (await api.listAdministrators(institution)).records
            .filter((r) => r.enabled)
            .map((r) => ({ id: r.sub, name: r.displayName }));
    void load()
      .then((result) => {
        if (active) setRows(result);
      })
      .catch((e) => {
        if (active) setError(errorText(e));
      });
    return () => {
      active = false;
    };
  }, [api, institution, kind, revision]);
  if (error)
    return (
      <div className="mobile-alert" role="alert">
        {error} <button onClick={() => setRevision((n) => n + 1)}>Retry</button>
      </div>
    );
  if (!rows) return <p role="status">Loading directory…</p>;
  if (!rows.length) return <p>No {kind} listed.</p>;
  return (
    <>
      {rows.map((r) => (
        <article className="mobile-card" key={r.id}>
          <h2>{r.name}</h2>
        </article>
      ))}
    </>
  );
}
