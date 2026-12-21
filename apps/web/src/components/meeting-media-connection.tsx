'use client';
import { MeetingAgentRosterPanel } from './meeting-agent-roster';
import { AssistantSpeechConsent } from './assistant-speech-consent';

import { TranscriptionConsent } from './transcription-consent';
import { MeetingAssistant } from './meeting-assistant';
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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  availablePresentations,
  engagementParticipantRows,
  gridColumns,
  orderedParticipants,
  selectedPresentation,
  type AdmittedParticipant,
} from './meeting-layout';
import { recoverMeetingAccess } from '../lib/meeting-recovery';
import { applyMeetingDeviceSelection } from './meeting-device';

type Credential = {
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
type Hand = { identity: string; raisedAt: string; order: string; revision: string };
type WaitingParticipant = { id: string; name: string; kind: 'registered' | 'guest' };
type ChatMessage = {
  id: string;
  authorIdentity: string;
  body: string;
  sequence: string;
  createdAt: string;
};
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

function LocalVideo({ room }: { room: Room }) {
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
      {!track && <span className="room-camera-placeholder">Camera off</span>}
    </div>
  );
}

export default function MeetingMediaConnection({
  credentialPath,
  active,
  meetingId,
  title = 'Meeting',
  initialMedia = disabledMedia,
  occurrenceId,
}: {
  credentialPath: string;
  active: boolean;
  meetingId: string;
  title?: string;
  initialMedia?: InitialMedia;
  occurrenceId?: string;
}) {
  const owner = useRef<Room | null>(null);
  const connectionId = useRef<string | null>(null);
  const generation = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const mediaBusy = useRef(false);
  const joinedBefore = useRef(false);
  const shareBusy = useRef(false);
  const stage = useRef<HTMLDivElement>(null);
  const [view, setView] = useState(() => initialRoomState(meetingId));
  const [aiIdentity, setAiIdentity] = useState<string | null>(null);
  useEffect(() => {
    if (!credentialPath.includes('/guest/')) return;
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
  }, [credentialPath, meetingId]);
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
  const [participantSearch, setParticipantSearch] = useState('');
  const [panelTab, setPanelTab] = useState<'participants' | 'chat' | 'suggestions'>('participants');
  const [unreadChat, setUnreadChat] = useState(0);
  const [waiting, setWaiting] = useState<WaitingParticipant[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const latestChatSequence = useRef<string | null>(null);
  const [chatDraft, setChatDraft] = useState('');
  const [chatSendState, setChatSendState] = useState<'idle' | 'sending' | 'failed'>('idle');
  const pendingChatRequest = useRef<{ body: string; id: string } | null>(null);
  const [olderAvailable, setOlderAvailable] = useState(true);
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
    setMedia({});
    setMicrophone(false);
    setCamera(false);
    setSharing(false);
    setOperation('');
    setView(initialRoomState(meetingId));
    setHands([]);
    setAdmittedParticipants([]);
    setRemovalRetries([]);
    setWaiting([]);
    setMessages([]);
    setUnreadChat(0);
    setChatSendState('idle');
    setChatDraft('');
    pendingChatRequest.current = null;
    latestChatSequence.current = null;
  }, [meetingId, credentialPath]);
  useEffect(() => () => release(), [release]);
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
    const refresh = async () => {
      if (working) return;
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
        if (role === 'HOST' || role === 'CO_HOST') {
          const [registered, guests] = await Promise.all([
            fetch(`${engagementPath}/admissions`, {
              credentials: 'same-origin',
              cache: 'no-store',
              signal: controller.signal,
            }),
            fetch(`${engagementPath}/guests?limit=100`, {
              credentials: 'same-origin',
              cache: 'no-store',
              signal: controller.signal,
            }),
          ]);
          if (registered.ok && guests.ok) {
            const registeredData = (await registered.json()) as {
              admissions: { id: string; displayName: string }[];
            };
            const guestData = (await guests.json()) as {
              guests: { id: string; displayName: string; status: string }[];
            };
            if (live)
              setWaiting((old) => {
                const next = [
                  ...registeredData.admissions.map((item) => ({
                    id: item.id,
                    name: item.displayName,
                    kind: 'registered' as const,
                  })),
                  ...guestData.guests
                    .filter((item) => item.status === 'PENDING')
                    .map((item) => ({
                      id: item.id,
                      name: item.displayName,
                      kind: 'guest' as const,
                    })),
                ];
                return JSON.stringify(old) === JSON.stringify(next) ? old : next;
              });
          }
        }
        let cursor = latestChatSequence.current;
        const hadCursor = !!cursor;
        const updates: ChatMessage[] = [];
        for (let page = 0; page < 20; page++) {
          const response = await fetch(
            `${engagementPath}/chat${cursor ? `?after=${encodeURIComponent(cursor)}` : ''}`,
            {
              credentials: 'same-origin',
              cache: 'no-store',
              signal: controller.signal,
            },
          );
          if (!response.ok) throw new Error('Meeting chat unavailable.');
          const batch = ((await response.json()) as { messages: ChatMessage[] }).messages;
          updates.push(...batch);
          if (!batch.length || batch.length < 50 || !cursor) break;
          cursor = batch[batch.length - 1].sequence;
        }
        if (live) {
          setHands((old) =>
            JSON.stringify(old) === JSON.stringify(handData.hands) ? old : handData.hands,
          );
          setAdmittedParticipants((old) =>
            JSON.stringify(old) === JSON.stringify(participantData.participants)
              ? old
              : participantData.participants,
          );
          if (updates.length)
            setMessages((old) => {
              const merged = new Map(old.map((item) => [item.id, item]));
              for (const item of updates) merged.set(item.id, item);
              return [...merged.values()].sort((a, b) =>
                BigInt(a.sequence) < BigInt(b.sequence)
                  ? -1
                  : BigInt(a.sequence) > BigInt(b.sequence)
                    ? 1
                    : 0,
              );
            });
          if (hadCursor && panelTab !== 'chat' && window.matchMedia('(max-width: 640px)').matches)
            setUnreadChat(
              (old) =>
                old +
                updates.filter(
                  (item) => item.authorIdentity !== currentRoom.localParticipant.identity,
                ).length,
            );
          if (updates.length)
            latestChatSequence.current = updates.reduce(
              (maximum, item) =>
                BigInt(item.sequence) > BigInt(maximum) ? item.sequence : maximum,
              latestChatSequence.current ?? '0',
            );
          setEngagementError('');
        }
      } catch {
        if (live) setEngagementError('Chat and raised hands could not refresh. Retrying…');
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
  }, [currentRoom, view.connection, engagementPath, role, panelTab]);
  useEffect(() => {
    if (!currentRoom) return;
    const controller = new AbortController();
    let working = false;
    let exhausted = false;
    const heartbeat = async () => {
      if (working || exhausted || !connectionId.current) return;
      working = true;
      const result = await recoverMeetingAccess(async () => {
        const response = await fetch(`${engagementPath}/media-connection/heartbeat`, {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            'X-Meeting-Connection': connectionId.current ?? '',
          },
          body: '{}',
          signal: controller.signal,
        });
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
    if (engagementBusy) return;
    setEngagementBusy(true);
    try {
      await engagementPost('hands', { raised, ...(another ? { target: identity } : {}) });
      const response = await fetch(`${engagementPath}/hands`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!response.ok) throw new Error();
      setHands(((await response.json()) as { hands: Hand[] }).hands);
      setEngagementError('');
    } catch {
      setEngagementError('Could not update raised hand.');
    } finally {
      setEngagementBusy(false);
    }
  }
  async function decideWaiting(item: WaitingParticipant, action: 'admit' | 'deny') {
    if (engagementBusy) return;
    setEngagementBusy(true);
    try {
      await engagementPost(
        item.kind === 'guest'
          ? `guests/${encodeURIComponent(item.id)}/${action}`
          : `admissions/${encodeURIComponent(item.id)}/${action}`,
        {},
      );
      setWaiting((old) => old.filter((row) => row.id !== item.id));
      setEngagementError('');
    } catch {
      setEngagementError('Could not update the waiting-room request.');
    } finally {
      setEngagementBusy(false);
    }
  }
  async function removeParticipant(item: AdmittedParticipant, retry = false) {
    if (engagementBusy || (!retry && !window.confirm(`Remove ${item.name} from this meeting?`)))
      return;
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
      setEngagementBusy(false);
    }
  }
  async function sendMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (engagementBusy || !chatDraft.trim()) return;
    setEngagementBusy(true);
    const body = chatDraft;
    const requestId =
      pendingChatRequest.current?.body === body
        ? pendingChatRequest.current.id
        : crypto.randomUUID();
    pendingChatRequest.current = { body, id: requestId };
    setChatSendState('sending');
    try {
      const response = await engagementPost('chat', { requestId, body });
      const item = (await response.json()) as ChatMessage;
      setMessages((old) =>
        [...old.filter((row) => row.id !== item.id), item].sort((a, b) =>
          BigInt(a.sequence) < BigInt(b.sequence) ? -1 : 1,
        ),
      );
      setChatDraft('');
      pendingChatRequest.current = null;
      setChatSendState('idle');
      setEngagementError('');
    } catch {
      setChatSendState('failed');
      setEngagementError('Message could not be sent. Your draft is still here.');
    } finally {
      setEngagementBusy(false);
    }
  }
  async function loadOlderMessages() {
    if (engagementBusy || !messages.length) return;
    setEngagementBusy(true);
    try {
      const response = await fetch(
        `${engagementPath}/chat?before=${encodeURIComponent(messages[0].sequence)}`,
        { credentials: 'same-origin', cache: 'no-store' },
      );
      if (!response.ok) throw new Error();
      const page = (await response.json()) as { messages: ChatMessage[] };
      setOlderAvailable(page.messages.length === 50);
      setMessages((old) => {
        const merged = new Map([...page.messages, ...old].map((item) => [item.id, item]));
        return [...merged.values()].sort((a, b) =>
          BigInt(a.sequence) < BigInt(b.sequence)
            ? -1
            : BigInt(a.sequence) > BigInt(b.sequence)
              ? 1
              : 0,
        );
      });
    } catch {
      setEngagementError('Could not load older messages.');
    } finally {
      setEngagementBusy(false);
    }
  }

  async function connect() {
    if (!active || view.terminal || view.ended || owner.current || pending.current) return;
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
        signal: controller.signal,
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
      if ([401, 403, 404, 410].includes(response.status)) {
        dispatch({ type: 'access.revoked', reason: 'access' });
        setError('Meeting access is unavailable or the meeting has ended.');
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
      room = new Room({ adaptiveStream: true, dynacast: true });
      const next = room;
      owner.current = next;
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
      next.on(RoomEvent.ParticipantConnected, update);
      next.on(RoomEvent.ParticipantDisconnected, update);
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
        if (valid()) dispatch({ type: 'connection', state: 'reconnecting' });
      });
      next.on(RoomEvent.Reconnected, () => {
        if (valid()) {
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
          if (reason === DisconnectReason.ROOM_DELETED) dispatch({ type: 'meeting.ended' });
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
                  ? 'Your access to this meeting has changed.'
                  : 'Meeting media disconnected. Connect again to retry.',
          );
          if (connectionId.current) {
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
      setCurrentRoom(next);
      sync();
      void refreshDevices();
      dispatch({ type: 'connection', state: 'connected' });
      const firstJoin = !joinedBefore.current;
      joinedBefore.current = true;
      if (
        firstJoin &&
        initialMedia.microphone &&
        credential.participant.permissions.canPublishMicrophone
      ) {
        try {
          await next.localParticipant.setMicrophoneEnabled(
            true,
            initialMedia.microphoneId ? { deviceId: initialMedia.microphoneId } : undefined,
          );
          if (valid()) setMicrophone(next.localParticipant.isMicrophoneEnabled);
        } catch {
          if (valid())
            setError('Could not enable microphone. Check device permission and availability.');
        }
      }
      if (
        firstJoin &&
        initialMedia.camera &&
        credential.participant.permissions.canPublishCamera &&
        valid()
      ) {
        try {
          await next.localParticipant.setCameraEnabled(
            true,
            initialMedia.cameraId ? { deviceId: initialMedia.cameraId } : undefined,
          );
          if (valid()) setCamera(next.localParticipant.isCameraEnabled);
        } catch {
          if (valid())
            setError('Could not enable camera. Check device permission and availability.');
        }
      }
    } catch {
      if (valid()) {
        dispatch({ type: 'connection', state: 'failed' });
        setError('Could not connect to meeting media. Check access and network, then retry.');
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
  const participants = orderedParticipants(Object.values(view.participants));
  const raised = new Set(hands.map((item) => item.identity));
  const admitted = engagementParticipantRows(
    admittedParticipants,
    view.participants,
    raised,
    currentRoom?.localParticipant.identity ?? null,
    participantSearch,
  );
  const pageCount = Math.max(1, Math.ceil(participants.length / 16));
  const currentPage = Math.min(page, pageCount - 1);
  const visibleParticipants = participants.slice(currentPage * 16, currentPage * 16 + 16);
  const tracks = Object.values(view.tracks);
  const presentations = availablePresentations(tracks).filter(
    (track) =>
      media[track.sid] ||
      currentRoom?.localParticipant.getTrackPublication(Track.Source.ScreenShare)?.trackSid ===
        track.sid,
  );
  const chosen = selectedPresentation(presentations, selectedScreen);
  return (
    <section
      className={`room-shell mt-6${view.connection === 'connected' || view.connection === 'reconnecting' || view.connection === 'recovering' ? ' room-shell-connected' : ''}`}
      aria-label="Meeting room"
    >
      <header className="room-header">
        <h2 className="text-lg font-semibold truncate" title={title}>
          {title}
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
      </header>
      {active && !view.terminal && !view.ended && (
        <TranscriptionConsent
          meetingId={meetingId}
          guest={credentialPath.includes('/guest/')}
          synchronizationKey={view.connection}
        />
      )}
      {active && !view.terminal && !view.ended && (
        <AssistantSpeechConsent meetingId={meetingId} guest={credentialPath.includes('/guest/')} />
      )}
      {active && !view.terminal && !credentialPath.includes('/guest/') && (
        <MeetingAssistant meetingId={meetingId} names={speakerNames} onIdentity={setAiIdentity} />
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
      {view.connection !== 'connected' && !handoffRevision && (
        <button
          className="primary-button mt-4"
          disabled={
            !active ||
            !!view.terminal ||
            view.ended ||
            !!currentRoom ||
            view.connection === 'preparing' ||
            view.connection === 'connecting' ||
            view.connection === 'reconnecting'
          }
          onClick={() => void connect()}
        >
          Connect to meeting
        </button>
      )}
      {(view.connection === 'connected' ||
        view.connection === 'reconnecting' ||
        view.connection === 'recovering') && (
        <>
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
              style={
                !chosen
                  ? {
                      gridTemplateColumns: `repeat(${gridColumns(visibleParticipants.length, size.width, size.height)}, minmax(0, 1fr))`,
                    }
                  : undefined
              }
              aria-label="Participants"
            >
              {visibleParticipants.map((p) => (
                <article
                  key={p.identity}
                  className={p.speaking ? 'room-tile room-tile-speaking' : 'room-tile'}
                  aria-label={
                    p.local
                      ? 'Your participant tile'
                      : `${p.identity === aiIdentity ? 'Vaartiva AI · AI participant' : p.name} participant tile`
                  }
                >
                  {p.local && currentRoom ? (
                    <LocalVideo room={currentRoom} />
                  ) : (
                    (() => {
                      const cameraTrack = tracks.find(
                        (t) =>
                          t.participantIdentity === p.identity &&
                          t.source === 'camera' &&
                          t.subscribed &&
                          !t.muted &&
                          media[t.sid],
                      );
                      return cameraTrack ? (
                        <RemoteTrackView
                          key={cameraTrack.sid}
                          track={media[cameraTrack.sid].track}
                          label={`${p.identity === aiIdentity ? 'Vaartiva AI · AI participant' : p.name} camera`}
                        />
                      ) : (
                        <div className="room-camera-placeholder" aria-label="Camera off">
                          <span>{p.name.trim().slice(0, 1).toUpperCase() || '•'}</span>
                          <small>Camera off</small>
                        </div>
                      );
                    })()
                  )}
                  <div className="room-tile-caption">
                    <span
                      title={p.identity === aiIdentity ? 'Vaartiva AI · AI participant' : p.name}
                    >
                      {p.identity === aiIdentity ? 'Vaartiva AI · AI participant' : p.name}
                      {p.local ? ' (you)' : ''}
                    </span>
                    <small>
                      {p.speaking ? 'Speaking · ' : ''}
                      {raised.has(p.identity) ? 'Hand raised · ' : ''}
                      {p.local
                        ? microphone
                          ? 'Microphone on'
                          : 'Microphone off'
                        : tracks.some(
                              (t) =>
                                t.participantIdentity === p.identity &&
                                t.source === 'microphone' &&
                                !t.muted,
                            )
                          ? 'Microphone on'
                          : 'Microphone off'}
                    </small>
                  </div>
                </article>
              ))}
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
          <div className="room-controls" aria-label="Meeting controls">
            <button
              className="text-button"
              type="button"
              aria-pressed={microphone}
              disabled={
                !permissions.canPublishMicrophone ||
                !!operation ||
                (!microphone && view.connection !== 'connected')
              }
              onClick={() => void setDevice('microphone', !microphone)}
            >
              {operation === 'microphone'
                ? 'Updating microphone…'
                : microphone
                  ? 'Turn microphone off'
                  : 'Turn microphone on'}
            </button>
            <button
              className="text-button"
              type="button"
              aria-pressed={camera}
              disabled={
                !permissions.canPublishCamera ||
                !!operation ||
                (!camera && view.connection !== 'connected')
              }
              onClick={() => void setDevice('camera', !camera)}
            >
              {operation === 'camera'
                ? 'Updating camera…'
                : camera
                  ? 'Turn camera off'
                  : 'Turn camera on'}
            </button>
            <button
              className="text-button"
              type="button"
              aria-pressed={sharing}
              disabled={
                !permissions.canShareScreen || !!operation || view.connection !== 'connected'
              }
              onClick={() => void toggleShare()}
            >
              {operation === 'sharing-start'
                ? 'Starting share…'
                : operation === 'sharing-stop'
                  ? 'Stopping share…'
                  : sharing
                    ? 'Stop sharing'
                    : 'Share screen'}
            </button>
            <button className="text-button" type="button" onClick={release}>
              Leave meeting
            </button>
          </div>
          <div className="room-devices">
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
                      {item.label || `${kind === 'camera' ? 'Camera' : 'Microphone'} ${index + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <div className="room-panel-tabs" role="group" aria-label="Meeting side panel">
            <button
              type="button"
              aria-pressed={panelTab === 'participants'}
              onClick={() => setPanelTab('participants')}
            >
              Participants
            </button>
            <button
              type="button"
              aria-pressed={panelTab === 'chat'}
              onClick={() => {
                setPanelTab('chat');
                setUnreadChat(0);
              }}
            >
              Chat{unreadChat ? ` (${unreadChat} new)` : ''}
            </button>
            {!credentialPath.includes('/guest/') && (
              <button
                type="button"
                aria-pressed={panelTab === 'suggestions'}
                onClick={() => setPanelTab('suggestions')}
              >
                Reminders
              </button>
            )}
          </div>
          <div className={`room-engagement room-engagement-${panelTab}`}>
            <section className="room-participant-panel" aria-label="Participants and raised hands">
              <h3>
                Participants ({admittedParticipants.length} admitted, {participants.length}{' '}
                connected)
              </h3>
              {!credentialPath.includes('/guest/') && (
                <MeetingAgentRosterPanel
                  key={`${meetingId}:${occurrenceId ?? 'meeting'}`}
                  meetingId={meetingId}
                  occurrenceId={occurrenceId}
                />
              )}
              <label>
                Search participants
                <input
                  type="search"
                  value={participantSearch}
                  onChange={(event) => setParticipantSearch(event.target.value)}
                />
              </label>
              <button
                type="button"
                className="text-button"
                disabled={engagementBusy || view.connection !== 'connected'}
                aria-pressed={hands.some(
                  (item) => item.identity === currentRoom?.localParticipant.identity,
                )}
                onClick={() =>
                  currentRoom &&
                  void toggleHand(
                    currentRoom.localParticipant.identity,
                    !hands.some((item) => item.identity === currentRoom.localParticipant.identity),
                  )
                }
              >
                {hands.some((item) => item.identity === currentRoom?.localParticipant.identity)
                  ? 'Lower hand'
                  : 'Raise hand'}
              </button>
              {(role === 'HOST' || role === 'CO_HOST') && waiting.length > 0 && (
                <div aria-label="Waiting room">
                  <h4>Waiting room ({waiting.length})</h4>
                  <ul>
                    {waiting.map((item) => (
                      <li key={`${item.kind}:${item.id}`}>
                        {item.name} · {item.kind === 'guest' ? 'Guest' : 'Registered'}
                        <button
                          type="button"
                          className="text-button"
                          disabled={engagementBusy}
                          onClick={() => void decideWaiting(item, 'admit')}
                        >
                          Admit
                        </button>
                        <button
                          type="button"
                          className="text-button"
                          disabled={engagementBusy}
                          onClick={() => void decideWaiting(item, 'deny')}
                        >
                          Deny
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <h4>Raised hands ({hands.length})</h4>
              <ol>
                {hands.map((item) => (
                  <li key={item.identity}>
                    {admittedParticipants.find(
                      (participant) => participant.identity === item.identity,
                    )?.name ?? 'Participant'}{' '}
                    · Hand raised
                    {(role === 'HOST' || role === 'CO_HOST') &&
                      item.identity !== currentRoom?.localParticipant.identity && (
                        <button
                          type="button"
                          className="text-button"
                          disabled={engagementBusy}
                          onClick={() => void toggleHand(item.identity, false, true)}
                        >
                          Lower hand
                        </button>
                      )}
                  </li>
                ))}
              </ol>
              <ul>
                {aiIdentity && view.participants[aiIdentity] && (
                  <li>Vaartiva AI · Verified AI participant · Connected · Listening off</li>
                )}
                {admitted.map((item) => (
                  <li key={item.identity}>
                    {item.name}
                    {item.local ? ' (you)' : ''}
                    {` · ${item.role === 'HOST' ? 'Host' : item.role === 'CO_HOST' ? 'Co-host' : item.role === 'GUEST' ? 'Guest' : 'Participant'}`}
                    {item.connected ? ' · Connected' : ' · Not connected'}
                    {item.speaking ? ' · Speaking' : ''}
                    {item.hand ? ' · Hand raised' : ''}
                    {(role === 'HOST' || role === 'CO_HOST') &&
                      !item.local &&
                      (item.identity.startsWith('a_') || item.identity.startsWith('g_')) && (
                        <button
                          type="button"
                          className="text-button"
                          disabled={engagementBusy}
                          onClick={() => void removeParticipant(item)}
                        >
                          Remove
                        </button>
                      )}
                  </li>
                ))}
              </ul>
              {(role === 'HOST' || role === 'CO_HOST') && removalRetries.length > 0 && (
                <div role="status">
                  <h4>Media removal pending</h4>
                  <ul>
                    {removalRetries.map((item) => (
                      <li key={item.identity}>
                        {item.name} · Access revoked
                        <button
                          type="button"
                          className="text-button"
                          disabled={engagementBusy}
                          onClick={() => void removeParticipant(item, true)}
                        >
                          Retry media removal
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {admitted.length === 0 && <p>No matching participants.</p>}
            </section>
            <section className="room-chat-panel" aria-label="Meeting chat">
              <h3>Meeting chat</h3>
              {olderAvailable && messages.length > 0 && (
                <button
                  type="button"
                  className="text-button"
                  disabled={engagementBusy}
                  onClick={() => void loadOlderMessages()}
                >
                  Load older
                </button>
              )}
              <ol className="room-chat-history">
                {messages.map((item) => (
                  <li key={item.id}>
                    <strong>
                      {admittedParticipants.find(
                        (participant) => participant.identity === item.authorIdentity,
                      )?.name ??
                        view.participants[item.authorIdentity]?.name ??
                        'Participant'}
                    </strong>{' '}
                    <time dateTime={item.createdAt}>
                      {new Date(item.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                    <p>{item.body}</p>
                  </li>
                ))}
              </ol>
              <form onSubmit={(event) => void sendMessage(event)}>
                <label htmlFor="meeting-chat-draft">Message</label>
                <textarea
                  id="meeting-chat-draft"
                  maxLength={2000}
                  value={chatDraft}
                  onChange={(event) => {
                    setChatDraft(event.target.value);
                    if (chatSendState === 'failed') setChatSendState('idle');
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing)
                      return;
                    event.preventDefault();
                    if (!engagementBusy && chatDraft.trim())
                      event.currentTarget.form?.requestSubmit();
                  }}
                />
                <p className="text-sm" role="status">
                  {chatSendState === 'sending'
                    ? 'Sending message…'
                    : chatSendState === 'failed'
                      ? 'Send failed. Retry will use the same request.'
                      : `${chatDraft.length}/2000 characters`}
                </p>
                <button
                  type="submit"
                  className="text-button"
                  disabled={engagementBusy || !chatDraft.trim() || view.connection !== 'connected'}
                >
                  {chatSendState === 'failed' ? 'Retry send' : 'Send'}
                </button>
              </form>
            </section>
          </div>
          {!credentialPath.includes('/guest/') && (
            <div className={`room-reminders room-reminders-${panelTab}`}>
              <MeetingSuggestions
                key={`${meetingId}:${occurrenceId ?? 'meeting'}`}
                meetingId={meetingId}
                occurrenceId={occurrenceId}
              />
            </div>
          )}
          {engagementError && (
            <p role="alert" className="form-error">
              {engagementError}
            </p>
          )}
          {sharing && (
            <p className="room-sharing-status" role="status">
              You are sharing your screen with meeting participants.
            </p>
          )}
          {!permissions.canShareScreen && (
            <p className="text-sm" role="status">
              Screen sharing is restricted for this participant.
            </p>
          )}
        </>
      )}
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
    </section>
  );
}
