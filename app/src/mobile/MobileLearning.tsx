import { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  CalendarDays,
  Check,
  ChevronRight,
  Clock,
  Home,
  Music2,
  UserRound,
} from 'lucide-react';
import type { MobileApi, LinkedLearner } from './model';
import { MobileResources } from './MobileResources';
import { MobileAccount } from './MobileAuthUI';
import { MobileAcademyPicker } from './MobileAcademyPicker';
import {
  academyName,
  formatSessionDate,
  learnerKey,
  loadLinkedLearners,
  ukDate,
  sessionTimeZoneLabel,
} from './model';
import type { InstitutionId } from '../types';
import './mobile.css';

type Dashboard = Awaited<ReturnType<MobileApi['learnerDashboard']>>;
type Homework = Awaited<ReturnType<MobileApi['learnerHomework']>>['records'];
type Tab = 'home' | 'classes' | 'learning' | 'account';
const tabs = [
  { id: 'home', label: 'Home', Icon: Home },
  { id: 'classes', label: 'Classes', Icon: CalendarDays },
  { id: 'learning', label: 'Learning', Icon: BookOpen },
  { id: 'account', label: 'Account', Icon: UserRound },
] as const;
const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong. Please try again.';

export function MobileLearning({
  api,
  name,
  onSignOut,
  openResource,
}: {
  api: MobileApi;
  name?: string;
  onSignOut: () => Promise<void>;
  openResource?: (url: string) => Promise<void>;
}) {
  const [tab, setTab] = useState<Tab>('home');
  const [learners, setLearners] = useState<LinkedLearner[]>([]);
  const [failed, setFailed] = useState<InstitutionId[]>([]);
  const [selected, setSelected] = useState('');
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [retry, setRetry] = useState(0);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [homework, setHomework] = useState<Homework>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [minutes, setMinutes] = useState('15');
  const [classId, setClassId] = useState('');
  const [topic, setTopic] = useState('');
  const learner = learners.find((item) => learnerKey(item) === selected);
  const institutions = [...new Set(learners.map((item) => item.institution))];
  const chooseAcademy = (institution: InstitutionId) => {
    const next = learners.find((item) => item.institution === institution);
    if (!next || busy) return;
    setSelected(learnerKey(next));
    setNotice('');
    setTab('home');
  };

  useEffect(() => {
    let active = true;
    setListLoading(true);
    setListError('');
    void loadLinkedLearners(api)
      .then((result) => {
        if (!active) return;
        setLearners(result.learners);
        setFailed(result.failed);
        setSelected((current) =>
          result.learners.some((item) => learnerKey(item) === current)
            ? current
            : result.learners.length
              ? learnerKey(result.learners[0])
              : '',
        );
      })
      .catch((e) => {
        if (active) setListError(message(e));
      })
      .finally(() => {
        if (active) setListLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, retry]);

  useEffect(() => {
    let active = true;
    setDashboard(null);
    setHomework([]);
    setError('');
    setClassId('');
    setTopic('');
    if (!learner) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void Promise.allSettled([
      api.learnerDashboard(learner.institution, learner.id),
      api.learnerHomework(learner.institution, learner.id),
    ])
      .then(([d, h]) => {
        if (!active) return;
        if (d.status === 'fulfilled') {
          setDashboard(d.value);
          setClassId(d.value.classes[0]?.classId || '');
        } else setError(message(d.reason));
        if (h.status === 'fulfilled') setHomework(h.value.records);
        else setError((old) => old || 'Homework could not be loaded. Please refresh.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // The key identifies the authorised record, including its academy.
  }, [api, selected, revision]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  const rsvp = async (sessionId: string, intention: 'attending' | 'not_attending' | 'unknown') => {
    if (!learner || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.saveLearnerRsvp(learner.institution, learner.id, sessionId, intention);
      refresh();
      setNotice('RSVP saved.');
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const logPractice = async (event: React.FormEvent) => {
    event.preventDefault();
    const count = Number(minutes);
    if (!learner || busy || !classId || !Number.isInteger(count) || count < 1 || count > 1440)
      return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.saveLearnerPractice(learner.institution, learner.id, {
        classId,
        date: ukDate(),
        minutes: count,
        topic: topic.trim(),
        comments: '',
      });
      setTopic('');
      refresh();
      setNotice('Practice logged.');
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const navigate = (next: Tab) => {
    setTab(next);
    setNotice('');
    setError('');
  };
  const nextSessions = (dashboard?.nextSessions || []).filter(
    (s) =>
      !['cancelled', 'canceled', 'deleted'].includes(String(s.status || '').toLowerCase()) &&
      s.date >= ukDate(),
  );
  const next = nextSessions[0];
  const sessionCard = (s: Dashboard['nextSessions'][number], actions = false) => (
    <article className="mobile-card mobile-session" key={s.sessionId}>
      <span className="mobile-kicker">
        <CalendarDays size={15} /> {formatSessionDate(s.date)}
      </span>
      <h2>{s.className}</h2>
      <p>
        <Clock size={16} /> {s.startTime || 'Time to be confirmed'} ·{' '}
        {sessionTimeZoneLabel(s.date, s.timezone)}
      </p>
      {actions && (
        <div className="mobile-rsvp">
          <span>Attendance response</span>
          {(
            [
              ['attending', 'Attending'],
              ['not_attending', 'Not attending'],
              ['unknown', 'Not sure'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              disabled={busy || s.intention === value}
              aria-pressed={s.intention === value}
              onClick={() => void rsvp(s.sessionId, value)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </article>
  );
  return (
    <div className="mobile-app">
      <header className="mobile-header">
        <div className="mobile-brand">
          <img src="/branding/sadhana.webp" alt="" />
          <div>
            <strong>Sadhana</strong>
            <small>Learning portal</small>
          </div>
        </div>
        <span className="mobile-header-label">Mobile</span>
      </header>
      <main className="mobile-content">
        {tab === 'account' ? (
          <MobileAccount
            name={name}
            role="Student / guardian"
            detail={learner?.name}
            onSignOut={onSignOut}
          />
        ) : listLoading ? (
          <p role="status">Checking linked profiles…</p>
        ) : (
          <>
            {!!failed.length && (
              <div className="mobile-alert" role="alert">
                Could not check {failed.map(academyName).join(', ')}.{' '}
                <button onClick={() => setRetry((n) => n + 1)}>Retry</button>
              </div>
            )}
            {listError && <p role="alert">{listError}</p>}
            {!learner ? (
              <section className="mobile-card">
                <h1>No linked learner profiles</h1>
                <p>Ask your academy to verify your student or guardian access.</p>
                <button onClick={() => setRetry((n) => n + 1)}>Check again</button>
              </section>
            ) : (
              <>
                <div className="mobile-scope">
                  <MobileAcademyPicker
                    institutions={institutions}
                    selected={learner.institution}
                    onChange={chooseAcademy}
                  />
                </div>
                <label className="mobile-profile-select">
                  Viewing profile
                  <select
                    value={selected}
                    disabled={busy}
                    onChange={(e) => {
                      setSelected(e.target.value);
                      setNotice('');
                      setTab('home');
                    }}
                  >
                    {learners
                      .filter((item) => item.institution === learner.institution)
                      .map((item) => (
                        <option key={learnerKey(item)} value={learnerKey(item)}>
                          {item.name} · {academyName(item.institution)}
                          {item.rollNumber ? ` · ${item.rollNumber}` : ''}
                        </option>
                      ))}
                  </select>
                </label>
                {error && (
                  <p className="mobile-alert" role="alert">
                    {error} <button onClick={refresh}>Refresh</button>
                  </p>
                )}
                {notice && (
                  <p className="mobile-notice" role="status">
                    <Check size={16} /> {notice}
                  </p>
                )}
                {loading && <p role="status">Loading learning details…</p>}
                {!loading && dashboard && (
                  <>
                    {tab === 'home' && (
                      <>
                        <div className="mobile-heading">
                          <span>YOUR LEARNING</span>
                          <h1>Hello, {learner.name.split(' ')[0]}</h1>
                          <p>{academyName(learner.institution)} · Student home</p>
                        </div>
                        {next ? (
                          sessionCard(next, true)
                        ) : (
                          <section className="mobile-card">
                            <h2>Next class</h2>
                            <p>No upcoming class is listed.</p>
                          </section>
                        )}
                        <section className="mobile-card">
                          <h2>Quick links</h2>
                          <button className="mobile-link" onClick={() => navigate('classes')}>
                            <CalendarDays size={19} /> My classes <ChevronRight size={18} />
                          </button>
                          <button className="mobile-link" onClick={() => navigate('learning')}>
                            <BookOpen size={19} /> Homework and practice <ChevronRight size={18} />
                          </button>
                        </section>
                      </>
                    )}
                    {tab === 'classes' && (
                      <>
                        <div className="mobile-heading">
                          <span>SCHEDULE</span>
                          <h1>My classes</h1>
                        </div>
                        <section className="mobile-card">
                          <h2>Enrolled classes</h2>
                          {dashboard.classes.length ? (
                            dashboard.classes.map((c) => (
                              <p className="mobile-list-row" key={c.classId}>
                                {c.className}
                              </p>
                            ))
                          ) : (
                            <p>No active classes.</p>
                          )}
                        </section>
                        <h2>Upcoming sessions</h2>
                        {nextSessions.length ? (
                          nextSessions.map((s) => sessionCard(s, true))
                        ) : (
                          <p>No upcoming sessions.</p>
                        )}
                      </>
                    )}
                    {tab === 'learning' && (
                      <>
                        <div className="mobile-heading">
                          <span>STUDENT WORK</span>
                          <h1>My learning</h1>
                        </div>
                        <section className="mobile-card">
                          <h2>Homework</h2>
                          {homework.length ? (
                            homework.map((h) => (
                              <div className="mobile-list-row" key={h.id}>
                                <strong>{h.title}</strong>
                                <p>
                                  Due {formatSessionDate(h.dueDate)} ·{' '}
                                  {h.submissionStatus === 'submitted'
                                    ? 'Submitted'
                                    : h.closed
                                      ? 'Closed'
                                      : 'Open'}
                                </p>
                              </div>
                            ))
                          ) : (
                            <p>No homework listed.</p>
                          )}
                        </section>
                        <MobileResources
                          key={learnerKey(learner)}
                          api={api}
                          learner={learner}
                          openResource={openResource}
                        />
                        <section className="mobile-card">
                          <h2>
                            <Music2 size={19} /> Log practice
                          </h2>
                          {dashboard.classes.length ? (
                            <form className="mobile-form" onSubmit={logPractice}>
                              <label>
                                Class
                                <select
                                  value={classId}
                                  onChange={(e) => setClassId(e.target.value)}
                                  required
                                >
                                  {dashboard.classes.map((c) => (
                                    <option key={c.classId} value={c.classId}>
                                      {c.className}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label>
                                Minutes
                                <input
                                  type="number"
                                  min="1"
                                  max="1440"
                                  step="1"
                                  required
                                  value={minutes}
                                  onChange={(e) => setMinutes(e.target.value)}
                                />
                              </label>
                              <label>
                                Topic
                                <input
                                  value={topic}
                                  maxLength={200}
                                  onChange={(e) => setTopic(e.target.value)}
                                  placeholder="What did you practise?"
                                />
                              </label>
                              <button type="submit" disabled={busy}>
                                Save practice
                              </button>
                            </form>
                          ) : (
                            <p>Practice logging is available when a class is enrolled.</p>
                          )}
                        </section>
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
      </main>
      <nav className="mobile-tabs" aria-label="Mobile navigation">
        {tabs.map(({ id, label, Icon }) => (
          <button
            type="button"
            key={id}
            disabled={!learner && id !== 'account'}
            aria-current={tab === id ? 'page' : undefined}
            onClick={() => navigate(id)}
          >
            <Icon size={21} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
