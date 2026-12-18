import { useEffect, useState } from 'react';
import type { SadhanaApiClient } from '../api/sadhanaClient';
import type { InstitutionId } from '../types';

export type MobileRegistrationApi = Pick<
  SadhanaApiClient,
  | 'listWebsiteRegistrations'
  | 'listSrutiWebsiteRegistrations'
  | 'getWebsiteRegistration'
  | 'getSrutiWebsiteRegistration'
  | 'reviewWebsiteRegistration'
  | 'reviewSrutiWebsiteRegistration'
>;
type Registration = {
  registrationId: string;
  institutionId?: string;
  reviewStatus?: string;
  status?: string;
  version?: number;
  submittedAt?: string;
  registrationType?: string;
  primaryName?: string;
  studentNames?: string[];
  primaryContactPersonId?: string;
  preferredLocationId?: string;
  people?: Array<{ personId: string; fullName?: string; email?: string; phone?: string }>;
  students?: Array<{ personId?: string; preferredClassId?: string; studentType?: string }>;
  submission?: {
    registrationType?: string;
    guardian?: {
      firstName?: string;
      lastName?: string;
      email?: string;
      phone?: string;
      city?: string;
    };
    students?: Array<{
      firstName?: string;
      lastName?: string;
      applicantType?: string;
      dateOfBirth?: string;
      school?: string;
      interests?: string;
      experience?: string;
      allergies?: string;
      medicalNotes?: string;
    }>;
  };
};
const message = (e: unknown) => (e instanceof Error ? e.message : 'Please try again.');
const status = (r: Registration) => (r.reviewStatus || r.status || '').toLowerCase();
const name = (r: Registration) =>
  r.primaryName ||
  r.people?.find((p) => p.personId === r.primaryContactPersonId)?.fullName ||
  [r.submission?.guardian?.firstName, r.submission?.guardian?.lastName].filter(Boolean).join(' ') ||
  r.people?.[0]?.fullName ||
  r.registrationId;
const date = (value?: string) =>
  value && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : 'Date unavailable';
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function list(value: unknown): Registration[] {
  if (Array.isArray(value)) return value.filter((r) => typeof r?.registrationId === 'string');
  const obj = object(value);
  for (const key of ['records', 'registrations', 'items', 'results', 'data']) {
    if (Array.isArray(obj[key])) return list(obj[key]);
    if (obj[key] && typeof obj[key] === 'object') return list(obj[key]);
  }
  return [];
}
function detail(value: unknown): Registration {
  const obj = object(value);
  return (obj.record || obj.registration || obj.item || obj.data || obj) as Registration;
}

export function MobileRegistrations({
  api,
  institution,
}: {
  api: MobileRegistrationApi;
  institution: InstitutionId;
}) {
  const [rows, setRows] = useState<Registration[] | null>(null);
  const [more, setMore] = useState(false);
  const [selected, setSelected] = useState('');
  const [record, setRecord] = useState<Registration | null>(null);
  const [available, setAvailable] = useState(false);
  const [filter, setFilter] = useState('pending');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(10);
  const [revision, setRevision] = useState(0);
  const [listError, setListError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [reviewError, setReviewError] = useState('');
  const [notice, setNotice] = useState('');
  const [decision, setDecision] = useState<'approved' | 'discarded' | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setRows(null);
    setListError('');
    setMore(false);
    const filters = filter === 'all' ? { limit: '100' } : { status: filter, limit: '100' };
    const load =
      institution === 'sruti'
        ? api.listSrutiWebsiteRegistrations(filters)
        : api.listWebsiteRegistrations(filters);
    void load
      .then((raw) => {
        if (!active) return;
        const found = list(raw);
        if (
          found.some(
            (r) =>
              (r.institutionId && r.institutionId !== institution) ||
              (institution === 'sruti' && r.institutionId !== 'sruti'),
          )
        )
          throw new Error('Unexpected academy in registration list.');
        setRows(found);
        setMore(Boolean(object(raw).more || object(raw).hasMore));
      })
      .catch((e) => {
        if (active) setListError(message(e));
      });
    return () => {
      active = false;
    };
  }, [api, institution, filter, revision]);

  useEffect(() => {
    let active = true;
    setRecord(null);
    setAvailable(false);
    setDecision(null);
    setDetailError('');
    if (!selected) return;
    const load =
      institution === 'sruti'
        ? api.getSrutiWebsiteRegistration(selected)
        : api.getWebsiteRegistration(selected);
    void load
      .then((raw) => {
        if (!active) return;
        const r = detail(raw);
        if (
          r.registrationId !== selected ||
          (r.institutionId && r.institutionId !== institution) ||
          (institution === 'sruti' && r.institutionId !== 'sruti')
        )
          throw new Error('Unexpected registration details.');
        setRecord(r);
        setAvailable(institution === 'raaga' || object(raw).reviewAvailable === true);
      })
      .catch((e) => {
        if (active) setDetailError(message(e));
      });
    return () => {
      active = false;
    };
  }, [api, institution, selected, revision]);

  const eligible =
    !!record &&
    (status(record) === 'pending' ||
      (institution === 'raaga' && status(record) === 'under_review')) &&
    available &&
    (institution !== 'sruti' ||
      (Number.isSafeInteger(record.version) && Number(record.version) > 0));
  const review = async () => {
    if (!decision || !record || !eligible || busy) return;
    setBusy(true);
    setReviewError('');
    setNotice('');
    try {
      if (institution === 'sruti')
        await api.reviewSrutiWebsiteRegistration(record.registrationId, decision, record.version!);
      else await api.reviewWebsiteRegistration(record.registrationId, decision);
      setNotice(
        decision === 'approved'
          ? 'Application approved. Import into Sadhana remains a separate step.'
          : 'Application discarded.',
      );
      setDecision(null);
      setSelected('');
      setFilter('all');
      setRevision((n) => n + 1);
    } catch (e) {
      setDecision(null);
      setReviewError(message(e));
      setRevision((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };
  const filtered = (rows || [])
    .filter(
      (r) =>
        (filter === 'all' || status(r) === filter) &&
        [name(r), r.registrationId, ...(r.studentNames || [])]
          .join(' ')
          .toLowerCase()
          .includes(search.toLowerCase().trim()),
    )
    .sort((a, b) => String(b.submittedAt || '').localeCompare(String(a.submittedAt || '')));

  return (
    <section className="mobile-card mobile-review">
      {notice && (
        <p className="mobile-notice" role="status">
          {notice}
        </p>
      )}
      {reviewError && (
        <p className="mobile-alert" role="alert">
          {reviewError}
        </p>
      )}
      {selected ? (
        <>
          <button
            onClick={() => {
              setSelected('');
              setReviewError('');
            }}
            disabled={busy}
          >
            ← Registrations
          </button>
          {detailError && (
            <div className="mobile-alert" role="alert">
              {detailError} <button onClick={() => setRevision((n) => n + 1)}>Retry</button>
            </div>
          )}
          {!record && !detailError && <p role="status">Loading application…</p>}
          {record && (
            <>
              <span className="mobile-kicker">
                {record.registrationId} · {status(record)}
              </span>
              <h2>{name(record)}</h2>
              <p>Submitted {date(record.submittedAt)}</p>
              <p>
                Type ·{' '}
                {record.registrationType || record.submission?.registrationType || 'Not supplied'}
              </p>
              {record.preferredLocationId && <p>Location · {record.preferredLocationId}</p>}
              {record.submission?.guardian?.email && (
                <p>Email · {record.submission.guardian.email}</p>
              )}
              {record.submission?.guardian?.phone && (
                <p>Phone · {record.submission.guardian.phone}</p>
              )}
              {record.submission?.guardian?.city && <p>City · {record.submission.guardian.city}</p>}
              {!record.submission &&
                record.people?.map((p) => (
                  <p key={p.personId}>
                    {p.fullName || 'Contact'}
                    {p.email ? ' · ' + p.email : ''}
                    {p.phone ? ' · ' + p.phone : ''}
                  </p>
                ))}
              <h3>Learners</h3>
              {(record.submission?.students || []).map((s, i) => (
                <div className="mobile-list-row" key={i}>
                  <strong>
                    {[s.firstName, s.lastName].filter(Boolean).join(' ') || 'Learner'}
                  </strong>
                  {s.applicantType && <p>Type · {s.applicantType}</p>}
                  {s.dateOfBirth && <p>Date of birth · {date(s.dateOfBirth)}</p>}
                  {s.school && <p>School · {s.school}</p>}
                  {s.interests && <p>Interests · {s.interests}</p>}
                  {s.experience && <p>Experience · {s.experience}</p>}
                  {s.allergies && <p>Allergies · {s.allergies}</p>}
                  {s.medicalNotes && <p>Medical notes · {s.medicalNotes}</p>}
                </div>
              ))}
              {!record.submission?.students?.length &&
                (record.students || []).map((s, i) => (
                  <div className="mobile-list-row" key={s.personId || i}>
                    <strong>
                      {record.people?.find((p) => p.personId === s.personId)?.fullName || 'Learner'}
                    </strong>
                    {s.studentType && <p>Type · {s.studentType}</p>}
                    {s.preferredClassId && <p>Requested class · {s.preferredClassId}</p>}
                  </div>
                ))}
              {(status(record) === 'pending' ||
                (institution === 'raaga' && status(record) === 'under_review')) &&
                !eligible && (
                  <p role="status">Approval is currently unavailable. Check the web portal.</p>
                )}
              {eligible && !decision && (
                <div className="mobile-segment">
                  <button className="mobile-primary" onClick={() => setDecision('approved')}>
                    Approve application
                  </button>
                  <button onClick={() => setDecision('discarded')}>Discard application</button>
                </div>
              )}
              {decision && (
                <div
                  className="mobile-card"
                  role="alertdialog"
                  aria-label={
                    decision === 'approved' ? 'Approve application?' : 'Discard application?'
                  }
                >
                  <h2>
                    {decision === 'approved' ? 'Approve application?' : 'Discard application?'}
                  </h2>
                  <p>
                    {decision === 'approved'
                      ? 'Approval marks the application as approved. Import into Sadhana is a separate step.'
                      : 'This marks the application as discarded. Student and family records remain unchanged.'}
                  </p>
                  <button disabled={busy} onClick={() => setDecision(null)}>
                    Cancel
                  </button>
                  <button className="mobile-primary" disabled={busy} onClick={() => void review()}>
                    {busy
                      ? 'Saving…'
                      : decision === 'approved'
                        ? 'Confirm approval'
                        : 'Confirm discard'}
                  </button>
                </div>
              )}
            </>
          )}
        </>
      ) : (
        <>
          <h2>Registrations</h2>
          <label className="mobile-profile-select">
            Status
            <select
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setLimit(10);
              }}
            >
              {(institution === 'raaga'
                ? ['pending', 'under_review', 'approved', 'discarded', 'all']
                : ['pending', 'approved', 'discarded', 'all']
              ).map((s) => (
                <option key={s} value={s}>
                  {s === 'under_review' ? 'Under review' : s[0].toUpperCase() + s.slice(1)}
                </option>
              ))}
            </select>
          </label>
          <label className="mobile-profile-select">
            Search registrations
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setLimit(10);
              }}
            />
          </label>
          {listError && (
            <div className="mobile-alert" role="alert">
              {listError} <button onClick={() => setRevision((n) => n + 1)}>Retry</button>
            </div>
          )}
          {!rows && !listError && <p role="status">Loading registrations…</p>}
          {rows && !filtered.length && <p>No matching registrations.</p>}
          {filtered.slice(0, limit).map((r) => (
            <button
              className="mobile-action-row"
              key={r.registrationId}
              onClick={() => {
                setSelected(r.registrationId);
                setNotice('');
                setReviewError('');
              }}
            >
              <span>
                <strong>{name(r)}</strong>
                <small>
                  {r.registrationId} · {date(r.submittedAt)} · {status(r)}
                </small>
                {!!r.studentNames?.length && <small>{r.studentNames.join(', ')}</small>}
              </span>{' '}
              ›
            </button>
          ))}
          {filtered.length > limit && (
            <button onClick={() => setLimit((n) => n + 10)}>Show more</button>
          )}
          {more && <p>More registrations exist. Open the web portal to see the complete list.</p>}
        </>
      )}
    </section>
  );
}
