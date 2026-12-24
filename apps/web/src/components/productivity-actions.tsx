'use client';
import { useEffect, useRef, useState } from 'react';
import type {
  ConnectionView,
  ProposalView,
  Json,
  ProposalEnvelope,
} from '@vaartiva/contracts/connectors';
import { businessRequest } from '../lib/account-api';
import { ActionApproval } from './integration-management';
import { DriveImportStatus } from './drive-import-status';
import { ActionExecutionHistory } from './action-execution-history';
type Resource = {
  id: string;
  name: string;
  revision?: string;
  mimeType?: string;
  sizeBytes?: number | null;
};
type Source = NonNullable<ProposalEnvelope['source']>;
const ids = ['notion', 'google-drive', 'slack', 'jira', 'gmail'];
export function ProductivityActions({
  workspaceId,
  connections,
}: {
  workspaceId: string;
  connections: ConnectionView[];
}) {
  const base = `/api/business/workspaces/${encodeURIComponent(workspaceId)}`;
  const available = connections.filter(
    (c) => ids.includes(c.connectorId) && c.status === 'CONNECTED',
  );
  const [selected, setSelected] = useState(''),
    [kind, setKind] = useState('notes'),
    [sourceId, setSourceId] = useState(''),
    [destination, setDestination] = useState(''),
    [site, setSite] = useState(''),
    [project, setProject] = useState(''),
    [issueType, setIssueType] = useState(''),
    [scope, setScope] = useState('');
  const [resources, setResources] = useState<Resource[]>([]),
    [next, setNext] = useState<string | null>(null),
    [sources, setSources] = useState<{ source: Source; title: string; preview: string }[]>([]),
    [scopes, setScopes] = useState<{ id: string }[]>([]),
    [fields, setFields] = useState<{ id: string; name: string; required?: boolean }[]>([]);
  const [to, setTo] = useState(''),
    [cc, setCc] = useState(''),
    [bcc, setBcc] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false),
    [proposal, setProposal] = useState<ProposalView | null>(null);
  const request = useRef<string | null>(null),
    current = available.find((c) => c.id === selected);
  useEffect(() => {
    if (!current) return;
    const c = new AbortController();
    const query = new URLSearchParams();
    if (site) query.set('siteId', site);
    if (project) query.set('projectId', project);
    if (issueType) query.set('issueTypeId', issueType);
    businessRequest<{ items: Resource[]; nextPage: string | null }>(
      `${base}/integrations/${current.id}/resources?${query}`,
      { signal: c.signal },
    )
      .then((r) => {
        if (!c.signal.aborted) {
          if (current.connectorId === 'jira' && issueType) {
            setFields(r.items);
            setResources([]);
          } else {
            setFields([]);
            setResources(r.items);
          }
          setNext(r.nextPage);
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) {
          setResources([]);
          setError(e instanceof Error ? e.message : 'Resources unavailable.');
        }
      })
      .finally(() => {
        if (!c.signal.aborted) setLoading(false);
      });
    return () => c.abort();
  }, [base, current, site, project, issueType]);
  useEffect(() => {
    if (!current) return;
    const c = new AbortController();
    if (current.connectorId === 'google-drive')
      businessRequest<{
        scopes: { id: string; visibility: string; permissions: { canWrite: boolean } }[];
      }>(`${base}/knowledge/scopes`, { signal: c.signal })
        .then((r) => {
          if (!c.signal.aborted)
            setScopes(r.scopes.filter((s) => s.visibility === 'PRIVATE' && s.permissions.canWrite));
        })
        .catch(() => {
          if (!c.signal.aborted) setScopes([]);
        });
    else
      businessRequest<{ items: typeof sources }>(
        `${base}/integrations/source-options?kind=${kind}`,
        { signal: c.signal },
      )
        .then((r) => {
          if (!c.signal.aborted) setSources(r.items);
        })
        .catch((e) => {
          if (!c.signal.aborted) {
            setSources([]);
            setError(e instanceof Error ? e.message : 'Sources unavailable.');
          }
        });
    return () => c.abort();
  }, [base, current, kind]);
  function reset() {
    setProposal(null);
    request.current = null;
    setSourceId('');
    setDestination('');
    setSite('');
    setProject('');
    setIssueType('');
    setScope('');
    setResources([]);
    setNext(null);
    setSources([]);
    setFields([]);
    setTo('');
    setCc('');
    setBcc('');
    setError('');
  }
  async function post<T>(path: string, body: object) {
    return businessRequest<T>(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  async function more() {
    if (!current || !next) return;
    setBusy(true);
    try {
      const q = new URLSearchParams({ cursor: next });
      if (site) q.set('siteId', site);
      if (project) q.set('projectId', project);
      const r = await businessRequest<{ items: Resource[]; nextPage: string | null }>(
        `${base}/integrations/${current.id}/resources?${q}`,
      );
      setResources((old) => [...old, ...r.items]);
      setNext(r.nextPage);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load more destinations.');
    } finally {
      setBusy(false);
    }
  }
  async function propose() {
    if (!current) return;
    setBusy(true);
    setError('');
    try {
      request.current ??= crypto.randomUUID();
      const drive = resources.find((r) => r.id === sourceId);
      const source =
        current.connectorId === 'google-drive'
          ? { kind: 'drive', id: sourceId, revision: drive?.revision, scopeId: scope }
          : sources.find((s) => s.source.id === sourceId)?.source;
      const capabilityId =
        current.connectorId === 'notion'
          ? 'notes.publish'
          : current.connectorId === 'google-drive'
            ? 'files.import'
            : current.connectorId === 'slack'
              ? kind === 'summary'
                ? 'summary.publish'
                : 'actions.notify'
              : current.connectorId === 'jira'
                ? 'issues.create'
                : 'drafts.create';
      const params: Record<string, Json> =
        current.connectorId === 'google-drive'
          ? {}
          : { destinationId: current.connectorId === 'jira' ? `${site}:${project}` : destination };
      if (current.connectorId === 'jira') {
        params.issueTypeId = issueType;
        params.priority = null;
        params.labels = [];
      }
      if (current.connectorId === 'gmail') {
        const parse = (v: string) => (v ? v.split(',').map((v) => v.trim()) : []);
        params.to = parse(to);
        params.cc = parse(cc);
        params.bcc = parse(bcc);
      }
      setProposal(
        await post<ProposalView>(`/integrations/${current.id}/source-proposal`, {
          requestId: request.current,
          capabilityId,
          source,
          parameters: params,
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Cannot propose the selected action.');
    } finally {
      setBusy(false);
    }
  }
  async function decide(decision: 'APPROVED' | 'REJECTED') {
    if (!proposal) return;
    setBusy(true);
    setError('');
    try {
      setProposal(
        await post<ProposalView>(`/action-proposals/${proposal.id}/decision`, {
          decision,
          digest: proposal.digest,
        }),
      );
    } catch (e) {
      setProposal(null);
      setError(e instanceof Error ? e.message : 'Approval changed. Review a fresh proposal.');
    } finally {
      setBusy(false);
    }
  }
  async function privateScope() {
    setBusy(true);
    try {
      const r = await post<{ id: string }>('/knowledge/scopes', { visibility: 'PRIVATE' });
      setScopes((old) => [...old, r]);
      setScope(r.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Cannot create a private scope.');
    } finally {
      setBusy(false);
    }
  }
  if (!available.length) return null;
  const kinds =
    current?.connectorId === 'notion'
      ? ['notes']
      : current?.connectorId === 'jira'
        ? ['task']
        : current?.connectorId === 'slack'
          ? ['summary', 'task']
          : ['notes', 'summary', 'task'];
  return (
    <section aria-label="Productivity actions" aria-busy={busy || loading}>
      <h3>Review productivity actions</h3>
      <p>
        Choose an authorized source and exact destination. External publication requires a separate
        eligible audience. Provider simulations use synthetic resources.
      </p>
      {error && <p role="alert">{error}</p>}
      <label>
        Productivity connection
        <select
          value={selected}
          disabled={busy}
          onChange={(e) => {
            reset();
            setSelected(e.target.value);
            const id = available.find((c) => c.id === e.target.value)?.connectorId;
            setKind(id === 'jira' ? 'task' : id === 'slack' ? 'summary' : 'notes');
          }}
        >
          <option value="">Select a connection</option>
          {available.map((c) => (
            <option key={c.id} value={c.id}>
              {c.connectorId}: {c.providerAccount}
            </option>
          ))}
        </select>
      </label>
      {current && !current.simulation && (
        <p>
          Live external audience/transfer and Drive snapshot-retention policy require independent
          approval. Real publication and imports are unavailable.
        </p>
      )}
      {current && !proposal && (
        <>
          {current.connectorId !== 'google-drive' && (
            <>
              <label>
                Source kind
                <select
                  value={kind}
                  onChange={(e) => {
                    setKind(e.target.value);
                    setSourceId('');
                    request.current = null;
                  }}
                >
                  {kinds.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <label>
                Authorized source
                <select
                  value={sourceId}
                  onChange={(e) => {
                    setSourceId(e.target.value);
                    request.current = null;
                  }}
                >
                  <option value="">Select a pinned source</option>
                  {sources.map((s) => (
                    <option key={s.source.id} value={s.source.id}>
                      {s.title}
                    </option>
                  ))}
                </select>
              </label>
              {sourceId && (
                <pre className="whitespace-pre-wrap break-all">
                  {sources.find((s) => s.source.id === sourceId)?.preview}
                </pre>
              )}
              {!sources.length && (
                <p>
                  No eligible sources in the latest 20 records. Notes require host access and a
                  retained checkpoint; summaries require current source publication authority.
                </p>
              )}
            </>
          )}
          {current.connectorId === 'google-drive' && (
            <>
              <p>
                Only files already authorized for this Drive app are listed. No browser access token
                is used. Selection does not authorize import or sharing. This imports a private
                snapshot; automatic synchronization is unavailable.
              </p>
              <label>
                Drive document
                <select
                  value={sourceId}
                  disabled={loading}
                  onChange={(e) => {
                    setSourceId(e.target.value);
                    request.current = null;
                  }}
                >
                  <option value="">Select a supported document</option>
                  {resources.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.mimeType}, revision {r.revision})
                    </option>
                  ))}
                </select>
              </label>
              {sourceId && (
                <p>
                  Selected document: {resources.find((r) => r.id === sourceId)?.name}. Original
                  size:{' '}
                  {resources.find((r) => r.id === sourceId)?.sizeBytes ?? 'Bounded native export'}{' '}
                  bytes. Only supported, downloadable personal-drive files are eligible.
                </p>
              )}
              <label>
                Private import scope
                <select
                  value={scope}
                  onChange={(e) => {
                    setScope(e.target.value);
                    request.current = null;
                  }}
                >
                  <option value="">Choose private storage</option>
                  {scopes.map((s) => (
                    <option key={s.id} value={s.id}>
                      Private scope {s.id}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" disabled={busy} onClick={() => void privateScope()}>
                Create private import scope
              </button>
              <p>
                Uploaded, scanning, extraction and indexing are separate states. Unscanned files
                remain quarantined.
              </p>
            </>
          )}
          {current.connectorId === 'jira' ? (
            <>
              <label>
                Jira site
                <select
                  value={site}
                  onChange={(e) => {
                    setLoading(true);
                    setResources([]);
                    setSite(e.target.value);
                    setProject('');
                    setIssueType('');
                    request.current = null;
                  }}
                >
                  <option value="">Select a site</option>
                  {!site &&
                    resources.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  {site && <option value={site}>{site}</option>}
                </select>
              </label>
              {site && (
                <label>
                  Jira project
                  <select
                    value={project}
                    onChange={(e) => {
                      setLoading(true);
                      setResources([]);
                      setProject(e.target.value);
                      setIssueType('');
                      request.current = null;
                    }}
                  >
                    <option value="">Select a permitted project</option>
                    {!project &&
                      resources.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    {project && <option value={project}>{project}</option>}
                  </select>
                </label>
              )}
              {project && (
                <label>
                  Jira issue type
                  <select
                    value={issueType}
                    onChange={(e) => {
                      setLoading(true);
                      setResources([]);
                      setIssueType(e.target.value);
                      request.current = null;
                    }}
                  >
                    <option value="">Select an issue type</option>
                    {!issueType &&
                      resources.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    {issueType && <option value={issueType}>{issueType}</option>}
                  </select>
                </label>
              )}
              {fields.length > 0 && (
                <p>
                  Current required fields:{' '}
                  {fields
                    .filter((f) => f.required)
                    .map((f) => f.name)
                    .join(', ')}
                  . Unsupported required fields block creation; assignees and custom values are
                  never inferred.
                </p>
              )}
            </>
          ) : (
            current.connectorId !== 'google-drive' && (
              <label>
                Publication destination
                <select
                  value={destination}
                  disabled={loading}
                  onChange={(e) => {
                    setDestination(e.target.value);
                    request.current = null;
                  }}
                >
                  <option value="">Select an authorized destination</option>
                  {resources.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
            )
          )}
          {next && (
            <button type="button" disabled={busy || loading} onClick={() => void more()}>
              Load more authorized resources
            </button>
          )}
          {loading && <p role="status">Loading authorized resources…</p>}
          {current.connectorId === 'slack' && (
            <p>
              Bot identity; member public channels only. Mentions, private channels, direct
              messages, cross-workspace channels, threads and link previews are unsupported.
            </p>
          )}
          {current.connectorId === 'gmail' && (
            <>
              <p>
                Approval creates a Gmail draft. It does not send email. Draft content is transferred
                to the external mailbox. No attachments.
              </p>
              {[
                ['To recipients', to, setTo],
                ['CC recipients', cc, setCc],
                ['BCC recipients', bcc, setBcc],
              ].map(([label, value, setter]) => (
                <label key={String(label)}>
                  {String(label)}
                  <input
                    value={String(value)}
                    onChange={(e) => {
                      (setter as (v: string) => void)(e.target.value);
                      request.current = null;
                    }}
                    placeholder="person@example.test, second@example.test"
                  />
                </label>
              ))}
            </>
          )}
          <button
            type="button"
            disabled={
              busy ||
              loading ||
              !sourceId ||
              !current.simulation ||
              (current.connectorId === 'google-drive'
                ? !scope
                : current.connectorId === 'jira'
                  ? !issueType
                  : !destination)
            }
            onClick={() => void propose()}
          >
            Review exact productivity proposal
          </button>
        </>
      )}
      {proposal && (
        <>
          <ActionApproval
            supported
            proposal={proposal}
            busy={busy}
            decide={(decision) => void decide(decision)}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setProposal(null);
              request.current = null;
            }}
          >
            Start a new reviewed proposal
          </button>
          {proposal.status === 'APPROVED' && current?.connectorId === 'google-drive' && (
            <DriveImportStatus workspaceId={workspaceId} proposalId={proposal.id} />
          )}
          {proposal.status === 'APPROVED' && (
            <ActionExecutionHistory workspaceId={workspaceId} proposalId={proposal.id} />
          )}
        </>
      )}
    </section>
  );
}
