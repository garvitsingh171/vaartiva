'use client';

import {
  initialRoomState,
  reduceRoom,
  type RoomParticipant,
  type RoomTrack,
} from '@vaartiva/contracts';
import {
  Room,
  RoomEvent,
  Track,
  type LocalTrack,
  type Participant,
  type RemoteTrack,
  type RemoteTrackPublication,
} from 'livekit-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  availablePresentations,
  gridColumns,
  orderedParticipants,
  selectedPresentation,
} from './meeting-layout';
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
  meetingId = credentialPath,
  title = 'Meeting',
  initialMedia = disabledMedia,
}: {
  credentialPath: string;
  active: boolean;
  meetingId?: string;
  title?: string;
  initialMedia?: InitialMedia;
}) {
  const owner = useRef<Room | null>(null);
  const generation = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const mediaBusy = useRef(false);
  const shareBusy = useRef(false);
  const stage = useRef<HTMLDivElement>(null);
  const [view, setView] = useState(() => initialRoomState(meetingId));
  const [media, setMedia] = useState<Record<string, Media>>({});
  const [error, setError] = useState('');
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
  const dispatch = useCallback(
    (event: Parameters<typeof reduceRoom>[1]) => setView((old) => reduceRoom(old, event)),
    [],
  );
  const release = useCallback(() => {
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
  }, [meetingId]);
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

  async function connect() {
    if (!active || owner.current || pending.current) return;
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
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: controller.signal,
      });
      if (!valid()) return;
      if (!response.ok)
        throw new Error(
          response.status === 404 || response.status === 403
            ? 'Meeting access is unavailable.'
            : 'Could not get meeting media access.',
        );
      const credential = (await response.json()) as Credential;
      if (!valid()) return;
      if (!credential.media?.serverUrl || !credential.media?.token)
        throw new Error('Invalid credential response');
      room = new Room({ adaptiveStream: true, dynacast: true });
      const next = room;
      owner.current = next;
      setPermissions(credential.participant.permissions);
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
          dispatch({ type: 'connection', state: 'connected' });
        }
      });
      next.on(RoomEvent.Disconnected, () => {
        if (valid()) {
          owner.current = null;
          next.removeAllListeners();
          setCurrentRoom(null);
          setMedia({});
          setMicrophone(false);
          setCamera(false);
          setSharing(false);
          dispatch({ type: 'connection', state: 'disconnected' });
          setError('Meeting media disconnected. Connect again to retry.');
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
      if (initialMedia.microphone && credential.participant.permissions.canPublishMicrophone) {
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
      if (initialMedia.camera && credential.participant.permissions.canPublishCamera && valid()) {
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

  async function setDevice(kind: 'microphone' | 'camera', enabled: boolean) {
    const room = owner.current;
    if (!room || view.connection !== 'connected' || mediaBusy.current) return;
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
    <section className="room-shell mt-6" aria-label="Meeting room">
      <header className="room-header">
        <h2 className="text-lg font-semibold truncate" title={title}>
          {title}
        </h2>
        <p role="status" aria-live="polite">
          {view.connection === 'preparing'
            ? 'Requesting access…'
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
      {view.connection !== 'connected' && (
        <button
          className="primary-button mt-4"
          disabled={
            !active ||
            view.connection === 'preparing' ||
            view.connection === 'connecting' ||
            view.connection === 'reconnecting'
          }
          onClick={() => void connect()}
        >
          Connect to meeting
        </button>
      )}
      {(view.connection === 'connected' || view.connection === 'reconnecting') && (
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
                  aria-label={p.local ? 'Your participant tile' : `${p.name} participant tile`}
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
                          label={`${p.name} camera`}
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
                    <span title={p.name}>
                      {p.name}
                      {p.local ? ' (you)' : ''}
                    </span>
                    <small>
                      {p.speaking ? 'Speaking · ' : ''}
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
                !permissions.canPublishMicrophone || !!operation || view.connection !== 'connected'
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
                !permissions.canPublishCamera || !!operation || view.connection !== 'connected'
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
      {error && (
        <p className="form-error mt-3" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
