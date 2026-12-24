import { useCallback, useEffect, useState } from 'react';
import {
  FileText,
  FileSpreadsheet,
  ClipboardList,
  FolderPlus,
  Layers3,
  Pencil,
  Plus,
  Trash2,
  Globe,
} from 'lucide-react';
import type { CloudSession } from './CloudAuth';
import './swaramitraGroupSources.css';

type Kind =
  'live-doc' | 'live-sheet' | 'live-form' | 'doc' | 'sheet' | 'form' | 'inline' | 'public-only';
type Source = {
  row?: number;
  title: string;
  kind: Kind;
  sourceId: string;
  range: string;
  sheetTab?: string;
  sheetCells?: string;
};

// Keep the editor fields separate while retaining the registry's A1 notation.
function sheetFields(range: string): { sheetTab: string; sheetCells: string } {
  const separator = range.lastIndexOf('!');
  if (separator < 0) return { sheetTab: '', sheetCells: range };
  let sheetTab = range.slice(0, separator).trim();
  if (sheetTab.startsWith("'") && sheetTab.endsWith("'"))
    sheetTab = sheetTab.slice(1, -1).replaceAll("''", "'");
  return { sheetTab, sheetCells: range.slice(separator + 1).trim() };
}

function sheetRange(tab: string, cells: string): string {
  const name = tab.trim();
  if (!name || !cells.trim()) return '';
  const title = /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
    ? name
    : "'" + name.replaceAll("'", "''") + "'";
  return title + '!' + cells.trim();
}
type Group = {
  groupId: string;
  name: string;
  institution: 'raaga' | 'sruti' | 'shared';
  adminContact: string;
  groupContext?: string;
  includePublic: boolean;
  sources: Source[];
};
type Registry = { groups: Group[]; version: string; writeBlocked?: boolean };
const apiUrl = () =>
  import.meta.env.VITE_SWARAMITRA_PAIRING_API_URL?.trim().replace(/\/+$/, '') || '';
const kindLabels: Record<Kind, string> = {
  'live-doc': 'Google Doc',
  'live-sheet': 'Google Sheet',
  'live-form': 'Google Form',
  doc: 'Legacy document',
  sheet: 'Legacy sheet',
  form: 'Legacy form',
  inline: 'Registry note',
  'public-only': 'Public websites',
};
const freshGroup = (): Group => ({
  groupId: '',
  name: '',
  institution: 'shared',
  adminContact: '',
  groupContext: '',
  includePublic: true,
  sources: [],
});
const freshSource = (): Source => ({ title: '', kind: 'live-doc', sourceId: '', range: '' });
const sourceIcon = (kind: Kind) =>
  kind === 'live-sheet' || kind === 'sheet'
    ? FileSpreadsheet
    : kind === 'live-form' || kind === 'form'
      ? ClipboardList
      : kind === 'public-only'
        ? Globe
        : FileText;

export default function SwaraMitraGroupSources({
  cloud,
  apiBaseUrl,
}: {
  cloud: CloudSession;
  apiBaseUrl?: string;
}) {
  const [registry, setRegistry] = useState<Registry | null>(null);
  const [draft, setDraft] = useState<Group | null>(null);
  const [review, setReview] = useState(false);
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const request = useCallback(
    async (method: 'GET' | 'PUT', body?: unknown) => {
      const api = (apiBaseUrl || apiUrl()).replace(/\/+$/, '');
      if (!api) throw new Error('SwaraMitra API is not configured for this environment.');
      const response = await (cloud.fetcher || fetch)(api + '/api/ops/group-sources', {
        method,
        headers: {
          Authorization: 'Bearer ' + (await cloud.getAccessToken()),
          'Content-Type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        cache: 'no-store',
      });
      const result = (await response.json()) as Registry & { error?: string };
      if (!response.ok) throw new Error(result.error || 'The request could not be completed.');
      return result;
    },
    [cloud, apiBaseUrl],
  );

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      setRegistry(await request('GET'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load groups.');
    } finally {
      setBusy(false);
    }
  }, [request]);
  useEffect(() => {
    void load();
  }, [load]);

  function edit(group: Group, deleting = false) {
    setDraft({
      ...group,
      sources: group.sources.map((source) => ({
        ...source,
        ...(source.kind === 'live-sheet' ? sheetFields(source.range) : {}),
      })),
    });
    setRemove(deleting);
    setReview(deleting);
    setError('');
    setNotice('');
  }
  function updateSource(index: number, change: Partial<Source>) {
    if (!draft) return;
    setDraft({
      ...draft,
      sources: draft.sources.map((source, i) => (i === index ? { ...source, ...change } : source)),
    });
  }
  async function save() {
    if (!draft || !registry) return;
    setBusy(true);
    setError('');
    try {
      const group = {
        ...draft,
        sources: draft.sources.map((source) => {
          if (source.kind === 'live-sheet') return source;
          const { sheetTab: _tab, sheetCells: _cells, ...rest } = source;
          return rest;
        }),
      };
      await request('PUT', { version: registry.version, group, remove });
      const updated = await request('GET');
      setRegistry(updated);
      setDraft(null);
      setReview(false);
      setRemove(false);
      setNotice(remove ? 'Group removed from the registry.' : 'Group sources saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save changes.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="group-sources" aria-label="WhatsApp Group Sources">
      <header className="group-sources__header">
        <div>
          <p className="group-sources__eyebrow">SWARAMITRA · SYSTEMS</p>
          <h1>WhatsApp Group Sources</h1>
          <p>Manage what Charu can use in each WhatsApp group.</p>
        </div>
        {!draft && (
          <button
            className="gs-primary"
            disabled={busy || !registry || registry.writeBlocked}
            onClick={() => edit(freshGroup())}
          >
            <FolderPlus size={18} /> Add group
          </button>
        )}
      </header>
      {error && (
        <div className="gs-error" role="alert">
          {error}
          {!draft && <button onClick={() => void load()}>Retry</button>}
        </div>
      )}
      {notice && (
        <p className="gs-notice" role="status">
          {notice}
        </p>
      )}
      {registry?.writeBlocked && (
        <div className="gs-error" role="alert">
          This registry contains legacy approvals. Migrate them before editing to preserve their
          validity.
        </div>
      )}
      {busy && !registry && <p role="status">Loading groups…</p>}
      {!draft && registry && (
        <section className="gs-list" aria-label="WhatsApp groups">
          {registry.groups.length === 0 && <p>No groups yet. Add a group to get started.</p>}
          {registry.groups.map((group) => (
            <article className="gs-card" key={group.groupId}>
              <div className="gs-card__header">
                <div className="gs-card__identity">
                  <span className="gs-card__icon" aria-hidden="true">
                    <Layers3 size={21} />
                  </span>
                  <div>
                    <h2>{group.name}</h2>
                    <p>
                      {group.institution === 'raaga'
                        ? 'Raaga Sudha'
                        : group.institution === 'sruti'
                          ? 'Śruti'
                          : 'Both academies'}
                      {' · '}
                      {group.sources.length} {group.sources.length === 1 ? 'source' : 'sources'}
                      {group.includePublic ? ' · Public websites on' : ''}
                    </p>
                  </div>
                </div>
                <div className="gs-actions">
                  <button
                    disabled={registry.writeBlocked}
                    onClick={() => edit(group)}
                    aria-label={'Edit ' + group.name}
                  >
                    <Pencil size={17} /> Edit
                  </button>
                  <button
                    disabled={registry.writeBlocked}
                    onClick={() => edit(group, true)}
                    aria-label={'Remove ' + group.name}
                  >
                    <Trash2 size={17} /> Remove
                  </button>
                </div>
              </div>
              <div className="gs-card__sources">
                <h3>
                  Group sources <span>{group.sources.length}</span>
                </h3>
                {group.sources.length ? (
                  <ul>
                    {group.sources.map((source) => {
                      const Icon = sourceIcon(source.kind);
                      return (
                        <li key={source.row}>
                          <Icon size={18} aria-hidden="true" />
                          <span className="gs-source__title">{source.title}</span>
                          <span className="gs-source__kind">{kindLabels[source.kind]}</span>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p>No group sources added yet.</p>
                )}
              </div>
            </article>
          ))}
        </section>
      )}
      {draft && (
        <section className="gs-card gs-editor">
          <h2>
            {review
              ? remove
                ? 'Review group removal'
                : 'Review changes'
              : draft.groupId
                ? 'Edit group'
                : 'Add group'}
          </h2>
          {review ? (
            <>
              <p>
                {remove
                  ? 'This removes the group from Charu’s approved registry.'
                  : 'Confirm these settings to publish them to the group registry.'}
              </p>
              <dl>
                <dt>WhatsApp group</dt>
                <dd>{draft.name}</dd>
                <dt>Academy</dt>
                <dd>
                  {draft.institution === 'raaga'
                    ? 'Raaga Sudha'
                    : draft.institution === 'sruti'
                      ? 'Śruti'
                      : 'Both academies'}
                </dd>
                {!remove && (
                  <>
                    <dt>Public websites</dt>
                    <dd>{draft.includePublic ? 'Enabled' : 'Disabled'}</dd>
                    <dt>Charu group context</dt>
                    <dd className="gs-context-preview">{draft.groupContext || 'None'}</dd>
                    <dt>Group sources</dt>
                    <dd>
                      {draft.sources.length
                        ? draft.sources
                            .map((source) =>
                              source.kind === 'live-sheet'
                                ? source.title + ' · ' + source.range
                                : source.title,
                            )
                            .join(', ')
                        : 'None'}
                    </dd>
                  </>
                )}
              </dl>
              <div className="gs-actions">
                <button
                  disabled={busy}
                  onClick={() => {
                    setReview(false);
                    setRemove(false);
                  }}
                >
                  Back
                </button>
                <button className="gs-primary" disabled={busy} onClick={() => void save()}>
                  {busy ? 'Saving…' : remove ? 'Confirm removal' : 'Confirm and publish'}
                </button>
              </div>
            </>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                setError('');
                setReview(true);
              }}
            >
              <label>
                WhatsApp group name
                <input
                  required
                  maxLength={160}
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </label>
              <label>
                Academy
                <select
                  value={draft.institution}
                  onChange={(e) =>
                    setDraft({ ...draft, institution: e.target.value as Group['institution'] })
                  }
                >
                  <option value="shared">Both academies</option>
                  <option value="raaga">Raaga Sudha</option>
                  <option value="sruti">Śruti</option>
                </select>
              </label>
              <label>
                Group admin contact (optional)
                <input
                  maxLength={160}
                  value={draft.adminContact}
                  onChange={(e) => setDraft({ ...draft, adminContact: e.target.value })}
                />
              </label>
              <label>
                Charu group context (optional)
                <textarea
                  maxLength={2000}
                  rows={5}
                  value={draft.groupContext ?? ''}
                  placeholder="Describe the group’s purpose, who it is for, and how Charu should respond."
                  aria-describedby="gs-context-help"
                  onChange={(e) => setDraft({ ...draft, groupContext: e.target.value })}
                />
                <small id="gs-context-help">
                  Used to understand the group and preferred response style. Access still depends on
                  approved sources and permissions. Avoid sensitive personal details.
                </small>
              </label>
              <label className="gs-check">
                <input
                  type="checkbox"
                  checked={draft.includePublic}
                  onChange={(e) => setDraft({ ...draft, includePublic: e.target.checked })}
                />{' '}
                Allow public information from both academy websites
              </label>
              <h3>Group sources</h3>
              {draft.sources.map((source, index) => (
                <fieldset key={source.row ?? 'new-' + index}>
                  <legend>Source {index + 1}</legend>
                  <label>
                    Title
                    <input
                      required
                      maxLength={160}
                      value={source.title}
                      onChange={(e) => updateSource(index, { title: e.target.value })}
                    />
                  </label>
                  <label>
                    Type
                    <select
                      value={source.kind}
                      onChange={(e) =>
                        updateSource(index, {
                          kind: e.target.value as Kind,
                          sourceId: '',
                          range: '',
                          sheetTab: '',
                          sheetCells: '',
                        })
                      }
                    >
                      {(
                        [
                          'live-doc',
                          'live-sheet',
                          'live-form',
                          'public-only',
                          ...(!source.kind.startsWith('live-') && source.kind !== 'public-only'
                            ? [source.kind]
                            : []),
                        ] as Kind[]
                      ).map((kind) => (
                        <option key={kind} value={kind}>
                          {kindLabels[kind]}
                        </option>
                      ))}
                    </select>
                  </label>
                  {source.kind.startsWith('live-') && (
                    <label>
                      Google editor link or file ID
                      <input
                        required
                        value={source.sourceId}
                        onChange={(e) => updateSource(index, { sourceId: e.target.value })}
                      />
                    </label>
                  )}
                  {source.kind === 'live-sheet' && (
                    <div className="gs-sheet-fields">
                      <label>
                        Sheet tab name
                        <input
                          required
                          maxLength={100}
                          placeholder="Arrival Schedule"
                          value={source.sheetTab ?? ''}
                          aria-describedby={'gs-tab-help-' + index}
                          onChange={(e) => {
                            const sheetTab = e.target.value;
                            updateSource(index, {
                              sheetTab,
                              range: sheetRange(sheetTab, source.sheetCells ?? ''),
                            });
                          }}
                        />
                        <small id={'gs-tab-help-' + index}>
                          The exact tab name shown at the bottom of the Google Sheet.
                        </small>
                      </label>
                      <label>
                        Cell range
                        <input
                          required
                          maxLength={40}
                          pattern="[A-Za-z]+[0-9]+:[A-Za-z]+[0-9]+"
                          placeholder="A1:C20"
                          value={source.sheetCells ?? ''}
                          aria-describedby={'gs-range-help-' + index}
                          onChange={(e) => {
                            const sheetCells = e.target.value;
                            updateSource(index, {
                              sheetCells,
                              range: sheetRange(source.sheetTab ?? '', sheetCells),
                            });
                          }}
                        />
                        <small id={'gs-range-help-' + index}>
                          Cells to read, for example A1:C20. Include row numbers, up to 500 rows.
                        </small>
                      </label>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({ ...draft, sources: draft.sources.filter((_, i) => i !== index) })
                    }
                  >
                    <Trash2 size={16} /> Remove source
                  </button>
                </fieldset>
              ))}
              <button
                type="button"
                disabled={draft.sources.length >= 10}
                onClick={() => setDraft({ ...draft, sources: [...draft.sources, freshSource()] })}
              >
                <Plus size={17} /> Add source
              </button>
              <div className="gs-actions gs-footer">
                <button
                  type="button"
                  onClick={() => {
                    setDraft(null);
                    setError('');
                  }}
                >
                  Cancel
                </button>
                <button className="gs-primary" type="submit">
                  Review changes
                </button>
              </div>
            </form>
          )}
        </section>
      )}
    </section>
  );
}
