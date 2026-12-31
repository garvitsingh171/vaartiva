'use client';
import { useEffect, useRef, useState } from 'react';
import type {
  KnowledgeSearchResponse,
  EvidenceResolution,
  KnowledgeSearchResult,
  KnowledgePublicationView,
  SourceBlock,
  SourceSpan,
} from '@vaartiva/contracts/knowledge';
import { businessRequest } from '../lib/account-api';

type Scope = { id: string; visibility: string; meetingId: string | null };
const json = (body: unknown) => ({
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
export function KnowledgeDiscovery({ workspaceId }: { workspaceId: string }) {
  const base = `/api/business/workspaces/${workspaceId}/knowledge`;
  const [query, setQuery] = useState(''),
    [scope, setScope] = useState(''),
    [scopes, setScopes] = useState<Scope[]>([]),
    [data, setData] = useState<KnowledgeSearchResponse | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [citation, setCitation] = useState<string | null>(null),
    [publication, setPublication] = useState<KnowledgeSearchResult | null>(null);
  const [processing, setProcessing] = useState<KnowledgeSearchResult | 'query' | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    businessRequest<{ scopes: Scope[] }>(`${base}/scopes`, { signal: abort.signal })
      .then((page) => setScopes(page.scopes))
      .catch(() => {
        if (!abort.signal.aborted)
          setError('Could not load knowledge scopes. Refresh to try again.');
      });
    return () => {
      abort.abort();
      controller.current?.abort();
    };
  }, [base]);
  async function search(offset = 0) {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError('');
    setCitation(null);
    try {
      const page = await businessRequest<KnowledgeSearchResponse>(`${base}/search`, {
        method: 'POST',
        ...json({ query, scopeId: scope || undefined, offset }),
        signal: abort.signal,
      });
      if (!abort.signal.aborted)
        setData((old) =>
          offset && old ? { ...page, results: [...old.results, ...page.results] } : page,
        );
    } catch (error) {
      if (!abort.signal.aborted)
        setError(error instanceof Error ? error.message : 'Could not search knowledge.');
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }
  return (
    <section className="settings-card mt-8" aria-labelledby="knowledge-search-heading">
      <h2 id="knowledge-search-heading" className="text-xl font-semibold">
        Search knowledge
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Find documents by name, reference, or keywords.
      </p>
      <form
        className="form-stack mt-4"
        onSubmit={(event) => {
          event.preventDefault();
          void search();
        }}
      >
        <label htmlFor="knowledge-query">Search your accessible knowledge</label>
        <input
          id="knowledge-query"
          required
          maxLength={512}
          value={query}
          onChange={(event) => {
            controller.current?.abort();
            setBusy(false);
            setData(null);
            setQuery(event.target.value);
          }}
        />
        <label htmlFor="knowledge-scope">Knowledge scope</label>
        <select
          id="knowledge-scope"
          value={scope}
          onChange={(event) => {
            controller.current?.abort();
            setBusy(false);
            setData(null);
            setScope(event.target.value);
          }}
        >
          <option value="">All accessible scopes</option>
          {scopes.map((s) => (
            <option key={s.id} value={s.id}>
              {s.visibility === 'PRIVATE'
                ? 'Private knowledge'
                : s.visibility === 'MEETING'
                  ? 'Meeting knowledge'
                  : 'Workspace knowledge'}{' '}
              · {s.id.slice(0, 8)}
            </option>
          ))}
        </select>
        <button className="primary-button" type="submit" disabled={busy}>
          {busy ? 'Searching…' : 'Search'}
        </button>
      </form>
      <button className="text-button mt-3" onClick={() => setProcessing('query')}>
        Search processing privacy choices
      </button>
      {processing && (
        <ProcessingApproval
          key={processing === 'query' ? 'query' : processing.versionId}
          base={base}
          source={processing === 'query' ? undefined : processing}
          onClose={() => setProcessing(null)}
        />
      )}
      {error && (
        <p className="form-error mt-4" role="alert">
          {error}
        </p>
      )}
      {busy && <p role="status">Searching knowledge…</p>}
      {data && (
        <>
          <p role="status" className="mt-4 text-sm text-muted-foreground">
            {data.semantic.available
              ? 'Title, keyword and meaning search are available.'
              : 'Showing title and keyword matches. Meaning search is unavailable.'}
          </p>
          {!data.results.length && <p className="mt-4">No matching documents you can access.</p>}
          <ul>
            {data.results.map((result) => (
              <li
                key={`${result.documentId}:${result.versionId}`}
                className="border-b border-border py-4"
              >
                <h3 className="font-semibold">{result.title}</h3>
                <p className="mt-2 whitespace-pre-wrap text-sm">{result.snippet}</p>
                <div className="mt-3 flex flex-wrap gap-4">
                  <button
                    className="text-button"
                    onClick={async () => {
                      setError('');
                      try {
                        const resolved = await businessRequest<{ results: EvidenceResolution[] }>(
                          `${base}/evidence/resolve`,
                          {
                            method: 'POST',
                            ...json({
                              references: [
                                result.evidence ?? {
                                  type: 'DOCUMENT_VERSION',
                                  documentId: result.documentId,
                                  citation: result.citation,
                                },
                              ],
                            }),
                          },
                        );
                        const source = resolved.results[0];
                        if (!source?.available) throw new Error('Source unavailable.');
                        setCitation(source.text);
                      } catch {
                        setCitation(null);
                        setError(
                          'This source is no longer available. Search again to refresh your access.',
                        );
                      }
                    }}
                  >
                    View cited source
                  </button>
                  {result.canPublish && result.visibility !== 'MEETING' && (
                    <button className="text-button" onClick={() => setProcessing(result)}>
                      Document processing privacy choices
                    </button>
                  )}
                  {result.canPublish && (
                    <button className="text-button" onClick={() => setPublication(result)}>
                      Publish a redacted copy
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {data.nextOffset !== null && (
            <button
              className="text-button mt-4"
              disabled={busy}
              onClick={() => void search(data.nextOffset!)}
            >
              Load more results
            </button>
          )}
        </>
      )}
      {citation !== null && (
        <aside className="mt-5 rounded-lg border border-border p-4" aria-label="Cited source">
          <h3 className="font-semibold">Exact version citation</h3>
          <blockquote className="mt-2 whitespace-pre-wrap text-sm">{citation}</blockquote>
          <button className="text-button mt-3" onClick={() => setCitation(null)}>
            Close source
          </button>
        </aside>
      )}
      {publication && (
        <PublicationReview
          key={publication.documentId}
          base={base}
          source={publication}
          scopes={scopes}
          onClose={() => setPublication(null)}
        />
      )}
    </section>
  );
}
function PublicationReview({
  base,
  source,
  scopes,
  onClose,
}: {
  base: string;
  source: KnowledgeSearchResult;
  scopes: Scope[];
  onClose: () => void;
}) {
  const [blocks, setBlocks] = useState<SourceBlock[]>([]),
    [nextOffset, setNextOffset] = useState<number | null>(0),
    [redactions, setRedactions] = useState<SourceSpan[]>([]),
    [selection, setSelection] = useState<SourceSpan | null>(null),
    [destination, setDestination] = useState(''),
    [title, setTitle] = useState(''),
    [draft, setDraft] = useState<KnowledgePublicationView | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [existing, setExisting] = useState<KnowledgePublicationView[]>([]);
  const [versions, setVersions] = useState<
      { id: string; number: number; status: string; publishedRunId: string | null }[]
    >([]),
    [versionOffset, setVersionOffset] = useState<number | null>(0),
    [selectedVersion, setSelectedVersion] = useState({
      id: source.versionId,
      runId: source.citation.runId,
    });
  async function loadVersions() {
    setBusy(true);
    setError('');
    try {
      const result = await businessRequest<{
        versions: { id: string; number: number; status: string; publishedRunId: string | null }[];
        nextOffset: number | null;
      }>(`${base}/documents/${source.documentId}?offset=${versionOffset ?? 0}`);
      setVersions((old) => [...old, ...result.versions]);
      setVersionOffset(result.nextOffset);
    } catch {
      setError('Could not load source versions.');
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    const abort = new AbortController();
    businessRequest<{ publications: KnowledgePublicationView[] }>(
      `${base}/documents/${source.documentId}/publications`,
      { signal: abort.signal },
    )
      .then((page) => setExisting(page.publications))
      .catch(() => {
        if (!abort.signal.aborted) setError('Could not load earlier publication revisions.');
      });
    return () => abort.abort();
  }, [base, source.documentId]);
  const region = useRef<HTMLElement | null>(null);
  useEffect(() => {
    region.current?.focus();
  }, []);
  useEffect(() => {
    if (!draft || !['APPROVED', 'PROCESSING'].includes(draft.status)) return;
    let active = true;
    const timer = setInterval(() => {
      businessRequest<KnowledgePublicationView>(`${base}/publications/${draft.id}`)
        .then((value) => {
          if (active) setDraft(value);
        })
        .catch(() => {
          if (active) setError('Could not refresh publication status.');
        });
    }, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [base, draft]);
  async function loadBlocks() {
    setBusy(true);
    try {
      const page = await businessRequest<{
        runId: string;
        blocks: SourceBlock[];
        nextOffset: number | null;
      }>(
        `${base}/documents/${source.documentId}/versions/${selectedVersion.id}/content?offset=${nextOffset ?? 0}`,
      );
      if (page.runId !== selectedVersion.runId)
        throw new Error('The source processing revision changed. Search again.');
      setBlocks((old) => [...old, ...page.blocks]);
      setNextOffset(page.nextOffset);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not load source blocks.');
    } finally {
      setBusy(false);
    }
  }
  async function transition(decision: 'IN_REVIEW' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN') {
    if (!draft) return;
    setBusy(true);
    setError('');
    try {
      setDraft(
        await businessRequest<KnowledgePublicationView>(`${base}/publications/${draft.id}/review`, {
          method: 'POST',
          ...json({ fingerprint: draft.fingerprint, decision }),
        }),
      );
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not update publication.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      ref={region}
      tabIndex={-1}
      aria-labelledby="publication-heading"
      className="mt-6 rounded-xl border border-border bg-raised p-5"
    >
      <div className="flex flex-wrap justify-between gap-3">
        <h3 id="publication-heading" className="text-lg font-semibold">
          Publish a sanitized copy
        </h3>
        <button className="text-button" onClick={onClose}>
          Close publication editor
        </button>
      </div>
      <p className="mt-3 text-sm">
        The destination receives a new plain text document. Review its title, destination and actual
        content before approving. The private original stays separate.
      </p>
      {error && (
        <p role="alert" className="form-error mt-3">
          {error}
        </p>
      )}
      {!draft && existing.length > 0 && (
        <div className="mt-4">
          <h4 className="font-semibold">Earlier publication revisions</h4>
          <ul>
            {existing.map((item) => (
              <li key={item.id}>
                <button
                  className="text-button"
                  onClick={() => {
                    setDraft(item);
                    setDestination(item.destinationScopeId);
                  }}
                >
                  {item.title} · {item.status.toLowerCase().replaceAll('_', ' ')}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!draft && (
        <>
          <div className="form-stack mt-4">
            <label htmlFor="publication-source-version">Exact source version</label>
            <select
              id="publication-source-version"
              value={selectedVersion.id}
              onChange={(event) => {
                const chosen = versions.find((v) => v.id === event.target.value);
                if (chosen?.publishedRunId) {
                  setSelectedVersion({ id: chosen.id, runId: chosen.publishedRunId });
                  setBlocks([]);
                  setNextOffset(0);
                  setRedactions([]);
                  setSelection(null);
                }
              }}
            >
              <option value={source.versionId}>
                Version from selected search result · {source.versionId.slice(0, 8)}
              </option>
              {versions
                .filter(
                  (v) => v.id !== source.versionId && v.status === 'READY' && v.publishedRunId,
                )
                .map((v) => (
                  <option value={v.id} key={v.id}>
                    Version {v.number} · {v.id.slice(0, 8)}
                  </option>
                ))}
            </select>
            {versionOffset !== null && (
              <button className="text-button" disabled={busy} onClick={() => void loadVersions()}>
                Load {versions.length ? 'more ' : ''}source versions
              </button>
            )}
          </div>
          <label className="form-stack mt-4">
            Publication title
            <input
              required
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <div className="form-stack mt-4">
            <label htmlFor="publication-destination">Destination</label>
            <select
              id="publication-destination"
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
            >
              <option value="">Choose shared knowledge</option>
              {scopes
                .filter((s) => s.visibility !== 'PRIVATE')
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.visibility === 'MEETING' ? 'Meeting' : 'Workspace'} knowledge ·{' '}
                    {s.id.slice(0, 8)}
                  </option>
                ))}
            </select>
          </div>
          <p className="mt-3 text-sm">
            Only source and destination managers can publish. Select text below to remove it, or
            remove a whole block.
          </p>
          <ul>
            {blocks.map((block) => (
              <li key={block.index} className="mt-3">
                <label
                  htmlFor={`publication-block-${block.index}`}
                  className="text-sm font-semibold"
                >
                  Source block {block.index + 1}
                </label>
                <textarea
                  id={`publication-block-${block.index}`}
                  aria-label={`Source block ${block.index + 1}`}
                  className="mt-1 max-h-56 w-full rounded-lg border border-border bg-surface p-3 text-sm"
                  readOnly
                  value={block.text}
                  rows={4}
                  onSelect={(e) => {
                    const element = e.currentTarget;
                    if (element.selectionEnd > element.selectionStart)
                      setSelection({
                        block: block.index,
                        start: Array.from(block.text.slice(0, element.selectionStart)).length,
                        end: Array.from(block.text.slice(0, element.selectionEnd)).length,
                      });
                  }}
                />
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={redactions.some(
                      (r) =>
                        r.block === block.index &&
                        r.start === 0 &&
                        r.end === Array.from(block.text).length,
                    )}
                    onChange={(e) =>
                      setRedactions((old) =>
                        e.target.checked
                          ? [
                              ...old.filter((r) => r.block !== block.index),
                              { block: block.index, start: 0, end: Array.from(block.text).length },
                            ]
                          : old.filter((r) => r.block !== block.index),
                      )
                    }
                  />
                  Remove this whole block
                </label>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-wrap gap-4">
            {nextOffset !== null && (
              <button disabled={busy} className="text-button" onClick={() => void loadBlocks()}>
                {blocks.length ? 'Load more source blocks' : 'Load source for redaction'}
              </button>
            )}
            <button
              disabled={!selection || busy}
              className="text-button"
              onClick={() => {
                if (selection) setRedactions((old) => [...old, selection]);
                setSelection(null);
              }}
            >
              Remove selected text
            </button>
            <button className="text-button" onClick={() => setRedactions([])}>
              Clear redactions
            </button>
          </div>
          <p className="mt-2 text-sm" role="status">
            {redactions.length} redaction selections
          </p>
          <button
            className="primary-button mt-4"
            disabled={busy || !title.trim() || !destination}
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                setDraft(
                  await businessRequest<KnowledgePublicationView>(
                    `${base}/documents/${source.documentId}/publications`,
                    {
                      method: 'POST',
                      ...json({
                        versionId: selectedVersion.id,
                        runId: selectedVersion.runId,
                        destinationScopeId: destination,
                        title: title.trim(),
                        requestId: crypto.randomUUID(),
                        redactions,
                      }),
                    },
                  ),
                );
              } catch (error) {
                setError(
                  error instanceof Error ? error.message : 'Could not create publication preview.',
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            Create sanitized preview
          </button>
        </>
      )}
      {draft && (
        <>
          <p className="mt-4 text-sm" role="status">
            Publication status: {draft.status.toLowerCase().replaceAll('_', ' ')}
          </p>
          <h4 className="mt-3 font-semibold">{draft.title}</h4>
          <p className="mt-2 text-sm">Source version: {draft.sourceVersionId}</p>
          <p className="mt-2 text-sm">
            Destination:{' '}
            {draft.destinationScopeId === destination
              ? 'selected shared knowledge scope'
              : draft.destinationScopeId.slice(0, 8)}
          </p>
          {draft.text !== null && (
            <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-surface p-4 text-sm">
              {draft.text}
            </pre>
          )}
          <p className="mt-3 text-sm">
            This preview is immutable. Changes require a new draft and review.
          </p>
          <div className="mt-4 flex flex-wrap gap-4">
            {draft.status === 'DRAFT' && (
              <button
                className="primary-button"
                disabled={busy}
                onClick={() => void transition('IN_REVIEW')}
              >
                Request review
              </button>
            )}
            {draft.status === 'IN_REVIEW' && (
              <>
                <button
                  className="primary-button"
                  disabled={busy}
                  onClick={() => void transition('APPROVED')}
                >
                  Approve this preview
                </button>
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() => void transition('REJECTED')}
                >
                  Reject preview
                </button>
              </>
            )}
            {!['WITHDRAWN', 'REJECTED'].includes(draft.status) && (
              <button
                className="text-button"
                disabled={busy}
                onClick={() => void transition('WITHDRAWN')}
              >
                Withdraw publication
              </button>
            )}
            {['FAILED', 'REJECTED', 'WITHDRAWN'].includes(draft.status) && (
              <button
                className="text-button"
                onClick={() => {
                  setDraft(null);
                  setError('');
                }}
              >
                Create a new draft
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function ProcessingApproval({
  base,
  source,
  onClose,
}: {
  base: string;
  source?: KnowledgeSearchResult;
  onClose: () => void;
}) {
  type ProcessingPolicy = {
    policyVersion: string;
    notice: string;
    queryApproved: boolean;
    model?: string;
    region?: 'us' | 'eu' | 'global' | null;
    expiresAt?: string | null;
  };
  const [policy, setPolicy] = useState<ProcessingPolicy | null>(null),
    [runtimeDisabled, setRuntimeDisabled] = useState(false),
    [loaded, setLoaded] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [done, setDone] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    businessRequest<{
      policy: ProcessingPolicy | null;
      status?: string;
    }>(`${base}/processing-policy`, { signal: abort.signal })
      .then((data) => {
        setPolicy(data.policy);
        setRuntimeDisabled(data.status === 'RUNTIME_DISABLED');
        setLoaded(true);
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          setError('Could not load the approved processing policy.');
          setLoaded(true);
        }
      });
    return () => abort.abort();
  }, [base]);
  async function choose(approve: boolean) {
    if (!policy) return;
    setBusy(true);
    setError('');
    try {
      await businessRequest(
        `${base}/${source ? `documents/${source.documentId}/versions/${source.versionId}/external-processing` : 'query-processing'}`,
        { method: 'PUT', ...json({ approve, policyVersion: policy.policyVersion }) },
      );
      setDone(true);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not record your processing choice.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="mt-4 rounded-lg border border-border p-4"
      aria-label="External embedding processing"
    >
      <h3 className="font-semibold">
        {source ? 'Document embedding processing' : 'Search query processing'}
      </h3>
      {!loaded && <p role="status">Loading processing notice…</p>}
      {loaded && !policy && !error && (
        <p>
          External processing requires a current deployment and workspace grant. Keyword search is
          available.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {policy && !done && (
        <>
          {policy.region && (
            <p className="text-sm">
              {policy.model ?? 'OpenAI embeddings'} ·{' '}
              {{ us: 'United States', eu: 'Europe', global: 'Global processing' }[policy.region]}
              {policy.expiresAt ? ` · Expires ${new Date(policy.expiresAt).toLocaleString()}` : ''}
            </p>
          )}
          {runtimeDisabled && (
            <p role="status">Embedding requests are paused on this deployment.</p>
          )}
          <p className="mt-3 whitespace-pre-wrap text-sm">{policy.notice}</p>
          <p className="mt-3 text-sm">
            {source
              ? 'Your selected document version will be sent to OpenAI to generate search embeddings.'
              : 'Your submitted search text will be sent to OpenAI to generate a query embedding.'}{' '}
            This choice does not grant access to any document. You can withdraw future processing
            permission.
          </p>
          <div className="mt-4 flex flex-wrap gap-4">
            <button className="primary-button" disabled={busy} onClick={() => void choose(true)}>
              I allow this processing
            </button>
            <button className="text-button" disabled={busy} onClick={() => void choose(false)}>
              Withdraw processing permission
            </button>
          </div>
        </>
      )}
      {done && <p role="status">Your processing choice was recorded.</p>}
      <button className="text-button mt-4" onClick={onClose}>
        Close processing notice
      </button>
    </section>
  );
}
