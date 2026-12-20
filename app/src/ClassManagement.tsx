import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Archive,
  CalendarDays,
  CheckCircle2,
  CircleAlert,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { institutions } from './institutions';
import { newId, ukISODate } from './registry';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const clean = (s) =>
  String(s || '')
    .trim()
    .replace(/\s+/g, ' ');
function Dialog({ title, subtitle, onClose, children }: any) {
  return (
    <div
      className="reg-shade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="reg-modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="reg-modal-head">
          <div>
            <h2>{title}</h2>
            <p>{subtitle}</p>
          </div>
          <button className="reg-icon-btn" onClick={onClose} aria-label="Close">
            <X size={19} />
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}
function Field({ label, hint, children }: any) {
  return (
    <label className="reg-field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
function overlap(a, b) {
  const m = (t) => Number(t.split(':')[0]) * 60 + Number(t.split(':')[1]);
  return (
    a.day === b.day &&
    m(a.time) < m(b.time) + Number(b.duration) &&
    m(b.time) < m(a.time) + Number(a.duration)
  );
}
export function ClassFormDialog({ workspace, record, classes, venues, onSave, onClose }: any) {
  const [name, setName] = useState(record?.name || '');
  const [teacher, setTeacher] = useState(record?.teacher || '');
  const [day, setDay] = useState(String(record?.day ?? 6));
  const [time, setTime] = useState(record?.time || '10:00');
  const [duration, setDuration] = useState(String(record?.duration ?? 60));
  const [mode, setMode] = useState(record?.mode || 'In Person');
  const [venue, setVenue] = useState(
    record?.mode === 'Online' ? '' : record?.venue === 'Online class' ? '' : record?.venue || '',
  );
  const [startDate, setStartDate] = useState(record?.startDate || ukISODate());
  const [endDate, setEndDate] = useState(record?.endDate || '');
  const [error, setError] = useState('');
  const [review, setReview] = useState(false);
  const draft = {
    name: clean(name),
    teacher: clean(teacher),
    day: Number(day),
    time,
    duration: Number(duration),
    mode,
    venue: mode === 'Online' ? 'Online class' : venue,
    startDate,
    endDate,
  };
  const activeVenues = venues.filter((v) => v.status !== 'archived' && v.archived !== true);
  const currentArchivedVenue = venues.find(
    (v) => v.name === venue && (v.status === 'archived' || v.archived === true),
  );
  const assigned =
    activeVenues.find((v) => v.name === venue) || (record ? currentArchivedVenue : undefined);
  const conflictList = classes.filter(
    (c) =>
      c.id !== record?.id &&
      overlap(draft, c) &&
      ((clean(c.teacher).toLowerCase() === clean(teacher).toLowerCase() && clean(teacher)) ||
        (mode === 'In Person' && c.mode === 'In Person' && c.venue === venue && venue)),
  );
  const beginReview = (e) => {
    e.preventDefault();
    setError('');
    if (
      !draft.name ||
      !draft.teacher ||
      !draft.time ||
      !Number.isInteger(draft.duration) ||
      draft.duration < 15 ||
      draft.duration > 360
    )
      return setError(
        'Enter a class name, teacher, start time and duration between 15 and 360 minutes.',
      );
    if (!draft.startDate || (draft.endDate && draft.endDate < draft.startDate))
      return setError('Enter a start date, and an end date on or after the start date.');
    if (mode === 'In Person' && !assigned)
      return setError('Choose a venue from the directory before continuing.');
    if (
      classes.some(
        (c) =>
          c.id !== record?.id &&
          c.institution === workspace &&
          c.name.toLowerCase() === draft.name.toLowerCase(),
      )
    )
      return setError('A class with this name already exists in this institution.');
    setReview(true);
  };
  return (
    <Dialog
      title={record ? 'Edit class' : 'Create a class'}
      subtitle={`${institutions[workspace].name} · Weekly schedule · all times in UK time`}
      onClose={onClose}
    >
      <form
        className="reg-form"
        onSubmit={
          review
            ? (e) => {
                e.preventDefault();
                onSave(draft, record?.id);
              }
            : beginReview
        }
      >
        {!review ? (
          <>
            <Field label="Class name *">
              <input
                autoFocus
                required
                maxLength={90}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Carnatic Beginners"
              />
            </Field>
            <Field
              label="Assigned teacher *"
              hint="One regular teacher per class. Temporary form only; a staff-account link will be required before records are saved to AWS."
            >
              <input
                required
                maxLength={90}
                value={teacher}
                onChange={(e) => setTeacher(e.target.value)}
                placeholder="Assigned teacher name"
              />
            </Field>
            <div className="reg-form-grid">
              <Field label="Weekly day">
                <select value={day} onChange={(e) => setDay(e.target.value)}>
                  {DAYS.map((d, i) => (
                    <option value={i} key={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Start time (UK)">
                <input
                  required
                  type="time"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                />
              </Field>
            </div>
            <div className="reg-form-grid">
              <Field label="Duration (minutes)">
                <input
                  required
                  type="number"
                  min={15}
                  max={360}
                  step={5}
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                />
              </Field>
              <Field label="Delivery mode">
                <select value={mode} onChange={(e) => setMode(e.target.value)}>
                  <option>In Person</option>
                  <option>Online</option>
                </select>
              </Field>
            </div>
            <div className="reg-form-grid">
              <Field label="Class start date *">
                <input
                  required
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </Field>
              <Field label="Class end date (optional)">
                <input
                  type="date"
                  min={startDate}
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </Field>
            </div>
            {mode === 'In Person' ? (
              <Field
                label="Teaching venue *"
                hint="Venues are maintained in the central directory."
              >
                <select required value={venue} onChange={(e) => setVenue(e.target.value)}>
                  <option value="">Select venue</option>
                  {record && currentArchivedVenue && (
                    <option value={currentArchivedVenue.name}>
                      {currentArchivedVenue.name} (Archived; current class venue)
                    </option>
                  )}
                  {activeVenues.map((v) => (
                    <option value={v.name} key={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : (
              <div className="reg-info">
                <CalendarDays size={16} />
                <span>
                  Online meeting links are managed externally and are not stored in Sadhana.
                </span>
              </div>
            )}
            {error && (
              <p className="reg-error" role="alert">
                {error}
              </p>
            )}
          </>
        ) : (
          <div className="reg-review">
            <h3>Review {record ? 'class changes' : 'new class'}</h3>
            <div>
              <span>Institution</span>
              <strong>{institutions[workspace].name}</strong>
            </div>
            <div>
              <span>Class</span>
              <strong>{draft.name}</strong>
            </div>
            <div>
              <span>Teacher</span>
              <strong>{draft.teacher}</strong>
            </div>
            <div>
              <span>Runs from / to</span>
              <strong>
                {draft.startDate} → {draft.endDate || 'Ongoing'}
              </strong>
            </div>
            <div>
              <span>Timetable</span>
              <strong>
                {DAYS[draft.day]}, {draft.time} UK · {draft.duration} min
              </strong>
            </div>
            <div>
              <span>Mode</span>
              <strong>{draft.mode}</strong>
            </div>
            <div>
              <span>Venue</span>
              <strong>{draft.venue}</strong>
            </div>
            {conflictList.length > 0 && (
              <div className="reg-warning">
                <CircleAlert size={17} />
                <span>
                  Scheduling overlap detected:{' '}
                  {conflictList
                    .map((c) =>
                      c.institution === workspace ? c.name : 'a class in the other institution',
                    )
                    .join(', ')}
                  . You can proceed after review.
                </span>
              </div>
            )}
            {record && (
              <div className="reg-info">
                <CircleAlert size={16} />
                <span>
                  Permanent timetable changes require effective-date history in the live build.
                  Local-only changes are temporary and are not saved with your academy records.
                </span>
              </div>
            )}
          </div>
        )}
        <div className="reg-modal-actions">
          <button
            className="reg-secondary"
            type="button"
            onClick={review ? () => setReview(false) : onClose}
          >
            {review ? 'Back' : 'Cancel'}
          </button>
          <button className="reg-primary" type="submit">
            {review ? (record ? 'Confirm class changes' : 'Create class') : 'Review class'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
export function VenueFormDialog({ record, venues, onSave, onClose }: any) {
  const [name, setName] = useState(record?.name || '');
  const [location, setLocation] = useState(record?.location || '');
  const [address, setAddress] = useState(record?.address || '');
  const [postcode, setPostcode] = useState(record?.postcode || '');
  const [notes, setNotes] = useState(record?.notes || '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    const draft = {
      name: clean(name),
      location: clean(location),
      address: clean(address),
      postcode: clean(postcode).toUpperCase(),
      notes: notes.trim(),
    };
    if (!draft.name || !draft.location || !draft.address)
      return setError('Enter the venue name, town and full address.');
    if (
      venues.some((v) => v.id !== record?.id && v.name.toLowerCase() === draft.name.toLowerCase())
    )
      return setError('This venue name is already in the directory.');
    setSaving(true);
    try {
      await onSave(draft, record?.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save venue.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      title={record ? 'Edit venue' : 'Add a venue'}
      subtitle="Updates appear automatically on linked class calendars."
      onClose={saving ? () => {} : onClose}
    >
      <form className="reg-form" onSubmit={(e) => void submit(e)}>
        <Field label="Venue name *">
          <input
            required
            disabled={saving}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={100}
            placeholder="e.g. Community Hall"
          />
        </Field>
        <Field label="Town or city *">
          <input
            required
            disabled={saving}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            maxLength={100}
            placeholder="e.g. Durham"
          />
        </Field>
        <Field label="Street address *">
          <input
            required
            disabled={saving}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            maxLength={240}
            placeholder="Full address (include postcode if already stored there)"
          />
        </Field>
        <Field label="Postcode (optional separate field)">
          <input
            disabled={saving}
            value={postcode}
            onChange={(e) => setPostcode(e.target.value)}
            maxLength={20}
            placeholder="e.g. DH1 5BL"
          />
        </Field>
        <Field label="Venue notes (optional)">
          <textarea
            disabled={saving}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={500}
            rows={3}
            placeholder="Entrance, parking, accessibility or other venue details"
          />
        </Field>
        <div className="reg-info">
          <MapPin size={16} />
          <span>
            Linked calendar sessions keep their dates, teachers and original records. Renaming or
            correcting this venue changes its displayed details, not the sessions.
          </span>
        </div>
        {error && (
          <p className="reg-error" role="alert">
            {error}
          </p>
        )}
        <div className="reg-modal-actions">
          <button type="button" className="reg-secondary" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button className="reg-primary" type="submit" disabled={saving}>
            {saving ? 'Saving…' : record ? 'Save venue' : 'Add venue'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
export function VenueManager({
  venues,
  onAdd,
  onEdit,
  onArchive,
  onRestore,
  onDelete,
  canEdit = false,
  linkedCounts = {},
  error = '',
  audience = 'admin',
  busy = false,
  selectedVenue = '',
  hideHeading = false,
}: any) {
  const [pendingAction, setPendingAction] = useState<any>(null);
  const [actionError, setActionError] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const learnerView = audience === 'learner';
  const rows = useMemo(
    () =>
      venues
        .filter((v) => !learnerView || (v.status !== 'archived' && v.archived !== true))
        .map((v) => ({
          ...v,
          linked: linkedCounts[v.id] || { masters: 0, sessions: 0, events: 0 },
        })),
    [venues, linkedCounts, learnerView],
  );
  const normalise = (value: any) =>
    String(value || '')
      .toLocaleLowerCase('en-GB')
      .replace(/[^a-z0-9]/g, '');
  const query = normalise(selectedVenue);
  const selectedRow = query
    ? rows.find((v) =>
        [v.id, v.name, v.address, v.location, v.postcode].some(
          (value) => normalise(value) && normalise(value) === query,
        ),
      ) ||
      rows.find((v) =>
        [v.name, v.address, v.location, v.postcode].some(
          (value) =>
            normalise(value) &&
            (normalise(value).includes(query) || query.includes(normalise(value))),
        ),
      )
    : null;
  const rowId = (row: any) => `venue-card-${String(row.id).replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const linked = (venue: any) =>
    Number(venue.linked.masters || 0) +
      Number(venue.linked.sessions || 0) +
      Number(venue.linked.events || 0) >
    0;
  const archived = (venue: any) => venue.status === 'archived' || venue.archived === true;
  const confirmAction = async () => {
    if (!pendingAction || actionBusy) return;
    setActionBusy(true);
    setActionError('');
    try {
      if (pendingAction.action === 'archive') await onArchive(pendingAction.venue);
      else if (pendingAction.action === 'restore') await onRestore(pendingAction.venue);
      else await onDelete(pendingAction.venue);
      setPendingAction(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to update this venue.');
    } finally {
      setActionBusy(false);
    }
  };
  useEffect(() => {
    if (selectedRow && learnerView)
      document
        .getElementById(rowId(selectedRow))
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [selectedRow?.id, learnerView]);
  return (
    <>
      {!hideHeading && (
        <div className="page-heading">
          <div>
            <div className="eyebrow">
              {learnerView ? 'ACADEMY DIRECTORY' : 'CENTRAL VENUE DIRECTORY'}
            </div>
            <h1>{learnerView ? 'Venues' : 'Teaching venues'}</h1>
            <p>
              {learnerView
                ? 'Venues available to your approved academy classes.'
                : 'Manage teaching venues shared by Raagasudha and Śruti.'}
            </p>
          </div>
          <div className="heading-actions">
            {canEdit && (
              <button className="reg-primary" onClick={onAdd}>
                <Plus size={17} /> Add venue
              </button>
            )}
          </div>
        </div>
      )}
      <section className="surface reg-section">
        <div className="reg-section-head">
          <h2>Venue directory</h2>
          <span className="reg-count">{rows.length} venues</span>
        </div>
        {error && (
          <p className="reg-error" role="alert">
            Could not load venues: {error}
          </p>
        )}
        {busy && <p role="status">Loading venues…</p>}
        <div className="venue-manage-grid">
          {rows.map((v) => (
            <article
              id={rowId(v)}
              className={`venue-manage-card${selectedRow?.id === v.id ? ' is-selected' : ''}`}
              key={v.id}
            >
              <div className="venue-manage-head">
                <MapPin size={19} />
                <strong>{v.name}</strong>
              </div>
              {v.address && <p>{v.address}</p>}
              {v.postcode &&
                !String(v.address).toUpperCase().includes(String(v.postcode).toUpperCase()) && (
                  <p>{v.postcode}</p>
                )}
              <small>
                {learnerView
                  ? v.location || 'Available to your academy classes'
                  : `${v.location} · ${v.linked.masters} master class${v.linked.masters === 1 ? '' : 'es'} · ${v.linked.sessions} dated session${v.linked.sessions === 1 ? '' : 's'} · ${v.linked.events || 0} event${v.linked.events === 1 ? '' : 's'}${archived(v) ? ' · Archived' : ''}`}
              </small>
              {v.notes && <p>{v.notes}</p>}
              {canEdit && (
                <div className="reg-actions">
                  <button
                    className="reg-icon-btn"
                    aria-label={`Edit ${v.name}`}
                    title="Edit venue"
                    onClick={() => onEdit(v)}
                  >
                    <Pencil size={16} />
                    <span className="venue-action-label">Edit</span>
                  </button>
                  {archived(v) ? (
                    <button
                      className="reg-icon-btn"
                      aria-label={`Restore ${v.name}`}
                      title="Restore venue"
                      onClick={() => setPendingAction({ action: 'restore', venue: v })}
                    >
                      <RotateCcw size={16} />
                      <span className="venue-action-label">Restore</span>
                    </button>
                  ) : linked(v) ? (
                    <button
                      className="reg-icon-btn"
                      aria-label={`Archive ${v.name}`}
                      title="Archive venue"
                      onClick={() => setPendingAction({ action: 'archive', venue: v })}
                    >
                      <Archive size={16} />
                      <span className="venue-action-label">Archive</span>
                    </button>
                  ) : null}
                  {!linked(v) && (
                    <button
                      className="reg-icon-btn reg-icon-danger"
                      aria-label={`Delete ${v.name}`}
                      title="Delete venue"
                      onClick={() => setPendingAction({ action: 'delete', venue: v })}
                    >
                      <Trash2 size={16} />
                      <span className="venue-action-label">Delete</span>
                    </button>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
        {!rows.length && !error && !busy && (
          <div className="reg-empty venue-empty-state">
            <MapPin size={27} />
            <strong>
              {learnerView ? 'No venues available yet' : 'No venues in the directory yet'}
            </strong>
            <p>
              {learnerView
                ? 'Your academy has not added any teaching venues yet. Contact your administrator if you expected to see one.'
                : canEdit
                  ? 'Add a venue to make it available when scheduling in-person classes.'
                  : 'An authorised academy administrator can add teaching venues here.'}
            </p>
          </div>
        )}
        {learnerView ? (
          <p className="reg-footnote">
            <MapPin size={15} /> Read-only venues for this academy.
          </p>
        ) : (
          <p className="reg-footnote">
            <CheckCircle2 size={15} /> Venues linked to classes, sessions or events can be archived;
            unused venues can be deleted. Archived venues remain on past records.
          </p>
        )}
      </section>
      {pendingAction && (
        <Dialog
          title={
            pendingAction.action === 'archive'
              ? 'Archive venue'
              : pendingAction.action === 'restore'
                ? 'Restore venue'
                : 'Delete venue'
          }
          subtitle={pendingAction.venue.name}
          onClose={actionBusy ? () => {} : () => setPendingAction(null)}
        >
          <p>
            {pendingAction.action === 'archive'
              ? 'This venue will no longer be available for new classes or events. Existing calendar records will keep their venue details.'
              : pendingAction.action === 'restore'
                ? 'This venue will become available again when scheduling new classes or events.'
                : 'This venue has no linked classes, sessions or events. Deleting it is permanent.'}
          </p>
          {actionError && (
            <p className="reg-error" role="alert">
              {actionError}
            </p>
          )}
          <div className="reg-modal-actions">
            <button
              className="reg-secondary"
              disabled={actionBusy}
              onClick={() => setPendingAction(null)}
            >
              Cancel
            </button>
            <button
              className={pendingAction.action === 'delete' ? 'reg-danger' : 'reg-primary'}
              disabled={actionBusy}
              onClick={() => void confirmAction()}
            >
              {actionBusy
                ? 'Saving…'
                : pendingAction.action === 'archive'
                  ? 'Archive venue'
                  : pendingAction.action === 'restore'
                    ? 'Restore venue'
                    : 'Delete venue'}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
