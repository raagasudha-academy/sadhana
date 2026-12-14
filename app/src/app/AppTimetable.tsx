import { teacherIdentityFailureMessage } from '../teacherIdentityMessages';
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  BellRing,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Filter,
  GraduationCap,
  List,
  Plus,
  Search,
  X,
  Trash2,
} from 'lucide-react';
import { institutions } from '../institutions';
import { scheduleAttentionIssues } from '../scheduleAttention';
import MonthCalendar from '../MonthCalendar';
import { calendarScopes, filterCalendarResponses } from '../workspacePolicy';
import {
  ukToday,
  addDays,
  mondayOf,
  ukDate,
  displayTime,
  Pill,
  PageHeader,
  EmptyState,
  ClassCalendar,
  teacherNameKey,
  matchingRegistryTeacher,
} from './appShared';
import { ManagedEvents } from './AppManagedEvents';
import { inferWeeklyWeekday } from '../inferWeeklyWeekday';
import { PracticeReminderSettings } from './PracticeReminderSettings';
import { CommsPage } from './AppRecords';
import { WhatsAppIcon } from './WhatsAppIcon';
import { SwaraMitraAudience } from './SwaraMitraAudience';
import { classTimeZone, classTimeZoneLabel, ukCalendarTime } from '../classTimeZones';
import { calendarFilterValue, matchesCalendarFilter } from './calendarFilter';

const masterNoticeLabels: Record<string, string> = {
  name: 'Class name',
  programme: 'Programme',
  teacher: 'Teacher',
  mode: 'Delivery',
  location: 'Venue',
  startTime: 'Start time',
  endTime: 'End time',
  weekday: 'Weekday',
  timezone: 'Time zone',
};

const masterFieldLabels: Record<string, string> = {
  name: 'Name',
  programme: 'Programme',
  teacher: 'Teacher',
  mode: 'Mode',
  location: 'Location',
  startTime: 'Start time',
  endTime: 'End time',
  weekday: 'Weekly class day',
  timezone: 'Class time zone',
};
const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function weekdayName(value: unknown) {
  const day = Number(value);
  return Number.isInteger(day) && day >= 0 && day < weekdayNames.length ? weekdayNames[day] : '';
}

function masterNoticeValue(field: string, value: unknown) {
  const text = String(value || '');
  if (field === 'weekday') return weekdayName(value) || 'not set';
  if (!text) return 'not set';
  if ((field === 'startTime' || field === 'endTime') && /^\d{2}:\d{2}$/.test(text))
    return displayTime(text);
  return text;
}

function masterNoticeMessage(master: any, form: Record<string, unknown>, effectiveFrom: string) {
  const changed = Object.keys(masterNoticeLabels).filter((field) => form[field] !== master[field]);
  const seriesChanged = changed.length > 0;
  const details = changed.map(
    (field) =>
      `${masterNoticeLabels[field]} changed from ${masterNoticeValue(field, master[field])} to ${masterNoticeValue(field, form[field])}`,
  );
  const effectiveDate = /^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)
    ? ukDate(new Date(`${effectiveFrom}T12:00:00Z`), {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : effectiveFrom;
  return `${seriesChanged ? `Schedule changes take effect from ${effectiveDate} onwards.` : 'Class details have been updated.'}${details.length ? ` ${details.join('. ')}.` : ''} Please check Sadhana for the latest details.`;
}

export function Timetable({
  workspace,
  isTeacher,
  initialSection = 'calendar',
  showSectionTabs = true,
  classView,
  setClassView,
  onSession,
  additionalSessionsRequest,
  onAdditionalSessionsRequestHandled,
  cloud,
  revision,
  venues,
  onAddVenue,
}: any) {
  const [search, setSearch] = useState('');
  const [createSessionOpen, setCreateSessionOpen] = useState(false);
  const [createSessionClass, setCreateSessionClass] = useState('');
  const [createSessionDate, setCreateSessionDate] = useState('');
  const [createSessionStart, setCreateSessionStart] = useState('10:00');
  const [createSessionEnd, setCreateSessionEnd] = useState('11:00');
  const [createSessionError, setCreateSessionError] = useState('');
  const [createSessionBusy, setCreateSessionBusy] = useState(false);
  const [masterStatusFilter, setMasterStatusFilter] = useState<
    'all' | 'active' | 'paused' | 'archived'
  >('all');
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [lifecycleError, setLifecycleError] = useState('');
  const [lifecycleConfirm, setLifecycleConfirm] = useState<null | 'paused' | 'archived'>(null);
  const [selectedCalendarClass, setSelectedCalendarClass] = useState('');
  const [calendarSection, setCalendarSection] = useState<
    'calendar' | 'classes' | 'reminders' | 'communications'
  >('calendar');
  const visibleSection = showSectionTabs ? calendarSection : initialSection;
  const [eventOpen, setEventOpen] = useState<any>(null);
  useEffect(() => {
    if (!additionalSessionsRequest) return;
    setEventOpen(additionalSessionsRequest);
    onAdditionalSessionsRequestHandled?.();
  }, [additionalSessionsRequest, onAdditionalSessionsRequestHandled]);
  const [anchor, setAnchor] = useState(ukToday);
  const [records, setRecords] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState('');
  const [refreshCounter, setRefreshCounter] = useState(0);
  const [master, setMaster] = useState<any | null>(null);
  const [editingMaster, setEditingMaster] = useState(false);
  const [classRoster, setClassRoster] = useState<any[]>([]);
  const [classDetailsTab, setClassDetailsTab] = useState<'details' | 'roster'>('details');
  const [rosterSearch, setRosterSearch] = useState('');
  const [classRosterError, setClassRosterError] = useState('');
  const [classSwaraMitraPreferences, setClassSwaraMitraPreferences] = useState<Record<string, any>>(
    {},
  );
  const [classSwaraMitraLoading, setClassSwaraMitraLoading] = useState(false);
  const [classSwaraMitraBusyId, setClassSwaraMitraBusyId] = useState('');
  const [classSwaraMitraError, setClassSwaraMitraError] = useState('');
  useEffect(() => {
    if (!master || !cloud) {
      setClassRoster([]);
      return;
    }
    let active = true;
    setClassRosterError('');
    setClassRoster([]);
    Promise.all([
      cloud.api.listOperations('enrolment', master.institution),
      cloud.api.listOperations('student', master.institution),
    ])
      .then(([enrolments, students]) => {
        if (!active) return;
        const memberById = new Map(students.records.map((m: any) => [m.id, m]));
        setClassRoster(
          enrolments.records
            .filter((e: any) => e.classId === master.id && !e.archived)
            .map((e: any) => ({ enrolment: e, student: memberById.get(e.studentId) })),
        );
      })
      .catch((error: Error) => {
        if (active) setClassRosterError(error.message || 'Roster not available for this account.');
      });
    return () => {
      active = false;
    };
  }, [master?.id, cloud?.api]);
  useEffect(() => {
    if (!master || !cloud || classDetailsTab !== 'roster') {
      setClassSwaraMitraPreferences({});
      setClassSwaraMitraLoading(false);
      setClassSwaraMitraError('');
      return;
    }
    let active = true;
    setClassSwaraMitraLoading(true);
    setClassSwaraMitraPreferences({});
    setClassSwaraMitraError('');
    void cloud.api
      .listSwaraMitraPreferences(master.institution, master.id)
      .then((result: any) => {
        if (active)
          setClassSwaraMitraPreferences(
            Object.fromEntries(result.records.map((record: any) => [record.studentId, record])),
          );
      })
      .catch((error: Error) => {
        if (active)
          setClassSwaraMitraError(error.message || 'SwaraMitra settings are not available.');
      })
      .finally(() => {
        if (active) setClassSwaraMitraLoading(false);
      });
    return () => {
      active = false;
    };
  }, [master?.id, master?.institution, classDetailsTab, cloud?.api]);
  const updateClassSwaraMitraPreference = async (studentId: string, whatsappAllowed: boolean) => {
    if (!master || !cloud || classSwaraMitraBusyId) return;
    setClassSwaraMitraBusyId(studentId);
    setClassSwaraMitraError('');
    try {
      const result = await cloud.api.updateSwaraMitraPreference(
        master.institution,
        master.id,
        studentId,
        { whatsappAllowed },
      );
      setClassSwaraMitraPreferences((current) => ({ ...current, [studentId]: result.record }));
    } catch (error) {
      setClassSwaraMitraError(
        error instanceof Error ? error.message : 'Unable to save SwaraMitra settings.',
      );
    } finally {
      setClassSwaraMitraBusyId('');
    }
  };
  const [masterForm, setMasterForm] = useState<any>({});
  const [physicalLocation, setPhysicalLocation] = useState('');
  const [seriesFrom, setSeriesFrom] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [masterReview, setMasterReview] = useState(false);
  const [masterWhatsAppDraft, setMasterWhatsAppDraft] = useState({ enabled: false, message: '' });
  const [registeredTeachers, setRegisteredTeachers] = useState<
    Array<{ id: string; displayName: string; active: boolean; institutions: string[] }>
  >([]);
  useEffect(() => {
    if (!master || !cloud || isTeacher) {
      setRegisteredTeachers([]);
      return;
    }
    let alive = true;
    cloud.api
      .listTeachers(master.institution)
      .then((result) => {
        if (alive)
          setRegisteredTeachers(
            result.records.filter(
              (t) =>
                t.active &&
                Array.isArray(t.institutions) &&
                t.institutions.includes(master.institution),
            ),
          );
      })
      .catch(() => {
        if (alive) setRegisteredTeachers([]);
      });
    return () => {
      alive = false;
    };
  }, [master?.id, cloud?.api, isTeacher]);
  const view = classView === 'calendar' ? 'week' : classView;
  const start =
    view === 'week'
      ? mondayOf(anchor)
      : new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), 1, 12));
  const rangeStart = view === 'week' ? start : mondayOf(start);
  const rangeEnd =
    view === 'week'
      ? addDays(start, 6)
      : addDays(
          mondayOf(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0, 12))),
          6,
        );
  const insts = calendarScopes(workspace, cloud?.staff.institutions ?? []);
  useEffect(() => {
    let alive = true;
    if (!cloud || insts.length === 0) {
      setRecords([]);
      setLoading(false);
      return;
    }
    setRecords([]);
    setLoading(true);
    setApiError('');
    Promise.all(
      insts.map(async (institution) => ({
        institution,
        ...(await cloud.api.listSchedule(institution)),
      })),
    )
      .then((all) => {
        if (alive) setRecords(filterCalendarResponses(all, workspace, cloud.staff.institutions));
      })
      .catch((error: Error) => {
        if (alive) {
          setRecords([]);
          setApiError(
            error.message.includes('Unknown endpoint')
              ? 'The v0.7 calendar API has not yet been deployed.'
              : error.message,
          );
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [cloud?.api, workspace, revision, refreshCounter]);
  const [assignedTeacherIds, setAssignedTeacherIds] = useState<string[]>([]);
  const [teacherScopeError, setTeacherScopeError] = useState('');
  useEffect(() => {
    if (!isTeacher || !cloud) {
      setAssignedTeacherIds([]);
      setTeacherScopeError('');
      return;
    }
    let active = true;
    setAssignedTeacherIds([]);
    setTeacherScopeError('');
    Promise.all(
      insts
        .filter((institution) => institution === 'raaga' || institution === 'sruti')
        .map(async (institution) => ({
          institution,
          identity: await cloud.api.myTeacherIdentity(institution),
        })),
    )
      .then((all) => {
        if (!active) return;
        const linked = all
          .filter(({ identity }) => identity.linked && identity.teacherId)
          .map(({ identity }) => String(identity.teacherId));
        setAssignedTeacherIds([...new Set(linked)]);
        if (!linked.length)
          setTeacherScopeError(
            'No active registered teacher profile is linked to this login for the selected academy. Ask an administrator to verify your teacher link.',
          );
      })
      .catch((error: unknown) => {
        if (active) {
          setAssignedTeacherIds([]);
          setTeacherScopeError(teacherIdentityFailureMessage(error));
        }
      });
    return () => {
      active = false;
    };
  }, [isTeacher, cloud?.api, cloud?.staff.subject, workspace]);
  const classes = useMemo(
    () =>
      records.filter(
        (r) => r.recordType === 'class' && (!isTeacher || assignedTeacherIds.includes(r.teacherId)),
      ),
    [records, isTeacher, assignedTeacherIds],
  );
  const classReminderInstitutions = useMemo(
    () => [...new Set(classes.map((record: any) => record.institution))],
    [classes],
  );
  const noLinkedClasses =
    isTeacher &&
    !loading &&
    !apiError &&
    !teacherScopeError &&
    assignedTeacherIds.length > 0 &&
    classes.length === 0;
  const lifecycleByClass = new Map(classes.map((c: any) => [c.id, c.lifecycleStatus || 'active']));
  const currentUkDate = ukToday().toISOString().slice(0, 10);
  const activeCalendarRecords = records.filter((r: any) => {
    // v13.7.7 teacher-owned standalone calendar visibility
    if (isTeacher) {
      const linkedToAssignedMaster = classes.some(
        (c: any) => c.id === (r.recordType === 'class' ? r.id : r.classId),
      );
      // Standalone dated classes do not have a master classId. They are visible
      // ONLY when the backend record is explicitly attributed to this login's
      // verified teacher registry ID. Never infer ownership from the name.
      const ownStandalone =
        !!r.managedEvent &&
        !r.classId &&
        assignedTeacherIds.includes(String(r.teacherId || '')) &&
        insts.includes(r.institution);
      if (!linkedToAssignedMaster && !ownStandalone) return false;
    }
    if (!r.classId) return true;
    const state = lifecycleByClass.get(r.classId);
    return state !== 'archived' || (r.date && r.date < currentUkDate);
  });
  const addTeacherSession = async () => {
    if (!cloud || !isTeacher) return;
    const cls = classes.find((c: any) => c.id === createSessionClass);
    if (!cls || !insts.includes(cls.institution)) {
      setCreateSessionError('Choose one of your assigned classes.');
      return;
    }
    if (!createSessionDate || createSessionStart >= createSessionEnd) {
      setCreateSessionError('Choose a date and valid start/end times.');
      return;
    }
    setCreateSessionBusy(true);
    setCreateSessionError('');
    try {
      await cloud.api.createSchedule(cls.institution, {
        recordType: 'class-session',
        classId: cls.id,
        name: cls.name,
        programme: cls.programme || '',
        mode: cls.mode || '',
        location: cls.location || '',
        date: createSessionDate,
        endDate: createSessionDate,
        startTime: createSessionStart,
        endTime: createSessionEnd,
        status: 'confirmed',
        allDay: false,
      });
      setCreateSessionOpen(false);
      setRefreshCounter((n) => n + 1);
    } catch (error) {
      setCreateSessionError(error instanceof Error ? error.message : 'Unable to create session.');
    } finally {
      setCreateSessionBusy(false);
    }
  };
  const orderedCalendarClasses = [...classes].sort(
    (a: any, b: any) =>
      String(a.name || '').localeCompare(String(b.name || ''), 'en-GB') ||
      String(a.institution || '').localeCompare(String(b.institution || '')),
  );
  const orderedCalendarEvents = activeCalendarRecords
    .filter((record: any) => record.recordType === 'special-event')
    .sort(
      (a: any, b: any) =>
        String(a.name || '').localeCompare(String(b.name || ''), 'en-GB') ||
        String(a.date || '').localeCompare(String(b.date || '')) ||
        String(a.institution || '').localeCompare(String(b.institution || '')),
    );
  // A workspace change must not leave an inaccessible class filter selected.
  useEffect(() => {
    setSelectedCalendarClass('');
  }, [workspace]);
  const knownVenueIds: ReadonlySet<string> | undefined = venues.length
    ? new Set<string>(venues.map((v: any) => String(v.id)))
    : undefined;
  const classIssueCount = classes.filter(
    (c) => scheduleAttentionIssues(c, knownVenueIds).length > 0,
  ).length;
  const expand = (record: any) => {
    const dates: string[] = [];
    if (record.allDay) {
      let d = new Date(`${record.date}T12:00:00Z`);
      const limit = new Date(`${record.endDate}T12:00:00Z`);
      for (let count = 0; d < limit && count < 400; count++, d = addDays(d, 1)) {
        const day = d.toISOString().slice(0, 10);
        if (
          day >= rangeStart.toISOString().slice(0, 10) &&
          day <= rangeEnd.toISOString().slice(0, 10)
        )
          dates.push(day);
      }
    } else dates.push(record.date);
    const linkedVenue = venues.find((v: any) => v.id === record.venueId);
    const attentionItems = scheduleAttentionIssues(record, knownVenueIds);
    const masterClass = classes.find(
      (c) =>
        c.id === record.classId ||
        c.classId === record.classId ||
        c.legacyPayload?.id === record.classId ||
        c.legacyPayload?.classId === record.classId,
    );
    const classIds = new Set(
      [
        masterClass?.id,
        masterClass?.classId,
        masterClass?.legacyPayload?.id,
        masterClass?.legacyPayload?.classId,
        record.classId,
      ].filter((id): id is string => typeof id === 'string' && id.length > 0),
    );
    const inferredRecurrence = masterClass?.recurrence
      ? undefined
      : inferWeeklyWeekday(
          records
            .filter(
              (candidate: any) =>
                candidate.recordType === 'class-session' &&
                ([
                  candidate.classId,
                  candidate.legacyPayload?.classId,
                  candidate.calendarRecord?.classId,
                ].some((id) => typeof id === 'string' && classIds.has(id)) ||
                  (!!masterClass &&
                    candidate.institution === masterClass.institution &&
                    candidate.name === masterClass.name &&
                    (!masterClass.programme || candidate.programme === masterClass.programme))),
            )
            .map(
              (candidate: any) =>
                candidate.date ?? candidate.legacyPayload?.date ?? candidate.calendarRecord?.date,
            ),
        );
    const timeZone = classTimeZone(record);
    return dates.map((day) => {
      const calendarStart = record.allDay
        ? { dateISO: day, time: '00:00' }
        : ukCalendarTime(day, record.startTime, timeZone);
      const calendarEnd = record.allDay
        ? { dateISO: day, time: '00:00' }
        : ukCalendarTime(day, record.endTime, timeZone);
      return {
        venueId: record.venueId,
        venueAddress: linkedVenue?.address || record.location || '',
        id: record.id + '-' + day,
        recordId: record.id,
        expectedVersion: record.version,
        recordType: record.recordType,
        classId: record.classId,
        seriesMasterVersion: masterClass?.version,
        seriesRecurrence: record.seriesRecurrence || masterClass?.recurrence || inferredRecurrence,
        name: record.name,
        programme: record.programme,
        institution: record.institution,
        dateISO: calendarStart.dateISO,
        date: new Date(`${calendarStart.dateISO}T12:00:00Z`),
        time: calendarStart.time,
        endTime: calendarEnd.time,
        classTimeZone: timeZone,
        classTimeZoneLabel: classTimeZoneLabel(timeZone, day),
        duration: record.allDay
          ? 0
          : Number(record.endTime?.slice(0, 2)) * 60 +
            Number(record.endTime?.slice(3)) -
            (Number(record.startTime?.slice(0, 2)) * 60 + Number(record.startTime?.slice(3))),
        allDay: record.allDay,
        endDate: record.endDate,
        teacher: record.teacher || 'Not assigned',
        mode: record.mode || 'Event',
        venue: linkedVenue?.name || record.location || '—',
        status:
          record.status === 'cancelled'
            ? 'Cancelled'
            : record.status === 'tentative'
              ? 'Tentative'
              : 'Scheduled',
        studentCount: 0,
        sadhana: true,
        original: record,
        attentionItems,
      };
    });
  };
  const openCalendarItem = (s: any) =>
    s.original?.managedEvent ? setEventOpen({ record: s.original }) : onSession(s);
  const sessions = activeCalendarRecords
    .filter((r) => r.recordType !== 'class')
    .flatMap(expand)
    .filter(
      (s) =>
        s.dateISO >= rangeStart.toISOString().slice(0, 10) &&
        s.dateISO <= rangeEnd.toISOString().slice(0, 10),
    )
    .map((s: any) =>
      lifecycleByClass.get(s.classId) === 'paused' &&
      s.dateISO >= currentUkDate &&
      s.status === 'Scheduled'
        ? { ...s, status: 'Paused' }
        : s,
    )
    .sort(
      (a, b) =>
        a.dateISO.localeCompare(b.dateISO) ||
        a.time.localeCompare(b.time) ||
        a.name.localeCompare(b.name),
    );
  // Display-only filter. All records, master classes and API responses remain untouched.
  const visibleSessions = sessions.filter((session: any) =>
    matchesCalendarFilter(session, selectedCalendarClass),
  );
  const shift = (dir: number) =>
    setAnchor((value: Date) =>
      view === 'week'
        ? addDays(value, dir * 7)
        : new Date(
            Date.UTC(
              value.getUTCFullYear(),
              value.getUTCMonth() + dir,
              Math.min(value.getUTCDate(), 28),
              12,
            ),
          ),
    );
  const rangeLabel =
    view === 'week'
      ? `${ukDate(start, { day: 'numeric', month: 'short' })} – ${ukDate(addDays(start, 6), { day: 'numeric', month: 'short', year: 'numeric' })}`
      : ukDate(start, { month: 'long', year: 'numeric' });
  const openMaster = (r: any) => {
    setClassDetailsTab('details');
    setRosterSearch('');
    setEditingMaster(false);
    setMasterDeleteReview(null);
    setMasterDeleteError('');
    setMasterReview(false);
    setMasterWhatsAppDraft({ enabled: false, message: '' });
    const classIds = new Set(
      [r.id, r.classId, r.legacyPayload?.id, r.legacyPayload?.classId].filter(Boolean),
    );
    const inferredRecurrence = inferWeeklyWeekday(
      records
        .filter(
          (item: any) =>
            item.recordType === 'class-session' &&
            [item.classId, item.legacyPayload?.classId, item.calendarRecord?.classId].some(
              (id) => typeof id === 'string' && classIds.has(id),
            ),
        )
        .map((item: any) => item.date ?? item.legacyPayload?.date ?? item.calendarRecord?.date),
    );
    const weekday =
      r.recurrence?.frequency === 'weekly' && r.recurrence.weekdays?.length
        ? Number(r.recurrence.weekdays[0])
        : inferredRecurrence?.weekdays[0];
    const editableMaster = {
      ...r,
      ...(r.recurrence || inferredRecurrence
        ? { recurrence: r.recurrence || inferredRecurrence }
        : {}),
      weekday: weekday === undefined ? '' : String(weekday),
    };
    setMaster(editableMaster);
    setPhysicalLocation(
      typeof editableMaster.location === 'string' &&
        editableMaster.location.trim().toLocaleLowerCase() !== 'online'
        ? editableMaster.location
        : '',
    );
    const indiaTimeClass = classTimeZone(editableMaster) === 'Asia/Kolkata';
    setMasterForm({
      name: editableMaster.name,
      teacher: editableMaster.teacher,
      teacherId: editableMaster.teacherId || '',
      programme: editableMaster.programme,
      mode: editableMaster.mode,
      location:
        editableMaster.mode?.toLocaleLowerCase() === 'online' ? 'Online' : editableMaster.location,
      startTime: indiaTimeClass ? '16:00' : editableMaster.startTime,
      endTime: indiaTimeClass ? '17:00' : editableMaster.endTime,
      timezone: indiaTimeClass ? 'Asia/Kolkata' : 'Europe/London',
      weekday: editableMaster.weekday,
    });
    setSeriesFrom(
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/London',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date()),
    );
    setSaveError('');
  };
  const [masterDeleteReview, setMasterDeleteReview] = useState<any>(null);
  const [masterDeleteBusy, setMasterDeleteBusy] = useState(false);
  const [masterDeleteError, setMasterDeleteError] = useState('');
  const reviewMasterDeletion = async () => {
    if (!cloud || !master || isTeacher) return;
    setMasterDeleteBusy(true);
    setMasterDeleteError('');
    try {
      setMasterDeleteReview(
        await cloud.api.previewDeleteMasterClass(master.institution, master.id, master.version),
      );
    } catch (e) {
      setMasterDeleteError(e instanceof Error ? e.message : 'Unable to preview class deletion.');
    } finally {
      setMasterDeleteBusy(false);
    }
  };
  const confirmMasterDeletion = async () => {
    if (!cloud || !master || isTeacher || !masterDeleteReview) return;
    setMasterDeleteBusy(true);
    setMasterDeleteError('');
    try {
      await cloud.api.deleteMasterClass(
        master.institution,
        master.id,
        master.version,
        masterDeleteReview.signature,
      );
      setMasterDeleteReview(null);
      setMaster(null);
      setRefreshCounter((n) => n + 1);
    } catch (e) {
      setMasterDeleteReview(null);
      setMasterDeleteError(
        e instanceof Error ? e.message : 'Unable to delete class. Refresh and preview again.',
      );
    } finally {
      setMasterDeleteBusy(false);
    }
  };
  const updateLifecycle = async (status: 'active' | 'paused' | 'archived') => {
    if (!cloud || !master || isTeacher) return;
    setLifecycleBusy(true);
    setLifecycleError('');
    try {
      await cloud.api.setMasterLifecycle(master.institution, master.id, status, master.version);
      setLifecycleConfirm(null);
      setMaster(null);
      setRefreshCounter((n) => n + 1);
    } catch (e) {
      setLifecycleError(e instanceof Error ? e.message : 'Unable to update class status.');
    } finally {
      setLifecycleBusy(false);
    }
  };
  const saveMaster = async () => {
    if (!master || !cloud || isTeacher) return;
    setSaving(true);
    setSaveError('');
    try {
      const registry =
        registeredTeachers.find((t) => t.id === masterForm.teacherId) ||
        matchingRegistryTeacher(masterForm.teacher || '', registeredTeachers);
      const changed = Object.fromEntries(
        Object.entries(masterForm).filter(([k, v]) => k !== 'teacherId' && v !== master[k]),
      );
      const seriesChanges = { ...changed };
      if (classTimeZone(master) === 'Asia/Kolkata') {
        seriesChanges.timezone = 'Asia/Kolkata';
        seriesChanges.startTime = masterForm.startTime;
        seriesChanges.endTime = masterForm.endTime;
      }
      if (Object.keys(seriesChanges).length) {
        if (seriesChanges.teacher) {
          if (!registry || registry.displayName !== masterForm.teacher)
            throw new Error('Select an active registered teacher.');
          seriesChanges.teacherId = registry.id;
        }
        await cloud.api.updateScheduleSeries(
          master.institution,
          master.id,
          seriesChanges,
          seriesFrom,
          master.version,
        );
      } else if (
        !master.teacherId &&
        master.teacher &&
        registry &&
        teacherNameKey(registry.displayName) === teacherNameKey(master.teacher)
      ) {
        if (!masterReview) {
          setMasterReview(true);
          return;
        }
        await cloud.api.linkTeacherIdentity(master.institution, master.id, {
          teacherId: registry.id,
          expectedVersion: master.version,
        });
      } else
        throw new Error(
          'No changes to save. To link an effective-dated assignment, edit a dated session from the calendar.',
        );
      const changedFields = Object.keys(masterNoticeLabels).filter(
        (field) => masterForm[field] !== master[field],
      );
      if (
        masterWhatsAppDraft.enabled &&
        changedFields.length > 0 &&
        (master.institution === 'raaga' || master.institution === 'sruti')
      ) {
        try {
          const message = (
            masterWhatsAppDraft.message || masterNoticeMessage(master, masterForm, seriesFrom)
          ).trim();
          if (!message) throw new Error('Enter the WhatsApp message first.');
          const queued = await cloud.api.sendSwaraMitraScheduleUpdate(
            master.institution,
            master.id,
            {
              resourceId: master.id,
              title: changedFields.some((field) =>
                ['teacher', 'startTime', 'endTime'].includes(field),
              )
                ? 'Class schedule changed'
                : 'Class details changed',
              message,
              requestId: crypto.randomUUID(),
            },
          );
          if (queued.eligible === 0)
            throw new Error('No currently consented students are eligible for WhatsApp.');
          if (queued.queued !== queued.eligible)
            throw new Error('Only some of the eligible WhatsApp messages were queued.');
          window.alert(
            `Class changes saved. WhatsApp update queued for ${queued.queued} eligible student${queued.queued === 1 ? '' : 's'}.`,
          );
        } catch (notificationError) {
          window.alert(
            `Class changes were saved, but the WhatsApp update was not fully queued. ${notificationError instanceof Error ? notificationError.message : ''}`,
          );
        }
      }
      setMaster(null);
      setRefreshCounter((n) => n + 1);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Unable to save this class.');
    } finally {
      setSaving(false);
    }
  };
  const linkedRegistryTeacher =
    registeredTeachers.find((t) => t.id === masterForm.teacherId) ||
    matchingRegistryTeacher(masterForm.teacher || '', registeredTeachers);
  const baselineLinkOnly =
    !!master &&
    !master.teacherId &&
    !!master.teacher &&
    !!linkedRegistryTeacher &&
    teacherNameKey(linkedRegistryTeacher.displayName) === teacherNameKey(master.teacher) &&
    Object.entries(masterForm).every(([k, v]) => k === 'teacherId' || v === master[k]);
  const masterHasChanges =
    !!master &&
    Object.entries(masterForm).some(([key, value]) => key !== 'teacherId' && value !== master[key]);
  return (
    <>
      <PageHeader
        kicker="LIVE"
        title={visibleSection === 'classes' ? 'Master classes' : 'Academy Calendar'}
        description={
          loading
            ? 'Loading calendar…'
            : `${records.filter((x) => x.recordType !== 'class').length} dated entries · ${classes.length} master classes · ${records.filter((x) => x.recordType === 'special-event').length} events`
        }
        right={<Pill>Time Zone: Europe/London</Pill>}
      />
      {apiError && (
        <p className="sadhana-sync-error" role="alert">
          {apiError}
        </p>
      )}
      {isTeacher && teacherScopeError && (
        <p className="sadhana-sync-error" role="alert">
          {teacherScopeError}
        </p>
      )}
      {noLinkedClasses && (
        <p className="sadhana-sync-error" role="status">
          Your teacher login is verified, but no master classes in this academy reference your
          registered teacher ID. An administrator can review the master-class assignment; existing
          class records have not been changed.
        </p>
      )}
      {showSectionTabs && (
        <div className="sadhana-calendar-tabs" role="tablist" aria-label="My Classes sections">
          <button
            type="button"
            role="tab"
            aria-selected={calendarSection === 'calendar'}
            onClick={() => setCalendarSection('calendar')}
          >
            <CalendarDays size={16} /> Calendar
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={calendarSection === 'classes'}
            onClick={() => setCalendarSection('classes')}
          >
            <GraduationCap size={16} /> Master classes <span>{classes.length}</span>
          </button>
          {isTeacher && (
            <button
              type="button"
              role="tab"
              aria-selected={calendarSection === 'reminders'}
              onClick={() => setCalendarSection('reminders')}
            >
              <BellRing size={16} /> Class reminders
            </button>
          )}
          {isTeacher && (
            <button
              type="button"
              role="tab"
              aria-selected={calendarSection === 'communications'}
              onClick={() => setCalendarSection('communications')}
            >
              <WhatsAppIcon size={16} /> Communications
            </button>
          )}
        </div>
      )}
      {visibleSection === 'calendar' && (
        <>
          {!loading && !apiError && classIssueCount > 0 && (
            <p className="sadhana-attention-summary">
              <CircleAlert size={15} /> {classIssueCount} master class
              {classIssueCount === 1 ? ' needs' : 'es need'} attention · Select a red icon to see
              missing details.
            </p>
          )}
          {!loading && !apiError && records.length === 0 && (
            <p>No calendar records found for this workspace.</p>
          )}
          <section className="surface calendar-surface">
            <div className="calendar-toolbar sadhana-calendar-toolbar">
              <div className="sadhana-calendar-toolbar-top">
                <div className="week-controls">
                  <button className="icon-button" title="Previous period" onClick={() => shift(-1)}>
                    <ChevronLeft size={18} />
                  </button>
                  <div>
                    <strong>{rangeLabel}</strong>
                    <span>{view === 'week' ? 'Weekly timetable' : 'Monthly timetable'}</span>
                  </div>
                  <button className="icon-button" title="Next period" onClick={() => shift(1)}>
                    <ChevronRight size={18} />
                  </button>
                  <button className="today-button" onClick={() => setAnchor(ukToday())}>
                    Today
                  </button>
                </div>
                <div className="segmented sadhana-calendar-view-toggle">
                  <button
                    className={view === 'week' ? 'selected' : ''}
                    onClick={() => setClassView('week')}
                  >
                    <CalendarDays size={15} /> Week
                  </button>
                  <button
                    className={view === 'month' ? 'selected' : ''}
                    onClick={() => setClassView('month')}
                  >
                    <CalendarDays size={15} /> Month
                  </button>
                  <button
                    className={view === 'list' ? 'selected' : ''}
                    onClick={() => setClassView('list')}
                  >
                    <List size={15} /> List
                  </button>
                </div>
              </div>
              <div className="sadhana-calendar-toolbar-bottom">
                <label
                  className="sadhana-calendar-class-filter"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 8, margin: 0 }}
                >
                  <span
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: '#596781',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    Class
                  </span>
                  <select
                    aria-label="Filter calendar by class"
                    value={selectedCalendarClass}
                    onChange={(e) => setSelectedCalendarClass(e.target.value)}
                    style={{
                      appearance: 'auto',
                      WebkitAppearance: 'menulist',
                      minWidth: 170,
                      maxWidth: 300,
                      width: 'min(40vw,300px)',
                      height: 36,
                      padding: '6px 12px',
                      border: '1px solid #cdd6e5',
                      borderRadius: 10,
                      background: '#fff',
                      color: '#354765',
                      fontSize: 13,
                      fontWeight: 500,
                      cursor: 'pointer',
                    }}
                  >
                    <option value="">All classes &amp; events</option>
                    <optgroup label="Classes">
                      {orderedCalendarClasses.map((c: any) => (
                        <option
                          key={calendarFilterValue('class', c.institution, c.id)}
                          value={calendarFilterValue('class', c.institution, c.id)}
                        >
                          {workspace === 'combined'
                            ? `${institutions[c.institution]?.name || c.institution} · `
                            : ''}
                          {c.name}
                        </option>
                      ))}
                    </optgroup>
                    {orderedCalendarEvents.length > 0 && (
                      <optgroup label="Events">
                        {orderedCalendarEvents.map((event: any) => (
                          <option
                            key={calendarFilterValue('event', event.institution, event.id)}
                            value={calendarFilterValue('event', event.institution, event.id)}
                          >
                            {workspace === 'combined'
                              ? `${institutions[event.institution]?.name || event.institution} · `
                              : ''}
                            {event.name}
                            {orderedCalendarEvents.filter(
                              (candidate: any) => candidate.name === event.name,
                            ).length > 1 && event.date
                              ? ` · ${ukDate(new Date(`${event.date}T12:00:00Z`), {
                                  day: 'numeric',
                                  month: 'short',
                                  year: 'numeric',
                                })}`
                              : ''}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </label>
                <div className="sadhana-calendar-actions">
                  {isTeacher && !!cloud && classes.length > 0 && (
                    <button
                      type="button"
                      className="sadhana-calendar-action"
                      aria-expanded={createSessionOpen}
                      onClick={() => setCreateSessionOpen((v) => !v)}
                    >
                      <Plus size={14} />
                      {createSessionOpen ? 'Close' : 'Add session'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="sadhana-calendar-action"
                    onClick={() => setEventOpen({})}
                  >
                    <Plus size={14} /> Add Event
                  </button>
                </div>
              </div>
            </div>
            {createSessionOpen && isTeacher && (
              <form
                className="sadhana-quick-session"
                onSubmit={(e) => {
                  e.preventDefault();
                  void addTeacherSession();
                }}
              >
                <label className="reg-field">
                  <span>Assigned class</span>
                  <select
                    required
                    value={createSessionClass}
                    onChange={(e) => {
                      const id = e.target.value;
                      setCreateSessionClass(id);
                      const chosen = classes.find((c: any) => c.id === id);
                      if (chosen) {
                        setCreateSessionStart(chosen.startTime || '10:00');
                        setCreateSessionEnd(chosen.endTime || '11:00');
                      }
                    }}
                  >
                    <option value="">Select class</option>
                    {classes.map((c: any) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="reg-field">
                  <span>Date</span>
                  <input
                    type="date"
                    required
                    value={createSessionDate}
                    onChange={(e) => setCreateSessionDate(e.target.value)}
                  />
                </label>
                <label className="reg-field">
                  <span>Start</span>
                  <input
                    type="time"
                    required
                    value={createSessionStart}
                    onChange={(e) => setCreateSessionStart(e.target.value)}
                  />
                </label>
                <label className="reg-field">
                  <span>End</span>
                  <input
                    type="time"
                    required
                    value={createSessionEnd}
                    onChange={(e) => setCreateSessionEnd(e.target.value)}
                  />
                </label>
                {createSessionError && (
                  <p role="alert" className="sadhana-sync-error">
                    {createSessionError}
                  </p>
                )}
                <button className="reg-primary" disabled={createSessionBusy} type="submit">
                  {createSessionBusy ? 'Saving…' : 'Create session'}
                </button>
              </form>
            )}
            {view === 'week' ? (
              <ClassCalendar
                classes={classes}
                start={start}
                sessions={visibleSessions}
                onSession={openCalendarItem}
              />
            ) : view === 'month' ? (
              <MonthCalendar
                month={start}
                sessions={visibleSessions}
                onSession={openCalendarItem}
                showTime={(x: string) => (x === '00:00' ? 'All day' : displayTime(x))}
              />
            ) : (
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Session</th>
                      <th>Date & time</th>
                      <th>Teacher / Programme</th>
                      <th>Mode / Location</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {visibleSessions.map((s: any) => (
                      <tr key={s.id}>
                        <td>
                          <button
                            className="plain-link sadhana-attention-list-name"
                            onClick={() => openCalendarItem(s)}
                          >
                            {s.name}
                            {s.attentionItems?.length > 0 && (
                              <span
                                className="sadhana-record-alert"
                                role="img"
                                aria-label={`Needs attention: ${s.attentionItems.join('; ')}`}
                                title={s.attentionItems.join(' · ')}
                              >
                                <CircleAlert size={16} />
                              </span>
                            )}
                          </button>
                        </td>
                        <td>
                          {ukDate(s.date, { weekday: 'short', day: 'numeric', month: 'short' })},{' '}
                          {s.allDay ? 'All day' : displayTime(s.time)}
                        </td>
                        <td>
                          {s.teacher} · {s.programme}
                        </td>
                        <td>
                          {s.venue}
                          {s.venueId && (
                            <small style={{ display: 'block' }}>{s.venueAddress}</small>
                          )}
                        </td>
                        <td>
                          <Pill tone={s.status === 'Cancelled' ? 'red' : 'green'}>{s.status}</Pill>
                        </td>
                        <td>
                          <button
                            className="icon-only"
                            onClick={() => openCalendarItem(s)}
                            aria-label={`View ${s.name}`}
                          >
                            <ArrowUpRight size={16} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!visibleSessions.length && (
                  <EmptyState
                    title="No sessions this period"
                    detail="Try another month or check that the one-time migration has been applied."
                  />
                )}
              </div>
            )}
            <div className="calendar-footer">
              <span>
                <i className="key-color raaga" /> Raagasudha
              </span>
              <span>
                <i className="key-color sruti" /> Śruti Vedam
              </span>
              <span>
                <i className="key-color cancelled" /> Cancelled
              </span>
              <span>Select any event to view and edit it.</span>
            </div>
          </section>
        </>
      )}
      <style>{`
.sadhana-calendar-tabs{display:flex;align-items:center;gap:5px;width:max-content;max-width:100%;margin:0 0 18px;padding:5px;border:1px solid #dce3ed;border-radius:13px;background:#eef1f6}
.sadhana-calendar-tabs button{display:inline-flex;align-items:center;gap:8px;min-height:38px;padding:8px 14px;border:1px solid transparent;border-radius:9px;background:transparent;color:#5d6e87;font:inherit;font-size:13px;font-weight:600;cursor:pointer}
.sadhana-calendar-tabs button[aria-selected="true"]{border-color:#d5deec;background:#fff;color:#2d486f;box-shadow:0 1px 3px #1b35531a}
.sadhana-calendar-tabs button span{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 5px;border-radius:999px;background:#e9eef6;color:#667792;font-size:11px}
.sadhana-calendar-actions{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px}
.calendar-toolbar.sadhana-calendar-toolbar{display:flex;flex-direction:column;align-items:stretch;gap:12px;padding:14px 20px}
.sadhana-calendar-toolbar-top,.sadhana-calendar-toolbar-bottom{display:flex;align-items:center;justify-content:space-between;gap:12px;min-width:0}
.sadhana-calendar-toolbar-top .week-controls{flex:0 1 auto}
.sadhana-calendar-toolbar-bottom{padding-top:11px;border-top:1px solid #edf0f5}
.sadhana-calendar-toolbar-bottom .sadhana-calendar-class-filter{flex:1;min-width:0}
.sadhana-calendar-toolbar-bottom .sadhana-calendar-class-filter select{flex:1;min-width:150px}
.sadhana-calendar-view-toggle{flex:0 0 auto}
.sadhana-calendar-action{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:36px;padding:7px 12px;border:1px solid #cdd6e5;border-radius:999px;background:#fff;color:#354765;font:inherit;font-size:13px;font-weight:600;line-height:20px;cursor:pointer;white-space:nowrap}
.sadhana-calendar-action:hover{background:#f7f9fc;border-color:#aebbd0}
.sadhana-quick-session{display:grid;grid-template-columns:minmax(200px,2fr) repeat(3,minmax(125px,1fr)) auto;align-items:end;gap:12px;padding:14px 16px;border-bottom:1px solid #e5eaf1;background:#f8fafd}
.sadhana-quick-session .reg-field{margin:0;min-width:0}.sadhana-quick-session .reg-field input,.sadhana-quick-session .reg-field select{min-width:0}
.sadhana-quick-session [role="alert"]{grid-column:1 / -1;margin:0}
.sadhana-quick-session .reg-primary{margin:0;white-space:nowrap}
@media(max-width:900px){.sadhana-quick-session{grid-template-columns:repeat(2,minmax(0,1fr))}.sadhana-quick-session .reg-primary{justify-self:start}}
@media(max-width:720px){.sadhana-calendar-toolbar-top{align-items:flex-start}.sadhana-calendar-view-toggle button{padding:7px 8px;font-size:12px}.sadhana-calendar-toolbar-bottom{align-items:stretch;flex-direction:column}.sadhana-calendar-toolbar-bottom .sadhana-calendar-class-filter select{width:100%;max-width:none}.sadhana-calendar-actions{justify-content:flex-start}}
@media(max-width:560px){.sadhana-calendar-tabs{width:100%}.sadhana-calendar-tabs button{flex:1;justify-content:center;padding:8px 9px}.sadhana-calendar-toolbar{padding:12px}.sadhana-calendar-toolbar-top{flex-direction:column}.sadhana-calendar-view-toggle{align-self:flex-end}.sadhana-calendar-toolbar-bottom .sadhana-calendar-class-filter{align-items:flex-start!important;flex-direction:column;width:100%}.sadhana-calendar-toolbar-bottom .sadhana-calendar-class-filter select{box-sizing:border-box}.sadhana-calendar-actions{justify-content:flex-start;width:100%}.sadhana-quick-session{grid-template-columns:1fr}.sadhana-quick-session [role="alert"]{grid-column:auto}}
/* sadhana-master-status-filter: master-class directory status controls */
.class-roster-list .surface-heading{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.class-roster-list .surface-heading>div:first-child{margin-right:auto}
.sadhana-master-filter-field{display:inline-flex;align-items:center;gap:7px;font-size:12px;font-weight:600;color:#58677e;white-space:nowrap}
.sadhana-master-status-filter{height:37px;min-width:130px;max-width:165px;border-radius:9px;border:1px solid #d5deea;background:#fff;color:#34445e;font-family:inherit;font-size:12px;font-weight:500;padding:7px 28px 7px 11px;cursor:pointer}
.sadhana-master-status-pill{display:inline-flex;align-items:center;justify-content:center;border-radius:999px;padding:4px 9px;font-size:10px;font-weight:700;line-height:1.2;white-space:nowrap;text-transform:capitalize;background:#e7f4ec;color:#257047;border:1px solid #c3e5ce}
.sadhana-master-status-pill.paused{background:#fff3de;color:#8d621c;border-color:#f1d9ab}
.sadhana-master-status-pill.archived{background:#edf0f5;color:#657186;border-color:#dce2eb}
.class-tile .sadhana-tile-end{display:inline-flex;align-items:center;gap:7px;flex-wrap:wrap;justify-content:flex-end}
@media(max-width:540px){.sadhana-master-filter-field{width:100%}.sadhana-master-status-filter{flex:1;max-width:none}}
`}</style>
      {visibleSection === 'classes' && (
        <section className="surface class-roster-list">
          <div className="surface-heading">
            <div>
              <h2>Master classes</h2>
              <p>Browse classes, teachers and locations.</p>
            </div>
            <label className="sadhana-master-filter-field sadhana-master-class-filter">
              <span>Class</span>
              <select
                aria-label="Filter master directory by class"
                value={selectedCalendarClass}
                onChange={(e) => setSelectedCalendarClass(e.target.value)}
              >
                <option value="">All classes</option>
                {orderedCalendarClasses.map((c: any) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="sadhana-master-filter-field">
              <span>Status</span>
              <select
                className="sadhana-master-status-filter"
                aria-label="Filter master classes by status"
                value={masterStatusFilter}
                onChange={(e) =>
                  setMasterStatusFilter(e.target.value as 'all' | 'active' | 'paused' | 'archived')
                }
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="paused">Paused</option>
                <option value="archived">Archived</option>
              </select>
            </label>
            <label className="class-list-search">
              <Search size={15} />
              <input
                aria-label="Search classes"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search classes"
              />
            </label>
          </div>
          <div className="class-card-grid">
            {classes
              .filter((c) => !selectedCalendarClass || c.id === selectedCalendarClass)
              .filter(
                (c) =>
                  masterStatusFilter === 'all' ||
                  (c.lifecycleStatus || 'active') === masterStatusFilter,
              )
              .filter((c) =>
                `${c.name} ${c.teacher} ${c.location}`.toLowerCase().includes(search.toLowerCase()),
              )
              .map((c) => {
                const issues = scheduleAttentionIssues(c, knownVenueIds);
                return (
                  <button className="class-tile" key={c.id} onClick={() => openMaster(c)}>
                    <span className="tile-top">
                      <span className="class-mark">
                        <GraduationCap size={19} />
                      </span>
                      <span className="sadhana-tile-end">
                        <span
                          className={`sadhana-master-status-pill ${c.lifecycleStatus || 'active'}`}
                        >
                          {c.lifecycleStatus === 'paused'
                            ? 'Paused'
                            : c.lifecycleStatus === 'archived'
                              ? 'Archived'
                              : 'Active'}
                        </span>
                        {issues.length > 0 && (
                          <span
                            className="sadhana-record-alert"
                            role="img"
                            aria-label={`Needs attention: ${issues.join('; ')}`}
                            title={issues.join(' · ')}
                          >
                            <CircleAlert size={18} />
                          </span>
                        )}
                        <ArrowUpRight size={16} />
                      </span>
                    </span>
                    <strong>{c.name}</strong>
                    <small>
                      {displayTime(c.startTime)} – {displayTime(c.endTime)} ·{' '}
                      {classTimeZoneLabel(classTimeZone(c))}
                    </small>
                    <span className="class-tile-meta">
                      {c.teacher || 'Teacher unassigned'} · {c.mode}
                    </span>
                    <small>{venues.find((v: any) => v.id === c.venueId)?.name || c.location}</small>
                    <span className="tile-foot">
                      {records.filter((x) => x.classId === c.id).length} sessions{' '}
                      <span>
                        View details <ArrowRight size={14} />
                      </span>
                    </span>
                  </button>
                );
              })}
          </div>
          {!classes.length && (
            <EmptyState
              title="No master classes imported"
              detail="They will appear when the one-time import is complete."
            />
          )}
        </section>
      )}
      {isTeacher && calendarSection === 'reminders' && (
        <PracticeReminderSettings
          cloud={cloud}
          institutions={classReminderInstitutions}
          classRecords={classes}
          audience="teacher"
        />
      )}
      {isTeacher && calendarSection === 'communications' && (
        <CommsPage workspace={workspace} cloud={cloud} teacherMode />
      )}
      <ManagedEvents
        cloud={cloud}
        workspace={workspace}
        isTeacher={isTeacher}
        venues={venues}
        openRequest={eventOpen}
        onAddVenue={onAddVenue}
        onClose={() => setEventOpen(null)}
        onChanged={async () => {
          setRefreshCounter((n) => n + 1);
        }}
      />
      {master && (
        <div className="reg-shade">
          <section
            className="reg-modal sadhana-master-editor"
            role="dialog"
            aria-modal="true"
            aria-label={editingMaster ? 'Edit master class' : 'Class details'}
          >
            <style>{`
.sadhana-master-editor .sadhana-lifecycle-panel{border:1px solid #dfe5ee;border-radius:12px;padding:16px;margin:18px 0 12px;display:grid;gap:14px;background:#fff}
.sadhana-master-editor .sadhana-lifecycle-heading{display:flex;justify-content:space-between;align-items:start;gap:12px}
.sadhana-master-editor .sadhana-lifecycle-heading strong{font-size:15px;font-weight:700;color:#29364b}
.sadhana-master-editor .sadhana-lifecycle-heading p{font-size:12px;line-height:1.55;color:#697791;margin:5px 0 0}
.sadhana-master-editor .sadhana-lifecycle-badge{font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;padding:6px 10px;border-radius:999px;background:#eaf0fa;color:#465e89;white-space:nowrap}
.sadhana-master-editor .sadhana-lifecycle-badge.paused{background:#fff3df;color:#8f6220}
.sadhana-master-editor .sadhana-lifecycle-badge.archived{background:#f4e8eb;color:#995060}
.sadhana-master-editor .sadhana-lifecycle-actions{display:flex;gap:8px;flex-wrap:wrap}
.sadhana-master-editor .sadhana-lifecycle-actions button{font-size:12px!important;min-height:36px;padding:8px 13px!important;margin:0!important}
.sadhana-master-editor .sadhana-lifecycle-confirm{display:grid;gap:12px;border-top:1px solid #e7ebf2;padding-top:14px}
.sadhana-master-editor .sadhana-lifecycle-confirm strong{font-size:13px;color:#2d3b50}
.sadhana-master-editor .sadhana-lifecycle-confirm p{font-size:12px;line-height:1.5;color:#697791;margin:5px 0 0}
.sadhana-master-editor .sadhana-lifecycle-confirm-actions{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}
.sadhana-master-editor .sadhana-lifecycle-confirm-actions button{font-size:12px!important;min-height:36px;padding:8px 12px!important;margin:0!important}
.sadhana-master-editor .sadhana-master-footer{display:flex!important;justify-content:space-between!important;align-items:center!important;gap:10px!important;flex-wrap:wrap!important;margin-top:18px!important;padding-top:16px;border-top:1px solid #e7ebf2}
.sadhana-master-editor .sadhana-master-footer-right{display:flex;gap:8px;margin-left:auto}
.sadhana-master-editor .sadhana-master-footer button{font-size:12px!important;min-height:38px!important;padding:8px 12px!important;margin:0!important;width:auto!important;flex:0 1 auto!important;white-space:nowrap}
@media(max-width:480px){.sadhana-master-editor .sadhana-master-footer>.reg-danger{width:100%!important}.sadhana-master-editor .sadhana-master-footer-right{width:100%;display:grid;grid-template-columns:1fr 1fr}.sadhana-master-editor .sadhana-master-footer-right button{width:100%!important}}
`}</style>
            <div className="reg-modal-head">
              <div>
                <h2>{editingMaster ? 'Edit master class' : 'Class details'}</h2>
                <p>
                  {master.name} <Pill>{classTimeZoneLabel(classTimeZone(master))}</Pill>
                </p>
              </div>
              <button className="reg-icon-btn" onClick={() => setMaster(null)} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="sadhana-class-tabs" role="tablist" aria-label="Class details sections">
              <button
                type="button"
                role="tab"
                aria-selected={classDetailsTab === 'details'}
                onClick={() => setClassDetailsTab('details')}
              >
                Class details
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={classDetailsTab === 'roster'}
                onClick={() => setClassDetailsTab('roster')}
              >
                Student roster ({classRoster.length})
              </button>
            </div>
            {classDetailsTab === 'roster' ? (
              <section
                className="sadhana-class-roster"
                role="tabpanel"
                aria-label="Class student roster"
              >
                <input
                  aria-label="Search class roster"
                  placeholder="Search by student or roll number"
                  value={rosterSearch}
                  onChange={(e) => setRosterSearch(e.target.value)}
                />
                {classSwaraMitraError && <p role="alert">{classSwaraMitraError}</p>}
                {classRosterError ? (
                  <p role="alert">{classRosterError}</p>
                ) : (
                  <div className="sadhana-roster-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Roll number</th>
                          <th>Student</th>
                          <th className="sadhana-notifications-heading">Notifications</th>
                        </tr>
                      </thead>
                      <tbody>
                        {classRoster
                          .filter(({ student }: any) =>
                            `${student?.name || ''} ${student?.rollNumber || ''}`
                              .toLowerCase()
                              .includes(rosterSearch.toLowerCase()),
                          )
                          .map(({ enrolment, student }: any) => {
                            const setting = classSwaraMitraPreferences[enrolment.studentId];
                            return (
                              <tr key={enrolment.id}>
                                <td>{student?.rollNumber || '—'}</td>
                                <td>{student?.name || 'Student record unavailable'}</td>
                                <td className="sadhana-notifications-cell">
                                  <label
                                    className={`sadhana-swaramitra-toggle${setting?.whatsappAllowed ? '' : ' is-unallowed'}`}
                                  >
                                    <input
                                      type="checkbox"
                                      aria-label={`SwaraMitra notifications for ${student?.name || student?.rollNumber || 'student'}`}
                                      checked={setting?.whatsappAllowed === true}
                                      disabled={
                                        classSwaraMitraLoading ||
                                        !setting ||
                                        Boolean(classSwaraMitraBusyId)
                                      }
                                      onChange={(event) =>
                                        void updateClassSwaraMitraPreference(
                                          enrolment.studentId,
                                          event.target.checked,
                                        )
                                      }
                                    />
                                  </label>
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                    {!classRoster.length && <p>No current enrolments found.</p>}
                  </div>
                )}
              </section>
            ) : (
              <form
                className="reg-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (editingMaster) void saveMaster();
                }}
              >
                {scheduleAttentionIssues(master, knownVenueIds).length > 0 && (
                  <div className="sadhana-record-issues" role="note">
                    <CircleAlert size={18} />
                    <div>
                      <strong>Class details need attention</strong>
                      <ul>
                        {scheduleAttentionIssues(master, knownVenueIds).map((issue) => (
                          <li key={issue}>{issue}</li>
                        ))}
                      </ul>
                      <small>
                        Based on saved details. The warning clears after the correction is saved and
                        refreshed.
                      </small>
                    </div>
                  </div>
                )}
                {(
                  [
                    'name',
                    'programme',
                    'teacher',
                    'mode',
                    'location',
                    'startTime',
                    'endTime',
                    ...(master.recurrence?.frequency === 'weekly' ? ['weekday' as const] : []),
                  ] as const
                ).map((k) => (
                  <label key={k} className="sadhana-edit-field">
                    <span>
                      {k === 'startTime' || k === 'endTime'
                        ? `${masterFieldLabels[k]} (${classTimeZoneLabel(classTimeZone(master))})`
                        : masterFieldLabels[k] || k}
                    </span>
                    {k === 'teacher' && !isTeacher && editingMaster ? (
                      <select
                        aria-label="Assigned registered teacher"
                        value={
                          masterForm.teacherId ||
                          matchingRegistryTeacher(masterForm.teacher || '', registeredTeachers)
                            ?.id ||
                          ''
                        }
                        onChange={(e) => {
                          const t = registeredTeachers.find((t) => t.id === e.target.value);
                          setMasterReview(false);
                          setMasterForm((v: any) => ({
                            ...v,
                            teacher: t?.displayName || '',
                            teacherId: t?.id || '',
                          }));
                        }}
                      >
                        <option value="">Choose registered teacher</option>
                        {registeredTeachers.map((t) => (
                          <option value={t.id} key={t.id}>
                            {t.displayName}
                          </option>
                        ))}
                      </select>
                    ) : k === 'programme' && !isTeacher && editingMaster ? (
                      <select
                        aria-label="Programme"
                        value={masterForm.programme || ''}
                        onChange={(e) => {
                          setMasterReview(false);
                          setMasterForm((v: any) => ({ ...v, programme: e.target.value }));
                        }}
                      >
                        {[
                          ...new Set([
                            masterForm.programme,
                            ...records
                              .filter((record: any) => record.institution === master.institution)
                              .map((record: any) => record.programme)
                              .filter((value: any) => typeof value === 'string' && value.trim()),
                          ]),
                        ]
                          .filter(Boolean)
                          .map((programme: any) => (
                            <option key={programme} value={programme}>
                              {programme}
                            </option>
                          ))}
                      </select>
                    ) : k === 'mode' && !isTeacher && editingMaster ? (
                      <select
                        aria-label="Delivery mode"
                        value={masterForm.mode || ''}
                        onChange={(e) => {
                          const mode = e.target.value;
                          setMasterReview(false);
                          setMasterForm((v: any) => ({
                            ...v,
                            mode,
                            location:
                              mode.toLocaleLowerCase() === 'online'
                                ? 'Online'
                                : v.location?.toLocaleLowerCase() === 'online'
                                  ? physicalLocation
                                  : v.location,
                          }));
                        }}
                      >
                        {['In person', 'Online'].map((mode) => (
                          <option key={mode} value={mode}>
                            {mode}
                          </option>
                        ))}
                      </select>
                    ) : k === 'weekday' && !isTeacher && editingMaster ? (
                      <select
                        aria-label="Weekly class day"
                        value={masterForm.weekday || ''}
                        onChange={(e) => {
                          setMasterReview(false);
                          setMasterForm((v: any) => ({ ...v, weekday: e.target.value }));
                        }}
                      >
                        {[
                          'Sunday',
                          'Monday',
                          'Tuesday',
                          'Wednesday',
                          'Thursday',
                          'Friday',
                          'Saturday',
                        ].map((day, index) => (
                          <option key={day} value={String(index)}>
                            {day}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        readOnly={
                          !editingMaster ||
                          isTeacher ||
                          (k === 'location' && masterForm.mode?.toLocaleLowerCase() === 'online')
                        }
                        type={k === 'startTime' || k === 'endTime' ? 'time' : 'text'}
                        maxLength={k === 'location' ? 300 : 120}
                        value={
                          k === 'weekday' && !editingMaster
                            ? weekdayName(masterForm[k])
                            : masterForm[k] || ''
                        }
                        onChange={(e) => {
                          setMasterReview(false);
                          if (k === 'location') setPhysicalLocation(e.target.value);
                          setMasterForm((v: any) => ({ ...v, [k]: e.target.value }));
                        }}
                      />
                    )}
                  </label>
                ))}
                <label className="sadhana-edit-field">
                  <span>Effective from</span>
                  <input
                    type="date"
                    value={seriesFrom}
                    onChange={(e) => {
                      setMasterReview(false);
                      setSeriesFrom(e.target.value);
                    }}
                    readOnly={!editingMaster || isTeacher}
                  />
                </label>
                {!isTeacher &&
                  editingMaster &&
                  (master.institution === 'raaga' || master.institution === 'sruti') && (
                    <SwaraMitraAudience
                      cloud={cloud}
                      institution={master.institution}
                      classId={master.id}
                      draft={masterWhatsAppDraft}
                      suggestedMessage={masterNoticeMessage(master, masterForm, seriesFrom)}
                      disabled={!masterHasChanges}
                      disabledHint="Make a class change to enable an optional WhatsApp update. Only students who allow WhatsApp will receive it."
                      onDraftChange={(draft) => {
                        const suggestedMessage = masterNoticeMessage(
                          master,
                          masterForm,
                          seriesFrom,
                        );
                        setMasterWhatsAppDraft({
                          ...draft,
                          message: draft.message === suggestedMessage ? '' : draft.message,
                        });
                      }}
                    />
                  )}
                {saveError && (
                  <p role="alert" className="sadhana-sync-error">
                    {saveError}
                  </p>
                )}
                {masterReview && baselineLinkOnly && (
                  <div className="sadhana-inline-review" role="status">
                    <CircleAlert size={19} />
                    <div>
                      <strong>Review teacher link</strong>
                      <p>
                        Link {linkedRegistryTeacher?.displayName} to {master.name}? This stores the
                        teacher identity only. No dated sessions or teacher names will change.
                      </p>
                      <button
                        type="button"
                        className="sadhana-review-back"
                        onClick={() => setMasterReview(false)}
                      >
                        Back to editing
                      </button>
                    </div>
                  </div>
                )}
                {!isTeacher && editingMaster && (
                  <section className="sadhana-lifecycle-panel" aria-label="Class lifecycle">
                    <div className="sadhana-lifecycle-heading">
                      <div>
                        <strong>Class lifecycle</strong>
                        <p>
                          <b>Active</b> — classes run as scheduled. <b>Paused</b> — temporarily on
                          hold; resume when ready. <b>Archived</b> — finished or discontinued;
                          hidden from the active calendar. History is retained.
                        </p>
                      </div>
                      <span
                        className={`sadhana-lifecycle-badge ${master.lifecycleStatus || 'active'}`}
                      >
                        {master.lifecycleStatus || 'active'}
                      </span>
                    </div>
                    <div className="sadhana-lifecycle-actions">
                      {master.lifecycleStatus === 'paused' ||
                      master.lifecycleStatus === 'archived' ? (
                        <button
                          type="button"
                          className="reg-secondary"
                          disabled={lifecycleBusy}
                          onClick={() => void updateLifecycle('active')}
                        >
                          {master.lifecycleStatus === 'archived' ? 'Restore class' : 'Resume class'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="reg-secondary"
                          disabled={lifecycleBusy}
                          onClick={() => setLifecycleConfirm('paused')}
                        >
                          Pause class
                        </button>
                      )}
                      {master.lifecycleStatus !== 'archived' && (
                        <button
                          type="button"
                          className="reg-secondary"
                          disabled={lifecycleBusy}
                          onClick={() => setLifecycleConfirm('archived')}
                        >
                          Archive class
                        </button>
                      )}
                    </div>
                    {lifecycleConfirm && (
                      <div
                        className="sadhana-lifecycle-confirm"
                        role="group"
                        aria-label="Confirm class status"
                      >
                        <div>
                          <strong>
                            {lifecycleConfirm === 'paused'
                              ? 'Pause this class?'
                              : 'Archive this class?'}
                          </strong>
                          <p>
                            {lifecycleConfirm === 'paused'
                              ? 'Upcoming sessions will show as paused. Existing records are retained.'
                              : 'Future sessions will be hidden from the active calendar. You can restore them later.'}
                          </p>
                        </div>
                        <div className="sadhana-lifecycle-confirm-actions">
                          <button
                            type="button"
                            className="reg-secondary"
                            onClick={() => setLifecycleConfirm(null)}
                            disabled={lifecycleBusy}
                          >
                            Go back
                          </button>
                          <button
                            type="button"
                            className="reg-primary"
                            disabled={lifecycleBusy}
                            onClick={() => void updateLifecycle(lifecycleConfirm)}
                          >
                            {lifecycleBusy
                              ? 'Saving…'
                              : lifecycleConfirm === 'paused'
                                ? 'Confirm pause'
                                : 'Confirm archive'}
                          </button>
                        </div>
                      </div>
                    )}
                    {lifecycleError && (
                      <p role="alert" className="sadhana-sync-error">
                        {lifecycleError}
                      </p>
                    )}
                  </section>
                )}
                {masterDeleteError && (
                  <p className="sadhana-sync-error" role="alert">
                    {masterDeleteError}
                  </p>
                )}
                <div className="reg-modal-actions sadhana-master-footer">
                  {!isTeacher && editingMaster && (
                    <button
                      type="button"
                      className="reg-danger"
                      disabled={masterDeleteBusy}
                      onClick={() => void reviewMasterDeletion()}
                    >
                      <Trash2 size={15} /> Delete master class
                    </button>
                  )}
                  <div className="sadhana-master-footer-right">
                    <button type="button" className="reg-secondary" onClick={() => setMaster(null)}>
                      Cancel
                    </button>
                    {!isTeacher && !editingMaster && (
                      <button
                        type="button"
                        className="reg-primary"
                        onClick={() => setEditingMaster(true)}
                      >
                        Edit class
                      </button>
                    )}
                    {!isTeacher && editingMaster && (
                      <button type="submit" className="reg-primary" disabled={saving}>
                        {saving
                          ? 'Saving…'
                          : baselineLinkOnly
                            ? masterReview
                              ? 'Confirm teacher link'
                              : 'Review teacher link'
                            : 'Save changes'}
                      </button>
                    )}
                  </div>
                </div>
              </form>
            )}
          </section>
        </div>
      )}
      {master && masterDeleteReview && (
        <div
          className="reg-shade sadhana-master-delete-overlay"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !masterDeleteBusy) setMasterDeleteReview(null);
          }}
        >
          <section
            className="reg-modal sadhana-master-delete-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="master-delete-title"
            aria-describedby="master-delete-message"
          >
            <div className="reg-modal-head">
              <div>
                <h2 id="master-delete-title">Delete master class?</h2>
                <p>Administrator action · Permanent deletion</p>
              </div>
              <button
                type="button"
                className="reg-icon-btn"
                onClick={() => setMasterDeleteReview(null)}
                disabled={masterDeleteBusy}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            <div className="sadhana-master-delete-content">
              <strong>{masterDeleteReview.name}</strong>
              <div className="sadhana-master-delete-summary">
                <span>Master class</span>
                <strong>1</strong>
                <span>Scheduled sessions</span>
                <strong>{masterDeleteReview.sessionCount}</strong>
                <span>Recurring rules</span>
                <strong>{masterDeleteReview.ruleCount}</strong>
              </div>
              <p id="master-delete-message">
                <CircleAlert size={17} /> This removes the master class, all its listed dated
                sessions and recurring rules. It cannot be undone.
              </p>
              {masterDeleteReview.dates.length > 0 && (
                <details>
                  <summary>View session dates</summary>
                  <div className="sadhana-master-delete-dates">
                    {masterDeleteReview.dates.map((d: string, i: number) => (
                      <span key={d + i}>{d}</span>
                    ))}
                  </div>
                </details>
              )}
            </div>
            <div className="sadhana-master-delete-buttons">
              <button
                type="button"
                className="reg-secondary"
                disabled={masterDeleteBusy}
                onClick={() => setMasterDeleteReview(null)}
              >
                Keep class
              </button>
              <button
                type="button"
                className="reg-danger"
                disabled={masterDeleteBusy}
                onClick={() => void confirmMasterDeletion()}
              >
                <Trash2 size={15} />
                {masterDeleteBusy ? 'Deleting…' : 'Delete class & sessions'}
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
