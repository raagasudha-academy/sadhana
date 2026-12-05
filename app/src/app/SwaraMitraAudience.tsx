import { useEffect, useState } from 'react';
import type { CloudSession } from '../CloudAuth';
import type { InstitutionId } from '../types';

type AudienceRecord = {
  studentId: string;
  displayName?: string;
  whatsappAllowed: boolean;
  whatsappReady: boolean;
};

/** Preview the opted-in audience before a teacher sends a class update. */
export function SwaraMitraAudience({
  cloud,
  institution,
  classId,
  classIds,
  draft,
  suggestedMessage,
  onDraftChange,
  disabled = false,
  disabledHint,
}: {
  cloud: CloudSession | null;
  institution: InstitutionId | 'shared';
  classId?: string;
  classIds?: string[];
  draft: { enabled: boolean; message: string };
  suggestedMessage: string;
  onDraftChange: (draft: { enabled: boolean; message: string }) => void;
  disabled?: boolean;
  disabledHint?: string;
}) {
  const [records, setRecords] = useState<AudienceRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const requestedClassIds = classIds?.length ? classIds : classId ? [classId] : [];
  const requestedClassIdKey = requestedClassIds.join('|');

  useEffect(() => {
    if (
      !cloud ||
      !requestedClassIds.length ||
      (institution !== 'raaga' && institution !== 'sruti')
    ) {
      setRecords([]);
      setError('');
      return;
    }
    let active = true;
    setLoading(true);
    setRecords([]);
    setError('');
    Promise.all(
      requestedClassIdKey
        .split('|')
        .map((selectedClassId) =>
          cloud.api.listSwaraMitraPreferences(institution, selectedClassId),
        ),
    )
      .then((results) => {
        if (active) {
          const unique = new Map<string, AudienceRecord>();
          for (const { records: next } of results)
            for (const record of next) unique.set(record.studentId, record);
          setRecords([...unique.values()]);
        }
      })
      .catch((e: Error) => {
        if (active) setError(e.message || 'Could not load the class notification audience.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [cloud?.api, institution, requestedClassIdKey]);

  const allowed = records.filter((record) => record.whatsappAllowed && record.whatsappReady);
  const inAppOnly = records.filter((record) => !record.whatsappAllowed || !record.whatsappReady);

  return (
    <section className="swaramitra-audience" aria-label="SwaraMitra notification audience">
      <label className="swaramitra-audience__choice">
        <span>WhatsApp notification</span>
        <input
          type="checkbox"
          disabled={disabled || loading || !!error || allowed.length === 0}
          checked={draft.enabled}
          role="switch"
          aria-label="WhatsApp notification"
          aria-describedby="swaramitra-delivery-status"
          onChange={(event) =>
            onDraftChange({
              enabled: event.target.checked,
              message: draft.message || suggestedMessage,
            })
          }
        />
      </label>
      <p id="swaramitra-delivery-status" className="swaramitra-audience__status">
        {disabled && disabledHint
          ? disabledHint
          : loading
            ? 'Loading this class’s notification choices…'
            : error
              ? `Audience preview unavailable: ${error}`
              : `${allowed.length} eligible for WhatsApp · ${inAppOnly.length} in-app only`}
      </p>
      {draft.enabled && (
        <label className="swaramitra-audience__message">
          Message to send
          <textarea
            value={draft.message || suggestedMessage}
            maxLength={1000}
            rows={3}
            onChange={(event) => onDraftChange({ ...draft, message: event.target.value })}
          />
        </label>
      )}
      {!loading && !error && records.length > 0 && (
        <details>
          <summary>View students</summary>
          <ul>
            {records.map((record) => (
              <li
                className={
                  record.whatsappAllowed && record.whatsappReady
                    ? 'is-whatsapp-allowed'
                    : 'is-in-app-only'
                }
                key={record.studentId}
              >
                <span>{record.displayName || 'Student'}</span>
                <span>
                  {record.whatsappAllowed && record.whatsappReady
                    ? 'WhatsApp allowed'
                    : record.whatsappAllowed
                      ? 'Number unavailable · in-app only'
                      : 'No WhatsApp · in-app only'}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {!loading && !error && records.length === 0 && (
        <p className="swaramitra-audience__status">
          No active students are enrolled in this class.
        </p>
      )}
    </section>
  );
}
