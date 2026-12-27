import { type ReactNode, type RefObject } from 'react';
import { Icon } from './icon';
import { panelLabels, type RoomPanel } from './meeting-toolbar';

function isPanel(key: string): key is RoomPanel {
  return Object.hasOwn(panelLabels, key);
}
export function MeetingPanel({
  current,
  select,
  close,
  closeRef,
  guest,
  host,
  work,
  count,
  children,
}: {
  current: RoomPanel | null;
  select: (tab: RoomPanel) => void;
  close: () => void;
  closeRef: RefObject<HTMLButtonElement | null>;
  guest: boolean;
  host: boolean;
  work: boolean;
  count: number;
  children: ReactNode;
}) {
  const panels = Object.entries(panelLabels).filter(([key]) => {
    if (key === 'waiting') return host;
    if (key === 'work') return work;
    if (guest) return ['chat', 'participants', 'privacy'].includes(key);
    return true;
  });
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
        <h3 className="sr-only">{current && panelLabels[current]}</h3>
        <div className="panel-picker">
          <select
            className="panel-switch"
            aria-label="Room panel"
            value={current ?? 'chat'}
            onChange={(event) => {
              const key = event.target.value;
              if (isPanel(key) && panels.some(([option]) => option === key)) select(key);
            }}
          >
            {panels.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <Icon name="down" />
        </div>
        {current === 'participants' && (
          <span className="people-total" title="Admitted participants">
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
