'use client';
import { useEffect, useRef, useState } from 'react';
import type {
  AgentMemoryPolicyView,
  AgentMemoryView,
  KnowledgeScopeView,
} from '@vaartiva/contracts/knowledge';
import { businessRequest } from '../lib/account-api';
import { KnowledgeDeletionProgress } from './knowledge-deletion-status';
const json = (body: unknown) => ({
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
export function AgentMemoryManager({
  base,
  scopes,
}: {
  base: string;
  scopes: KnowledgeScopeView[];
}) {
  const creation = useRef<{ payloadKey: string; requestId: string } | null>(null);
  const [policy, setPolicy] = useState<AgentMemoryPolicyView | null>(null),
    [scopeId, setScopeId] = useState(''),
    [items, setItems] = useState<AgentMemoryView[]>([]),
    [next, setNext] = useState<number | null>(null);
  const [content, setContent] = useState(''),
    [expires, setExpires] = useState(''),
    [category, setCategory] = useState('PREFERENCE'),
    [edit, setEdit] = useState<AgentMemoryView | null>(null);
  const [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false),
    [deletion, setDeletion] = useState<string | null>(null),
    [confirm, setConfirm] = useState<string | null>(null);
  const scope = scopes.find((s) => s.id === scopeId);
  useEffect(() => {
    const abort = new AbortController();
    businessRequest<AgentMemoryPolicyView>(`${base}/memory-policy`, { signal: abort.signal })
      .then((p) => {
        if (!abort.signal.aborted) setPolicy(p);
      })
      .catch(() => {
        if (!abort.signal.aborted) setError('Memory policy unavailable. Refresh to retry.');
      });
    return () => abort.abort();
  }, [base]);
  useEffect(() => {
    if (!scopeId) return;
    const abort = new AbortController();
    businessRequest<{ memories: AgentMemoryView[]; nextOffset: number | null }>(
      `${base}/scopes/${scopeId}/memories`,
      { signal: abort.signal },
    )
      .then((p) => {
        if (!abort.signal.aborted) {
          setItems(p.memories);
          setNext(p.nextOffset);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          setItems([]);
          setError('Memory unavailable for this destination.');
        }
      });
    return () => abort.abort();
  }, [base, scopeId]);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    const p = await businessRequest<{ memories: AgentMemoryView[]; nextOffset: number | null }>(
      `${base}/scopes/${scopeId}/memories`,
    );
    setItems(p.memories);
    setNext(p.nextOffset);
  }
  const canCreate =
    scope?.visibility === 'PRIVATE'
      ? scope.permissions.canManage &&
        policy?.policy?.personalAllowed &&
        policy.preference?.enabled &&
        policy.preference.policyVersion === policy.policy.version
      : scope?.visibility === 'ORGANIZATION' &&
        scope.permissions.canManage &&
        policy?.policy?.organizationAllowed;
  return (
    <section className="mt-5" aria-label="Agent memory management">
      <h3 className="text-lg font-semibold">Agent memory</h3>
      <p className="mt-2 text-sm">
        Save information explicitly for future assistance. Searchable documents and temporary
        meeting context are not automatically saved as memory.
      </p>
      {error && (
        <p role="alert" className="form-error mt-3">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="mt-3">
          {notice}
        </p>
      )}
      {!policy && <p className="mt-3">Loading memory policy…</p>}
      {policy && (
        <>
          {policy.policy ? (
            <p className="mt-3 whitespace-pre-wrap text-sm">
              {policy.policy.notice} Maximum memory lifetime:{' '}
              {policy.policy.maxAgeSeconds ?? 'not approved'} seconds. External processing is
              disabled.
            </p>
          ) : (
            <p className="mt-3">
              Memory is disabled until an approved policy and retention limit are configured.
            </p>
          )}
          <button
            className="text-button mt-3"
            disabled={busy || (!policy.preference?.enabled && !policy.policy?.personalAllowed)}
            onClick={() =>
              void run(async () => {
                setPolicy(
                  await businessRequest<AgentMemoryPolicyView>(`${base}/memory-preference`, {
                    method: 'PUT',
                    ...json({
                      enabled: !policy.preference?.enabled,
                      policyVersion: policy.policy?.version ?? policy.preference?.policyVersion,
                      expectedRevision: policy.preference?.revision ?? 0,
                    }),
                  }),
                );
                setItems([]);
                setNotice(
                  'Personal memory choice saved. Withdrawal revokes existing personal memories.',
                );
              })
            }
          >
            {policy.preference?.enabled
              ? 'Withdraw personal memory permission'
              : 'I allow personal memory under this policy'}
          </button>
        </>
      )}
      <label className="form-stack mt-4">
        Memory destination
        <select
          value={scopeId}
          disabled={busy}
          onChange={(e) => {
            setScopeId(e.target.value);
            setItems([]);
            setEdit(null);
            setContent('');
            setError('');
          }}
        >
          <option value="">Choose a private or workspace destination</option>
          {scopes
            .filter((s) => s.visibility !== 'MEETING')
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.visibility === 'PRIVATE' ? 'Private' : 'Workspace'} · {s.id.slice(0, 8)}
              </option>
            ))}
        </select>
      </label>
      {scopeId && (
        <>
          <button className="text-button mt-3" disabled={busy} onClick={() => void run(refresh)}>
            Refresh memories
          </button>
          {!items.length && (
            <p className="mt-3" role="status">
              No eligible memories in this destination.
            </p>
          )}
          <ul className="divide-y divide-border mt-4">
            {items.map((m) => (
              <li key={m.id} className="py-4">
                <p className="whitespace-pre-wrap break-words">{m.content}</p>
                <p className="mt-2 text-sm">
                  {m.origin === 'USER_SUPPLIED'
                    ? 'Explicitly supplied'
                    : 'Approved from source evidence'}{' '}
                  · revision {m.revision} · expires {new Date(m.expiresAt).toLocaleString()}
                </p>
                {m.canManage && (
                  <div className="mt-3 flex gap-4">
                    <button
                      className="text-button"
                      onClick={() => {
                        setEdit(m);
                        setContent(m.content);
                        setCategory(m.category);
                        setExpires(
                          new Date(
                            new Date(m.expiresAt).getTime() -
                              new Date(m.expiresAt).getTimezoneOffset() * 60000,
                          )
                            .toISOString()
                            .slice(0, 16),
                        );
                      }}
                    >
                      Edit memory
                    </button>
                    <button className="text-button" onClick={() => setConfirm(m.id)}>
                      Delete memory
                    </button>
                  </div>
                )}
                {confirm === m.id && (
                  <div className="mt-3" role="group" aria-label="Confirm memory deletion">
                    <p>Remove this memory from future retrieval and request physical cleanup?</p>
                    <button
                      className="primary-button mt-2"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const op = await businessRequest<{ operationId: string }>(
                            `${base}/memories/${m.id}`,
                            { method: 'DELETE' },
                          );
                          setDeletion(op.operationId);
                          setConfirm(null);
                          setEdit(null);
                          setContent('');
                          await refresh();
                        })
                      }
                    >
                      Confirm memory deletion
                    </button>
                    <button className="text-button ml-3" onClick={() => setConfirm(null)}>
                      Keep memory
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {next !== null && (
            <button
              className="text-button mt-3"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const p = await businessRequest<{
                    memories: AgentMemoryView[];
                    nextOffset: number | null;
                  }>(`${base}/scopes/${scopeId}/memories?offset=${next}`);
                  setItems((old) => [...old, ...p.memories]);
                  setNext(p.nextOffset);
                })
              }
            >
              Load more memories
            </button>
          )}
        </>
      )}
      {canCreate && (
        <form
          className="form-stack mt-5"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const payload = {
                content,
                category: scope?.visibility === 'ORGANIZATION' ? 'APPROVED_CONTEXT' : category,
                purpose:
                  scope?.visibility === 'ORGANIZATION'
                    ? 'ORGANIZATION_ASSISTANCE'
                    : 'PERSONAL_ASSISTANCE',
                policyVersion: policy!.policy!.version,
                expiresAt: new Date(expires).toISOString(),
                sources: edit?.sources ?? [],
              };
              if (!edit) {
                const payloadKey = JSON.stringify(payload);
                if (creation.current?.payloadKey !== payloadKey)
                  creation.current = { payloadKey, requestId: crypto.randomUUID() };
              }
              await businessRequest(
                `${base}/scopes/${scopeId}/memories${edit ? `/${edit.id}` : ''}`,
                {
                  method: edit ? 'PATCH' : 'POST',
                  ...json({
                    ...payload,
                    ...(edit
                      ? { expectedRevision: edit.revision }
                      : { requestId: creation.current!.requestId }),
                  }),
                },
              );
              creation.current = null;
              setEdit(null);
              setContent('');
              setNotice('Approved memory saved.');
              await refresh();
            });
          }}
        >
          <h4 className="font-semibold">
            {edit ? 'Update approved memory' : 'Explicitly save a memory'}
          </h4>
          <p className="text-sm">
            Save only information you may retain in this destination. Do not include credentials,
            tokens or payment details.
          </p>
          <label>
            Approved memory content
            <textarea
              required
              maxLength={2000}
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
          </label>
          {scope?.visibility === 'PRIVATE' && (
            <label>
              Category
              <select value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="PREFERENCE">My preference</option>
                <option value="APPROVED_CONTEXT">Approved context</option>
              </select>
            </label>
          )}
          <label>
            Expires at (your local time)
            <input
              type="datetime-local"
              required
              value={expires}
              onChange={(e) => setExpires(e.target.value)}
            />
          </label>
          <button className="primary-button" disabled={busy}>
            {edit ? 'Approve updated memory' : 'Approve and save memory'}
          </button>
          {edit && (
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setEdit(null);
                setContent('');
              }}
            >
              Cancel edit
            </button>
          )}
        </form>
      )}
      {deletion && <KnowledgeDeletionProgress base={base} operationId={deletion} />}
    </section>
  );
}
