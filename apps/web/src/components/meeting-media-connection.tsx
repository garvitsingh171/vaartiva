'use client';

import { Room, RoomEvent } from 'livekit-client';
import { useEffect, useRef, useState } from 'react';

type Credential = {
  media: { serverUrl: string; token: string };
  participant: { permissions: { canPublishMicrophone: boolean; canPublishCamera: boolean } };
};

export default function MeetingMediaConnection({
  credentialPath,
  active,
}: {
  credentialPath: string;
  active: boolean;
}) {
  const room = useRef<Room | null>(null);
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
    return () => {
      const current = room.current;
      room.current = null;
      if (current) void current.disconnect();
    };
  }, []);
  useEffect(() => {
    if (!active && room.current) {
      void room.current.disconnect();
      room.current = null;
      setState('disconnected');
    }
  }, [active]);
  async function connect() {
    if (!active || room.current || state === 'requesting' || state === 'connecting') return;
    setError('');
    setState('requesting');
    try {
      const response = await fetch(credentialPath, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(
          response.status === 404
            ? 'Meeting media access is no longer available.'
            : 'Could not get meeting media access.',
        );
      const credential = payload as Credential;
      const next = new Room();
      room.current = next;
      setPermissions(credential.participant.permissions);
      setState('connecting');
      next.on(RoomEvent.Disconnected, () => {
        if (room.current === next) {
          room.current = null;
          setState('disconnected');
          setMicrophone(false);
          setCamera(false);
        }
      });
      await next.connect(credential.media.serverUrl, credential.media.token);
      if (room.current !== next) {
        await next.disconnect();
        return;
      }
      setState('connected');
    } catch (cause) {
      if (room.current) {
        void room.current.disconnect();
        room.current = null;
      }
      setState('disconnected');
      setError(cause instanceof Error ? cause.message : 'Could not connect.');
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
            }}
          >
            Leave media
          </button>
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
