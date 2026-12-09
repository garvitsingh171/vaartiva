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
  type Participant,
  type RemoteTrack,
  type RemoteTrackPublication,
} from 'livekit-client';
import { useCallback, useEffect, useRef, useState } from 'react';

type Credential = {
  media: { serverUrl: string; token: string };
  participant: {
    identity: string;
    role: 'HOST' | 'CO_HOST' | 'PARTICIPANT' | 'GUEST';
    permissions: { canPublishMicrophone: boolean; canPublishCamera: boolean };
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

function RemoteTrackView({ track, label }: { track: RemoteTrack; label: string }) {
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
    <div className="overflow-hidden rounded-lg bg-black p-2 text-white">
      <p className="mb-2 text-sm">{label}</p>
      <div ref={container} />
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
  const track = publication?.videoTrack;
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
    <div
      ref={container}
      className="aspect-video overflow-hidden rounded-lg bg-black [&_video]:h-full [&_video]:w-full [&_video]:object-cover"
      aria-label="Your camera preview"
    >
      {!track && (
        <span className="flex h-full items-center justify-center text-white">Camera off</span>
      )}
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
  const [view, setView] = useState(() => initialRoomState(meetingId));
  const [media, setMedia] = useState<Record<string, Media>>({});
  const [error, setError] = useState('');
  const [microphone, setMicrophone] = useState(false);
  const [camera, setCamera] = useState(false);
  const [permissions, setPermissions] = useState({
    canPublishMicrophone: false,
    canPublishCamera: false,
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
    setView(initialRoomState(meetingId));
  }, [meetingId]);
  useEffect(() => () => release(), [release]);
  useEffect(() => {
    if (!active) queueMicrotask(release);
  }, [active, release]);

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
      next.on(RoomEvent.ActiveSpeakersChanged, update);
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
          dispatch({ type: 'connection', state: 'disconnected' });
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
    if (!room || view.connection !== 'connected') return;
    try {
      if (kind === 'microphone') {
        await room.localParticipant.setMicrophoneEnabled(enabled);
        setMicrophone(room.localParticipant.isMicrophoneEnabled);
      } else {
        await room.localParticipant.setCameraEnabled(enabled);
        setCamera(room.localParticipant.isCameraEnabled);
      }
      if (
        enabled &&
        !(kind === 'microphone'
          ? room.localParticipant.isMicrophoneEnabled
          : room.localParticipant.isCameraEnabled)
      )
        throw new Error('Media unavailable');
      setError('');
    } catch {
      setError(
        `Could not ${enabled ? 'enable' : 'disable'} ${kind}. Check device permission and availability.`,
      );
    }
  }
  const participants = Object.values(view.participants);
  return (
    <section className="settings-card mt-6" aria-label="Meeting room">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mt-2" role="status">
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
      {view.connection === 'connected' && (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2" aria-label="Participants">
            {participants.map((p) => (
              <article
                key={p.identity}
                className="rounded-lg border border-border p-3"
                aria-label={p.local ? 'Your participant tile' : `${p.name} participant tile`}
              >
                <p className="mb-2 font-semibold">
                  {p.name}
                  {p.local ? ' (you)' : ''}
                  {p.role ? ` · ${p.role.toLowerCase()}` : ''}
                  {p.speaking ? ' · Speaking' : ''}
                </p>
                {p.local && currentRoom ? (
                  <LocalVideo room={currentRoom} />
                ) : (
                  Object.values(view.tracks)
                    .filter(
                      (t) =>
                        t.participantIdentity === p.identity &&
                        t.kind === 'video' &&
                        t.subscribed &&
                        !t.muted &&
                        media[t.sid],
                    )
                    .map((t) => (
                      <RemoteTrackView
                        key={t.sid}
                        track={media[t.sid].track}
                        label={
                          t.source === 'screen_share' ? `${p.name} screen` : `${p.name} camera`
                        }
                      />
                    ))
                )}
                {!p.local &&
                  !Object.values(view.tracks).some(
                    (t) =>
                      t.participantIdentity === p.identity &&
                      t.kind === 'video' &&
                      t.subscribed &&
                      !t.muted,
                  ) && (
                    <div className="flex aspect-video items-center justify-center rounded-lg bg-black text-white">
                      Camera off
                    </div>
                  )}
                <p className="mt-2 text-sm">
                  {(
                    p.local
                      ? microphone
                      : Object.values(view.tracks).some(
                          (t) =>
                            t.participantIdentity === p.identity &&
                            t.source === 'microphone' &&
                            !t.muted,
                        )
                  )
                    ? 'Microphone on'
                    : 'Microphone off'}
                </p>
                {Object.values(view.tracks)
                  .filter(
                    (t) =>
                      t.participantIdentity === p.identity &&
                      t.kind === 'audio' &&
                      t.subscribed &&
                      media[t.sid],
                  )
                  .map((t) => (
                    <RemoteTrackView
                      key={t.sid}
                      track={media[t.sid].track}
                      label={`${p.name} audio`}
                    />
                  ))}
              </article>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-3" aria-label="Meeting controls">
            <button
              className="text-button"
              disabled={!permissions.canPublishMicrophone}
              onClick={() => void setDevice('microphone', !microphone)}
            >
              {microphone ? 'Turn microphone off' : 'Turn microphone on'}
            </button>
            <button
              className="text-button"
              disabled={!permissions.canPublishCamera}
              onClick={() => void setDevice('camera', !camera)}
            >
              {camera ? 'Turn camera off' : 'Turn camera on'}
            </button>
            <button className="text-button" onClick={release}>
              Leave meeting
            </button>
          </div>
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
