'use client';
import { useRef, useState } from 'react';
import { Icon } from './icon';

// Keep only the handle to the window opened by this control. The server owns participation.
export function useMeetingWindow() {
  const windowRef = useRef<Window | null>(null);
  const [blocked, setBlocked] = useState(false);
  function launch(path: string) {
    setBlocked(false);
    const existing = windowRef.current;
    if (existing && !existing.closed) {
      try {
        if (
          existing.location.pathname + existing.location.search === path.split('#')[0] ||
          existing.location.href === 'about:blank'
        ) {
          existing.focus();
          return;
        }
      } catch {
        /* The user navigated the tab to a different origin. */
      }
    }
    let tab: Window | null;
    try {
      tab = window.open('about:blank', '_blank');
    } catch {
      setBlocked(true);
      return;
    }
    if (!tab) {
      setBlocked(true);
      return;
    }
    try {
      tab.opener = null;
      tab.location.replace(path);
      windowRef.current = tab;
    } catch {
      tab.close();
      setBlocked(true);
    }
  }
  function resetLaunch() {
    windowRef.current = null;
    setBlocked(false);
  }
  return { blocked, launch, resetLaunch };
}

export function MeetingLaunch({
  meetingId,
  occurrenceId,
}: {
  meetingId: string;
  occurrenceId?: string;
}) {
  const path =
    '/meet/' +
    encodeURIComponent(meetingId) +
    (occurrenceId ? '?occurrence=' + encodeURIComponent(occurrenceId) : '');
  const { blocked, launch } = useMeetingWindow();
  return (
    <div className="meeting-launch">
      <button
        type="button"
        className="primary-button"
        title="Open meeting in a new tab"
        onClick={() => launch(path)}
      >
        <Icon name="meetings" />
        Join meeting
        <Icon name="external" />
      </button>
      {blocked && (
        <p role="alert">
          The meeting tab was blocked. <a href={path}>Open meeting in this tab</a>
        </p>
      )}
    </div>
  );
}
