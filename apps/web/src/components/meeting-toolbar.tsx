'use client';
import { useState, type ComponentProps } from 'react';
import { Icon } from './icon';
import { SurfaceDialog } from './surface-dialog';

export const panelLabels = {
  participants: 'Participants',
  chat: 'Chat',
  assistant: 'Assistant',
  privacy: 'Meeting privacy',
  transcript: 'Transcript',
  work: 'Meeting work',
  waiting: 'Waiting room',
  agents: 'Meeting AI agents',
  suggestions: 'Reminders',
};
export type RoomPanel = keyof typeof panelLabels;
type Action = {
  label: string;
  icon: ComponentProps<typeof Icon>['name'];
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
  busy?: boolean;
  count?: number;
  kind?: 'device' | 'leave' | 'more' | 'secondary';
  dialog?: boolean;
};
function Control({ icon, label, pressed, disabled, busy, count, kind, onClick, dialog }: Action) {
  return (
    <button
      type="button"
      className="room-control"
      data-kind={kind}
      data-action={icon}
      title={label}
      aria-label={label}
      aria-description={
        count
          ? String(count) + (icon === 'chat' ? ' unread messages' : ' pending items')
          : undefined
      }
      aria-haspopup={dialog ? 'dialog' : undefined}
      aria-pressed={pressed}
      aria-busy={busy}
      disabled={disabled || busy}
      onClick={onClick}
    >
      <Icon name={busy ? 'clock' : icon} />
      {!!count && <span className="room-count">{count}</span>}
      <span className="room-hint" aria-hidden="true">
        {label}
      </span>
    </button>
  );
}
type ToolbarProps = {
  microphone: boolean;
  camera: boolean;
  sharing: boolean;
  hand: boolean;
  canMic: boolean;
  canCamera: boolean;
  canShare: boolean;
  ready: boolean;
  guest: boolean;
  host: boolean;
  operation: string;
  pending: boolean;
  panel: RoomPanel | null;
  waiting?: number;
  unread: number;
  toggleDevice: (kind: 'camera' | 'microphone', on: boolean) => void;
  share: () => void;
  raise: () => void;
  leave: () => void;
  select: (item: RoomPanel) => void;
  devices: () => void;
  captions: boolean;
  toggleCaptions: () => void;
  workspaceWork: boolean;
  returnPath?: string;
};
export function MeetingToolbar(p: ToolbarProps) {
  const [more, setMore] = useState(false);

  const secondary: Action[] = [
    {
      icon: 'hand',
      label: p.hand ? 'Lower hand' : 'Raise hand',
      pressed: p.hand,
      disabled: !p.ready || p.pending,
      onClick: p.raise,
    },
    {
      icon: 'members',
      label: 'Participants',
      pressed: p.panel === 'participants',
      onClick: () => p.select('participants'),
    },
    {
      icon: 'chat',
      label: 'Chat',
      count: p.unread,
      pressed: p.panel === 'chat',
      onClick: () => p.select('chat'),
    },
  ];
  if (p.workspaceWork)
    secondary.push({
      icon: 'work',
      label: 'Meeting work',
      pressed: p.panel === 'work',
      onClick: () => p.select('work'),
    });
  if (p.host)
    secondary.push({
      icon: 'clock',
      label: 'Waiting room',
      count: p.waiting,
      pressed: p.panel === 'waiting',
      onClick: () => p.select('waiting'),
    });
  if (!p.guest)
    secondary.push(
      {
        icon: 'captions',
        label: p.captions ? 'Hide captions' : 'Show captions',
        pressed: p.captions,
        onClick: p.toggleCaptions,
      },
      {
        icon: 'ai',
        label: 'Assistant',
        pressed: p.panel === 'assistant',
        onClick: () => p.select('assistant'),
      },
    );
  const extra: Action[] = [
    { icon: 'settings', label: 'Devices & sharing', dialog: true, onClick: p.devices },
  ];
  if (!p.guest)
    extra.push(
      {
        icon: 'transcript',
        label: 'Transcript',
        pressed: p.panel === 'transcript',
        onClick: () => p.select('transcript'),
      },
      { icon: 'bell', label: 'Reminders', onClick: () => p.select('suggestions') },
      { icon: 'ai', label: 'Meeting AI agents', onClick: () => p.select('agents') },
    );

  return (
    <div className="room-controls" role="group" aria-label="Meeting controls">
      <Control
        icon={p.microphone ? 'mic' : 'micOff'}
        label={p.microphone ? 'Turn microphone off' : 'Turn microphone on'}
        kind="device"
        pressed={p.microphone}
        busy={p.operation === 'microphone'}
        disabled={!p.canMic || !!p.operation || (!p.microphone && !p.ready)}
        onClick={() => p.toggleDevice('microphone', !p.microphone)}
      />
      <Control
        icon={p.camera ? 'meetings' : 'cameraOff'}
        label={p.camera ? 'Turn camera off' : 'Turn camera on'}
        kind="device"
        pressed={p.camera}
        busy={p.operation === 'camera'}
        disabled={!p.canCamera || !!p.operation || (!p.camera && !p.ready)}
        onClick={() => p.toggleDevice('camera', !p.camera)}
      />
      <Control
        icon="share"
        label={
          p.sharing ? 'Stop sharing' : p.canShare ? 'Share screen' : 'Screen sharing restricted'
        }
        pressed={p.sharing}
        busy={p.operation.startsWith('sharing')}
        disabled={!p.canShare || !!p.operation || !p.ready}
        onClick={p.share}
      />
      <div className="call-secondary">
        {secondary.map((item) => (
          <Control key={item.icon} {...item} kind="secondary" />
        ))}
      </div>
      <Control
        count={(p.waiting ?? 0) + p.unread}
        icon="more"
        label="More actions"
        kind="more"
        dialog
        onClick={() => setMore(true)}
      />
      <Control icon="leave" label="Leave meeting" kind="leave" onClick={p.leave} />
      {more && (
        <SurfaceDialog label="More actions" onDismiss={() => setMore(false)}>
          <h2>More actions</h2>
          <div className="room-options">
            {[...secondary, ...extra].map((item) => (
              <button
                className="secondary-button"
                key={item.label}
                disabled={item.disabled}
                aria-pressed={item.pressed}
                onClick={() => {
                  setMore(false);
                  item.onClick();
                }}
              >
                <Icon name={item.icon} />
                {item.label}
                {item.count ? ' (' + item.count + ')' : ''}
              </button>
            ))}
            {p.returnPath && (
              <a
                className="secondary-button"
                target="_blank"
                rel="noopener noreferrer"
                href={p.returnPath}
              >
                <Icon name="external" />
                Meeting details
              </a>
            )}
          </div>
        </SurfaceDialog>
      )}
    </div>
  );
}
