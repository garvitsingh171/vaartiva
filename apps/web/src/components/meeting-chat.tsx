import { playCue } from '../lib/sounds';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from './icon';
import { MeetingAvatar, RoomEmpty } from './room-elements';
import { mergeMessages, type RoomMessage } from './meeting-engagement';

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const limit = 2000;
async function history(path: string, signal: AbortSignal): Promise<RoomMessage[]> {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', signal });
  if (!response.ok) throw new Error('Chat history unavailable');
  const result: { messages: RoomMessage[] } = await response.json();
  // Recent history and older pages are newest first. Catch-up pages are
  // oldest first. Keep the cursor on the greatest sequence in both cases.
  return new URL(path, window.location.origin).searchParams.has('after')
    ? result.messages
    : result.messages.reverse();
}

// This child owns the draft, history and read position. Only unread changes reach the toolbar.
export function MeetingChat({
  base,
  local,
  names,
  connected,
  open,
  onUnread,
  post,
}: {
  base: string;
  local: string;
  names: Readonly<Record<string, string>>;
  connected: boolean;
  open: boolean;
  onUnread: (value: number) => void;
  post: (path: string, body: object) => Promise<Response>;
}) {
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [loaded, setLoaded] = useState(false),
    [failed, setFailed] = useState(false);
  const [older, setOlder] = useState(false),
    [paging, setPaging] = useState(false),
    [pageError, setPageError] = useState(false);
  const [send, setSend] = useState<'idle' | 'sending' | 'failed'>('idle');
  const [draft, setDraft] = useState(''),
    [jump, setJump] = useState(false);
  const pending = useRef<{ body: string; id: string } | null>(null),
    sending = useRef(false);
  const list = useRef<HTMLDivElement>(null),
    textarea = useRef<HTMLTextAreaElement>(null);
  const next = useRef<string | null>(null),
    initialized = useRef(false),
    follow = useRef(true),
    unread = useRef(0);
  const anchor = useRef<{ id: string; top: number } | null>(null);
  const pagingController = useRef<AbortController | null>(null);
  const endpoint = base + '/chat';
  const receive = useEffectEvent((batch: RoomMessage[]) => {
    if (!initialized.current) {
      setLoaded(true);
      setOlder(batch.length === 50);
    }
    if (initialized.current && batch.length) {
      const incoming = batch.filter((m) => m.authorIdentity !== local).length;
      if (incoming && (!open || !follow.current)) {
        void playCue('chat', batch[batch.length - 1].id);
        unread.current += incoming;
        onUnread(unread.current);
        setJump(true);
      }
    }
    initialized.current = true;
    if (batch.length) {
      next.current = batch[batch.length - 1].sequence;
      setMessages((old) => mergeMessages(old, batch));
    }
    setFailed(false);
  });
  useEffect(() => {
    if (!connected) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function sync() {
      try {
        for (let page = 0; page < 20; page++) {
          const cursor = next.current;
          const batch = await history(
            endpoint + (cursor ? '?after=' + encodeURIComponent(cursor) : ''),
            abort.signal,
          );
          if (abort.signal.aborted) return;
          receive(batch);
          if (!cursor || batch.length < 50) break;
        }
      } catch {
        if (!abort.signal.aborted) setFailed(true);
      } finally {
        if (!abort.signal.aborted) timer = setTimeout(sync, 3000);
      }
    }
    void sync();
    return () => {
      abort.abort();
      clearTimeout(timer);
      pagingController.current?.abort();
    };
  }, [endpoint, connected]);
  async function loadOlder() {
    if (!messages.length || pagingController.current || !connected) return;
    const ctrl = new AbortController();
    pagingController.current = ctrl;
    setPaging(true);
    setPageError(false);
    try {
      const batch = await history(
        endpoint + '?before=' + encodeURIComponent(messages[0].sequence),
        ctrl.signal,
      );
      if (ctrl.signal.aborted) return;
      const el = list.current;
      const item = el?.querySelector<HTMLElement>('[data-message]');
      if (el && item) anchor.current = { id: messages[0].id, top: item.offsetTop - el.scrollTop };
      setOlder(batch.length === 50);
      setMessages((old) => mergeMessages(old, batch));
    } catch {
      if (!ctrl.signal.aborted) setPageError(true);
    } finally {
      pagingController.current = null;
      setPaging(false);
    }
  }
  function markRead() {
    if (!unread.current) return;
    unread.current = 0;
    onUnread(0);
    setJump(false);
  }
  const latest = useEffectEvent(() => {
    const node = list.current;
    if (!node || !open) return;
    if (anchor.current) {
      const { id, top } = anchor.current;
      const item = Array.from(node.querySelectorAll<HTMLElement>('[data-message]')).find(
        (el) => el.dataset.message === id,
      );
      if (item) node.scrollTop = item.offsetTop - top;
      anchor.current = null;
    } else if (follow.current) {
      node.scrollTop = node.scrollHeight;
      markRead();
    }
  });
  useLayoutEffect(() => {
    if (!open) return;
    const input = textarea.current;
    if (input) {
      input.style.height = 'auto';
      input.style.height = Math.min(132, input.scrollHeight) + 'px';
    }
    latest();
  }, [messages, open, draft, older]);
  useEffect(() => {
    const node = list.current;
    if (!open || !node) return;
    const observer = new ResizeObserver(() => latest());
    observer.observe(node);
    return () => observer.disconnect();
  }, [open]);
  async function submit() {
    if (!connected || sending.current || !draft.trim()) return;
    const body = draft;
    const id = pending.current?.body === body ? pending.current.id : crypto.randomUUID();
    pending.current = { body, id };
    sending.current = true;
    setSend('sending');
    try {
      const response = await post('chat', { requestId: id, body });
      const message: RoomMessage = await response.json();
      follow.current = true;
      setMessages((old) => mergeMessages(old, [message]));
      setDraft((old) => (old === body ? '' : old));
      pending.current = null;
      setSend('idle');
    } catch {
      setSend('failed');
    } finally {
      sending.current = false;
    }
  }
  return (
    <section hidden={!open} className="room-chat-panel" aria-label="Meeting chat">
      <div className="chat-scope">
        <Icon name="members" />
        Everyone in this meeting
      </div>
      {!connected ? (
        <p role="status">Reconnecting · Draft saved in this tab</p>
      ) : failed ? (
        <p role="alert">Chat unavailable. Retrying…</p>
      ) : (
        !loaded && <p role="status">Loading messages…</p>
      )}
      <div
        className="chat-scroll"
        ref={list}
        tabIndex={0}
        role="region"
        aria-label="Message history"
        onScroll={(e) => {
          if (!open) return;
          const el = e.currentTarget;
          follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 52;
          if (follow.current) markRead();
        }}
      >
        {older && (
          <button
            className="text-button"
            type="button"
            disabled={!connected || paging}
            onClick={() => void loadOlder()}
          >
            {paging ? 'Loading…' : pageError ? 'Retry earlier messages' : 'Load older'}
          </button>
        )}
        {loaded && !messages.length && !failed && (
          <RoomEmpty icon="chat" title="Start the conversation">
            Send a message to everyone.
          </RoomEmpty>
        )}
        <ol
          className="chat-thread"
          aria-live={open && !jump && !paging ? 'polite' : 'off'}
          aria-relevant="additions"
        >
          {messages.map((m, i) => {
            const previous = messages[i - 1];
            const grouped =
              previous?.authorIdentity === m.authorIdentity &&
              Date.parse(m.createdAt) - Date.parse(previous.createdAt) < 120000;
            const self = m.authorIdentity === local;
            const name = self ? 'You' : (names[m.authorIdentity] ?? 'Participant');
            return (
              <li data-message={m.id} key={m.id} data-self={self} data-grouped={grouped}>
                {!grouped && <MeetingAvatar name={names[m.authorIdentity] ?? name} />}
                <div>
                  <div className={grouped ? 'sr-only' : 'chat-byline'}>
                    <strong>{name}</strong>
                    <time dateTime={m.createdAt}>{timeFormat.format(new Date(m.createdAt))}</time>
                  </div>
                  <p dir="auto">{m.body}</p>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
      {jump && (
        <button
          className="chat-jump"
          type="button"
          onClick={() => {
            follow.current = true;
            if (list.current) list.current.scrollTop = list.current.scrollHeight;
            markRead();
          }}
        >
          New messages <Icon name="down" />
        </button>
      )}
      <form
        className="chat-compose"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {send === 'failed' && <p role="alert">Couldn’t send. Your draft is here.</p>}
        <div>
          <textarea
            ref={textarea}
            id="meeting-chat-draft"
            aria-label="Message"
            placeholder="Message everyone…"
            maxLength={limit}
            value={draft}
            rows={1}
            onChange={(e) => {
              setDraft(e.target.value);
              if (send === 'failed') setSend('idle');
            }}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                e.nativeEvent.keyCode !== 229
              ) {
                e.preventDefault();
                if (!e.repeat) e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <button
            type="submit"
            aria-label={send === 'failed' ? 'Retry send' : 'Send'}
            title={send === 'failed' ? 'Retry send' : 'Send message'}
            disabled={!draft.trim() || !connected || send === 'sending'}
          >
            <Icon name={send === 'failed' ? 'refresh' : send === 'sending' ? 'clock' : 'send'} />
          </button>
        </div>
        <span className="sr-only" role="status">
          {send === 'sending'
            ? 'Sending…'
            : send === 'idle' && messages.at(-1)?.authorIdentity === local
              ? 'Message sent'
              : ''}
        </span>
        {draft.length >= limit - 200 && (
          <small>
            {draft.length}/{limit}
          </small>
        )}
      </form>
    </section>
  );
}
