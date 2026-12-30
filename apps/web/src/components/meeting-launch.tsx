'use client';
import { useRef, useState, useEffect, useEffectEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { MouseEvent } from 'react';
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
  const router = useRouter();
  const [active, setActive] = useState(false);
  useEffect(() => {
    if (!window.BroadcastChannel) return;
    const channel = new BroadcastChannel('vaartiva-call:' + path);
    const check = () => channel.postMessage('check');
    channel.onmessage = ({ data }) => {
      if (data === 'present' || data === 'left') setActive(data === 'present');
    };
    window.addEventListener('focus', check);
    check();
    return () => {
      window.removeEventListener('focus', check);
      channel.close();
    };
  }, [path]);
  function focusRoom() {
    const channel = new BroadcastChannel('vaartiva-call:' + path);
    channel.postMessage('focus');
    channel.close();
  }
  return (
    <div className="meeting-launch">
      {active && (
        <button type="button" className="primary-button" onClick={focusRoom}>
          Return to meeting
        </button>
      )}
      <button
        type="button"
        className={active ? 'text-button' : 'primary-button'}
        title="Check your devices before joining"
        onClick={() => router.push(path)}
      >
        <Icon name="meetings" /> {active ? 'Check devices in this tab' : 'Join meeting'}{' '}
        <Icon name="arrow" />
      </button>
    </div>
  );
}

// Remember only windows created by this workspace document. No invitations,
// tokens or messages cross the boundary. Native modified clicks stay native.
const opened = new Map<string, Window>();
export function openWorkspaceMeeting(event: MouseEvent<HTMLElement>) {
  if (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey ||
    event.defaultPrevented
  )
    return;
  const link =
    event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
  if (!link || link.origin !== window.location.origin || link.hasAttribute('download')) return;
  const id = link.pathname.match(/^\/workspaces\/[^/]+\/meetings\/([^/]+)$/)?.[1];
  if (!id) return;
  event.preventDefault();
  for (const [key, tab] of opened) if (tab.closed) opened.delete(key);
  const existing = opened.get(id);
  if (existing) {
    try {
      const url = new URL(existing.location.href);
      if (
        url.href === 'about:blank' ||
        (url.pathname === link.pathname &&
          url.searchParams.get('occurrence') === new URL(link.href).searchParams.get('occurrence'))
      ) {
        if (url.pathname === link.pathname && link.hash && link.search === url.search)
          existing.location.hash = link.hash;
        existing.focus();
        return;
      }
    } catch {
      /* A tab navigated away. Never redirect a different origin. */
    }
  }
  let tab: Window | null = null;
  try {
    tab = window.open('about:blank', '_blank');
    if (tab) {
      tab.opener = null;
      tab.location.replace(link.href);
      opened.set(id, tab);
      return;
    }
  } catch {
    tab?.close();
  }
  window.location.assign(link.href);
}

// The server remains authoritative even when another tab or moderator made the change.
export function useMeetingRefresh(refresh: () => void) {
  const sync = useEffectEvent(refresh);
  useEffect(() => {
    const check = () => {
      if (!document.hidden) sync();
    };
    const timer = setInterval(check, 30000);
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
      window.removeEventListener('online', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
}

// A signal can focus a connected tab. It cannot request a token or initiate a handoff.
export function useCallPresence(active: boolean, path: string) {
  useEffect(() => {
    if (!active || !window.BroadcastChannel) return;
    const channel = new BroadcastChannel('vaartiva-call:' + path);
    const announce = () => channel.postMessage('present');
    const leave = () => channel.postMessage('left');
    channel.onmessage = ({ data }) => {
      if (data === 'check') announce();
      if (data === 'focus') window.focus();
    };
    announce();
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      leave();
      channel.close();
    };
  }, [active, path]);
}
