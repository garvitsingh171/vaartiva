import { type ReactNode, type RefObject } from 'react';
import { Icon } from './icon';
import { panelLabels, type RoomPanel } from './meeting-toolbar';

const icons = {
  participants: 'members',
  invitations: 'link',
  chat: 'chat',
  assistant: 'ai',
  transcript: 'transcript',
  work: 'work',
  polls: 'activity',
  agents: 'ai',
  suggestions: 'bell',
} as const;

export function MeetingPanel({
  current,
  close,
  closeRef,
  count,
  children,
}: {
  current: RoomPanel | null;
  close: () => void;
  closeRef: RefObject<HTMLButtonElement | null>;
  count: number;
  children: ReactNode;
}) {
  return (
    <aside
      className="room-tools"
      hidden={!current}
      aria-label="Meeting side panel"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing)
          close();
      }}
    >
      <header>
        {current && (
          <h3 className="panel-heading">
            <Icon name={icons[current]} />
            {panelLabels[current]}
          </h3>
        )}
        {current === 'participants' && (
          <span className="people-total" title="Connected people">
            {count}
          </span>
        )}
        <button
          type="button"
          ref={closeRef}
          aria-label="Hide panel"
          title="Close panel"
          className="text-button"
          onClick={close}
        >
          <Icon name="close" />
        </button>
      </header>
      {children}
    </aside>
  );
}
