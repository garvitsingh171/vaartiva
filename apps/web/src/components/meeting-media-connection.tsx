'use client';
import { playCue } from '../lib/sounds';
import {
  DepartureSummary,
  CallTime,
  EndSessionDialog,
  type MediaHeartbeat,
  type SessionOverview,
} from './meeting-session';
import { MeetingPolls } from './meeting-polls';
import { useReactions } from './meeting-reactions';
import { reactions, type MeetingReaction } from '@vaartiva/contracts/reactions';
import { MeetingChat } from './meeting-chat';
import { useCallPresence, useMeetingWindow } from './meeting-launch';
import { MeetingPanel } from './meeting-panel';
import { MeetingGuestsExperience } from './meeting-guests';
import { InvitedPeople } from './meeting-links';
import { MeetingPeople } from './meeting-people';
import { RoomStatus } from './room-elements';
import { handArrivals, type Hand } from './meeting-engagement';
import { MeetingToolbar, type RoomPanel } from './meeting-toolbar';
import { WaitingNotification, WaitingRoom, useWaitingRoom } from './waiting-room';
import { Icon } from './icon';
import { MeetingAgentRosterPanel } from './meeting-agent-roster';
import LocalDevicePreview, { SpeakerSelector } from './local-device-preview';
import { SurfaceDialog } from './surface-dialog';
import { MeetingTools, type MeetingTool } from './meeting-tools';
import { MeetingSuggestions } from './meeting-suggestions';

import {
  initialRoomState,
  reduceRoom,
  type RoomParticipant,
  type RoomTrack,
} from '@vaartiva/contracts';
import {
  DisconnectReason,
  Room,
  RoomEvent,
  Track,
  type LocalTrack,
  type Participant,
  type RemoteTrack,
  type RemoteTrackPublication,
} from 'livekit-client';
import { type ReactNode, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  availablePresentations,
  participantPage,
  orderedParticipants,
  selectedPresentation,
  type AdmittedParticipant,
} from './meeting-layout';
import { recoverMeetingAccess } from '../lib/meeting-recovery';
import { applyMeetingDeviceSelection } from './meeting-device';

type Credential = {
  session: SessionOverview;
  media: { serverUrl: string; token: string };
  participant: {
    identity: string;
    role: 'HOST' | 'CO_HOST' | 'PARTICIPANT' | 'GUEST';
    permissions: {
      canPublishMicrophone: boolean;
      canPublishCamera: boolean;
      canShareScreen: boolean;
    };
  };
};
type Media = { sid: string; track: RemoteTrack };
type InitialMedia = {
  camera: boolean;
  microphone: boolean;
  cameraId: string;
  microphoneId: string;
};
const disabledMedia: InitialMedia = {
  camera: false,
  microphone: false,
  cameraId: '',
  microphoneId: '',
};
// Numeric values from the LiveKit protocol TrackSource enum used in ParticipantPermission.
const publishSource = { microphone: 2, camera: 1, screen: 3 } as const;

function RemoteTrackView({
  track,
  label,
  presentation = false,
}: {
  track: RemoteTrack | LocalTrack;
  label: string;
  presentation?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const element = track.attach();
    element.autoplay = true;
    if (element instanceof HTMLVideoElement) element.playsInline = true;
    if (element instanceof HTMLAudioElement) {
      void element
        .play()
        .then(() => setBlocked(false))
        .catch(() => setBlocked(true));
    }
    container.current?.appendChild(element);
    return () => {
      track.detach(element);
      element.remove();
    };
  }, [track]);
  return (
    <div
      className={
        track.kind === Track.Kind.Audio
          ? 'room-audio-media'
          : presentation
            ? 'room-presentation-media'
            : 'room-track-media'
      }
    >
      <div ref={container} aria-label={label} />
      {blocked && (
        <button
          type="button"
          className="text-button"
          onClick={() => {
            const audio = container.current?.querySelector('audio');
            void audio?.play().then(() => setBlocked(false));
          }}
        >
          Play participant audio
        </button>
      )}
    </div>
  );
}

const ParticipantTile = memo(function ParticipantTile({
  p,
  reaction,
  ai,
  currentRoom,
  remote,
  cameraTrack,
  localCamera,
  connection,
  hand,
  pinned,
  position,
  canPin,
  pin,
  mic,
}: {
  reaction?: MeetingReaction;
  p: RoomParticipant;
  ai: boolean;
  currentRoom: Room | null;
  remote?: RemoteTrack;
  cameraTrack?: RoomTrack;
  localCamera: boolean;
  connection: string;
  hand: boolean;
  pinned: boolean;
  position?: React.CSSProperties;
  canPin: boolean;
  pin: (id: string) => void;
  mic: boolean;
}) {
  const name = ai ? 'Vaartiva AI · AI participant' : p.name;
  const known = connection === 'connected' || p.local;
  return (
    <article
      data-ai={ai}
      data-camera={p.local ? localCamera : !!remote}
      data-pinned={pinned}
      data-hand={hand}
      style={position}
      className={p.speaking ? 'room-tile room-tile-speaking' : 'room-tile'}
      aria-label={p.local ? 'Your participant tile' : name + ' participant tile'}
    >
      {reaction && (
        <span key={reaction.id} aria-hidden="true" className="tile-reaction">
          {reaction.emoji}
        </span>
      )}
      {hand && (
        <div className="tile-hand">
          <RoomStatus icon="hand" label="Hand raised" />
        </div>
      )}
      {canPin && (
        <button
          type="button"
          className="pin-control"
          aria-pressed={pinned}
          title={pinned ? 'Unpin participant' : 'Pin participant'}
          aria-label={(pinned ? 'Unpin ' : 'Pin ') + name}
          onClick={() => pin(p.identity)}
        >
          <Icon name="pin" />
        </button>
      )}
      {p.local && currentRoom ? (
        <LocalVideo room={currentRoom} name={p.name} />
      ) : cameraTrack?.subscribed && remote ? (
        <RemoteTrackView
          key={cameraTrack.sid}
          track={remote}
          label={`${ai ? 'Vaartiva AI · AI participant' : p.name} camera`}
        />
      ) : (
        <CameraPlaceholder
          name={ai ? 'Vaartiva AI' : p.name}
          status={
            connection !== 'connected'
              ? 'Reconnecting…'
              : cameraTrack
                ? 'Video unavailable'
                : 'Camera off'
          }
        />
      )}

      <div className="room-tile-caption">
        <span title={name}>
          {name}
          {p.local ? ' (you)' : ''}
        </span>
        <small>
          {p.speaking && <RoomStatus icon="activity" label="Speaking" />}
          <RoomStatus
            icon={!known ? 'clock' : mic ? 'mic' : 'micOff'}
            label={!known ? 'Audio status unknown' : mic ? 'Microphone on' : 'Microphone off'}
          />
        </small>
      </div>
    </article>
  );
});

function CameraPlaceholder({ name, status }: { name: string; status: string }) {
  return (
    <div className="room-camera-placeholder">
      <span aria-hidden="true">
        {name
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((part) => Array.from(part)[0]?.toLocaleUpperCase())
          .join('') || '•'}
      </span>
      <small>{status}</small>
    </div>
  );
}

function LocalVideo({ room, name }: { room: Room; name: string }) {
  const container = useRef<HTMLDivElement>(null);
  const publication = room.localParticipant.getTrackPublication(Track.Source.Camera);
  const track = room.localParticipant.isCameraEnabled ? publication?.videoTrack : undefined;
  useEffect(() => {
    if (!track) return;
    const element = track.attach();
    element.muted = true;
    if (element instanceof HTMLVideoElement) element.playsInline = true;
    container.current?.appendChild(element);
    return () => {
      track.detach(element);
      element.remove();
    };
  }, [track]);
  return (
    <div ref={container} className="room-camera-media" aria-label="Your camera preview">
      {!track && (
        <CameraPlaceholder
          name={name}
          status={room.localParticipant.isCameraEnabled ? 'Preview unavailable' : 'Camera off'}
        />
      )}
    </div>
  );
}

export default function MeetingMediaConnection({
  credentialPath,
  active,
  meetingId,
  title = 'Meeting',
  workspaceName,
  meetingInfo,
  returnPath,
  workspaceWork,
  children,
  initialMedia = disabledMedia,
  previewName,
  avatar,
  initialSpeaker = '',
  occurrenceId,
}: {
  credentialPath: string;
  active: boolean;
  meetingId: string;
  title?: string;
  workspaceName?: string;
  meetingInfo?: ReactNode;
  returnPath?: string;
  children?: ReactNode;
  workspaceWork?: ReactNode;
  initialMedia?: InitialMedia;
  previewName?: string;
  avatar?: string | null;
  initialSpeaker?: string;
  occurrenceId?: string;
}) {
  const [speaker, setSpeaker] = useState(initialSpeaker);
  const [session, setSession] = useState<(SessionOverview & { offset: number }) | null>(null);
  const hub = useMeetingWindow();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [ending, setEnding] = useState(false);
  const [pollNotice, setPollNotice] = useState('');
  const [finished, setFinished] = useState(false);
  const [origin, setOrigin] = useState<number | null>(null);
  const [left, setLeft] = useState(false);
  const [visitedAgents, setVisitedAgents] = useState(false);
  const [visitedLinks, setVisitedLinks] = useState(false);
  const [visitedWork, setVisitedWork] = useState(false);
  const [workOpen, setWorkOpen] = useState(false);
  const owner = useRef<Room | null>(null);
  const connectionId = useRef<string | null>(null);
  const generation = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const mediaBusy = useRef(false);
  const [joinedBefore, setJoinedBefore] = useState(false);
  const shareBusy = useRef(false);
  const stage = useRef<HTMLDivElement>(null);
  const [view, setView] = useState(() => initialRoomState(meetingId));
  const [aiIdentity, setAiIdentity] = useState<string | null>(null);
  useEffect(() => {
    if (!active || left || finished || !credentialPath.includes('/guest/')) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function sync() {
      try {
        const r = await fetch(`/api/business/guest/meetings/${meetingId}/assistant/presence`, {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: abort.signal,
        });
        if (!r.ok) throw Error('Presence unavailable');
        const p = (await r.json()) as { identity: string | null; connected: boolean };
        if (!abort.signal.aborted) setAiIdentity(p.connected ? p.identity : null);
      } catch {
        if (!abort.signal.aborted) setAiIdentity(null);
      } finally {
        if (!abort.signal.aborted) timer = setTimeout(() => void sync(), 2000);
      }
    }
    void sync();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [credentialPath, meetingId, active, left, finished]);
  const [media, setMedia] = useState<Record<string, Media>>({});
  const [error, setError] = useState('');
  const speakerNames = useMemo(
    () => Object.fromEntries(Object.values(view.participants).map((p) => [p.identity, p.name])),
    [view.participants],
  );
  const [recoveryAttempt, setRecoveryAttempt] = useState(0);
  const [businessRecovery, setBusinessRecovery] = useState('');
  const [offline, setOffline] = useState(false);
  const [handoffRevision, setHandoffRevision] = useState<string | null>(null);
  const [microphone, setMicrophone] = useState(false);
  const [camera, setCamera] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareAudio, setShareAudio] = useState(false);
  const [operation, setOperation] = useState('');
  const [selectedScreen, setSelectedScreen] = useState('');
  const [pin, setPin] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [size, setSize] = useState({ width: 900, height: 600 });
  const [devices, setDevices] = useState<{
    microphone: MediaDeviceInfo[];
    camera: MediaDeviceInfo[];
  }>({ microphone: [], camera: [] });
  const [selectedDevice, setSelectedDevice] = useState({
    microphone: initialMedia.microphoneId,
    camera: initialMedia.cameraId,
  });
  const [permissions, setPermissions] = useState({
    canPublishMicrophone: false,
    canPublishCamera: false,
    canShareScreen: false,
  });
  const [currentRoom, setCurrentRoom] = useState<Room | null>(null);
  const [role, setRole] = useState<Credential['participant']['role']>('PARTICIPANT');
  const [hands, setHands] = useState<Hand[]>([]);
  const [admittedParticipants, setAdmittedParticipants] = useState<AdmittedParticipant[]>([]);
  const [removalRetries, setRemovalRetries] = useState<AdmittedParticipant[]>([]);
  const [captions, setCaptions] = useState(false);
  const [handNotice, setHandNotice] = useState<Hand[]>([]);
  const [handIntent, setHandIntent] = useState<boolean | null>(null);
  const handRevision = useRef(0);
  const [syncError, setSyncError] = useState('');
  useEffect(() => {
    if (!handNotice.length) return;
    const timer = setTimeout(() => setHandNotice([]), 4200);
    return () => clearTimeout(timer);
  }, [handNotice]);
  const [indicator, setIndicator] = useState<HTMLDivElement | null>(null);
  const [tool, setTool] = useState<MeetingTool | null>(null);
  const [captionTarget, setCaptionTarget] = useState<HTMLDivElement | null>(null);
  const [deviceDialog, setDeviceDialog] = useState(false);
  const [preferences, setPreferences] = useState<InitialMedia | null>(null);
  const joinMedia = preferences ?? initialMedia;
  const guest = credentialPath.includes('/guest/');
  const [panelTab, setPanelTab] = useState<RoomPanel | null>(null);
  if (panelTab === 'polls' && pollNotice) setPollNotice('');
  const [unreadChat, setUnreadChat] = useState(0);
  const panelOpener = useRef<HTMLElement | null>(null);
  const panelClose = useRef<HTMLButtonElement>(null);
  const isHost = !guest && (role === 'HOST' || role === 'CO_HOST');
  const queue = useWaitingRoom(
    meetingId,
    active && isHost && !!currentRoom && view.connection === 'connected',
  );
  const count = queue.snapshot?.requests.length;

  function closePanel() {
    if (panelTab === 'participants') queue.dismiss();
    setPanelTab(null);
    const target = panelOpener.current;
    if (target?.isConnected && target.getClientRects().length) target.focus();
    else
      panelClose.current
        ?.closest('.room-live')
        ?.querySelector<HTMLButtonElement>('[data-kind="more"]')
        ?.focus();
  }
  function selectPanel(panel: RoomPanel) {
    if (panelTab === panel) {
      closePanel();
      return;
    }
    if (panel === 'polls') setPollNotice('');
    if (panel === 'agents') setVisitedAgents(true);
    if (panel === 'invitations') setVisitedLinks(true);
    if (panel === 'work') setVisitedWork(true);

    if (panel === 'participants') queue.dismiss();
    if (!panelClose.current?.closest('aside')?.contains(document.activeElement))
      panelOpener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPanelTab(panel);
    requestAnimationFrame(() => panelClose.current?.focus());
  }
  const [engagementBusy, setEngagementBusy] = useState(false);
  const [engagementError, setEngagementError] = useState('');
  const engagementPath = credentialPath.replace(/\/media-token$/, '');
  const dispatch = useCallback(
    (event: Parameters<typeof reduceRoom>[1]) => setView((old) => reduceRoom(old, event)),
    [],
  );
  const release = useCallback(() => {
    if (connectionId.current) {
      void fetch(`${credentialPath.replace(/\/media-token$/, '')}/media-connection/release`, {
        method: 'POST',
        credentials: 'same-origin',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          'X-Meeting-Connection': connectionId.current,
        },
        body: '{}',
      }).catch(() => console.warn('Meeting connection release could not be confirmed.'));
      connectionId.current = null;
    }
    generation.current++;
    pending.current?.abort();
    pending.current = null;
    const room = owner.current;
    owner.current = null;
    if (room) {
      room.removeAllListeners();
      void room.disconnect();
    }
    setCurrentRoom(null);
    setOrigin(null);
    setMedia({});
    setMicrophone(false);
    setCamera(false);
    setSharing(false);
    setOperation('');
    setView(initialRoomState(meetingId));
    setPollNotice('');
    setHands([]);
    setAdmittedParticipants([]);
    setRemovalRetries([]);
    setPanelTab(null);
    setDeviceDialog(false);
    setDetailsOpen(false);
    setTool(null);
    setWorkOpen(false);
    setPin(null);
    setPage(0);
    handRevision.current++;
    setCaptions(false);
    setHandNotice([]);
    setHandIntent(null);
    setUnreadChat(0);
    setEngagementBusy(false);
    setEngagementError('');
    setSyncError('');
  }, [meetingId, credentialPath]);
  useEffect(() => {
    window.addEventListener('pagehide', release);
    return () => {
      window.removeEventListener('pagehide', release);
      release();
    };
  }, [release]);
  useEffect(() => {
    if (!active) queueMicrotask(release);
  }, [active, release]);
  useEffect(() => {
    const element = stage.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [view.connection]);
  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setDevices({
        microphone: list.filter((device) => device.kind === 'audioinput' && device.deviceId),
        camera: list.filter((device) => device.kind === 'videoinput' && device.deviceId),
      });
    } catch {
      setError('Could not list devices. You can still use your default microphone and camera.');
    }
  }, []);
  useEffect(() => {
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices);
  }, [refreshDevices]);
  useEffect(() => {
    if (!currentRoom || view.connection !== 'connected') return;
    let live = true;
    let working = false;
    const controller = new AbortController();
    let previous: Hand[] | null = null;
    const refresh = async () => {
      if (working) return;
      const revision = handRevision.current;
      working = true;
      try {
        const [handResponse, participantResponse] = await Promise.all([
          fetch(`${engagementPath}/hands`, {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: controller.signal,
          }),
          fetch(`${engagementPath}/engagement-participants`, {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: controller.signal,
          }),
        ]);
        if (!handResponse.ok || !participantResponse.ok)
          throw new Error('Meeting engagement unavailable.');
        const handData = (await handResponse.json()) as { hands: Hand[] };
        const participantData = (await participantResponse.json()) as {
          participants: AdmittedParticipant[];
        };
        if (!live || revision !== handRevision.current) return;
        const arrivals = handArrivals(
          previous,
          handData.hands,
          currentRoom.localParticipant.identity,
        );
        previous = handData.hands;
        if (arrivals.length) {
          setHandNotice(arrivals);
          void playCue('hand', meetingId + arrivals[0].order);
        }
        setHands((old) =>
          JSON.stringify(old) === JSON.stringify(handData.hands) ? old : handData.hands,
        );
        setAdmittedParticipants((old) =>
          JSON.stringify(old) === JSON.stringify(participantData.participants)
            ? old
            : participantData.participants,
        );
        setSyncError('');
      } catch {
        if (live) setSyncError('Could not refresh the participant list. Retrying…');
      } finally {
        working = false;
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    return () => {
      live = false;
      controller.abort();
      clearInterval(timer);
    };
  }, [currentRoom, view.connection, engagementPath, meetingId]);
  useEffect(() => {
    if (!currentRoom) return;
    const controller = new AbortController();
    let working = false;
    let exhausted = false;
    let syncClock = true;
    const heartbeat = async () => {
      if (working || exhausted || !connectionId.current) return;
      working = true;
      const result = await recoverMeetingAccess(async () => {
        const response = await fetch(
          `${engagementPath}/media-connection/heartbeat` + (syncClock ? '?clock=1' : ''),
          {
            method: 'POST',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: {
              'Content-Type': 'application/json',
              'X-Meeting-Connection': connectionId.current ?? '',
            },
            body: '{}',
            signal: controller.signal,
          },
        );
        if (response.ok && currentRoom.state === 'connected') {
          const clock: MediaHeartbeat = await response.json();
          if (!controller.signal.aborted && owner.current === currentRoom) {
            if (clock.startedAt && clock.serverTime) {
              const elapsed = Date.parse(clock.serverTime) - Date.parse(clock.startedAt);
              if (Number.isFinite(elapsed)) {
                setOrigin(performance.now() - Math.max(0, elapsed));
                setSession((prev) =>
                  prev && prev.callStartedAt !== clock.startedAt
                    ? { ...prev, callStartedAt: clock.startedAt }
                    : prev,
                );
                syncClock = false;
              }
            } else syncClock = true;
          }
        }
        return response.status;
      }, controller.signal);
      working = false;
      if (controller.signal.aborted) return;
      if (result === 'revoked' || result === 'replaced') {
        release();
        dispatch({ type: 'access.revoked', reason: result === 'replaced' ? 'replaced' : 'access' });
        setError(
          result === 'replaced'
            ? 'Your meeting is open on another device.'
            : 'Your access to this meeting has changed or the meeting has ended.',
        );
      } else if (result === 'ready') {
        setBusinessRecovery('');
        if (currentRoom.state === 'connected') dispatch({ type: 'connection', state: 'connected' });
        window.dispatchEvent(new Event('vaartiva:meeting-reconcile'));
      } else if (result === 'exhausted') {
        exhausted = true;
        setBusinessRecovery('Meeting access could not be verified. Retry recovery.');
        dispatch({ type: 'connection', state: 'recovering' });
      }
    };
    const reconcile = () => {
      syncClock = true;
      setBusinessRecovery('Restoring meeting state…');
      void heartbeat();
    };
    const online = () => {
      setOffline(false);
      reconcile();
    };
    const offline = () => {
      setOffline(true);
      setBusinessRecovery('You’re offline.');
    };
    const visible = () => {
      if (document.visibilityState === 'visible') reconcile();
    };
    currentRoom.on(RoomEvent.Reconnected, reconcile);
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', visible);
    void heartbeat();
    // A healthy connection renews the existing device lease. Failed recovery stops until manual retry.
    const timer = setInterval(() => {
      if (!working) void heartbeat();
    }, 10000);
    return () => {
      controller.abort();
      clearInterval(timer);
      currentRoom.off(RoomEvent.Reconnected, reconcile);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [currentRoom, engagementPath, release, dispatch, recoveryAttempt]);
  async function engagementPost(path: string, body: object) {
    const response = await fetch(`${engagementPath}/${path}`, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        'X-Meeting-Connection': connectionId.current ?? '',
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const failure = (await response.json().catch(() => null)) as {
        error?: { code?: string };
      } | null;
      throw new Error(failure?.error?.code ?? 'MEETING_ACTION_FAILED');
    }
    return response;
  }
  async function toggleHand(identity: string, raised: boolean, another = false) {
    if (engagementBusy || !currentRoom || view.connection !== 'connected') return;
    const room = currentRoom;
    handRevision.current++;
    setEngagementBusy(true);
    if (!another) setHandIntent(raised);
    try {
      await engagementPost('hands', { raised, ...(another ? { target: identity } : {}) });
      const response = await fetch(engagementPath + '/hands', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!response.ok) throw new Error();
      const result: { hands: Hand[] } = await response.json();
      if (room !== owner.current) return;
      setHands(result.hands);
      setEngagementError('');
    } catch {
      if (room === owner.current)
        setEngagementError('Could not confirm the hand update. Refreshing…');
    } finally {
      handRevision.current++;
      if (room === owner.current) {
        setEngagementBusy(false);
        setHandIntent(null);
      }
    }
  }
  async function removeParticipant(item: AdmittedParticipant, retry = false) {
    if (engagementBusy || (!retry && !window.confirm(`Remove ${item.name} from this meeting?`)))
      return;
    handRevision.current++;
    setEngagementBusy(true);
    try {
      await engagementPost(`participants/${encodeURIComponent(item.identity)}/remove`, {});
      setAdmittedParticipants((old) => old.filter((row) => row.identity !== item.identity));
      setHands((old) => old.filter((row) => row.identity !== item.identity));
      setRemovalRetries((old) => old.filter((row) => row.identity !== item.identity));
      setEngagementError('');
    } catch (cause) {
      if (cause instanceof Error && cause.message === 'MEDIA_REMOVAL_PENDING') {
        setRemovalRetries((old) =>
          old.some((row) => row.identity === item.identity) ? old : [...old, item],
        );
        setEngagementError('Access was revoked, but media removal is pending. Retry below.');
      } else {
        setEngagementError('Could not complete participant removal. Retry the action.');
      }
    } finally {
      handRevision.current++;
      setEngagementBusy(false);
    }
  }
  async function connect() {
    if (!active || view.terminal || view.ended || owner.current || pending.current) return;
    if (joinedBefore) setPreferences(disabledMedia);
    setSelectedDevice({ camera: joinMedia.cameraId, microphone: joinMedia.microphoneId });
    connectionId.current ??= crypto.randomUUID();
    const id = ++generation.current;
    const controller = new AbortController();
    pending.current = controller;
    const valid = () => generation.current === id && !controller.signal.aborted;
    setError('');
    dispatch({ type: 'connection', state: 'preparing' });
    let room: Room | null = null;
    try {
      const response = await fetch(credentialPath, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'X-Meeting-Connection': connectionId.current,
        },
        body: '{}',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      });
      if (!valid()) return;
      if (response.status === 409) {
        const conflict = (await response.json()) as {
          handoffRequired?: boolean;
          revision?: string;
        };
        if (conflict.handoffRequired && conflict.revision) {
          setHandoffRevision(conflict.revision);
          dispatch({ type: 'connection', state: 'disconnected' });
          return;
        }
      }
      // This endpoint conceals pre-start and stale access behind the same 404.
      if (response.status === 404) {
        dispatch({ type: 'connection', state: 'failed' });
        setError(
          'No active room is available. Check that the meeting has started and your admission is still valid.',
        );
        return;
      }
      if ([401, 403, 410].includes(response.status)) {
        dispatch({ type: 'access.revoked', reason: 'access' });
        setError(
          response.status === 401
            ? 'Your session has expired. Sign in and reopen your invitation.'
            : 'Meeting access was revoked or the meeting ended.',
        );
        return;
      }
      if (!response.ok)
        throw new Error(
          response.status === 404 || response.status === 403
            ? 'Meeting access is unavailable.'
            : 'Could not get meeting media access.',
        );
      const credential = (await response.json()) as Credential;
      setHandoffRevision(null);
      if (!valid()) return;
      if (!credential.media?.serverUrl || !credential.media?.token)
        throw new Error('Invalid credential response');
      if (occurrenceId && credential.session.occurrenceId !== occurrenceId) {
        release();
        dispatch({ type: 'meeting.ended' });
        setError('This occurrence ended. Open the current meeting from your workspace.');
        return;
      }
      room = new Room({ adaptiveStream: true, dynacast: true });
      const next = room;
      owner.current = next;
      setSession({
        ...credential.session,
        offset: Date.parse(credential.session.serverTime) - Date.now(),
      });
      setPermissions(credential.participant.permissions);
      setRole(credential.participant.role);
      const participant = (p: Participant): RoomParticipant => ({
        identity: p.identity,
        name: p.name || (p.identity === credential.participant.identity ? 'You' : 'Participant'),
        local: p.identity === credential.participant.identity,
        speaking: p.isSpeaking,
        ...(p.identity === credential.participant.identity
          ? { role: credential.participant.role }
          : {}),
      });
      const publication = (p: Participant, pub: RemoteTrackPublication): RoomTrack => ({
        sid: pub.trackSid,
        participantIdentity: p.identity,
        source:
          pub.source === Track.Source.Microphone
            ? 'microphone'
            : pub.source === Track.Source.Camera
              ? 'camera'
              : pub.source === Track.Source.ScreenShare
                ? 'screen_share'
                : pub.source === Track.Source.ScreenShareAudio
                  ? 'screen_share_audio'
                  : 'unknown',
        kind: pub.kind === Track.Kind.Audio ? 'audio' : 'video',
        muted: pub.isMuted,
        subscribed: pub.isSubscribed,
      });
      const sync = () => {
        if (!valid() || owner.current !== next) return;
        const participants = [
          participant(next.localParticipant),
          ...Array.from(next.remoteParticipants.values(), participant),
        ];
        const tracks: RoomTrack[] = [];
        const remote: Record<string, Media> = {};
        const localScreen = next.localParticipant.getTrackPublication(Track.Source.ScreenShare);
        if (localScreen?.trackSid && localScreen.videoTrack)
          tracks.push({
            sid: localScreen.trackSid,
            participantIdentity: next.localParticipant.identity,
            source: 'screen_share',
            kind: 'video',
            muted: localScreen.isMuted,
            subscribed: true,
          });
        for (const p of next.remoteParticipants.values())
          for (const pub of p.trackPublications.values()) {
            const item = publication(p, pub as RemoteTrackPublication);
            tracks.push(item);
            if (pub.track && pub.isSubscribed)
              remote[pub.trackSid] = { sid: pub.trackSid, track: pub.track as RemoteTrack };
          }
        dispatch({ type: 'snapshot', snapshot: { participants, tracks } });
        setMedia(remote);
        setMicrophone(next.localParticipant.isMicrophoneEnabled);
        setCamera(next.localParticipant.isCameraEnabled);
        setSharing(next.localParticipant.isScreenShareEnabled);
        setSelectedDevice((old) => ({
          microphone:
            next.localParticipant.isMicrophoneEnabled && old.microphone
              ? (next.getActiveDevice('audioinput') ?? old.microphone)
              : old.microphone,
          camera:
            next.localParticipant.isCameraEnabled && old.camera
              ? (next.getActiveDevice('videoinput') ?? old.camera)
              : old.camera,
        }));
        const grant = next.localParticipant.permissions;
        if (grant) {
          const sources = grant.canPublishSources;
          setPermissions({
            canPublishMicrophone:
              !!grant.canPublish &&
              (!sources?.length || sources.includes(publishSource.microphone)),
            canPublishCamera:
              !!grant.canPublish && (!sources?.length || sources.includes(publishSource.camera)),
            canShareScreen:
              !!grant.canPublish &&
              credential.participant.permissions.canShareScreen &&
              (!sources?.length || sources.includes(publishSource.screen)),
          });
        }
      };
      const update = () => sync();
      let announceAfter = Infinity;
      // During SFU recovery a peer can return much later with a new SID.
      // Compare logical identities in this room only, including the initial roster.
      const present = new Set<string>();
      const returning = new Map<string, number>();
      const rememberRoster = () => {
        for (const id of next.remoteParticipants.keys()) present.add(id);
      };
      const rememberDeparture = (id: string) => {
        present.delete(id);
        returning.set(id, performance.now() + 60000);
        if (returning.size > 512) returning.delete(returning.keys().next().value!);
      };
      next.on(RoomEvent.ParticipantConnected, (participant) => {
        update();
        const id = participant.identity;
        const known = present.has(id) || (returning.get(id) ?? 0) > performance.now();
        present.add(id);
        returning.delete(id);
        if (!known && valid() && next.state === 'connected' && performance.now() > announceAfter)
          void playCue('arrived', participant.sid);
      });
      next.on(RoomEvent.ParticipantDisconnected, (participant) => {
        update();
        const known = present.has(participant.identity);
        rememberDeparture(participant.identity);
        if (known && valid() && next.state === 'connected' && performance.now() > announceAfter)
          void playCue('departed', participant.sid);
      });
      next.on(RoomEvent.TrackPublished, update);
      next.on(RoomEvent.TrackUnpublished, update);
      next.on(RoomEvent.TrackSubscribed, update);
      next.on(RoomEvent.TrackUnsubscribed, update);
      next.on(RoomEvent.TrackMuted, update);
      next.on(RoomEvent.TrackUnmuted, update);
      next.on(RoomEvent.LocalTrackPublished, update);
      next.on(RoomEvent.LocalTrackUnpublished, update);
      next.on(RoomEvent.ParticipantPermissionsChanged, update);
      next.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
        if (valid() && owner.current === next)
          dispatch({
            type: 'speakers.changed',
            identities: speakers.map((speaker) => speaker.identity),
          });
      });
      next.on(RoomEvent.TrackSubscriptionFailed, () => {
        if (valid()) {
          dispatch({ type: 'error', error: 'media' });
          setError('A participant track could not be received.');
        }
      });
      next.on(RoomEvent.Reconnecting, () => {
        if (valid()) {
          announceAfter = Infinity;
          for (const id of present) rememberDeparture(id);
          void playCue('interrupted');
          dispatch({ type: 'connection', state: 'reconnecting' });
        }
      });
      next.on(RoomEvent.Reconnected, () => {
        if (valid()) {
          rememberRoster();
          announceAfter = performance.now() + 2500;
          void playCue('restored');
          sync();
          dispatch({ type: 'connection', state: 'recovering' });
        }
      });
      next.on(RoomEvent.Disconnected, (reason) => {
        if (valid()) {
          owner.current = null;
          next.removeAllListeners();
          setCurrentRoom(null);
          setMedia({});
          setMicrophone(false);
          setCamera(false);
          setSharing(false);
          dispatch({ type: 'connection', state: 'disconnected' });
          if (reason === DisconnectReason.ROOM_DELETED) {
            setFinished(true);
            setEnding(false);
            void playCue('ended', credential.session.id);
            dispatch({ type: 'meeting.ended' });
          }
          if (
            reason === DisconnectReason.PARTICIPANT_REMOVED ||
            reason === DisconnectReason.DUPLICATE_IDENTITY
          )
            dispatch({
              type: 'access.revoked',
              reason: reason === DisconnectReason.DUPLICATE_IDENTITY ? 'replaced' : 'access',
            });
          setError(
            reason === DisconnectReason.ROOM_DELETED
              ? 'This meeting has ended.'
              : reason === DisconnectReason.DUPLICATE_IDENTITY
                ? 'Your meeting is open on another device.'
                : reason === DisconnectReason.PARTICIPANT_REMOVED
                  ? 'You were removed from this meeting.'
                  : 'Meeting media disconnected. Connect again to retry.',
          );
          if (connectionId.current && reason !== DisconnectReason.ROOM_DELETED) {
            void fetch(`${engagementPath}/media-connection/heartbeat`, {
              method: 'POST',
              credentials: 'same-origin',
              cache: 'no-store',
              headers: {
                'Content-Type': 'application/json',
                'X-Meeting-Connection': connectionId.current,
              },
              body: '{}',
            })
              .then((response) => {
                if (valid() && response.status === 409) {
                  release();
                  dispatch({ type: 'access.revoked', reason: 'replaced' });
                  setError(
                    'This meeting moved to another device. Connect again to request a new handoff.',
                  );
                }
              })
              .catch(() => {
                if (valid())
                  setBusinessRecovery('Meeting access could not be verified. Retry recovery.');
              });
          }
        }
      });
      dispatch({ type: 'connection', state: 'connecting' });
      await next.connect(credential.media.serverUrl, credential.media.token, {
        autoSubscribe: true,
      });
      if (!valid() || owner.current !== next) {
        await next.disconnect();
        return;
      }
      if (speaker) {
        try {
          if (!(await next.switchActiveDevice('audiooutput', speaker))) throw new Error();
        } catch {
          setSpeaker('');
          setError('Selected speaker unavailable. Using system audio.');
        }
        if (!valid() || owner.current !== next) {
          await next.disconnect();
          return;
        }
      }
      rememberRoster();
      announceAfter = performance.now() + 1000;
      void playCue('joined');
      setCurrentRoom(next);
      sync();
      void refreshDevices();
      dispatch({ type: 'connection', state: 'connected' });
      const firstJoin = !joinedBefore;
      setJoinedBefore(true);
      if (
        firstJoin &&
        joinMedia.microphone &&
        credential.participant.permissions.canPublishMicrophone
      ) {
        try {
          await next.localParticipant.setMicrophoneEnabled(
            true,
            joinMedia.microphoneId ? { deviceId: joinMedia.microphoneId } : undefined,
          );
          if (valid()) setMicrophone(next.localParticipant.isMicrophoneEnabled);
        } catch {
          if (valid())
            setError('Could not enable microphone. Check device permission and availability.');
        }
      }
      if (
        firstJoin &&
        joinMedia.camera &&
        credential.participant.permissions.canPublishCamera &&
        valid()
      ) {
        try {
          await next.localParticipant.setCameraEnabled(
            true,
            joinMedia.cameraId ? { deviceId: joinMedia.cameraId } : undefined,
          );
          if (valid()) setCamera(next.localParticipant.isCameraEnabled);
        } catch {
          if (valid())
            setError('Could not enable camera. Check device permission and availability.');
        }
      }
    } catch (cause) {
      if (valid()) {
        dispatch({ type: 'connection', state: 'failed' });
        setError(
          !room && cause instanceof Error && cause.name === 'TimeoutError'
            ? 'Meeting access timed out. Check your network and retry.'
            : !room
              ? 'Could not get meeting media access. Check your connection and retry.'
              : 'Could not connect to meeting media. Check access and network, then retry.',
        );
      }
      if (room) {
        room.removeAllListeners();
        await room.disconnect();
        if (owner.current === room) owner.current = null;
      }
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  async function confirmHandoff() {
    if (!handoffRevision || !connectionId.current) return;
    setOperation('handoff');
    setError('');
    try {
      const response = await fetch(`${engagementPath}/media-handoff`, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'X-Meeting-Connection': connectionId.current,
        },
        body: JSON.stringify({ expectedRevision: handoffRevision }),
      });
      if (!response.ok) throw new Error();
      setHandoffRevision(null);
      await connect();
    } catch {
      setError('Could not switch devices. Retry joining to refresh the handoff request.');
      setHandoffRevision(null);
    } finally {
      setOperation('');
    }
  }

  async function setDevice(kind: 'microphone' | 'camera', enabled: boolean) {
    const room = owner.current;
    if (!room || (enabled && view.connection !== 'connected') || mediaBusy.current) return;
    if (!(kind === 'microphone' ? permissions.canPublishMicrophone : permissions.canPublishCamera))
      return;
    mediaBusy.current = true;
    setOperation(kind);
    try {
      if (kind === 'microphone') {
        await room.localParticipant.setMicrophoneEnabled(
          enabled,
          enabled && selectedDevice.microphone
            ? { deviceId: selectedDevice.microphone }
            : undefined,
        );
      } else {
        await room.localParticipant.setCameraEnabled(
          enabled,
          enabled && selectedDevice.camera ? { deviceId: selectedDevice.camera } : undefined,
        );
      }
      if (owner.current !== room || !active) {
        if (enabled) {
          if (kind === 'microphone') await room.localParticipant.setMicrophoneEnabled(false);
          else await room.localParticipant.setCameraEnabled(false);
        }
        return;
      }
      setMicrophone(room.localParticipant.isMicrophoneEnabled);
      setCamera(room.localParticipant.isCameraEnabled);
      if (
        enabled &&
        !(kind === 'microphone'
          ? room.localParticipant.isMicrophoneEnabled
          : room.localParticipant.isCameraEnabled)
      )
        throw new Error('Media unavailable');
      setError('');
      void refreshDevices();
    } catch {
      if (owner.current === room)
        setError(
          `Could not ${enabled ? 'enable' : 'disable'} ${kind}. Check browser permission and device availability.`,
        );
    } finally {
      mediaBusy.current = false;
      if (owner.current === room) setOperation('');
    }
  }
  async function switchDevice(kind: 'microphone' | 'camera', deviceId: string) {
    const room = owner.current;
    if (!room || mediaBusy.current || view.connection !== 'connected') return;
    mediaBusy.current = true;
    setOperation(kind);
    try {
      const switched = await applyMeetingDeviceSelection(room, kind, deviceId, devices[kind]);
      if (owner.current === room && switched) {
        setSelectedDevice((old) => ({ ...old, [kind]: deviceId }));
        setError('');
      } else if (owner.current === room)
        setError(`Could not switch ${kind}. The current device remains selected.`);
    } catch {
      if (owner.current === room)
        setError(`Could not switch ${kind}. The current device remains selected.`);
    } finally {
      mediaBusy.current = false;
      if (owner.current === room) setOperation('');
    }
  }
  async function toggleShare() {
    const room = owner.current;
    if (
      !room ||
      shareBusy.current ||
      view.connection !== 'connected' ||
      !permissions.canShareScreen
    )
      return;
    const enable = !room.localParticipant.isScreenShareEnabled;
    if (enable && (!window.isSecureContext || !navigator.mediaDevices?.getDisplayMedia)) {
      setError('Screen sharing requires a supported browser on a secure connection.');
      return;
    }
    shareBusy.current = true;
    setOperation(enable ? 'sharing-start' : 'sharing-stop');
    try {
      await room.localParticipant.setScreenShareEnabled(
        enable,
        enable ? { audio: shareAudio, systemAudio: shareAudio ? 'include' : 'exclude' } : undefined,
      );
      if (owner.current !== room || !active) {
        if (enable) await room.localParticipant.setScreenShareEnabled(false);
        return;
      }
      setSharing(room.localParticipant.isScreenShareEnabled);
      setError('');
    } catch (cause) {
      if (enable) {
        try {
          await room.localParticipant.setScreenShareEnabled(false);
        } catch {
          // The SDK also releases tracks when the room disconnects.
        }
      }
      if (owner.current === room) {
        const denied =
          cause instanceof DOMException && ['NotAllowedError', 'AbortError'].includes(cause.name);
        setError(
          denied
            ? 'Screen sharing was cancelled or denied. Choose Share screen to retry.'
            : 'Could not share your screen. Check browser permissions and try again.',
        );
        setSharing(room.localParticipant.isScreenShareEnabled);
      }
    } finally {
      shareBusy.current = false;
      if (owner.current === room) setOperation('');
    }
  }
  const participants = useMemo(
    () => orderedParticipants(Object.values(view.participants)),
    [view.participants],
  );
  const raised = new Set(hands.map((item) => item.identity));
  const { shown, send } = useReactions(currentRoom, session, engagementPost, setEngagementError);
  const local = currentRoom?.localParticipant.identity ?? '';
  if (handIntent !== null) {
    if (handIntent) raised.add(local);
    else raised.delete(local);
  }
  const names = {
    ...speakerNames,
    ...Object.fromEntries(admittedParticipants.map((p) => [p.identity, p.name])),
  };
  const activeNotice = handNotice.filter((item) => raised.has(item.identity));
  const pinPerson = useCallback((id: string) => {
    setPin((old) => (old === id ? null : id));
    setPage(0);
  }, []);
  const tracks = Object.values(view.tracks);
  const presentations = availablePresentations(tracks).filter(
    (track) =>
      media[track.sid] ||
      currentRoom?.localParticipant.getTrackPublication(Track.Source.ScreenShare)?.trackSid ===
        track.sid,
  );
  const chosen = selectedPresentation(presentations, selectedScreen);
  const presenting = !!chosen;
  const { currentPage, pageCount, visibleParticipants, grid, position, pinned } = useMemo(
    () => participantPage(participants, size.width, size.height, page, pin, presenting),
    [participants, size, page, pin, presenting],
  );
  const tilePositions = useMemo(
    () => visibleParticipants.map((_, index) => position(index)),
    [visibleParticipants, position],
  );
  const hubPath =
    !guest && session?.rosterWorkspace
      ? (returnPath ??
        '/workspaces/' +
          session.rosterWorkspace +
          '/meetings/' +
          meetingId +
          (session.occurrenceId ? '?occurrence=' + session.occurrenceId : ''))
      : undefined;
  useCallPresence(
    !!currentRoom && !!hubPath,
    '/meet/' + meetingId + (occurrenceId ? '?occurrence=' + occurrenceId : ''),
  );
  if (left || finished)
    return (
      <DepartureSummary
        ended={finished}
        message={error}
        title={title}
        guest={guest}
        session={session}
        base={engagementPath}
        returnPath={returnPath}
        rejoin={() => {
          setLeft(false);
          setError('');
          setBusinessRecovery('');
        }}
      />
    );
  if (!active) return null;
  const inCall = ['connected', 'reconnecting', 'recovering'].includes(view.connection);
  const preparing = view.connection === 'preparing' || view.connection === 'connecting';
  const ready =
    !view.terminal && !view.ended && !handoffRevision && !currentRoom && !inCall && !preparing;
  const privacy = (
    <button
      type="button"
      className="text-button"
      aria-haspopup="dialog"
      aria-label="Meeting privacy"
      title="Meeting privacy"
      onClick={() => setTool('transcription')}
    >
      <Icon name="shield" />
      Meeting privacy
    </button>
  );
  return (
    <section
      className={`room-shell mt-6${view.connection === 'connected' || view.connection === 'reconnecting' || view.connection === 'recovering' ? ' room-shell-connected' : ''}`}
      data-theme={inCall ? 'dark' : undefined}
      aria-label="Meeting room"
    >
      {!ready && (
        <header className="room-header">
          <span className="room-mark" aria-hidden="true" />
          <h2 className="text-lg font-semibold truncate" title={title}>
            {inCall ? (
              <button
                className="room-title"
                title="Meeting details"
                onClick={() => setDetailsOpen(true)}
              >
                {title} <Icon name="down" />
              </button>
            ) : (
              title
            )}
          </h2>
          <p role="status" aria-live="polite">
            {view.connection === 'preparing'
              ? 'Requesting access…'
              : view.terminal
                ? view.terminal === 'replaced'
                  ? 'Meeting open on another device'
                  : 'Meeting access changed'
                : view.ended
                  ? 'Meeting ended'
                  : view.connection === 'recovering'
                    ? 'Restoring meeting state…'
                    : view.connection === 'reconnecting'
                      ? 'Reconnecting…'
                      : view.connection === 'connected'
                        ? 'Connected'
                        : view.connection === 'failed'
                          ? 'Connection failed'
                          : view.connection === 'connecting'
                            ? 'Connecting…'
                            : 'Ready to connect'}
          </p>

          {inCall &&
            (origin !== null ? (
              <CallTime origin={origin} />
            ) : (
              <span title="Synchronizing call time">–:–</span>
            ))}
          <div ref={setIndicator} />
          {inCall && hubPath && (
            <button className="text-button open-hub" onClick={() => hub.launch(hubPath)}>
              <Icon name="external" />
              Open hub
            </button>
          )}
          {!view.terminal && !view.ended && privacy}
        </header>
      )}
      {detailsOpen && (
        <SurfaceDialog label="Meeting details" onDismiss={() => setDetailsOpen(false)}>
          <span className="eyebrow">{workspaceName || 'Meeting details'}</span>
          <h2>{title}</h2>
          {meetingInfo}
          <p className="mt-3">
            Joined as {previewName || 'Participant'} · {role?.toLowerCase().replace('_', ' ')}
          </p>
          {session?.callStartedAt && (
            <p>Call started at {new Date(session.callStartedAt).toLocaleTimeString()}</p>
          )}
          {(workspaceWork || children) && (
            <button
              className="secondary-button mt-4"
              onClick={() => {
                setDetailsOpen(false);
                if (panelTab !== 'work') selectPanel('work');
              }}
            >
              <Icon name="work" />
              Meeting work
            </button>
          )}
        </SurfaceDialog>
      )}
      {ending && session && (
        <EndSessionDialog
          meetingId={meetingId}
          sessionId={session.id}
          close={() => setEnding(false)}
          ended={(message) => {
            setFinished(true);
            void playCue('ended', session.id);
            setEnding(false);
            release();
            dispatch({ type: 'meeting.ended' });
            setError(message);
          }}
        />
      )}
      <div className="room-feedback">
        {hub.blocked && hubPath && (
          <p role="alert">
            Allow pop-ups or{' '}
            <a href={hubPath} target="_blank" rel="noopener noreferrer">
              open the meeting hub in a new tab
            </a>
            .
          </p>
        )}
        {inCall && pollNotice && panelTab !== 'polls' && (
          <div className="poll-notice" role="status">
            {pollNotice}
            <button type="button" className="text-button" onClick={() => selectPanel('polls')}>
              View polls
            </button>
            <button
              type="button"
              className="text-button"
              aria-label="Dismiss poll notification"
              onClick={() => setPollNotice('')}
            >
              <Icon name="close" />
            </button>
          </div>
        )}
        {inCall && !!activeNotice.length && (
          <div role="status" className="hand-notice">
            <Icon name="hand" />
            <span>
              {activeNotice.length === 1
                ? (names[activeNotice[0].identity] ?? 'A participant') + ' raised their hand'
                : activeNotice.length + ' people raised their hands'}
            </span>
          </div>
        )}
        {inCall && syncError && <p role="status">{syncError}</p>}
        {inCall && isHost && panelTab !== 'participants' && (
          <WaitingNotification queue={queue} open={() => selectPanel('participants')} />
        )}
        {inCall && engagementError && (
          <p role="alert" className="form-error">
            {engagementError}
          </p>
        )}
        {inCall && sharing && <p role="status">You are sharing your screen</p>}
        {(businessRecovery || offline) && (
          <div role="status" aria-live="polite">
            <p>{offline ? 'You’re offline.' : businessRecovery}</p>
            {!offline && (
              <button
                type="button"
                className="text-button"
                onClick={() => setRecoveryAttempt((attempt) => attempt + 1)}
              >
                Retry recovery
              </button>
            )}
          </div>
        )}
        {error && (
          <p className="form-error mt-3" role="alert">
            {error}
          </p>
        )}
      </div>
      {(view.terminal || view.ended) && returnPath && (
        <a className="secondary-button" href={returnPath}>
          Return to meeting details
        </a>
      )}
      {handoffRevision && (
        <div className="room-handoff" role="alert">
          <p>
            You are already connected to this meeting elsewhere. Switch this meeting to this device?
          </p>
          <button
            type="button"
            className="primary-button"
            disabled={operation === 'handoff'}
            onClick={() => void confirmHandoff()}
          >
            {operation === 'handoff' ? 'Switching…' : 'Switch to this device'}
          </button>
          <button
            type="button"
            className="text-button"
            disabled={operation === 'handoff'}
            onClick={() => {
              setHandoffRevision(null);
              connectionId.current = null;
              dispatch({ type: 'connection', state: 'disconnected' });
            }}
          >
            Cancel
          </button>
        </div>
      )}
      {ready && (
        <LocalDevicePreview
          heading={title}
          avatar={avatar}
          previewName={previewName}
          speaker={speaker}
          onSpeaker={setSpeaker}
          workspaceName={workspaceName}
          entryDevices={joinedBefore ? undefined : joinMedia}
          initialDevices={{ camera: joinMedia.cameraId, microphone: joinMedia.microphoneId }}
          onPreferenceChange={(kind, enabled, id) =>
            setPreferences((previous) => ({
              ...(previous ?? initialMedia),
              [kind]: enabled,
              [kind + 'Id']: id,
            }))
          }
        >
          <div className="join-context">
            {joinedBefore ? (
              <p className="small">
                Preview only. Rejoin with both devices off and turn them on in the meeting.
              </p>
            ) : (
              <>
                <p className="small">
                  On entry · Camera {joinMedia.camera ? 'on' : 'off'} · Microphone{' '}
                  {joinMedia.microphone ? 'on' : 'off'}
                </p>
                {(joinMedia.camera || joinMedia.microphone) && (
                  <p className="small">Enabled devices will be shared if the host permits them.</p>
                )}
              </>
            )}
          </div>
          <button type="button" className="primary-button" onClick={() => void connect()}>
            <Icon name="meetings" />
            {view.connection === 'failed'
              ? 'Retry connection'
              : joinedBefore
                ? 'Rejoin meeting'
                : 'Join meeting'}
          </button>
          <div className="prejoin-consent">
            <div ref={setIndicator} />
            <p>Joining does not grant consent to transcription, AI or knowledge processing.</p>
            <div className="flex flex-wrap gap-2">
              {privacy}
              {children && (
                <button
                  type="button"
                  className="text-button"
                  aria-haspopup="dialog"
                  onClick={() => setWorkOpen(true)}
                >
                  <Icon name="work" />
                  Meeting work
                </button>
              )}
              {!guest && (
                <button
                  className="text-button"
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => setTool('tools')}
                >
                  <Icon name="ai" />
                  AI tools
                </button>
              )}
            </div>
          </div>
        </LocalDevicePreview>
      )}
      {!inCall && children && (
        <SurfaceDialog
          variant="wide"
          label="Meeting work"
          open={workOpen}
          onDismiss={() => setWorkOpen(false)}
        >
          <h2>Meeting work</h2>
          {children}
        </SurfaceDialog>
      )}
      {inCall && (
        <div className={panelTab ? 'room-live' : 'room-live cinema'} data-section={panelTab}>
          <div
            ref={stage}
            className={chosen ? 'room-stage room-stage-presentation' : 'room-stage'}
            aria-label="Meeting content"
          >
            {chosen && (
              <div className="room-presentation" aria-label="Shared screen">
                <div className="room-presentation-heading">
                  <strong>
                    {view.participants[chosen.participantIdentity]?.name ?? 'Participant'} is
                    presenting
                  </strong>
                  {presentations.length > 1 && (
                    <label>
                      Presentation
                      <select
                        value={chosen.sid}
                        onChange={(event) => setSelectedScreen(event.target.value)}
                      >
                        {presentations.map((item) => (
                          <option key={item.sid} value={item.sid}>
                            {view.participants[item.participantIdentity]?.name ?? 'Participant'}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
                {media[chosen.sid] ? (
                  <RemoteTrackView
                    key={chosen.sid}
                    track={media[chosen.sid].track}
                    label="Shared screen"
                    presentation
                  />
                ) : currentRoom?.localParticipant.getTrackPublication(Track.Source.ScreenShare)
                    ?.videoTrack ? (
                  <RemoteTrackView
                    key={chosen.sid}
                    track={
                      currentRoom.localParticipant.getTrackPublication(Track.Source.ScreenShare)!
                        .videoTrack!
                    }
                    label="Your shared screen"
                    presentation
                  />
                ) : null}
              </div>
            )}
            <div
              className={chosen ? 'room-gallery room-filmstrip' : 'room-gallery'}
              style={grid}
              aria-label="Participants"
            >
              {visibleParticipants.map((p, index) => {
                const cameraTrack = tracks.find(
                  (t) => t.participantIdentity === p.identity && t.source === 'camera' && !t.muted,
                );
                return (
                  <ParticipantTile
                    key={p.identity}
                    p={p}
                    reaction={shown.find((r) => r.sender === p.identity)}
                    ai={p.identity === aiIdentity}
                    currentRoom={p.local ? currentRoom : null}
                    localCamera={p.local && camera}
                    cameraTrack={cameraTrack}
                    remote={cameraTrack ? media[cameraTrack.sid]?.track : undefined}
                    connection={view.connection}
                    hand={raised.has(p.identity)}
                    pinned={pinned === p}
                    position={tilePositions[index]}
                    canPin={!chosen && participants.length > 1}
                    pin={pinPerson}
                    mic={
                      p.local
                        ? microphone
                        : tracks.some(
                            (t) =>
                              t.participantIdentity === p.identity &&
                              t.source === 'microphone' &&
                              !t.muted,
                          )
                    }
                  />
                );
              })}
            </div>
            {pageCount > 1 && (
              <nav className="room-pages" aria-label="Participant pages">
                <button
                  type="button"
                  className="text-button"
                  disabled={currentPage === 0}
                  onClick={() => setPage(currentPage - 1)}
                >
                  Previous
                </button>
                <span>
                  Page {currentPage + 1} of {pageCount}
                </span>
                <button
                  type="button"
                  className="text-button"
                  disabled={currentPage === pageCount - 1}
                  onClick={() => setPage(currentPage + 1)}
                >
                  Next
                </button>
              </nav>
            )}
            <div className="live-captions" ref={setCaptionTarget} />
          </div>
          <div className="room-audio-layer" aria-label="Remote audio">
            {tracks
              .filter((t) => t.kind === 'audio' && t.subscribed && media[t.sid])
              .map((t) => (
                <RemoteTrackView
                  key={t.sid}
                  track={media[t.sid].track}
                  label={`${view.participants[t.participantIdentity]?.name ?? 'Participant'} audio`}
                />
              ))}
          </div>
          <div className="sr-only" aria-live="polite" aria-relevant="additions">
            {shown.map((r) => (
              <span key={r.id}>
                {names[r.sender] ?? 'Participant'} reacted with {reactions[r.emoji]}
              </span>
            ))}
          </div>
          <MeetingToolbar
            manageLinks={isHost}
            openHub={hubPath ? () => hub.launch(hubPath) : undefined}
            react={send}
            microphone={microphone}
            camera={camera}
            sharing={sharing}
            ready={view.connection === 'connected'}
            canMic={permissions.canPublishMicrophone}
            canCamera={permissions.canPublishCamera}
            canShare={permissions.canShareScreen}
            hand={raised.has(currentRoom?.localParticipant.identity ?? '')}
            guest={guest}
            host={!guest && role === 'HOST'}
            end={() => setEnding(true)}
            polls={!!session?.rosterWorkspace}
            agents={!!session?.rosterWorkspace}
            operation={operation}
            pending={engagementBusy}
            panel={panelTab}
            waiting={count}
            unread={unreadChat}
            toggleDevice={setDevice}
            share={toggleShare}
            raise={() => {
              if (currentRoom)
                void toggleHand(
                  currentRoom.localParticipant.identity,
                  !raised.has(currentRoom.localParticipant.identity),
                );
            }}
            leave={() => {
              void playCue('left');
              release();
              setLeft(true);
            }}
            select={selectPanel}
            aiTools={() => setTool('tools')}
            devices={() => setDeviceDialog(true)}
            captions={captions}
            toggleCaptions={() => setCaptions((old) => !old)}
            workspaceWork={!!(workspaceWork || children)}
            details={() => setDetailsOpen(true)}
          />
          <SurfaceDialog
            label="Devices and sharing"
            open={deviceDialog}
            onDismiss={() => setDeviceDialog(false)}
          >
            <h2>Devices and sharing</h2>
            <div className="room-devices">
              <SpeakerSelector
                value={speaker}
                disabled={!!operation}
                onChange={async (id) => {
                  if (!currentRoom || operation) return;
                  setOperation('speaker');
                  try {
                    if (!(await currentRoom.switchActiveDevice('audiooutput', id || 'default')))
                      throw new Error();
                    if (owner.current === currentRoom) setSpeaker(id);
                  } catch {
                    if (owner.current === currentRoom)
                      setError('Could not change the speaker. Check your output device.');
                  } finally {
                    if (owner.current === currentRoom) setOperation('');
                  }
                }}
              />
              <label>
                <input
                  type="checkbox"
                  checked={shareAudio}
                  disabled={sharing || !!operation}
                  onChange={(event) => setShareAudio(event.target.checked)}
                />{' '}
                Request share audio if the browser offers it
              </label>
              {(['microphone', 'camera'] as const).map((kind) => (
                <label key={kind}>
                  {kind === 'camera' ? 'Camera' : 'Microphone'} device
                  <select
                    value={selectedDevice[kind]}
                    disabled={!!operation || view.connection !== 'connected'}
                    onChange={(event) => void switchDevice(kind, event.target.value)}
                  >
                    <option value="">Default {kind}</option>
                    {devices[kind].map((item, index) => (
                      <option key={item.deviceId} value={item.deviceId}>
                        {item.label ||
                          `${kind === 'camera' ? 'Camera' : 'Microphone'} ${index + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </SurfaceDialog>
          <MeetingPanel
            current={panelTab}
            close={closePanel}
            closeRef={panelClose}
            count={
              view.connection === 'connected'
                ? participants.filter(
                    (p) => p.identity !== aiIdentity && /^(r|a|g)_/.test(p.identity),
                  ).length
                : 0
            }
          >
            <MeetingTools
              meetingId={meetingId}
              guest={guest}
              indicator={indicator}
              connection={view.connection}
              names={speakerNames}
              localIdentity={view.connection === 'connected' ? local : undefined}
              privatePlaybackAllowed={
                view.connection === 'connected' &&
                !microphone &&
                !sharing &&
                operation !== 'microphone' &&
                operation !== 'sharing-start'
              }
              onIdentity={setAiIdentity}
              tool={tool}
              openPanel={selectPanel}
              onSelect={setTool}
              captionTarget={captionTarget}
              panel={panelTab}
              displayCaptions={captions && view.connection === 'connected'}
              onCaptions={setCaptions}
            />
            {session?.rosterWorkspace && !guest && (
              <div className="work-dock" hidden={panelTab !== 'polls'}>
                <MeetingPolls
                  key={session.id}
                  workspaceId={session.rosterWorkspace}
                  meetingId={meetingId}
                  occurrenceId={session.occurrenceId ?? undefined}
                  onNotice={setPollNotice}
                />
              </div>
            )}
            {visitedLinks && isHost && (
              <div hidden={panelTab !== 'invitations'} className="work-dock sharing-dock">
                <MeetingGuestsExperience meetingId={meetingId} embedded inCall />
              </div>
            )}
            {visitedWork && (workspaceWork || children) && (
              <div className="work-dock" hidden={panelTab !== 'work'}>
                {workspaceWork ?? children}
              </div>
            )}
            <div
              className="room-engagement"
              hidden={
                !panelTab || !['chat', 'participants', 'agents', 'suggestions'].includes(panelTab)
              }
            >
              {visitedAgents && !guest && session?.rosterWorkspace && (
                <div hidden={panelTab !== 'agents'}>
                  <MeetingAgentRosterPanel
                    key={meetingId + ':' + (occurrenceId ?? 'meeting')}
                    meetingId={meetingId}
                    occurrenceId={occurrenceId}
                  />
                </div>
              )}
              <div hidden={panelTab !== 'participants'} className="people-viewport">
                <MeetingPeople
                  admitted={admittedParticipants}
                  connected={view.participants}
                  local={local}
                  ai={aiIdentity}
                  hands={hands}
                  tracks={tracks}
                  microphone={microphone}
                  camera={camera}
                  host={isHost}
                  ready={view.connection === 'connected'}
                  busy={engagementBusy}
                  pinned={pin}
                  pin={!chosen && participants.length > 1 ? pinPerson : undefined}
                  lower={(id) => void toggleHand(id, false, id !== local)}
                  remove={removeParticipant}
                  retries={removalRetries}
                  invite={isHost ? () => selectPanel('invitations') : undefined}
                  invitations={
                    isHost && panelTab === 'participants' && view.connection === 'connected' ? (
                      <InvitedPeople
                        key={meetingId}
                        meetingId={meetingId}
                        revision={String(count) + '/' + participants.length}
                      />
                    ) : undefined
                  }
                  waitingCount={count}
                  queue={
                    isHost ? (
                      <WaitingRoom queue={queue} disabled={view.connection !== 'connected'} />
                    ) : undefined
                  }
                />
              </div>
              <MeetingChat
                base={engagementPath}
                local={local}
                names={names}
                connected={view.connection === 'connected'}
                open={panelTab === 'chat'}
                onUnread={setUnreadChat}
                post={engagementPost}
              />
              {!guest && (
                <div hidden={panelTab !== 'suggestions'} className="room-reminders">
                  <MeetingSuggestions
                    key={`${meetingId}:${occurrenceId ?? 'meeting'}`}
                    meetingId={meetingId}
                    occurrenceId={occurrenceId}
                  />
                </div>
              )}
            </div>
          </MeetingPanel>
        </div>
      )}
      {!inCall && !view.terminal && !view.ended && (
        <MeetingTools
          meetingId={meetingId}
          guest={guest}
          indicator={indicator}
          connection={view.connection}
          names={speakerNames}
          onIdentity={setAiIdentity}
          tool={tool}
          onSelect={setTool}
          captionTarget={captionTarget}
        />
      )}
    </section>
  );
}
