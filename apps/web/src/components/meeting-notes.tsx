'use client';

import { HocuspocusProvider } from '@hocuspocus/provider';
import * as Y from 'yjs';
import { useEffect, useRef, useState } from 'react';
import { accountRequest, type Profile } from '../lib/account-api';
import {
  getGuestMeetingNotesAccess,
  getMeetingNotesAccess,
  type MeetingNotesAccess,
} from '../lib/meeting-api';

type Presence = { name: string; color: string };

function colorFor(name: string): string {
  let value = 0;
  for (const character of name) value = (value * 31 + character.charCodeAt(0)) | 0;
  return `hsl(${Math.abs(value) % 360} 65% 42%)`;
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
  const textarea = useRef<HTMLTextAreaElement>(null);
  const editorState = useRef<Y.Doc | null>(null);
  const providerRef = useRef<HocuspocusProvider | null>(null);

  useEffect(() => {
    let active = true;
    let provider: HocuspocusProvider | undefined;
    let ydoc: Y.Doc | undefined;
    const endpoint = process.env.NEXT_PUBLIC_COLLABORATION_URL;
    if (!endpoint) return;
    const collaborationUrl = endpoint;
    const readAccess = () =>
      guestId ? getGuestMeetingNotesAccess() : getMeetingNotesAccess(meetingId, occurrenceId);

    async function connect() {
      try {
        const [initialAccess, currentProfile] = await Promise.all([
          readAccess(),
          guestId
            ? Promise.resolve({ id: guestId, displayName: guestName ?? 'Guest' })
            : accountRequest<Profile>(''),
        ]);
        if (!active) return;
        setAccess(initialAccess);
        ydoc = new Y.Doc();
        editorState.current = ydoc;
        const sharedText = ydoc.getText('notes');
        const identity = {
          name: currentProfile.displayName,
          color: colorFor(currentProfile.id),
        };
        provider = new HocuspocusProvider({
          url: collaborationUrl,
          name: initialAccess.documentId,
          document: ydoc,
          token: async () => (await readAccess()).grant,
          onStatus: ({ status: next }) => active && setStatus(next),
          onSynced: ({ state }) => active && state && setStatus('Connected'),
          onAuthenticationFailed: () => active && setStatus('Access expired. Reconnecting…'),
          onStateless: ({ payload }) => {
            if (!active) return;
            try {
              const message = JSON.parse(payload) as { type?: string };
              if (message.type === 'persistence-saved') setStatus('Saved to server');
              if (message.type === 'persistence-error')
                setStatus('Could not save recent changes. Reconnecting…');
            } catch {
              setStatus('Connected');
            }
          },
        });
        providerRef.current = provider;
        provider.awareness?.setLocalStateField('user', identity);
        const update = () => {
          if (active) {
            setText(sharedText.toString());
            setStatus('Unsaved changes');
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
        update();
        awareness();
        void provider.connect();
      } catch (cause) {
        if (active)
          setError(cause instanceof Error ? cause.message : 'Could not open meeting notes.');
      }
    }

    void connect();
    return () => {
      active = false;
      provider?.destroy();
      providerRef.current = null;
      editorState.current = null;
      ydoc?.destroy();
    };
  }, [meetingId, occurrenceId, guestId, guestName]);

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
            readOnly={access?.readOnly ?? true}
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
