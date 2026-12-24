import { useEffect, useState } from 'react';
import { BarChart3, RefreshCw } from 'lucide-react';
import type { CloudSession } from './CloudAuth';
import type { AnalyticsRange, WebsiteAnalyticsReport } from './api/sadhanaClient';
import './websiteAnalytics.css';

const ranges: Array<{ value: AnalyticsRange; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'Last 7 days' },
  { value: 'month', label: 'Last 30 days' },
  { value: 'total', label: 'Total' },
];

export default function WebsiteAnalytics({ cloud }: { cloud: CloudSession }) {
  const [range, setRange] = useState<AnalyticsRange>('total');
  const [report, setReport] = useState<WebsiteAnalyticsReport | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    let pending = false;
    const load = async () => {
      if (pending || !active) return;
      pending = true;
      setLoading(true);
      try {
        const data = await cloud.api.websiteAnalytics(range);
        if (active) {
          setReport(data);
          setError('');
        }
      } catch (cause) {
        if (active) {
          setReport(null);
          setError(cause instanceof Error ? cause.message : 'Could not load website analytics.');
        }
      } finally {
        pending = false;
        if (active) setLoading(false);
      }
    };
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [cloud.api, range, refresh]);

  const current = report?.range === range ? report : null;
  return (
    <section className="website-analytics" aria-labelledby="website-analytics-title">
      <header className="website-analytics-header">
        <div>
          <p className="website-analytics-eyebrow">
            <BarChart3 size={17} /> Systems
          </p>
          <h1 id="website-analytics-title">Website analytics</h1>
          <p>Page views across the Śruti and Raaga Sudha websites and Sadhana portals.</p>
        </div>
        <button type="button" onClick={() => setRefresh((n) => n + 1)} disabled={loading}>
          <RefreshCw size={16} /> Refresh
        </button>
      </header>
      <div className="website-analytics-controls">
        <label>
          Date range
          <select value={range} onChange={(e) => setRange(e.target.value as AnalyticsRange)}>
            {ranges.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        <p aria-live="polite">
          {loading
            ? 'Checking Google Analytics…'
            : current
              ? `Last checked ${new Date(current.checkedAt).toLocaleString('en-GB')}`
              : 'No report available'}
        </p>
      </div>
      {error && (
        <p role="alert" className="website-analytics-error">
          {error}
        </p>
      )}
      <div className="website-analytics-grid">
        {(current?.properties || []).map((property) => (
          <article className="website-analytics-card" key={property.key}>
            <h2>{property.label}</h2>
            <strong className={property.views === null ? 'is-unavailable' : undefined}>
              {property.views === null ? 'Unavailable' : property.views.toLocaleString('en-GB')}
            </strong>
            <span>Views</span>
          </article>
        ))}
      </div>
      <p className="website-analytics-note">
        Refreshes every minute while this page is open. Google Analytics may take time to process
        recent views. Total includes available GA4 history. Sadhana counts consenting adult staff
        and verified parents. Student activity is excluded.
      </p>
    </section>
  );
}
