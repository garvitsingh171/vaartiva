'use client';

import {
  Room,
  RoomEvent,
  Track,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
} from 'livekit-client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

type Credential = {
  media: { serverUrl: string; token: string };
  participant: { permissions: { canPublishMicrophone: boolean; canPublishCamera: boolean } };
};
type RemoteMedia = { key: string; participant: string; track: RemoteTrack };

function RemoteMediaElement({ media }: { media: RemoteMedia }) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = media.track.attach();
    element.autoplay = true;
    if (element instanceof HTMLVideoElement) element.playsInline = true;
    container.current?.appendChild(element);
    return () => {
      media.track.detach(element);
      element.remove();
    };
  }, [media.track]);
  return (
    <div className="overflow-hidden rounded-lg bg-black p-2 text-white">
      <p className="mb-2 text-sm">
        {media.participant} · {media.track.kind === Track.Kind.Audio ? 'Audio' : 'Video'}
      </p>
      <div ref={container} />
    </div>
  );
}

export default function MeetingMediaConnection({
  credentialPath,
  active,
}: {
  credentialPath: string;
  active: boolean;
}) {
  const room = useRef<Room | null>(null);
  const mounted = useRef(false);
  const activeRef = useRef(active);
  const attempt = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const [remoteMedia, setRemoteMedia] = useState<RemoteMedia[]>([]);
  const [state, setState] = useState<
    'idle' | 'requesting' | 'connecting' | 'connected' | 'disconnected'
  >('idle');
  const [error, setError] = useState('');
  const [microphone, setMicrophone] = useState(false);
  const [camera, setCamera] = useState(false);
  const [permissions, setPermissions] = useState({
    canPublishMicrophone: false,
    canPublishCamera: false,
  });
  useEffect(() => {
    const attemptRef = attempt;
    mounted.current = true;
    return () => {
      mounted.current = false;
      attemptRef.current++;
      pending.current?.abort();
      pending.current = null;
      const current = room.current;
      room.current = null;
      if (current) void current.disconnect();
    };
  }, []);
  useLayoutEffect(() => {
    activeRef.current = active;
    if (!active) {
      attempt.current++;
      pending.current?.abort();
      pending.current = null;
      const current = room.current;
      room.current = null;
      if (current) void current.disconnect();
      queueMicrotask(() => {
        if (mounted.current && !activeRef.current) {
          setRemoteMedia([]);
          setState('disconnected');
        }
      });
    }
  }, [active]);
  useLayoutEffect(() => {
    const attemptRef = attempt;
    return () => {
      attemptRef.current++;
      pending.current?.abort();
      pending.current = null;
      const current = room.current;
      room.current = null;
      if (current) void current.disconnect();
    };
  }, [credentialPath]);
  async function connect() {
    if (!activeRef.current || room.current || pending.current) return;
    const generation = ++attempt.current;
    const controller = new AbortController();
    pending.current = controller;
    const isCurrent = () =>
      mounted.current &&
      activeRef.current &&
      attempt.current === generation &&
      !controller.signal.aborted;
    setError('');
    setState('requesting');
    try {
      const response = await fetch(credentialPath, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: controller.signal,
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!isCurrent()) return;
      if (!response.ok)
        throw new Error(
          response.status === 404
            ? 'Meeting media access is no longer available.'
            : 'Could not get meeting media access.',
        );
      const credential = payload as Credential;
      const next = new Room();
      room.current = next;
      const addRemote = (
        track: RemoteTrack,
        publication: RemoteTrackPublication,
        participant: RemoteParticipant,
      ) => {
        if (!isCurrent()) return;
        const key = `${participant.identity}:${publication.trackSid}`;
        setRemoteMedia((items) => [
          ...items.filter((item) => item.key !== key),
          { key, participant: participant.name || participant.identity, track },
        ]);
      };
      const removeRemote = (
        _track: RemoteTrack,
        publication: RemoteTrackPublication,
        participant: RemoteParticipant,
      ) => {
        const key = `${participant.identity}:${publication.trackSid}`;
        setRemoteMedia((items) => items.filter((item) => item.key !== key));
      };
      next.on(RoomEvent.TrackSubscribed, addRemote);
      next.on(RoomEvent.TrackUnsubscribed, removeRemote);
      next.on(RoomEvent.ParticipantDisconnected, (participant) =>
        setRemoteMedia((items) =>
          items.filter((item) => !item.key.startsWith(`${participant.identity}:`)),
        ),
      );
      setPermissions(credential.participant.permissions);
      setState('connecting');
      next.on(RoomEvent.Disconnected, () => {
        if (room.current === next) {
          room.current = null;
          setState('disconnected');
          setMicrophone(false);
          setCamera(false);
          setRemoteMedia([]);
        }
      });
      await next.connect(credential.media.serverUrl, credential.media.token);
      if (!isCurrent() || room.current !== next) {
        await next.disconnect();
        return;
      }
      for (const participant of next.remoteParticipants.values()) {
        for (const publication of participant.trackPublications.values()) {
          if (publication.track)
            addRemote(
              publication.track as RemoteTrack,
              publication as RemoteTrackPublication,
              participant,
            );
        }
      }
      setState('connected');
    } catch (cause) {
      if (!isCurrent()) return;
      if (room.current) {
        void room.current.disconnect();
        room.current = null;
      }
      setState('disconnected');
      setRemoteMedia([]);
      setError(cause instanceof Error ? cause.message : 'Could not connect.');
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }
  async function setDevice(kind: 'microphone' | 'camera', value: boolean) {
    const current = room.current;
    if (
      !current ||
      (kind === 'microphone' && !permissions.canPublishMicrophone) ||
      (kind === 'camera' && !permissions.canPublishCamera)
    )
      return;
    try {
      if (kind === 'microphone') {
        await current.localParticipant.setMicrophoneEnabled(value);
        setMicrophone(value);
      } else {
        await current.localParticipant.setCameraEnabled(value);
        setCamera(value);
      }
    } catch {
      setError(`Could not ${value ? 'enable' : 'disable'} ${kind}.`);
    }
  }
  return (
    <section className="settings-card mt-6" aria-label="Meeting media">
      <h2 className="text-lg font-semibold">Meeting media</h2>
      <p className="mt-2" role="status">
        {state === 'idle'
          ? 'Ready to connect'
          : state === 'requesting'
            ? 'Requesting access…'
            : state === 'connecting'
              ? 'Connecting…'
              : state === 'connected'
                ? 'Connected'
                : 'Disconnected'}
      </p>
      {state !== 'connected' && (
        <button
          className="primary-button mt-4"
          disabled={!active || state === 'requesting' || state === 'connecting'}
          onClick={() => void connect()}
        >
          Connect to meeting
        </button>
      )}
      {state === 'connected' && (
        <div className="mt-4 flex flex-wrap gap-3">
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
          <button
            className="text-button"
            onClick={() => {
              const current = room.current;
              room.current = null;
              if (current) void current.disconnect();
              setState('disconnected');
              setRemoteMedia([]);
            }}
          >
            Leave media
          </button>
        </div>
      )}
      {remoteMedia.length > 0 && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2" aria-label="Remote participant media">
          {remoteMedia.map((media) => (
            <RemoteMediaElement key={media.key} media={media} />
          ))}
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
