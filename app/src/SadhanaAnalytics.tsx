import { useEffect, useState } from 'react';
import type { SadhanaApiClient } from './api/sadhanaClient';
import './sadhanaAnalytics.css';

type Academy = 'sruti' | 'raaga';
export type PortalAccessRole = 'admin' | 'teacher' | 'parent' | 'viewer';
const hosts: Record<string, Academy> = {
  'sadhana.sruti.co.uk': 'sruti',
  'sadhana-dev.sruti.co.uk': 'sruti',
  'sadhana.raagasudhamusic.co.uk': 'raaga',
};
const preferenceKey = 'sadhana:usage-counts';
let lastView = '';

function paused(academy: Academy) {
  try {
    return (
      localStorage.getItem(preferenceKey) === 'paused' ||
      localStorage.getItem(`sadhana:analytics:${academy}`) === 'declined' ||
      localStorage.getItem('sadhana:analytics:combined') === 'declined'
    );
  } catch {
    return false;
  }
}

// No Google tag, visitor identifier, page URL or account details are sent.
// The authenticated API increments a daily counter for the portal host.
export default function SadhanaAnalytics({
  api,
  sessionKey,
  page,
  workspace,
}: {
  api?: SadhanaApiClient;
  sessionKey?: string;
  page: string;
  workspace: string;
}) {
  const academy = hosts[window.location.hostname];
  const [isPaused, setPaused] = useState(() => (academy ? paused(academy) : false));
  const [settings, setSettings] = useState(false);

  useEffect(() => {
    if (!academy) return;
    const syncPreference = () => setPaused(paused(academy));
    window.addEventListener('storage', syncPreference);
    return () => window.removeEventListener('storage', syncPreference);
  }, [academy]);

  useEffect(() => {
    if (!api || !sessionKey) {
      lastView = '';
      return;
    }
    if (!academy || isPaused) return;
    // React development Strict Mode may run the same effect twice.
    const view = JSON.stringify([sessionKey, academy, workspace, page]);
    if (lastView === view) return;
    lastView = view;
    void api.recordPortalView(academy).catch(() => {
      // Counting must never interrupt portal access or replay a possibly successful write.
    });
  }, [api, sessionKey, academy, workspace, page, isPaused]);

  if (!academy || !api || !sessionKey) return null;
  function setPreference(next: boolean) {
    try {
      if (next) localStorage.setItem(preferenceKey, 'paused');
      else {
        localStorage.removeItem(preferenceKey);
        localStorage.removeItem(`sadhana:analytics:${academy}`);
        localStorage.removeItem('sadhana:analytics:combined');
      }
    } catch {
      /* Preference applies for this session. */
    }
    setPaused(next);
    setSettings(false);
  }
  return (
    <div className="sadhana-analytics">
      {settings && (
        <section className="sadhana-analytics-panel" aria-label="Usage count preferences">
          <strong>Portal usage counts</strong>
          <p>
            Sadhana counts page views by day and academy to help improve the portal. The count
            contains no names, page addresses or account identifiers. You can pause counting on this
            browser at any time.
          </p>
          <div className="sadhana-analytics-actions">
            <button type="button" onClick={() => setPreference(!isPaused)}>
              {isPaused ? 'Resume counting' : 'Pause counting'}
            </button>
            <button type="button" onClick={() => setSettings(false)}>
              Close
            </button>
          </div>
        </section>
      )}
      <small>
        {isPaused
          ? 'Portal counting is paused.'
          : 'Portal page views are counted to improve Sadhana.'}
      </small>{' '}
      <button className="sadhana-analytics-link" type="button" onClick={() => setSettings(true)}>
        Usage count preferences
      </button>
    </div>
  );
}
