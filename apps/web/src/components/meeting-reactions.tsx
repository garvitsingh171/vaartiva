'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { RoomEvent, type Room, type RemoteParticipant } from 'livekit-client';
import {
  reactionLifetime,
  reactions,
  readReaction,
  reactionTopic,
  type MeetingReaction,
  type ReactionInput,
} from '@vaartiva/contracts/reactions';
import { Icon } from './icon';
import type { SessionOverview } from './meeting-session';

export function ReactionPicker({
  disabled,
  send,
}: {
  disabled: boolean;
  send: (emoji: ReactionInput['emoji']) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>('[role="group"] button')?.focus();
    function outside(e: Event) {
      if (e.target instanceof Node && !root.current?.contains(e.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <div
      ref={root}
      className="reaction-anchor"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.preventDefault();
          close();
        }
      }}
    >
      <button
        ref={trigger}
        className="room-control"
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-label="Reactions"
        title="Reactions"
        onClick={() => setOpen(!open)}
      >
        <Icon name="smile" />
        <span className="control-caption" aria-hidden="true">
          React
        </span>
      </button>
      {open && (
        <div className="reaction-picker" role="group" aria-label="Send reaction">
          {(Object.keys(reactions) as ReactionInput['emoji'][]).map((emoji) => (
            <button
              key={emoji}
              type="button"
              title={reactions[emoji]}
              aria-label={reactions[emoji]}
              disabled={disabled}
              onClick={() => {
                send(emoji);
                close();
              }}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function useReactions(
  room: Room | null,
  session: (SessionOverview & { offset: number }) | null,
  post: (path: string, body: object) => Promise<Response>,
  error: (message: string) => void,
) {
  const [shown, setShown] = useState<MeetingReaction[]>([]);
  const seen = useRef(new Map<string, number>());
  const last = useRef(0);
  const display = useCallback((event: MeetingReaction) => {
    const key = event.sender + event.id;
    if (seen.current.has(key)) return;
    seen.current.set(key, event.sentAt);
    if (seen.current.size > 96) seen.current.delete(seen.current.keys().next().value!);
    setShown((old) => [...old.filter((item) => item.sender !== event.sender), event].slice(-8));
  }, []);
  useEffect(() => {
    if (!room || !session) return;
    const receive = (
      data: Uint8Array,
      from?: RemoteParticipant,
      _kind?: unknown,
      topic?: string,
    ) => {
      if (from || topic !== reactionTopic || room.state !== 'connected') return;
      const event = readReaction(data, session.id, Date.now() + session.offset);
      if (event && room.remoteParticipants.has(event.sender)) display(event);
    };
    const clear = () => setShown([]);
    room.on(RoomEvent.DataReceived, receive);
    room.on(RoomEvent.Reconnecting, clear);
    return () => {
      room.off(RoomEvent.DataReceived, receive);
      room.off(RoomEvent.Reconnecting, clear);
    };
  }, [room, session, display]);
  useEffect(() => {
    if (!shown.length || !session) return;
    const expires = Math.min(...shown.map((item) => item.sentAt)) + reactionLifetime;
    const timer = setTimeout(
      () =>
        setShown((old) =>
          old.filter((item) => item.sentAt + reactionLifetime > Date.now() + session.offset),
        ),
      Math.max(0, expires - Date.now() - session.offset),
    );
    return () => clearTimeout(timer);
  }, [shown, session]);
  async function send(emoji: ReactionInput['emoji']) {
    if (!room || room.state !== 'connected' || !session || Date.now() - last.current < 1000) return;
    last.current = Date.now();
    const input = { id: crypto.randomUUID(), emoji };
    display({
      ...input,
      sentAt: last.current + session.offset,
      session: session.id,
      sender: room.localParticipant.identity,
    });
    error('');
    try {
      await post('reactions', input);
    } catch {
      setShown((old) => old.filter((item) => item.id !== input.id));
      if (room.state === 'connected') error('Reaction could not be sent. Wait a moment and retry.');
    }
  }
  return { shown: shown.filter((item) => item.session === session?.id), send };
}
