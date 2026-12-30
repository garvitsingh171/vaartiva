'use client';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { SoundSettings } from './sound-settings';
import { ReactionPicker } from './meeting-reactions';
import type { ReactionInput } from '@vaartiva/contracts/reactions';
import { Icon } from './icon';
import { SurfaceDialog } from './surface-dialog';

export const panelLabels = {
  participants: 'Participants',
  invitations: 'Invite and share',
  chat: 'Chat',
  assistant: 'Assistant',
  transcript: 'Transcript',
  work: 'Meeting work',
  polls: 'Polls',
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
const controlNames: Partial<Record<Action['icon'], string>> = {
  mic: 'Mic',
  micOff: 'Mic',
  meetings: 'Camera',
  cameraOff: 'Camera',
  share: 'Share',
  hand: 'Hand',
  members: 'People',
  work: 'Work',
  captions: 'Captions',
  more: 'More',
  leave: 'Leave',
};
function Departure({ host, leave, end }: Pick<ToolbarProps, 'host' | 'leave' | 'end'>) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dismiss = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>('.departure-menu button')?.focus();
    function outside(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);
  return (
    <div
      ref={root}
      className="departure"
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          e.preventDefault();
          dismiss();
        }
      }}
    >
      <Control icon="leave" label="Leave meeting" kind="leave" onClick={leave} />
      {host && (
        <button
          ref={trigger}
          className="departure-toggle"
          aria-expanded={open}
          aria-label="Departure options"
          title="Departure options"
          onClick={() => setOpen(!open)}
        >
          <Icon name="down" />
        </button>
      )}
      {host && open && (
        <div className="departure-menu" role="group" aria-label="Departure options">
          <button onClick={leave}>
            <Icon name="leave" />
            <span>
              Leave meeting<small>The meeting continues for others</small>
            </span>
          </button>
          <button
            aria-haspopup="dialog"
            onClick={() => {
              dismiss();
              end();
            }}
          >
            <Icon name="close" />
            <span>End meeting for everyone</span>
          </button>
        </div>
      )}
    </div>
  );
}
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
      <span aria-hidden="true" className="control-caption">
        {controlNames[icon] ?? label}
      </span>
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
  react: (emoji: ReactionInput['emoji']) => void;
  hand: boolean;
  canMic: boolean;
  canCamera: boolean;
  canShare: boolean;
  ready: boolean;
  manageLinks?: boolean;
  openHub?: () => void;
  guest: boolean;
  polls: boolean;
  agents?: boolean;
  host: boolean;
  end: () => void;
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
  aiTools: () => void;
  devices: () => void;
  captions: boolean;
  toggleCaptions: () => void;
  workspaceWork: boolean;
  details?: () => void;
};
export function MeetingToolbar(p: ToolbarProps) {
  const [sounds, setSounds] = useState(false);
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
      count: p.waiting,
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
  const tools: Action[] = [];
  if (p.polls)
    tools.push({
      icon: 'activity',
      label: 'Polls',
      pressed: p.panel === 'polls',
      onClick: () => p.select('polls'),
    });

  if (p.workspaceWork)
    tools.push({
      icon: 'work',
      label: 'Meeting work',
      pressed: p.panel === 'work',
      onClick: () => p.select('work'),
    });
  tools.push({
    icon: 'captions',
    label: p.captions ? 'Hide captions' : 'Show captions',
    pressed: p.captions,
    onClick: p.toggleCaptions,
  });
  if (!p.guest)
    tools.push({
      icon: 'ai',
      label: 'Assistant',
      pressed: p.panel === 'assistant',
      onClick: () => p.select('assistant'),
    });
  const extra: Action[] = [
    { icon: 'bell', label: 'Sound settings', dialog: true, onClick: () => setSounds(true) },
    { icon: 'settings', label: 'Devices & sharing', dialog: true, onClick: p.devices },
  ];
  if (!p.guest)
    extra.push(
      { icon: 'ai', label: 'AI tools', onClick: p.aiTools, dialog: true },
      {
        icon: 'transcript',
        label: 'Transcript',
        pressed: p.panel === 'transcript',
        onClick: () => p.select('transcript'),
      },
      { icon: 'bell', label: 'Reminders', onClick: () => p.select('suggestions') },
    );
  if (!p.guest && p.agents)
    extra.push({ icon: 'ai', label: 'Meeting AI agents', onClick: () => p.select('agents') });

  if (p.manageLinks)
    extra.push({ icon: 'link', label: 'Invite and share', onClick: () => p.select('invitations') });
  if (p.openHub) extra.push({ icon: 'external', label: 'Open meeting hub', onClick: p.openHub });
  if (p.details)
    extra.push({ icon: 'notes', label: 'Meeting details', dialog: true, onClick: p.details });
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
      <ReactionPicker disabled={!p.ready} send={p.react} />
      <div className="call-secondary">
        {secondary.map((item) => (
          <Control key={item.icon} {...item} kind="secondary" />
        ))}
      </div>
      <div className="call-tools">
        {tools.map((item) => (
          <Control key={item.label} {...item} kind="secondary" />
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
      <Departure host={p.host} leave={p.leave} end={p.end} />
      {sounds && (
        <SurfaceDialog label="Sound settings" onDismiss={() => setSounds(false)}>
          <h2>Sound settings</h2>
          <SoundSettings />
        </SurfaceDialog>
      )}
      {more && (
        <SurfaceDialog label="More actions" onDismiss={() => setMore(false)}>
          <h2>More actions</h2>
          <div className="room-options">
            {[...tools, ...extra, ...secondary].map((item) => (
              <button
                className="secondary-button"
                data-overflow={
                  tools.includes(item)
                    ? 'tools'
                    : secondary.includes(item)
                      ? 'secondary'
                      : undefined
                }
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
          </div>
        </SurfaceDialog>
      )}
    </div>
  );
}
