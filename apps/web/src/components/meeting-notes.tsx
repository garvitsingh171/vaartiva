'use client';

import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import * as Y from 'yjs';
import { useEffect, useRef, useState } from 'react';
import { NotesHistory } from './notes-history';
import { accountRequest, BusinessRequestError, type Profile } from '../lib/account-api';
import {
  getGuestMeetingNotesAccess,
  getMeetingNotesAccess,
  type MeetingNotesAccess,
} from '../lib/meeting-api';

type Presence = { name: string; color: string };

function colorFor(name: string): string {
  let value = 0;
  for (const character of name) value = (value * 31 + character.charCodeAt(0)) | 0;
  return ['#9C3D20', '#315B73', '#80531B', '#A12E28'][Math.abs(value) % 4]!;
}

export function MeetingNotes({
  meetingId,
  occurrenceId,
  guestId,
  guestName,
}: {
  meetingId: string;
  occurrenceId?: string;
  guestId?: string;
  guestName?: string;
}) {
  const [access, setAccess] = useState<MeetingNotesAccess | null>(null);
  const [text, setText] = useState('');
  const [presence, setPresence] = useState<Presence[]>([]);
  const [status, setStatus] = useState('Connecting…');
  const [error, setError] = useState('');
  const [binding, setBinding] = useState(0);
  const [notice, setNotice] = useState('');
  const [connected, setConnected] = useState(false);
  const retryNotes = useRef<(() => void) | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const editorState = useRef<Y.Doc | null>(null);
  const providerRef = useRef<HocuspocusProvider | null>(null);

  useEffect(() => {
    let active = true;
    let provider: HocuspocusProvider | undefined;
    let ydoc: Y.Doc | undefined;
    let socket: HocuspocusProviderWebsocket | undefined;
    const endpoint = process.env.NEXT_PUBLIC_COLLABORATION_URL;
    if (!endpoint) return;
    const collaborationUrl = endpoint;
    let granting: Promise<MeetingNotesAccess> | undefined;
    let terminalCredentialFailure = false;
    let automaticStopped = false;
    const readAccess = () => {
      granting ??= (
        guestId ? getGuestMeetingNotesAccess() : getMeetingNotesAccess(meetingId, occurrenceId)
      ).finally(() => {
        granting = undefined;
      });
      return granting;
    };

    async function connect() {
      try {
        const [initialAccess, currentProfile] = await Promise.all([
          readAccess(),
          guestId
            ? Promise.resolve({ id: guestId, displayName: guestName ?? 'Guest' })
            : accountRequest<Profile>(''),
        ]);
        if (!active) return;
        initialGeneration = initialAccess.generation;
        initialReadOnly = initialAccess.readOnly;
        setAccess(initialAccess);
        setError('');
        ydoc = new Y.Doc();
        editorState.current = ydoc;
        const sharedText = ydoc.getText('notes');
        const identity = {
          name: currentProfile.displayName,
          color: colorFor(currentProfile.id),
        };
        socket = new HocuspocusProviderWebsocket({
          url: collaborationUrl,
          maxAttempts: 5,
          minDelay: 500,
          maxDelay: 10000,
          factor: 2,
          jitter: true,
          onMaxAttemptsFailed: () => {
            if (active) {
              automaticStopped = true;
              setError('Notes connection lost. Retry notes access.');
            }
          },
        });
        provider = new HocuspocusProvider({
          websocketProvider: socket,
          name: `${initialAccess.documentId}:${initialAccess.generation}`,
          document: ydoc,
          token: async () => {
            let fresh: MeetingNotesAccess;
            try {
              fresh = await readAccess();
              terminalCredentialFailure = false;
            } catch (cause) {
              terminalCredentialFailure =
                cause instanceof BusinessRequestError && [401, 403, 404].includes(cause.status);
              throw cause;
            }
            if (!active) throw new Error('Notes view closed.');
            if (
              fresh.generation !== initialAccess.generation ||
              fresh.readOnly !== initialAccess.readOnly
            ) {
              socket?.disconnect();
              setNotice(
                'Shared notes were restored or access changed. Pending edits from the previous version were not merged.',
              );
              setBinding((value) => value + 1);
              throw new Error('Notes generation changed.');
            }
            setAccess(fresh);
            return fresh.grant;
          },
          onStatus: ({ status: next }) => {
            if (active) {
              if (next !== 'connected') setConnected(false);
              setStatus(next === 'connected' ? 'Synchronizing notes…' : 'Reconnecting to notes…');
            }
          },
          onSynced: ({ state }) => {
            if (active && state) {
              setConnected(true);
              setError('');
              setStatus('Synchronized. Waiting for durable save confirmation.');
            }
          },
          onAuthenticationFailed: () => {
            if (active) {
              automaticStopped = true;
              socket?.disconnect();
              setConnected(false);
              if (terminalCredentialFailure) setAccess(null);
              setError(
                terminalCredentialFailure
                  ? 'Notes access is unavailable.'
                  : 'Notes connection interrupted. Retry notes access.',
              );
            }
          },
          onStateless: ({ payload }) => {
            if (!active) return;
            try {
              const message = JSON.parse(payload) as { type?: string };
              if (message.type === 'generation-retired') {
                socket?.disconnect();
                setNotice(
                  'Shared notes were restored. Pending edits from the previous version were not merged.',
                );
                setBinding((value) => value + 1);
              }
              if (message.type === 'persistence-saved' && !provider?.hasUnsyncedChanges)
                setStatus('Saved to server');
              if (message.type === 'persistence-pending')
                setStatus('Recent changes are waiting for a durable save.');
              if (message.type === 'persistence-error')
                setStatus('Could not save recent changes. Reconnecting…');
            } catch {
              setError(
                'A notes status update could not be read. Retry to verify the shared document.',
              );
            }
          },
        });
        provider.attach();
        providerRef.current = provider;
        provider.awareness?.setLocalStateField('user', identity);
        const update = () => {
          if (active) {
            setText(sharedText.toString());
            setStatus('Recent changes may not yet be durably saved.');
          }
        };
        const awareness = () => {
          if (!active) return;
          const states = provider?.awareness?.getStates().values() ?? [];
          setPresence(
            Array.from(states)
              .map((state) => (state as { user?: Presence }).user)
              .filter((user): user is Presence => Boolean(user?.name && user?.color)),
          );
        };
        sharedText.observe(update);
        provider.on('awarenessChange', awareness);
        setText(sharedText.toString());
        awareness();
        void socket.connect();
      } catch (cause) {
        if (active)
          setError(cause instanceof Error ? cause.message : 'Could not open meeting notes.');
      }
    }

    const revalidate = () => {
      void readAccess()
        .then((fresh) => {
          if (!active) return;
          if (
            ydoc &&
            (fresh.generation !== initialGeneration || fresh.readOnly !== initialReadOnly)
          ) {
            socket?.disconnect();
            setNotice(
              'Shared notes were restored or access changed. Pending edits from the previous version were not merged.',
            );
            setBinding((value) => value + 1);
          } else if (ydoc) {
            setAccess(fresh);
            setError('');
            if (!automaticStopped && socket?.status !== 'connected') void socket?.connect();
          }
        })
        .catch((cause: unknown) => {
          if (!active) return;
          if (cause instanceof BusinessRequestError && [401, 403, 404].includes(cause.status)) {
            socket?.disconnect();
            setAccess(null);
            setConnected(false);
            setError('Notes access is unavailable.');
          } else {
            setStatus('Notes connection interrupted. Waiting to reconnect…');
          }
        });
    };
    let initialGeneration = 0;
    let initialReadOnly = true;
    // Set the comparison boundary when the grant for this binding is first resolved.
    window.addEventListener('online', revalidate);
    window.addEventListener('vaartiva:meeting-reconcile', revalidate);
    retryNotes.current = () => {
      automaticStopped = false;
      if (ydoc && provider && socket) revalidate();
      else setBinding((value) => value + 1);
    };
    void connect();
    return () => {
      active = false;
      retryNotes.current = null;
      window.removeEventListener('online', revalidate);
      window.removeEventListener('vaartiva:meeting-reconcile', revalidate);
      provider?.destroy();
      socket?.destroy();
      providerRef.current = null;
      editorState.current = null;
      ydoc?.destroy();
    };
  }, [meetingId, occurrenceId, guestId, guestName, binding]);

  function changeText(nextText: string) {
    const sharedText = providerText();
    setText(nextText);
    if (!sharedText) return;
    const previous = sharedText.toString();
    let prefix = 0;
    while (
      prefix < previous.length &&
      prefix < nextText.length &&
      previous.charCodeAt(prefix) === nextText.charCodeAt(prefix)
    )
      prefix += 1;
    let suffix = 0;
    while (
      suffix < previous.length - prefix &&
      suffix < nextText.length - prefix &&
      previous.charCodeAt(previous.length - 1 - suffix) ===
        nextText.charCodeAt(nextText.length - 1 - suffix)
    )
      suffix += 1;
    sharedText.doc?.transact(() => {
      sharedText.delete(prefix, previous.length - prefix - suffix);
      sharedText.insert(prefix, nextText.slice(prefix, nextText.length - suffix));
    }, 'meeting-notes-editor');
  }

  function providerText() {
    // The mounted Y.Doc is discoverable through the active provider assigned below.
    return editorState.current?.getText('notes');
  }

  return (
    <section className="settings-card mt-5" aria-label="Collaborative meeting notes">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Meeting notes</h2>
          <p className="mt-1 text-sm text-muted-foreground" role="status">
            {status}
          </p>
        </div>
        <div className="flex flex-wrap gap-2" aria-label="People viewing notes">
          {presence.map((person, index) => (
            <span
              className="rounded-full px-3 py-1 text-sm text-white"
              style={{ backgroundColor: person.color }}
              key={`${person.name}-${index}`}
              title={person.name}
            >
              {person.name}
            </span>
          ))}
        </div>
      </div>
      {notice && (
        <p role="status" className="mt-3">
          {notice}
        </p>
      )}
      {error && (
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setError('');
            retryNotes.current?.();
          }}
        >
          Retry notes access
        </button>
      )}
      {access?.capabilities?.history && (
        <NotesHistory
          meetingId={meetingId}
          occurrenceId={occurrenceId}
          access={access}
          onRestored={() => {
            setNotice('Shared notes were restored. Previous pending changes were discarded.');
            setBinding((value) => value + 1);
          }}
        />
      )}
      {!process.env.NEXT_PUBLIC_COLLABORATION_URL ? (
        <p className="form-error mt-4" role="alert">
          Collaborative notes are not configured for this environment.
        </p>
      ) : error ? (
        <p className="form-error mt-4" role="alert">
          {error}
        </p>
      ) : (
        <>
          <textarea
            ref={textarea}
            className="mt-4 min-h-64 w-full rounded-lg border border-border bg-background p-3"
            aria-label="Shared meeting notes"
            value={text}
            readOnly={!connected || (access?.readOnly ?? true)}
            placeholder="Write shared notes for this meeting…"
            onChange={(event) => changeText(event.currentTarget.value)}
            onSelect={() => {
              const provider = providerRef.current;
              const field = textarea.current;
              if (!provider || !field) return;
              provider.awareness?.setLocalStateField('cursor', {
                anchor: field.selectionStart,
                head: field.selectionEnd,
              });
            }}
          />
          <p className="mt-2 text-xs text-muted-foreground">
            {access?.readOnly
              ? 'These notes are read-only for this meeting.'
              : 'Changes sync with connected participants and are persisted by the server within a few seconds.'}
          </p>
        </>
      )}
    </section>
  );
}
