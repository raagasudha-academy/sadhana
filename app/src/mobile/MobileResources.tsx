import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { LinkedLearner, MobileApi } from './model';

type Resource = Awaited<ReturnType<MobileApi['listLearningResources']>>['records'][number];

export function resourceUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export async function openWebResource(url: string) {
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function MobileResources({
  api,
  learner,
  openResource = openWebResource,
}: {
  api: MobileApi;
  learner: LinkedLearner;
  openResource?: (url: string) => Promise<void>;
}) {
  const [records, setRecords] = useState<Resource[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [opening, setOpening] = useState('');
  const [revision, setRevision] = useState(0);
  const { institution, id } = learner;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setRecords([]);
    void api
      .listLearningResources(institution, id)
      .then((result) => {
        if (active) setRecords(result.records.filter((record) => record.status === 'published'));
      })
      .catch(() => {
        if (active) setError('Learning resources could not be loaded.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, institution, id, revision]);

  const open = async (record: Resource) => {
    if (opening) return;
    setOpening(record.id);
    setError('');
    try {
      // Refresh on opening so a file's short-lived signed URL is still valid.
      const fresh = await api.listLearningResources(institution, id);
      const current = fresh.records.find(
        (item) => item.id === record.id && item.status === 'published',
      );
      const url = current && resourceUrl(current.url);
      if (!url) throw new Error('Resource unavailable');
      await openResource(url);
    } catch {
      setError('This resource could not be opened. Refresh and try again.');
    } finally {
      setOpening('');
    }
  };

  return (
    <section className="mobile-card" aria-label="Learning resources">
      <h2>Learning resources</h2>
      {loading ? (
        <p role="status">Loading resources…</p>
      ) : records.length ? (
        records.map((record) => (
          <div className="mobile-list-row mobile-resource" key={record.id}>
            <strong>{record.title}</strong>
            {record.description && <p>{record.description}</p>}
            {(record.hasFile || record.url) && (
              <button type="button" disabled={!!opening} onClick={() => void open(record)}>
                <ExternalLink size={16} /> {record.hasFile ? 'Open file' : 'Open resource'}
              </button>
            )}
          </div>
        ))
      ) : (
        !error && <p>No published resources are listed for this profile.</p>
      )}
      {error && (
        <p className="mobile-alert" role="alert">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={() => setRevision((n) => n + 1)}
        disabled={loading || !!opening}
      >
        Refresh resources
      </button>
    </section>
  );
}
