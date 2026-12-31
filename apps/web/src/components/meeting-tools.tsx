'use client';
import { captureStatusText } from '../lib/caption-state';
import { useState } from 'react';
import type { RoomPanel } from './meeting-toolbar';
import { TranscriptionConsent } from './transcription-consent';
import { AssistantSpeechConsent } from './assistant-speech-consent';
import { MeetingAssistant } from './meeting-assistant';
import { SurfaceDialog } from './surface-dialog';
import { Icon } from './icon';

import { createPortal } from 'react-dom';
import type { components } from '@vaartiva/contracts/business-api';
import { FacilitationControls } from './facilitation-controls';
export type MeetingTool =
  | 'transcription'
  | 'speech'
  | 'context'
  | 'facilitation'
  | 'captions'
  | 'assistant'
  | 'tools';
// Keep consent and caption subscriptions mounted while room tools switch.
export function MeetingTools({
  meetingId,
  guest,
  indicator,
  connection,
  names,
  localIdentity,
  privatePlaybackAllowed = false,
  onIdentity,
  tool,
  onSelect,
  captionTarget,
  panel,
  openPanel,
  displayCaptions,
  onCaptions,
}: {
  panel?: RoomPanel | null;
  openPanel?: (view: RoomPanel) => void;
  displayCaptions?: boolean;
  onCaptions?: (value: boolean) => void;
  meetingId: string;
  guest: boolean;
  indicator: HTMLDivElement | null;
  connection: string;
  names: Readonly<Record<string, string>>;
  localIdentity?: string;
  privatePlaybackAllowed?: boolean;
  onIdentity: (identity: string | null) => void;
  tool: MeetingTool | null;
  onSelect: (tool: MeetingTool | null) => void;
  captionTarget: HTMLDivElement | null;
}) {
  const [assistant, setAssistant] = useState<components['schemas']['AssistantStatus'] | null>(null);
  const [capture, setCapture] = useState<components['schemas']['CaptureStatus'] | null>(null);
  const docked = panel !== undefined;
  const dismiss = () => onSelect(null);
  const privacy =
    tool === 'transcription' || tool === 'speech' || tool === 'context' || tool === 'facilitation';
  const session = assistant?.session;
  const show = (target: 'assistant' | 'captions') => {
    if (!openPanel) {
      onSelect(target);
      return;
    }
    dismiss();
    const next = target === 'assistant' ? 'assistant' : 'transcript';
    if (panel !== next) openPanel(next);
  };
  const modals = (
    <>
      <SurfaceDialog label="Meeting privacy" open={privacy} onDismiss={dismiss}>
        <h2>Meeting privacy</h2>
        <p className="muted text-sm mt-2">
          Joining grants no processing permissions. Review each choice separately.
        </p>
        <div className="tool-tabs" role="group" aria-label="Privacy purposes">
          <button
            type="button"
            aria-pressed={tool === 'transcription'}
            onClick={() => onSelect('transcription')}
          >
            <Icon name="mic" />
            Transcription
          </button>
          <button type="button" aria-pressed={tool === 'speech'} onClick={() => onSelect('speech')}>
            <Icon name="activity" />
            AI speech
          </button>
          {!guest && (
            <>
              <button
                type="button"
                aria-pressed={tool === 'context'}
                onClick={() => onSelect('context')}
              >
                <Icon name="knowledge" />
                AI context
              </button>
              <button
                type="button"
                aria-pressed={tool === 'facilitation'}
                onClick={() => onSelect('facilitation')}
              >
                <Icon name="bell" />
                Facilitation &amp; keywords
              </button>
            </>
          )}
        </div>
        <div className="tool-body">
          <div hidden={tool !== 'transcription'}>
            <TranscriptionConsent
              meetingId={meetingId}
              guest={guest}
              indicator={indicator}
              synchronizationKey={connection}
              onStatus={setCapture}
            />
          </div>
          <div hidden={tool !== 'speech'}>
            <h3>Public AI speech</h3>
            <AssistantSpeechConsent meetingId={meetingId} guest={guest} />
          </div>
          {!guest && (
            <div hidden={tool !== 'context'}>
              <h3>Public transcript context</h3>
              <AssistantSpeechConsent meetingId={meetingId} purpose="context" />
            </div>
          )}
          {!guest && (
            <div hidden={tool !== 'facilitation'}>
              {session ? (
                <FacilitationControls
                  key={session.sessionId}
                  meetingId={meetingId}
                  sessionId={session.sessionId}
                />
              ) : (
                <p>Facilitation requires an authorized meeting session.</p>
              )}
            </div>
          )}
        </div>
      </SurfaceDialog>
      {!guest && (
        <SurfaceDialog label="AI tools" open={tool === 'tools'} onDismiss={dismiss}>
          <h2>AI tools</h2>
          <div className="tool-catalog">
            <button onClick={() => show('assistant')}>
              <Icon name="ai" />
              <span>
                <strong>Ask Vaartiva</strong>Choose a private or public conversation.
                <small>
                  Meeting assistant ·{' '}
                  {!assistant
                    ? 'Status unverified'
                    : !assistant.available
                      ? 'Unavailable'
                      : !session || session.ended
                        ? 'No active session'
                        : session.state.toLowerCase().replaceAll('_', ' ')}
                </small>
              </span>
              <Icon name="arrow" />
            </button>
            <button onClick={() => show('captions')}>
              <Icon name="captions" />
              <span>
                <strong>Captions &amp; transcript</strong>Follow speech and review available text.
                <small>{capture ? captureStatusText(capture) : 'Status unverified'}</small>
              </span>
              <Icon name="arrow" />
            </button>
            <button onClick={() => onSelect('facilitation')}>
              <Icon name="bell" />
              <span>
                <strong>Facilitator suggestions</strong>Review proactive reminders and keyword
                triggers.<small>Separate permissions in Meeting privacy</small>
              </span>
              <Icon name="shield" />
            </button>
          </div>
          <button className="text-button" onClick={() => onSelect('transcription')}>
            <Icon name="shield" />
            Review meeting privacy
          </button>
        </SurfaceDialog>
      )}
    </>
  );
  const conversation = !guest && (
    <MeetingAssistant
      meetingId={meetingId}
      names={names}
      localIdentity={localIdentity}
      privateReadAloudActive={
        privatePlaybackAllowed && (docked ? panel === 'assistant' : tool === 'assistant')
      }
      onIdentity={onIdentity}
      onStatus={setAssistant}
      reviewPrivacy={() => onSelect('context')}
      section={(docked ? panel === 'transcript' : tool === 'captions') ? 'captions' : 'assistant'}
      captionTarget={captionTarget}
      captureSessionId={capture?.sessionId}
      displayCaptions={displayCaptions}
      onCaptions={onCaptions}
      docked={docked}
    />
  );
  if (docked)
    return (
      <>
        {createPortal(modals, document.body)}
        {guest &&
          displayCaptions &&
          captionTarget &&
          createPortal(
            <div className="caption-unavailable" aria-label="Live captions" role="status">
              Live captions unavailable. The current policy pauses transcription while guests are
              admitted.
            </div>,
            captionTarget,
          )}
        <div className="room-tool-dock" hidden={panel !== 'assistant' && panel !== 'transcript'}>
          {conversation}
        </div>
      </>
    );
  return (
    <>
      {modals}
      {!guest && (
        <SurfaceDialog
          label={tool === 'captions' ? 'Captions & transcript' : 'Meeting assistant'}
          open={tool === 'captions' || tool === 'assistant'}
          onDismiss={dismiss}
        >
          <button className="text-button" onClick={() => onSelect('tools')}>
            Back to AI tools
          </button>
          {conversation}
        </SurfaceDialog>
      )}
    </>
  );
}
