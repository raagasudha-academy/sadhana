import { Fragment, useCallback, useEffect, useState } from 'react';
import { BellRing, CalendarDays, Clock3, Eye, LoaderCircle, Save } from 'lucide-react';
import type { ScheduleRecord } from '../api/sadhanaClient';
import { WhatsAppIcon } from './WhatsAppIcon';
import { classTimeZone, classTimeZoneLabel } from '../classTimeZones';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DEFAULT_MESSAGE =
  'A friendly practice reminder from your class. Take a little time to practise today, then log your practice in Sadhana.';
const DEFAULT_ATTENDANCE_MESSAGE =
  '⏰ *{academy} · {className}*\nYour class is {reminderLead}.\n*{date} · {timeRange} {timeZone}*\nLocation: {location}\nSee you there!';
const LEGACY_DEFAULT_ATTENDANCE_MESSAGE =
  'A reminder for your {className} class. Please check Sadhana for the latest details.';

type ReminderDraft = {
  enabled: boolean;
  attendanceEnabled: boolean;
  attendanceLeadHours: number;
  attendanceSendWhatsApp: boolean;
  attendanceMessage: string;
  daysOfWeek: number[];
  time: string;
  sendWhatsApp: boolean;
  message: string;
  version?: number;
};

const defaultDraft = (): ReminderDraft => ({
  enabled: false,
  attendanceEnabled: true,
  attendanceLeadHours: 24,
  attendanceSendWhatsApp: false,
  attendanceMessage: DEFAULT_ATTENDANCE_MESSAGE,
  daysOfWeek: [0],
  time: '18:00',
  sendWhatsApp: false,
  message: DEFAULT_MESSAGE,
  version: 0,
});

function todayInZone(timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function formatSessionDate(date: string, timeZone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
    .format(new Date(`${date}T12:00:00Z`))
    .replace(',', '');
}

function formatSessionTimeRange(startTime?: string, endTime?: string) {
  const formatTime = (time: string) => {
    const [hour, minute] = time.split(':').map(Number);
    return {
      time: `${hour % 12 || 12}:${String(minute).padStart(2, '0')}`,
      period: hour < 12 ? 'am' : 'pm',
    };
  };
  if (!startTime) return 'Time to be confirmed';
  const start = formatTime(startTime);
  if (!endTime) return `${start.time} ${start.period}`;
  const end = formatTime(endTime);
  return start.period === end.period
    ? `${start.time}–${end.time} ${end.period}`
    : `${start.time} ${start.period}–${end.time} ${end.period}`;
}

function renderWhatsAppPreview(message: string) {
  return message.split(/(\*[^*]+\*)/g).map((part, index) => {
    const isBold = part.startsWith('*') && part.endsWith('*') && part.length > 2;
    return isBold ? (
      <strong key={index}>{part.slice(1, -1)}</strong>
    ) : (
      <Fragment key={index}>{part}</Fragment>
    );
  });
}

export function PracticeReminderSettings({
  cloud,
  institutions,
  classRecords,
  audience = 'admin',
}: any) {
  const [classes, setClasses] = useState<ScheduleRecord[]>([]);
  const [sessions, setSessions] = useState<ScheduleRecord[]>([]);
  const [drafts, setDrafts] = useState<Record<string, ReminderDraft>>({});
  const [dirtyKeys, setDirtyKeys] = useState<Set<string>>(() => new Set());
  const [expanded, setExpanded] = useState('');
  const [editingMessage, setEditingMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!cloud?.api || !institutions?.length) return;
    setLoading(true);
    setError('');
    try {
      const results = await Promise.all(
        institutions.map(async (institution: string) => {
          const reminders = await cloud.api.listSwaraMitraPracticeReminders(institution);
          const schedule = await cloud.api.listSchedule(institution);
          const rows = classRecords
            ? classRecords.filter(
                (record: ScheduleRecord) =>
                  record.institution === institution &&
                  record.recordType === 'class' &&
                  record.lifecycleStatus !== 'archived',
              )
            : schedule.records.filter(
                (record: ScheduleRecord) =>
                  record.recordType === 'class' && record.lifecycleStatus !== 'archived',
              );
          return { rows, reminders: reminders.records || [], sessions: schedule.records };
        }),
      );
      const allClasses = results.flatMap((result) => result.rows);
      const allDrafts: Record<string, ReminderDraft> = {};
      for (const result of results) {
        for (const record of result.reminders) {
          allDrafts[`${record.institution}:${record.classId}`] = {
            enabled: record.enabled,
            attendanceEnabled: record.attendanceEnabled !== false,
            attendanceLeadHours: record.attendanceLeadHours || 24,
            attendanceSendWhatsApp: record.attendanceSendWhatsApp === true,
            attendanceMessage:
              !record.attendanceMessage ||
              record.attendanceMessage === LEGACY_DEFAULT_ATTENDANCE_MESSAGE
                ? DEFAULT_ATTENDANCE_MESSAGE
                : record.attendanceMessage,
            daysOfWeek: record.daysOfWeek,
            time: record.time,
            sendWhatsApp: record.sendWhatsApp,
            message: record.message || DEFAULT_MESSAGE,
            version: record.version,
          };
        }
      }
      setClasses(allClasses.sort((a, b) => a.name.localeCompare(b.name)));
      setSessions(
        results
          .flatMap((result) => result.sessions)
          .filter((row) => row.recordType === 'class-session'),
      );
      setDrafts(allDrafts);
      setDirtyKeys(new Set());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load practice reminders.');
    } finally {
      setLoading(false);
    }
  }, [cloud?.api, institutions, classRecords]);

  useEffect(() => {
    void load();
  }, [load]);

  const changeDraft = (key: string, patch: Partial<ReminderDraft>) => {
    const [institution, classId] = key.split(':');
    setDrafts((current) => ({
      ...current,
      [key]: { ...(current[key] || defaultDraft()), ...patch },
    }));
    setDirtyKeys((current) => new Set(current).add(key));
    if (institution && classId) setNotice('');
  };

  const save = async (record: ScheduleRecord) => {
    const key = `${record.institution}:${record.id}`;
    const draft = drafts[key] || defaultDraft();
    setSaving(key);
    setError('');
    setNotice('');
    try {
      const result = await cloud.api.saveSwaraMitraPracticeReminder(record.institution, {
        classId: record.id,
        enabled: draft.enabled,
        attendanceEnabled: draft.attendanceEnabled,
        attendanceLeadHours: draft.attendanceLeadHours,
        attendanceSendWhatsApp: draft.attendanceSendWhatsApp,
        attendanceMessage: draft.attendanceMessage,
        daysOfWeek: draft.daysOfWeek,
        time: draft.time,
        sendWhatsApp: draft.sendWhatsApp,
        message: draft.message,
        expectedVersion: draft.version ?? 0,
      });
      const saved = result.record;
      setDrafts((current) => ({
        ...current,
        [key]: { ...draft, version: saved.version },
      }));
      setDirtyKeys((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
      setNotice(`Reminder settings saved for ${record.name}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save reminder settings.');
    } finally {
      setSaving('');
    }
  };

  return (
    <section
      className={`surface swara-practice-reminders swara-practice-reminders--${audience}`}
      aria-labelledby="practice-reminders-title"
    >
      <div className="swara-practice-reminders__heading">
        <div className="swara-practice-reminders__icon" aria-hidden="true">
          <BellRing size={19} />
        </div>
        <div>
          <h2 id="practice-reminders-title">
            {audience === 'teacher' ? 'Your class reminders' : 'Reminder schedules'}
          </h2>
          <p>
            {audience === 'teacher'
              ? 'Manage reminders for classes assigned to you. In-app notices stay on; WhatsApp follows each student’s permission.'
              : 'Choose attendance and practice reminders for each class. In-app notices stay on; WhatsApp follows each student’s permission.'}
          </p>
        </div>
        {!loading && classes.length > 0 && (
          <span className="swara-practice-reminders__count">
            {classes.length} {classes.length === 1 ? 'class' : 'classes'}
          </span>
        )}
      </div>
      {error && (
        <p className="swara-history-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="swara-practice-reminders__saved" role="status">
          {notice}
        </p>
      )}
      {!cloud?.api ? (
        <p className="swara-history-empty">
          Sign in as an academy administrator to manage schedules.
        </p>
      ) : loading && classes.length === 0 ? (
        <p className="swara-history-empty" role="status">
          <LoaderCircle size={15} className="swara-spin" /> Loading class schedules…
        </p>
      ) : classes.length === 0 ? (
        <p className="swara-history-empty">No active master classes found.</p>
      ) : (
        <div className="swara-practice-reminders__list">
          {classes.map((record) => {
            const key = `${record.institution}:${record.id}`;
            const draft = drafts[key] || defaultDraft();
            const sessionTimeZone = classTimeZone(record);
            const days = [...draft.daysOfWeek]
              .sort((a, b) => a - b)
              .map((day) => WEEKDAYS[day])
              .join(', ');
            const activeReminderLabels = [
              draft.attendanceEnabled ? `Attendance · ${draft.attendanceLeadHours}h` : '',
              draft.enabled ? `Practice · ${days || 'no days'} at ${draft.time}` : '',
            ].filter(Boolean);
            const nextActiveSession = sessions
              .filter(
                (session) =>
                  session.classId === record.id &&
                  session.institution === record.institution &&
                  !!session.date &&
                  session.date >= todayInZone(sessionTimeZone),
              )
              .sort((a, b) => String(a.date).localeCompare(String(b.date)))
              .find((session) => session.status !== 'cancelled');
            const sessionDate = nextActiveSession?.date
              ? formatSessionDate(nextActiveSession.date, sessionTimeZone)
              : '';
            const sessionLocation = nextActiveSession?.location?.trim() || '';
            const rawAttendanceTemplate =
              !draft.attendanceMessage ||
              draft.attendanceMessage === LEGACY_DEFAULT_ATTENDANCE_MESSAGE
                ? DEFAULT_ATTENDANCE_MESSAGE
                : draft.attendanceMessage;
            const attendanceTemplate =
              sessionTimeZone === 'Asia/Kolkata'
                ? rawAttendanceTemplate.replace(/4(?:[.:]00)?\s*pm\s*IST/gi, '{timeRange} IST')
                : rawAttendanceTemplate;
            const attendanceLead =
              draft.attendanceLeadHours === 24
                ? 'tomorrow'
                : `in ${draft.attendanceLeadHours} hours`;
            const replacedAttendanceTemplate = attendanceTemplate
              .replaceAll('{className}', nextActiveSession?.name || record.name)
              .replaceAll('{date}', sessionDate || 'Date to be confirmed')
              .replaceAll(
                '{timeRange}',
                formatSessionTimeRange(nextActiveSession?.startTime, nextActiveSession?.endTime),
              )
              .replaceAll('{time}', nextActiveSession?.startTime || 'Time to be confirmed')
              .replaceAll('{endTime}', nextActiveSession?.endTime || '')
              .replaceAll(
                '{timeZone}',
                classTimeZoneLabel(sessionTimeZone, nextActiveSession?.date),
              )
              .replaceAll('{location}', sessionLocation)
              .replaceAll('{reminderLead}', attendanceLead)
              .replaceAll('{academy}', record.institution === 'sruti' ? 'Śruti' : 'Raaga Sudha')
              .split('\n')
              .filter((line) => line.trim() !== 'Location:')
              .join('\n');
            const hasDate = attendanceTemplate.includes('{date}');
            const hasTime =
              attendanceTemplate.includes('{timeRange}') || attendanceTemplate.includes('{time}');
            const sessionDetails = [
              !hasDate ? sessionDate || 'Date to be confirmed' : '',
              !hasTime
                ? `Class time: ${formatSessionTimeRange(nextActiveSession?.startTime, nextActiveSession?.endTime)} ${classTimeZoneLabel(sessionTimeZone, nextActiveSession?.date)}`
                : '',
              sessionLocation && !attendanceTemplate.includes('{location}')
                ? `Location: ${sessionLocation}`
                : '',
              !attendanceTemplate.includes('{reminderLead}')
                ? `This class is in ${draft.attendanceLeadHours} hours.`
                : '',
            ].filter(Boolean);
            const renderedAttendanceMessage = [replacedAttendanceTemplate, ...sessionDetails]
              .filter(Boolean)
              .join('\n');
            return (
              <article className="swara-practice-reminder" key={key}>
                <div className="swara-practice-reminder__summary">
                  <div className="swara-practice-reminder__class">
                    <strong>{record.name}</strong>
                    <span className="swara-practice-reminder__academy">
                      {record.institution === 'sruti' ? 'Śruti' : 'Raaga Sudha'}
                    </span>
                    <span className="swara-practice-reminder__status">
                      {activeReminderLabels.join(' · ') || 'Reminders off'}
                    </span>
                  </div>
                  {dirtyKeys.has(key) && (
                    <span className="swara-practice-reminder__unsaved" role="status">
                      Unsaved changes
                    </span>
                  )}
                  <button
                    type="button"
                    className="swara-admin-button swara-practice-reminder__edit"
                    onClick={() => {
                      if (expanded === key) {
                        setExpanded('');
                        return;
                      }
                      setExpanded(key);
                    }}
                  >
                    {expanded === key ? 'Close editor' : 'Edit reminders'}
                  </button>
                </div>
                {expanded === key && (
                  <div className="swara-practice-reminder__form">
                    <div className="swara-practice-reminder__layout">
                      <div className="swara-practice-reminder__editor">
                        <section className="swara-practice-reminder__settings-card">
                          <div className="swara-practice-reminder__card-heading">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={draft.attendanceEnabled}
                              aria-label={`Attendance reminder for ${record.name}`}
                              className={`swara-practice-reminder__switch ${draft.attendanceEnabled ? 'is-on' : ''}`}
                              onClick={() =>
                                changeDraft(key, { attendanceEnabled: !draft.attendanceEnabled })
                              }
                            >
                              <span className="swara-sr-only">Attendance reminder</span>
                              <span />
                            </button>
                            <div>
                              <strong>Before class reminder</strong>
                              <span>Send a reminder before the class starts.</span>
                            </div>
                          </div>
                          <div className="swara-practice-reminder__card-controls">
                            <label className="swara-practice-reminder__lead-time">
                              <Clock3 size={17} aria-hidden="true" />
                              <span>Send</span>
                              <select
                                aria-label={`Attendance reminder lead time for ${record.name}`}
                                value={draft.attendanceLeadHours}
                                disabled={!draft.attendanceEnabled}
                                onChange={(event) =>
                                  changeDraft(key, {
                                    attendanceLeadHours: Number(event.target.value),
                                  })
                                }
                              >
                                {[2, 6, 12, 24].map((hours) => (
                                  <option key={hours} value={hours}>
                                    {hours === 24 ? '24 hours before' : `${hours} hours before`}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <div className="swara-practice-reminder__whatsapp">
                              <span className="swara-practice-reminder__switch-label">
                                <WhatsAppIcon size={19} className="whatsapp-brand-icon" />
                                Send via WhatsApp
                              </span>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={draft.attendanceSendWhatsApp}
                                aria-label={`Attendance WhatsApp reminder for ${record.name}`}
                                className={`swara-practice-reminder__switch ${draft.attendanceSendWhatsApp ? 'is-on' : ''}`}
                                disabled={!draft.attendanceEnabled}
                                onClick={() =>
                                  changeDraft(key, {
                                    attendanceSendWhatsApp: !draft.attendanceSendWhatsApp,
                                  })
                                }
                              >
                                <span />
                              </button>
                            </div>
                            {draft.attendanceSendWhatsApp && (
                              <label className="swara-practice-reminder__message">
                                <span>Before-class WhatsApp message</span>
                                <textarea
                                  className="swara-practice-reminder__message-input"
                                  maxLength={500}
                                  rows={2}
                                  value={draft.attendanceMessage}
                                  onChange={(event) =>
                                    changeDraft(key, { attendanceMessage: event.target.value })
                                  }
                                />
                                <small>
                                  Session date, time and location are added from each scheduled
                                  session. Use {'{className}'}, {'{date}'}, {'{timeRange}'},{' '}
                                  {'{timeZone}'}, {'{location}'}, {'{academy}'}, or{' '}
                                  {'{reminderLead}'} to include current session details.
                                </small>
                              </label>
                            )}
                          </div>
                          <div className="swara-practice-reminder__next-session">
                            <CalendarDays size={17} aria-hidden="true" />
                            <div>
                              <strong>Next class used in the preview</strong>
                              {nextActiveSession ? (
                                <span>
                                  {sessionDate} · {nextActiveSession.startTime}
                                  {nextActiveSession.endTime
                                    ? `–${nextActiveSession.endTime}`
                                    : ''}{' '}
                                  UK time
                                  {sessionLocation ? ` · ${sessionLocation}` : ''}
                                </span>
                              ) : (
                                <span>No upcoming class session is scheduled.</span>
                              )}
                            </div>
                          </div>
                        </section>

                        <section className="swara-practice-reminder__settings-card">
                          <div className="swara-practice-reminder__card-heading">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={draft.enabled}
                              aria-label={`Practice reminder for ${record.name}`}
                              className={`swara-practice-reminder__switch ${draft.enabled ? 'is-on' : ''}`}
                              onClick={() => changeDraft(key, { enabled: !draft.enabled })}
                            >
                              <span className="swara-sr-only">Practice reminder</span>
                              <span />
                            </button>
                            <div>
                              <strong>Practice reminder</strong>
                              <span>Send regular practice reminders on selected days.</span>
                            </div>
                          </div>
                          <div className="swara-practice-reminder__practice-fields">
                            <div
                              className={`swara-practice-reminder__day-group ${!draft.enabled ? 'is-disabled' : ''}`}
                            >
                              <span className="swara-practice-reminder__field-label">
                                <CalendarDays size={16} aria-hidden="true" /> Repeat on
                              </span>
                              <div
                                className="swara-practice-reminder__days"
                                aria-label="Repeat days"
                              >
                                {WEEKDAYS.map((day, index) => {
                                  const selected = draft.daysOfWeek.includes(index);
                                  return (
                                    <button
                                      key={day}
                                      type="button"
                                      className={`swara-practice-reminder__day ${selected ? 'is-selected' : ''}`}
                                      aria-pressed={selected}
                                      disabled={!draft.enabled}
                                      onClick={() =>
                                        changeDraft(key, {
                                          daysOfWeek: selected
                                            ? draft.daysOfWeek.filter((item) => item !== index)
                                            : [...draft.daysOfWeek, index].sort(),
                                        })
                                      }
                                    >
                                      {day}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                            <label className="swara-practice-reminder__time">
                              <span>
                                <Clock3 size={16} aria-hidden="true" /> Time (UK)
                              </span>
                              <input
                                type="time"
                                value={draft.time}
                                disabled={!draft.enabled}
                                onChange={(event) => changeDraft(key, { time: event.target.value })}
                              />
                            </label>
                            <div className="swara-practice-reminder__whatsapp">
                              <span className="swara-practice-reminder__switch-label">
                                <WhatsAppIcon size={19} className="whatsapp-brand-icon" />
                                Send via WhatsApp
                              </span>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={draft.sendWhatsApp}
                                aria-label={`Practice WhatsApp reminder for ${record.name}`}
                                className={`swara-practice-reminder__switch ${draft.sendWhatsApp ? 'is-on' : ''}`}
                                disabled={!draft.enabled}
                                onClick={() => {
                                  changeDraft(key, { sendWhatsApp: !draft.sendWhatsApp });
                                  setEditingMessage('');
                                }}
                              >
                                <span />
                              </button>
                              {draft.sendWhatsApp && (
                                <button
                                  type="button"
                                  className="swara-practice-reminder__message-edit"
                                  disabled={!draft.enabled}
                                  onClick={() => {
                                    setEditingMessage(editingMessage === key ? '' : key);
                                  }}
                                >
                                  {editingMessage === key ? 'Hide message' : 'Edit message'}
                                </button>
                              )}
                            </div>
                            {draft.sendWhatsApp && editingMessage === key && (
                              <label className="swara-practice-reminder__message">
                                <span>WhatsApp message</span>
                                <textarea
                                  className="swara-practice-reminder__message-input"
                                  maxLength={500}
                                  rows={2}
                                  value={draft.message}
                                  onChange={(event) =>
                                    changeDraft(key, { message: event.target.value })
                                  }
                                />
                              </label>
                            )}
                          </div>
                        </section>
                      </div>
                      <aside className="swara-practice-reminder__preview">
                        <div className="swara-practice-reminder__preview-heading">
                          <Eye size={18} aria-hidden="true" />
                          <strong>Reminder preview</strong>
                        </div>
                        <div className="swara-practice-reminder__preview-canvas">
                          {draft.attendanceEnabled && (
                            <div className="swara-practice-reminder__preview-item">
                              <span>WhatsApp message · next class</span>
                              <div className="swara-practice-reminder__preview-message">
                                <p className="swara-practice-reminder__whatsapp-body">
                                  {renderWhatsAppPreview(renderedAttendanceMessage)}
                                </p>
                              </div>
                              <small className="swara-practice-reminder__preview-meta">
                                Sent {draft.attendanceLeadHours} hours before class · WhatsApp{' '}
                                {draft.attendanceSendWhatsApp ? 'on' : 'off'}
                              </small>
                            </div>
                          )}
                          {draft.enabled && (
                            <div className="swara-practice-reminder__preview-item">
                              <span>Practice reminder</span>
                              <div className="swara-practice-reminder__preview-message">
                                <strong>
                                  {record.institution === 'sruti' ? 'Śruti' : 'Raaga Sudha'}
                                </strong>
                                <p>{draft.message}</p>
                                <span>
                                  {draft.time} · WhatsApp {draft.sendWhatsApp ? 'on' : 'off'}
                                </span>
                              </div>
                            </div>
                          )}
                          {!draft.attendanceEnabled && !draft.enabled && (
                            <p className="swara-practice-reminder__preview-empty">
                              Turn on a reminder to preview its message.
                            </p>
                          )}
                        </div>
                      </aside>
                    </div>
                    <div className="swara-practice-reminder__actions">
                      <span>WhatsApp is sent only to students who allowed it.</span>
                      <button
                        type="button"
                        className="swara-admin-button swara-practice-reminder__save"
                        disabled={
                          saving === key || (draft.enabled && draft.daysOfWeek.length === 0)
                        }
                        onClick={() => void save(record)}
                      >
                        {saving === key ? (
                          <LoaderCircle size={15} className="swara-spin" />
                        ) : (
                          <Save size={15} />
                        )}
                        {dirtyKeys.has(key) ? 'Save reminder settings' : 'Save settings'}
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
