'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { components } from '@vaartiva/contracts/business-api';
import { BusinessRequestError } from '../lib/account-api';
import {
  getWorkspaceAiSettings,
  getWorkspaceAiHistory,
  saveWorkspaceAiSettings,
  type WorkspaceAiSettings as Settings,
  type WorkspaceAiPatch,
} from '../lib/workspace-api';
import { Icon } from './icon';
import { SurfaceDialog } from './surface-dialog';
import { workspaceAiReasonText as reasonText } from '../lib/workspace-ai-state';

type Preferences = Settings['preferences'];
type BooleanPreference = {
  [K in keyof Preferences]: Preferences[K] extends boolean ? K : never;
}[keyof Preferences];
type RetentionPreference = Exclude<keyof Preferences, BooleanPreference>;
type History = components['schemas']['WorkspaceAiHistory'];
const choices: { key: BooleanPreference; label: string; description: string }[] = [
  {
    key: 'publicAiAllowed',
    label: 'Vaartiva AI meeting participation',
    description: 'Let hosts add Vaartiva AI and participants explicitly Ask Vaartiva in a meeting.',
  },
  {
    key: 'liveTranscriptionAllowed',
    label: 'Live captions and transcription',
    description:
      'Allow a host to request transcription. Each participant decides whether their speech may be processed.',
  },
  {
    key: 'savedTranscriptionAllowed',
    label: 'Save meeting transcripts',
    description:
      'Keep finalized text for authorized meeting roles for the approved retention period. Participants must review the updated notice and consent again.',
  },
  {
    key: 'publicAiVoiceAllowed',
    label: 'AI voice responses',
    description:
      'Allow separately requested spoken replies after audience consent. Local test voice is silent.',
  },
  {
    key: 'transcriptAiContextAllowed',
    label: 'Transcript-aware AI context',
    description:
      'Allow approved transcript context only with separate consent and the existing audience restrictions.',
  },
  {
    key: 'selectiveTranscriptionAllowed',
    label: 'Selective transcription',
    description:
      'Permit only individually consented and verified microphone tracks under a separately reviewed policy.',
  },
  {
    key: 'transcriptIndexingAllowed',
    label: 'Transcript knowledge indexing',
    description:
      'Permit finalized transcript knowledge only after the separate meeting request and indexing consent.',
  },
  {
    key: 'keywordActivationAllowed',
    label: 'Keyword activation',
    description:
      'Allow separately approved activation from authorized speech. It never enables microphone listening by itself.',
  },
  {
    key: 'proactiveFacilitationAllowed',
    label: 'Proactive facilitation',
    description:
      'Allow approved suggestions after separate meeting controls and participant consent.',
  },
  {
    key: 'personalMemoryAllowed',
    label: 'Personal memory',
    description:
      'Allow eligible private memory. Each person must also enable their own memory preference.',
  },
  {
    key: 'organizationMemoryAllowed',
    label: 'Organization memory',
    description: 'Allow separately approved shared memory under existing workspace permissions.',
  },
];
const retention: { key: RetentionPreference; label: string }[] = [
  { key: 'publicAiMaxAgeSeconds', label: 'AI interactions' },
  { key: 'transcriptionMaxAgeSeconds', label: 'Captured transcripts' },
  { key: 'transcriptMaxAgeSeconds', label: 'Indexed transcript knowledge' },
  { key: 'memoryMaxAgeSeconds', label: 'Memory' },
];

function differences(saved: Preferences, draft: Preferences): WorkspaceAiPatch['changes'] {
  const result: WorkspaceAiPatch['changes'] = {};
  for (const { key } of choices) if (saved[key] !== draft[key]) result[key] = draft[key];
  for (const { key } of retention) if (saved[key] !== draft[key]) result[key] = draft[key];
  return result;
}

export function WorkspaceAiSettings({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const [data, setData] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<Preferences | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [confirmation, setConfirmation] = useState(false);
  const [discard, setDiscard] = useState<'reload' | 'discard' | string | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [historyError, setHistoryError] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const dirty = !!data && !!draft && Object.keys(differences(data.preferences, draft)).length > 0;
  const dirtyRef = useRef(false);
  const baseline = useRef<Settings | null>(null);
  const lock = useRef(false);
  const request = useRef<AbortController | null>(null);
  const saveButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  const load = useCallback(
    async (replace = false) => {
      if (lock.current) return;
      request.current?.abort();
      const abort = new AbortController();
      request.current = abort;
      try {
        const saved = await getWorkspaceAiSettings(workspaceId, abort.signal);
        if (abort.signal.aborted || lock.current) return;
        setVerified(true);
        setError('');
        if (!replace && dirtyRef.current && baseline.current?.revision !== saved.revision) {
          setConflict(true);
          return;
        }
        baseline.current = saved;
        setData(saved);
        if (replace || !dirtyRef.current) {
          setDraft(saved.preferences);
          dirtyRef.current = false;
          setConflict(false);
        }
      } catch (cause) {
        if (abort.signal.aborted) return;
        setVerified(false);
        setError(
          cause instanceof Error ? cause.message : 'AI settings could not be loaded. Retry.',
        );
      }
    },
    [workspaceId],
  );

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void load();
    });
    const refresh = () => {
      void load();
    };
    const visible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const timer = window.setInterval(visible, 15000);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', visible);
    return () => {
      active = false;
      request.current?.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [load]);

  useEffect(() => {
    if (!dirty) return;
    const unload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    const navigate = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link = event.target instanceof Element ? event.target.closest('a') : null;
      if (
        !link ||
        link.target === '_blank' ||
        link.download ||
        link.href === window.location.href ||
        link.getAttribute('href')?.startsWith('#')
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      setDiscard(link.href);
    };
    window.addEventListener('beforeunload', unload);
    document.addEventListener('click', navigate, true);
    return () => {
      window.removeEventListener('beforeunload', unload);
      document.removeEventListener('click', navigate, true);
    };
  }, [dirty]);

  async function save() {
    if (!data || !draft || lock.current || !verified || conflict) return;
    lock.current = true;
    request.current?.abort();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await saveWorkspaceAiSettings(workspaceId, {
        expectedRevision: data.revision,
        confirmed: true,
        changes: differences(data.preferences, draft),
      });
      baseline.current = saved;
      dirtyRef.current = false;
      setData(saved);
      setDraft(saved.preferences);
      setVerified(true);
      setConflict(false);
      setConfirmation(false);
      setNotice(
        'AI preferences saved. Meeting activation and individual consent are still required.',
      );
      setHistory(null);
      setHistoryOpen(false);
      saveButton.current?.focus();
    } catch (cause) {
      if (cause instanceof BusinessRequestError && cause.status === 409) setConflict(true);
      setConfirmation(false);
      setError(
        cause instanceof Error
          ? cause.message
          : 'Save could not be confirmed. Reload saved settings before retrying.',
      );
      // A lost response may have committed. Reconcile before another mutation.
      setVerified(false);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function toggle(key: BooleanPreference, value: boolean) {
    if (!draft) return;
    setDraft({ ...draft, [key]: value });
    setNotice('');
  }

  const changes = data && draft ? differences(data.preferences, draft) : {};
  const renewsConsent =
    !!data &&
    !!draft &&
    (choices.some(({ key }) => !data.preferences[key] && draft[key]) ||
      retention.some(({ key }) => data.preferences[key] !== draft[key]));
  const canManage = !!data?.canManage && verified;
  const controlsDisabled = busy || conflict || !verified;
  return (
    <section className="workspace-ai-settings" aria-labelledby="workspace-ai-heading">
      <header className="collection-head">
        <div>
          <h1 id="workspace-ai-heading">AI &amp; Intelligence</h1>
          <p>
            Choose what this workspace permits. Hosts and participants stay in control of each
            meeting.
          </p>
        </div>
      </header>
      {error && (
        <p className="form-error" role="alert">
          {error}{' '}
          <button type="button" className="text-button" disabled={busy} onClick={() => void load()}>
            Retry availability
          </button>
        </p>
      )}
      {notice && (
        <p className="form-success" role="status">
          {notice}
        </p>
      )}
      {conflict && (
        <p className="form-error" role="alert">
          The saved settings or eligibility changed. Your draft is preserved. Reload and review
          before saving.{' '}
          <button type="button" className="text-button" onClick={() => setDiscard('reload')}>
            Reload saved settings
          </button>
        </p>
      )}
      {!data && !error && <p role="status">Loading AI settings and provider availability…</p>}
      {data && draft && (
        <>
          {!data.canManage && (
            <p className="ai-disclosure">
              You can review these settings. Only the workspace owner can change AI preferences.
            </p>
          )}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (dirty && canManage && !controlsDisabled) setConfirmation(true);
            }}
          >
            <section className="ai-settings-section" aria-labelledby="ai-capabilities-heading">
              <h2 id="ai-capabilities-heading">
                <Icon name="ai" />
                AI capabilities
              </h2>
              {choices.slice(0, 4).map(renderChoice)}
              <div className="ai-setting-row">
                <div>
                  <h3>Knowledge-powered AI</h3>
                  <p>
                    Ask Vaartiva can use authorized, explicitly published meeting sources. Private
                    documents and personal memory never become public context automatically.
                  </p>
                </div>
                <span>
                  {data.capabilities.find((cap) => cap.id === 'knowledgeContext')?.eligible
                    ? 'Eligible sources only'
                    : 'Requires eligible meeting AI'}
                </span>
              </div>
              <details className="ai-advanced">
                <summary>Additional processing permissions</summary>
                {choices.slice(4).map(renderChoice)}
              </details>
            </section>
            <section className="ai-settings-section" aria-labelledby="ai-providers-heading">
              <h2 id="ai-providers-heading">
                <Icon name="integrations" />
                Providers and availability
              </h2>
              <p>Only operators can configure credentials or approve external processing.</p>
              {data.providers.map((provider) => (
                <div key={provider.id} className="ai-provider-row">
                  <div>
                    <h3>{provider.name}</h3>
                    <p>
                      {provider.model} · {provider.region}
                    </p>
                    <p>
                      {provider.mode === 'SYNTHETIC'
                        ? 'Synthetic testing · not generative AI'
                        : 'External processing'}{' '}
                      ·{' '}
                      {provider.configured === null
                        ? 'Configuration unverified'
                        : provider.configured
                          ? 'Configured'
                          : 'Not configured'}{' '}
                      · {provider.runtimeAvailable ? 'Runtime available' : 'Runtime unavailable'}
                    </p>
                    {provider.reasons.length > 0 && (
                      <details className="purpose-disclosure">
                        <summary>Availability details</summary>
                        <p className="ai-setting-reason">
                          {provider.reasons.map((reason) => reasonText[reason]).join(' ')}
                        </p>
                      </details>
                    )}
                  </div>
                </div>
              ))}
            </section>
            <section className="ai-settings-section" aria-labelledby="ai-privacy-heading">
              <h2 id="ai-privacy-heading">
                <Icon name="shield" />
                Privacy and retention
              </h2>
              <p className="ai-disclosure">{data.notice}</p>
              <p>
                Participant consent is separate for transcription, AI speech, transcript context and
                other applicable purposes. Turning a permission off blocks new authorized use;
                active work stops within its existing short authorization leases.
              </p>
              <p>
                Shorter retention limits also shorten existing deadlines. Longer preferences never
                extend an existing shorter deadline. Legal holds and deletion requirements still
                apply.
              </p>
              <div className="ai-retention-grid">
                {retention.map(({ key, label }) => {
                  const max = data.approvedScope[key];
                  return (
                    <div key={key} className="form-stack">
                      {data.canManage && max !== null ? (
                        <label htmlFor={`ai-${key}`}>{label} retention (seconds)</label>
                      ) : (
                        <p>{label} retention (seconds)</p>
                      )}
                      {data.canManage && max !== null ? (
                        <input
                          id={`ai-${key}`}
                          type="number"
                          min={1}
                          max={max}
                          step={1}
                          required
                          disabled={controlsDisabled}
                          value={draft[key] ?? ''}
                          aria-describedby={`ai-${key}-limit`}
                          onChange={(event) => {
                            setDraft({
                              ...draft,
                              [key]: event.target.value === '' ? null : Number(event.target.value),
                            });
                            setNotice('');
                          }}
                        />
                      ) : (
                        <p>
                          {draft[key] === null
                            ? 'No approved retention configured'
                            : `${draft[key]} seconds`}
                        </p>
                      )}
                      {max !== null && (
                        <small id={`ai-${key}-limit`}>
                          Approved maximum: {max.toLocaleString()} seconds.
                        </small>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
            <section className="ai-settings-section" aria-labelledby="ai-policy-heading">
              <h2 id="ai-policy-heading">
                <Icon name="clock" />
                Policy changes
              </h2>
              <p>
                {data.status === 'MISSING'
                  ? 'No workspace policy saved. Processing is disabled.'
                  : data.status === 'LOCAL_SYNTHETIC'
                    ? 'Local synthetic policy'
                    : 'Operator-approved scope'}{' '}
                · Revision {data.revision}
              </p>
              {data.version && <p className="ai-policy-version">{data.version}</p>}
              {data.updatedAt && <p>Last saved {new Date(data.updatedAt).toLocaleString()}.</p>}
              {data.canManage && (
                <div className="ai-settings-actions">
                  <button
                    ref={saveButton}
                    type="submit"
                    className="primary-button"
                    disabled={!dirty || controlsDisabled}
                  >
                    {busy ? 'Saving…' : 'Review and save'}
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    disabled={!dirty || busy}
                    onClick={() => setDiscard('discard')}
                  >
                    Discard changes
                  </button>
                  <span role="status">
                    {busy
                      ? 'Waiting for server confirmation…'
                      : dirty
                        ? 'Unsaved changes'
                        : 'Showing saved settings'}
                  </span>
                </div>
              )}
            </section>
          </form>
          {data.canManage && (
            <details
              className="ai-history"
              open={historyOpen}
              onToggle={(event) => {
                const open = event.currentTarget.open;
                setHistoryOpen(open);
                if (open && !history) {
                  setHistoryError('');
                  void getWorkspaceAiHistory(workspaceId)
                    .then(setHistory)
                    .catch(() =>
                      setHistoryError(
                        'Policy history could not be loaded. Close and reopen to retry.',
                      ),
                    );
                }
              }}
            >
              <summary>Recent policy changes</summary>
              {historyError ? (
                <p role="alert">{historyError}</p>
              ) : !history ? (
                <p role="status">Loading policy history…</p>
              ) : !history.changes.length ? (
                <p>No settings changes recorded yet.</p>
              ) : (
                <ol>
                  {history.changes.map((change) => (
                    <li key={change.id}>
                      <p>
                        Revision {change.revision} · {new Date(change.occurredAt).toLocaleString()}
                      </p>
                      <p>
                        {change.changedFields
                          .map(
                            (key) =>
                              choices.find((choice) => choice.key === key)?.label ??
                              retention.find((choice) => choice.key === key)?.label ??
                              key,
                          )
                          .join(', ')}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </details>
          )}
          <SurfaceDialog
            label="Confirm AI policy changes"
            open={confirmation}
            busy={busy}
            onDismiss={() => {
              setConfirmation(false);
              saveButton.current?.focus();
            }}
          >
            <h2>Confirm AI policy changes</h2>
            <p>{data.notice}</p>
            <ul>
              {Object.keys(changes).map((key) => (
                <li key={key}>
                  {choices.find((choice) => choice.key === key)?.label ??
                    `${retention.find((choice) => choice.key === key)?.label} retention`}
                </li>
              ))}
            </ul>
            {renewsConsent && data.version && (
              <p>
                This change creates a new policy version. Existing applicable processing consent
                must be renewed, and hosts may need to request capabilities again.
              </p>
            )}
            <p>
              Saving does not join an AI participant, start microphone processing, grant participant
              consent or authorize external-provider requests.
            </p>
            <div className="ai-settings-actions">
              <button
                type="button"
                className="primary-button"
                disabled={busy}
                onClick={() => void save()}
              >
                {busy ? 'Saving…' : 'Confirm and save'}
              </button>
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => setConfirmation(false)}
              >
                Keep editing
              </button>
            </div>
          </SurfaceDialog>
          <SurfaceDialog
            label="Discard unsaved AI changes"
            open={discard !== null}
            busy={busy}
            onDismiss={() => setDiscard(null)}
          >
            <h2>Discard unsaved changes?</h2>
            <p>Your saved workspace policy will stay in effect.</p>
            <div className="ai-settings-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => {
                  const destination = discard;
                  setDiscard(null);
                  dirtyRef.current = false;
                  setDraft(data.preferences);
                  if (destination === 'reload') void load(true);
                  else if (destination && destination !== 'discard') router.push(destination);
                }}
              >
                Discard changes
              </button>
              <button type="button" className="text-button" onClick={() => setDiscard(null)}>
                Keep editing
              </button>
            </div>
          </SurfaceDialog>
        </>
      )}
    </section>
  );

  function renderChoice({ key, label, description }: (typeof choices)[number]) {
    if (!data || !draft) return null;
    const capability = data.capabilities.find((cap) => cap.id === key);
    const blockers = capability?.reasons.filter((reason) => reason !== 'WORKSPACE_DISABLED') ?? [];
    return (
      <div className="ai-setting-row" key={key}>
        <div>
          <h3>{data.canManage ? <label htmlFor={`ai-${key}`}>{label}</label> : label}</h3>
          <p id={`ai-${key}-description`}>{description}</p>
          {blockers.length > 0 && (
            <details className="purpose-disclosure">
              <summary>{draft[key] ? 'Usage restricted' : 'Unavailable'} · Why?</summary>
              <p id={`ai-${key}-blockers`} className="ai-setting-reason">
                {blockers.map((reason) => reasonText[reason]).join(' ')}
              </p>
            </details>
          )}
        </div>
        {data.canManage ? (
          <input
            type="checkbox"
            role="switch"
            id={`ai-${key}`}
            checked={draft[key]}
            disabled={controlsDisabled || (!draft[key] && !capability?.canEnable)}
            aria-describedby={`ai-${key}-description${blockers.length ? ` ai-${key}-blockers` : ''}`}
            onChange={(event) => toggle(key, event.target.checked)}
          />
        ) : (
          <span>{draft[key] ? 'Allowed' : 'Disabled'}</span>
        )}
      </div>
    );
  }
}
