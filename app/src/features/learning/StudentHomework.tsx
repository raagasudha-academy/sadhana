import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, Info, UploadCloud, X } from 'lucide-react';
import type { StudentPortalContext } from './useStudentPortalController';
import { HomeworkInstructions } from './HomeworkInstructions';
import { LearnerHomeworkMaterials, homeworkMediaKind } from '../../HomeworkMaterials';
import AudioFeedbackRecorder from '../../AudioFeedbackRecorder';
import { homeworkMediaAccept } from '../../homeworkMediaPolicy';

export function StudentHomework({ context }: { context: StudentPortalContext }) {
  const [audioRecording, setAudioRecording] = useState(false);
  const drawerRef = useRef<HTMLElement>(null);
  const {
    cloud,
    inst,
    homeworkDrawerOpen,
    students,
    activeId,
    homework,
    selectedHomework,
    homeworkText,
    setHomeworkText,
    submission,
    setSubmission,
    submissionEditable,
    submissionBusy,
    error,
    message,
    setConfirmHomework,
    attachments,
    uploadHomeworkFiles,
    openAssignment,
    saveAssignment,
    closeHomeworkDrawer,
    homeworkBusy,
    detail,
    classId,
    date,
    rollNumber,
    loading,
  } = context;
  const assignments = [...homework].sort((a, b) =>
    (b.createdAt || `${b.dueDate}T23:59:59`).localeCompare(a.createdAt || `${a.dueDate}T23:59:59`),
  );
  const assignment = homework.find((item) => item.id === selectedHomework);
  useEffect(() => {
    if (!homeworkDrawerOpen) return;
    const previousFocus = document.activeElement;
    const drawer = drawerRef.current;
    const back = drawer?.querySelector<HTMLButtonElement>('.sv1291-homework-back');
    const close = drawer?.querySelector<HTMLButtonElement>('.sv1291-homework-close');
    (back && back.getClientRects().length ? back : close)?.focus();
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [homeworkDrawerOpen]);
  return (
    <section className="sv1278-homework">
      {homeworkBusy && <p role="status">Loading homework…</p>}
      {assignments.length ? (
        <div className="sv1278-assignment-grid">
          {assignments.map((h) => (
            <button
              type="button"
              key={h.id}
              className={`sv1278-assignment ${selectedHomework === h.id ? 'active' : ''}`}
              onClick={() => void openAssignment(h.id)}
            >
              <span className="sv137-homework-card-heading">
                <strong>{h.title}</strong>
                <span
                  className={`sv137-homework-status sv137-homework-status--${h.closed ? 'closed' : h.submissionStatus === 'submitted' ? 'submitted' : 'new'}`}
                >
                  {h.closed ? 'Closed' : h.submissionStatus === 'submitted' ? 'Submitted' : 'New'}
                </span>
              </span>
              <span>
                {detail.classes.find((c) => c.classId === h.classId)?.className || 'Assigned class'}
              </span>
              <small className="sv1278-due-date">
                Due {h.dueDate}
                <span
                  className="sv1278-edit-info"
                  title="Submit your work before the due date. Submitted work can be revised until teacher review."
                  role="img"
                  aria-label="Editing is allowed until the due date or teacher review"
                >
                  <Info size={14} />
                </span>
              </small>
              <span className="sv135-assignment-instructions">
                {h.instructions?.trim()
                  ? `Instructions: ${h.instructions.trim().slice(0, 130)}${h.instructions.trim().length > 130 ? '…' : ''}`
                  : 'No instructions provided'}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p>No homework assigned to this student in this academy.</p>
      )}
      {homeworkDrawerOpen && selectedHomework && (
        <div
          className="sv1291-drawer-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !submissionBusy && !audioRecording) {
              void closeHomeworkDrawer();
            }
          }}
        >
          <section
            ref={drawerRef}
            className="sv1291-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Homework details"
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !submissionBusy && !audioRecording) {
                void closeHomeworkDrawer();
              }
            }}
          >
            <div className="sv1291-drawer-head">
              <button
                type="button"
                className="sv1291-homework-back"
                disabled={submissionBusy || audioRecording}
                onClick={() => void closeHomeworkDrawer()}
              >
                <ChevronLeft size={20} aria-hidden="true" /> Back
              </button>
              <span>Homework details</span>
              <button
                type="button"
                className="sv1291-homework-close"
                aria-label="Close homework details"
                title={
                  audioRecording
                    ? 'Stop recording before closing'
                    : submissionBusy
                      ? 'Wait for the attachment upload to finish'
                      : 'Close homework details'
                }
                disabled={submissionBusy || audioRecording}
                onClick={() => void closeHomeworkDrawer()}
              >
                <X size={20} />
              </button>
            </div>
            {!submission ? (
              <div className="sv1291-homework-loading">
                {error ? (
                  <>
                    <p role="alert">{error}</p>
                    <button type="button" onClick={() => void openAssignment(selectedHomework)}>
                      Try again
                    </button>
                  </>
                ) : (
                  <p role="status">Loading assignment…</p>
                )}
              </div>
            ) : (
              <div className="sv1278-editor">
                <div className="sv1291-homework-body">
                  <h3>{assignment?.title || 'Homework response'}</h3>
                  <p className="sv1278-editor-info">
                    {students.find((x) => x.id === activeId)?.name} · Roll{' '}
                    {detail.student.rollNumber}
                    <span className="sv1291-homework-desktop-due">
                      {' '}
                      · Due {assignment?.dueDate}
                    </span>
                  </p>
                  <div className="sv1291-homework-mobile-meta">
                    <span>
                      {detail.classes.find((item) => item.classId === assignment?.classId)
                        ?.className || 'Assigned class'}
                    </span>
                    <span>Due {assignment?.dueDate || 'Not specified'}</span>
                    <span className="sv1291-homework-status">
                      {submission.reviewedAt
                        ? 'Reviewed'
                        : !submissionEditable
                          ? 'Closed'
                          : submission.status === 'submitted'
                            ? 'Submitted'
                            : 'Open'}
                    </span>
                  </div>
                  <HomeworkInstructions instructions={assignment?.instructions} />
                  <LearnerHomeworkMaterials
                    cloud={cloud}
                    inst={inst}
                    studentId={activeId}
                    homeworkId={selectedHomework}
                  />
                  <label>
                    Written answer
                    <textarea
                      rows={7}
                      maxLength={10000}
                      value={homeworkText}
                      disabled={!submissionEditable || submissionBusy}
                      onChange={(e) => setHomeworkText(e.target.value)}
                      placeholder="Write your response here…"
                    />
                  </label>
                  <div className="sv1278-upload-note">
                    <strong>Attachments · {submission.attachmentIds.length}/4</strong>
                    <p className="sv1278-attachment-hint">
                      Photos over the limit are resized automatically (up to 40 MB). JPG, PNG and
                      WebP uploads limit 5 MB, HEIC 10 MB. Audio up to 20 MB and video up to 100 MB.
                    </p>
                    {message.startsWith('Photos resized and attachments uploaded.') && (
                      <p role="status">{message}</p>
                    )}
                    <div className="sv1278-attachment-actions">
                      <label className="sv1278-media-add">
                        <UploadCloud size={18} />
                        <span>{submissionBusy ? 'Uploading…' : 'Upload files'}</span>
                        <input
                          aria-label="Add homework attachments"
                          type="file"
                          multiple
                          accept={homeworkMediaAccept}
                          disabled={
                            !submissionEditable ||
                            submissionBusy ||
                            submission.attachmentIds.length >= 4
                          }
                          onChange={(e) => {
                            void uploadHomeworkFiles(e.target.files);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      <AudioFeedbackRecorder
                        label="Record an audio attachment"
                        startText="Record audio"
                        reviewBeforeUpload
                        disabled={
                          !submissionEditable ||
                          submissionBusy ||
                          submission.attachmentIds.length >= 4
                        }
                        onRecording={(file) => uploadHomeworkFiles([file])}
                        onRecordingChange={setAudioRecording}
                      />
                      {submissionBusy && (
                        <span className="sv1278-attachment-status" role="status" aria-live="polite">
                          Uploading attachment…
                        </span>
                      )}
                    </div>
                    {error && (
                      <p className="sv1278-attachment-error" role="alert">
                        {error}
                      </p>
                    )}
                    <ul>
                      {attachments
                        .filter((a) => submission.attachmentIds.includes(a.id))
                        .map((a) => (
                          <li key={a.id} className="sv1278-attachment-card">
                            <span className="sv1278-attachment-name">
                              {a.name || `Attached ${homeworkMediaKind(a.mime)}`}
                            </span>
                            {a.url ? (
                              a.mime.startsWith('image/') ? (
                                <a href={a.url} target="_blank" rel="noreferrer">
                                  <img
                                    className="sadhana-homework-image"
                                    src={a.url}
                                    alt="Submitted homework image"
                                    loading="lazy"
                                  />
                                </a>
                              ) : a.mime.startsWith('audio/') ? (
                                <audio
                                  controls
                                  preload="none"
                                  src={a.url}
                                  aria-label="Homework audio"
                                />
                              ) : a.mime.startsWith('video/') ? (
                                <video
                                  controls
                                  playsInline
                                  preload="metadata"
                                  src={a.url}
                                  aria-label="Homework video"
                                />
                              ) : (
                                <a href={a.url} target="_blank" rel="noreferrer">
                                  {a.name || homeworkMediaKind(a.mime)}
                                </a>
                              )
                            ) : (
                              a.name || homeworkMediaKind(a.mime)
                            )}{' '}
                            {submissionEditable && (
                              <button
                                type="button"
                                disabled={submissionBusy}
                                onClick={() =>
                                  setSubmission((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          attachmentIds: prev.attachmentIds.filter(
                                            (id) => id !== a.id,
                                          ),
                                        }
                                      : prev,
                                  )
                                }
                              >
                                Remove
                              </button>
                            )}
                          </li>
                        ))}
                    </ul>
                    {submission.attachmentIds.length > attachments.length && (
                      <p>
                        {submission.attachmentIds.length - attachments.length} attachment(s) will be
                        sent when you submit.
                      </p>
                    )}
                  </div>
                  {submission.feedback && (
                    <p className="sv1278-feedback">
                      <strong>Teacher feedback:</strong> {submission.feedback}
                    </p>
                  )}
                  {submission.feedbackAudioUrl && (
                    <div className="sv1278-feedback sv1278-feedback-audio">
                      <strong>Teacher audio feedback</strong>
                      <audio controls preload="none" src={submission.feedbackAudioUrl} />
                    </div>
                  )}
                </div>
                <footer>
                  <span>
                    {submission.status === 'submitted' ? 'Submitted' : 'Not submitted'}
                    {submission.reviewedAt
                      ? ' · Reviewed · Read-only'
                      : !submissionEditable
                        ? ' · Closed · Read-only'
                        : ''}
                  </span>
                  <div>
                    <button
                      type="button"
                      disabled={
                        !submissionEditable ||
                        submissionBusy ||
                        (!homeworkText.trim() && !submission.attachmentIds.length)
                      }
                      onClick={() =>
                        setConfirmHomework({ studentId: activeId, homeworkId: selectedHomework })
                      }
                    >
                      Submit homework
                    </button>
                  </div>
                </footer>
              </div>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
