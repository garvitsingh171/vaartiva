'use client';
import { useState } from 'react';
import type { RoomPanel } from './meeting-toolbar';
import { TranscriptionConsent } from './transcription-consent';
import { AssistantSpeechConsent } from './assistant-speech-consent';
import { MeetingAssistant } from './meeting-assistant';
import { SurfaceDialog } from './surface-dialog';
import { Icon } from './icon';

const sections = [
  ['transcription', 'Transcription', 'mic'],
  ['speech', 'AI speech', 'activity'],
  ['facilitation', 'Facilitation & keywords', 'settings'],
  ['captions', 'Captions & transcript', 'captions'],
  ['assistant', 'Assistant', 'ai'],
] as const;
export type MeetingTool = (typeof sections)[number][0];

// Keep consent and caption subscriptions mounted while room tools switch.
export function MeetingTools({
  meetingId,
  guest,
  indicator,
  connection,
  names,
  onIdentity,
  tool,
  onSelect,
  captionTarget,
  panel,
  displayCaptions,
  onCaptions,
}: {
  panel?: RoomPanel | null;
  displayCaptions?: boolean;
  onCaptions?: (value: boolean) => void;
  meetingId: string;
  guest: boolean;
  indicator: HTMLDivElement | null;
  connection: string;
  names: Readonly<Record<string, string>>;
  onIdentity: (identity: string | null) => void;
  tool: MeetingTool | null;
  onSelect: (tool: MeetingTool | null) => void;
  captionTarget: HTMLDivElement | null;
}) {
  const [last, setLast] = useState<MeetingTool>('transcription');
  const [privacy, setPrivacy] = useState<MeetingTool>('transcription');
  const docked = panel !== undefined;
  const current = docked
    ? panel === 'assistant'
      ? 'assistant'
      : panel === 'transcript'
        ? 'captions'
        : privacy
    : (tool ?? last);
  const body = (
    <div className="meeting-tool-content" data-view={current}>
      <div hidden={docked && panel !== 'privacy'}>
        <p className="muted text-sm mt-2">
          Joining grants no processing permissions. You can review or change each choice separately.
        </p>
        <div className="tool-tabs" role="group" aria-label="Meeting controls and consent">
          {sections
            .filter(
              ([id]) =>
                (!docked || (id !== 'assistant' && id !== 'captions')) &&
                (!guest || id === 'transcription' || id === 'speech'),
            )
            .map(([id, label, icon]) => (
              <button
                key={id}
                type="button"
                aria-pressed={current === id}
                onClick={() => (docked ? setPrivacy(id) : onSelect(id))}
              >
                <Icon name={icon} />
                {label}
              </button>
            ))}
        </div>
      </div>
      <div className="tool-body">
        <div hidden={current !== 'transcription'}>
          <TranscriptionConsent
            indicator={indicator}
            meetingId={meetingId}
            guest={guest}
            synchronizationKey={connection}
          />
        </div>
        <div hidden={current !== 'speech'}>
          <h3>Public AI speech</h3>
          <AssistantSpeechConsent meetingId={meetingId} guest={guest} />
        </div>
        {!guest && (
          <div hidden={current === 'speech' || current === 'transcription'}>
            <MeetingAssistant
              meetingId={meetingId}
              names={names}
              onIdentity={onIdentity}
              section={current}
              captionTarget={captionTarget}
              displayCaptions={displayCaptions}
              onCaptions={onCaptions}
              docked={docked}
            />
          </div>
        )}
      </div>
    </div>
  );
  if (docked)
    return (
      <div
        className="room-tool-dock"
        hidden={panel !== 'privacy' && panel !== 'assistant' && panel !== 'transcript'}
      >
        {body}
      </div>
    );
  return (
    <SurfaceDialog
      label="Meeting privacy and tools"
      variant="drawer"
      open={tool !== null}
      onDismiss={() => {
        setLast(current);
        onSelect(null);
      }}
    >
      <h2>Meeting privacy and tools</h2>
      {body}
    </SurfaceDialog>
  );
}
