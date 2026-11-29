import { useCallback, useEffect, useState } from 'react';
import { BellRing, LoaderCircle, MessageCircle, Save } from 'lucide-react';
import type { ScheduleRecord } from '../api/sadhanaClient';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DEFAULT_MESSAGE =
  'A friendly practice reminder from your class. Take a little time to practise today, then log your practice in Sadhana.';

type ReminderDraft = {
  enabled: boolean;
  attendanceEnabled: boolean;
  attendanceLeadHours: number;
  attendanceSendWhatsApp: boolean;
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
  daysOfWeek: [0],
  time: '18:00',
  sendWhatsApp: false,
  message: DEFAULT_MESSAGE,
  version: 0,
});

export function PracticeReminderSettings({
  cloud,
  institutions,
  classRecords,
  audience = 'admin',
}: any) {
  const [classes, setClasses] = useState<ScheduleRecord[]>([]);
  const [drafts, setDrafts] = useState<Record<string, ReminderDraft>>({});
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
          const rows = classRecords
            ? classRecords.filter(
                (record: ScheduleRecord) =>
                  record.institution === institution &&
                  record.recordType === 'class' &&
                  record.lifecycleStatus !== 'archived',
              )
            : (await cloud.api.listSchedule(institution)).records.filter(
                (record: ScheduleRecord) =>
                  record.recordType === 'class' && record.lifecycleStatus !== 'archived',
              );
          return { rows, reminders: reminders.records || [] };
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
            daysOfWeek: record.daysOfWeek,
            time: record.time,
            sendWhatsApp: record.sendWhatsApp,
            message: record.message || DEFAULT_MESSAGE,
            version: record.version,
          };
        }
      }
      setClasses(allClasses.sort((a, b) => a.name.localeCompare(b.name)));
      setDrafts(allDrafts);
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
            const days = [...draft.daysOfWeek]
              .sort((a, b) => a - b)
              .map((day) => WEEKDAYS[day])
              .join(', ');
            const activeReminderLabels = [
              draft.attendanceEnabled ? `Attendance · ${draft.attendanceLeadHours}h` : '',
              draft.enabled ? `Practice · ${days || 'no days'} at ${draft.time}` : '',
            ].filter(Boolean);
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
                  <button
                    type="button"
                    className="swara-admin-button swara-practice-reminder__edit"
                    onClick={() => setExpanded(expanded === key ? '' : key)}
                  >
                    {expanded === key ? 'Done' : 'Edit reminders'}
                  </button>
                </div>
                {expanded === key && (
                  <div className="swara-practice-reminder__form">
                    <div className="swara-practice-reminder__row">
                      <div className="swara-practice-reminder__row-title">
                        <strong>Attendance reminder</strong>
                        <span>Choose when it is sent.</span>
                      </div>
                      <div className="swara-practice-reminder__row-controls">
                        <label className="swara-practice-reminder__lead-time">
                          <span>Before class</span>
                          <select
                            aria-label={`Attendance reminder lead time for ${record.name}`}
                            value={draft.attendanceLeadHours}
                            disabled={!draft.attendanceEnabled}
                            onChange={(event) =>
                              changeDraft(key, { attendanceLeadHours: Number(event.target.value) })
                            }
                          >
                            {[2, 6, 12, 24].map((hours) => (
                              <option key={hours} value={hours}>
                                {hours === 24 ? '24 hours' : `${hours} hours`}
                              </option>
                            ))}
                          </select>
                        </label>
                        <div className="swara-practice-reminder__switch-label">
                          <MessageCircle size={15} aria-hidden="true" /> WhatsApp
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
                      </div>
                      <div className="swara-practice-reminder__schedule-toggle">
                        <span>Schedule</span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={draft.attendanceEnabled}
                          aria-label={`Schedule attendance reminders for ${record.name}`}
                          className={`swara-practice-reminder__switch ${draft.attendanceEnabled ? 'is-on' : ''}`}
                          onClick={() =>
                            changeDraft(key, { attendanceEnabled: !draft.attendanceEnabled })
                          }
                        >
                          <span className="swara-sr-only">Schedule attendance reminders</span>
                          <span />
                        </button>
                      </div>
                    </div>
                    <div
                      className={`swara-practice-reminder__row swara-practice-reminder__practice-row ${draft.sendWhatsApp && editingMessage === key ? 'has-message' : ''}`}
                    >
                      <div className="swara-practice-reminder__row-title">
                        <strong>Practice reminder</strong>
                        <span>Choose repeat days and time.</span>
                      </div>
                      <div className="swara-practice-reminder__practice-controls">
                        <div
                          className={`swara-practice-reminder__day-group ${!draft.enabled ? 'is-disabled' : ''}`}
                        >
                          <span className="swara-practice-reminder__field-label">Repeat</span>
                          <div className="swara-practice-reminder__days" aria-label="Repeat days">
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
                          <span>Time (UK)</span>
                          <input
                            type="time"
                            value={draft.time}
                            disabled={!draft.enabled}
                            onChange={(event) => changeDraft(key, { time: event.target.value })}
                          />
                        </label>
                        <div className="swara-practice-reminder__switch-label">
                          <MessageCircle size={15} aria-hidden="true" /> WhatsApp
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
                        </div>
                        {draft.sendWhatsApp && (
                          <button
                            type="button"
                            className="swara-practice-reminder__message-edit"
                            disabled={!draft.enabled}
                            onClick={() => setEditingMessage(editingMessage === key ? '' : key)}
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
                            onChange={(event) => changeDraft(key, { message: event.target.value })}
                          />
                        </label>
                      )}
                      <div className="swara-practice-reminder__schedule-toggle">
                        <span>Schedule</span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={draft.enabled}
                          aria-label={`Schedule practice reminders for ${record.name}`}
                          className={`swara-practice-reminder__switch ${draft.enabled ? 'is-on' : ''}`}
                          onClick={() => changeDraft(key, { enabled: !draft.enabled })}
                        >
                          <span className="swara-sr-only">Schedule practice reminders</span>
                          <span />
                        </button>
                      </div>
                    </div>
                    <div className="swara-practice-reminder__actions">
                      <span>WhatsApp is sent only to students who allowed it.</span>
                      <button
                        type="button"
                        className="swara-admin-button"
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
                        Save settings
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
