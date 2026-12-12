'use client';
import { useState } from 'react';
import dynamic from 'next/dynamic';
const CanvasEditor = dynamic(
  () => import('./whiteboard-editor').then((module) => module.WhiteboardEditor),
  { ssr: false, loading: () => <p role="status">Loading whiteboard…</p> },
);
export function MeetingWhiteboard(props: {
  meetingId: string;
  occurrenceId?: string;
  guestId?: string;
  guestName?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section className="settings-card mt-5 min-w-0" aria-label="Meeting whiteboard">
      <h2 className="text-xl font-semibold">Whiteboard</h2>
      <button
        className="text-button mt-2"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? 'Close whiteboard' : 'Open whiteboard'}
      </button>
      {open && (
        <CanvasEditor key={`${props.meetingId}:${props.occurrenceId ?? 'meeting'}`} {...props} />
      )}
    </section>
  );
}
