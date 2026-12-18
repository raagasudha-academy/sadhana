import { useEffect, useMemo, useState } from 'react';
import type { SadhanaApiClient, ScheduleRecord } from '../api/sadhanaClient';
import type { InstitutionId } from '../types';
import { formatSessionDate, sessionTimeZoneLabel } from './model';

type RsvpApi = Pick<SadhanaApiClient, 'listOperations'>;
type Student = { id?: string; name?: string; rollNumber?: unknown };
type Response = Record<string, unknown>;
const string = (v: unknown) => (typeof v === 'string' ? v : '');
const intention = (r: Response) => string(r.intention || r.response || r.status) || 'unknown';
const labels: Record<string, string> = {
  attending: 'Attending',
  not_attending: 'Not attending',
  unknown: 'No response',
};
const label = (r: Response) => labels[intention(r)] || 'No response';

export function MobileRsvps({
  api,
  institution,
  students,
  schedule,
}: {
  api: RsvpApi;
  institution: InstitutionId;
  students: Student[];
  schedule: ScheduleRecord[];
}) {
  const [rows, setRows] = useState<Response[] | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(10);
  useEffect(() => {
    let active = true;
    setRows(null);
    setError('');
    void api
      .listOperations('rsvp', institution)
      .then((result) => {
        if (!active) return;
        if (result.records.some((r) => r.institution && r.institution !== institution))
          throw new Error('Unexpected academy in RSVP records.');
        setRows(result.records);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : 'Unable to load RSVPs.');
      });
    return () => {
      active = false;
    };
  }, [api, institution, revision]);
  const studentIndex = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);
  const sessionIndex = useMemo(() => new Map(schedule.map((s) => [s.id, s])), [schedule]);
  const studentFor = (r: Response) => studentIndex.get(string(r.studentId));
  const sessionFor = (r: Response) => sessionIndex.get(string(r.sessionId));
  const filtered = (rows || [])
    .filter((r) => {
      const s = sessionFor(r);
      const student = studentFor(r);
      return (
        (filter === 'all' || intention(r) === filter) &&
        [student?.name, student?.rollNumber, s?.name, s?.date, s?.location, label(r), r.note]
          .map((v) => String(v || ''))
          .join(' ')
          .toLowerCase()
          .includes(search.trim().toLowerCase())
      );
    })
    .sort((a, b) =>
      String(sessionFor(b)?.date || '').localeCompare(String(sessionFor(a)?.date || '')),
    );
  return (
    <section className="mobile-card">
      <h2>RSVP responses</h2>
      <p>Recorded class and event responses for this academy.</p>
      <label className="mobile-profile-select">
        Response
        <select
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setLimit(10);
          }}
        >
          <option value="all">All responses</option>
          {Object.entries(labels).map(([key, value]) => (
            <option key={key} value={key}>
              {value}
            </option>
          ))}
        </select>
      </label>
      <label className="mobile-profile-select">
        Search RSVPs
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setLimit(10);
          }}
        />
      </label>
      {error && (
        <div className="mobile-alert" role="alert">
          {error} <button onClick={() => setRevision((n) => n + 1)}>Retry</button>
        </div>
      )}
      {!rows && !error && <p role="status">Loading responses…</p>}
      {rows && (
        <p>
          {filtered.length} of {rows.length} recorded responses
        </p>
      )}
      {rows && !filtered.length && <p>No matching responses.</p>}
      {filtered.slice(0, limit).map((r, i) => {
        const student = studentFor(r);
        const session = sessionFor(r);
        return (
          <article className="mobile-list-row" key={string(r.id || r.rsvpId) || i}>
            <strong>{student?.name || 'Student details unavailable'}</strong>
            {typeof student?.rollNumber === 'string' && <p>Roll · {student.rollNumber}</p>}
            <p>{session?.name || 'Session details unavailable'}</p>
            {session && (
              <p>
                {formatSessionDate(session.date || '')}
                {session.date ? ' ' + session.date.slice(0, 4) : ''} ·{' '}
                {session.allDay
                  ? 'All day'
                  : [session.startTime, session.endTime].filter(Boolean).join('–')}{' '}
                · {sessionTimeZoneLabel(session.date || '', session.timezone)}
              </p>
            )}
            {session?.location && <p>Venue · {session.location}</p>}
            <p>RSVP · {label(r)}</p>
            {string(r.note) && <p>Note · {string(r.note)}</p>}
          </article>
        );
      })}
      {filtered.length > limit && (
        <button onClick={() => setLimit((n) => n + 10)}>Show more</button>
      )}
    </section>
  );
}
