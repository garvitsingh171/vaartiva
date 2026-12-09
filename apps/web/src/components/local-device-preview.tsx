'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type Kind = 'camera' | 'microphone';
type Device = { deviceId: string; label: string };

export function stopLocalStream(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}

function mediaMessage(error: unknown, kind: Kind) {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return `${kind === 'camera' ? 'Camera' : 'Microphone'} access was denied. Check browser permissions, then retry.`;
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return `No usable ${kind} was found. Check its connection or select another device.`;
  if (name === 'NotReadableError' || name === 'AbortError')
    return `The ${kind} could not start. Close other apps using it, then retry.`;
  return `Could not start the ${kind}. Check browser device settings, then retry.`;
}

export default function LocalDevicePreview({
  active = true,
  onPreferenceChange,
}: {
  active?: boolean;
  onPreferenceChange?: (kind: Kind, enabled: boolean, deviceId: string) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const streams = useRef<{ camera: MediaStream | null; microphone: MediaStream | null }>({
    camera: null,
    microphone: null,
  });
  const requests = useRef({ camera: 0, microphone: 0 });
  const mounted = useRef(false);
  const audio = useRef<{ context: AudioContext; frame: number } | null>(null);
  const [devices, setDevices] = useState<{ camera: Device[]; microphone: Device[] }>({
    camera: [],
    microphone: [],
  });
  const [selected, setSelected] = useState({ camera: '', microphone: '' });
  const [enabled, setEnabled] = useState({ camera: false, microphone: false });
  const [error, setError] = useState<{ camera: string; microphone: string }>({
    camera: '',
    microphone: '',
  });
  const [level, setLevel] = useState(0);

  const stopAnalysis = useCallback(() => {
    if (!audio.current) return;
    cancelAnimationFrame(audio.current.frame);
    void audio.current.context.close();
    audio.current = null;
    if (mounted.current) setLevel(0);
  }, []);
  const release = useCallback(
    (kind: Kind) => {
      requests.current[kind]++;
      if (kind === 'microphone') stopAnalysis();
      stopLocalStream(streams.current[kind]);
      streams.current[kind] = null;
      if (kind === 'camera' && video.current) video.current.srcObject = null;
      if (mounted.current) setEnabled((old) => ({ ...old, [kind]: false }));
    },
    [stopAnalysis],
  );
  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const available = await navigator.mediaDevices.enumerateDevices();
      if (!mounted.current) return;
      const map = (type: MediaDeviceKind) =>
        available
          .filter((device) => device.kind === type)
          .map((device, index) => ({
            deviceId: device.deviceId,
            label:
              device.label || `${type === 'videoinput' ? 'Camera' : 'Microphone'} ${index + 1}`,
          }));
      const next = { camera: map('videoinput'), microphone: map('audioinput') };
      setDevices(next);
      setSelected((old) => ({
        camera: next.camera.some((item) => item.deviceId === old.camera)
          ? old.camera
          : (next.camera[0]?.deviceId ?? ''),
        microphone: next.microphone.some((item) => item.deviceId === old.microphone)
          ? old.microphone
          : (next.microphone[0]?.deviceId ?? ''),
      }));
    } catch {
      /* Enumeration can be blocked before permission is granted. */
    }
  }, []);
  const startAnalysis = useCallback(
    (stream: MediaStream) => {
      stopAnalysis();
      if (typeof AudioContext === 'undefined') return;
      const context = new AudioContext();
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      let last = 0;
      const tick = (time: number) => {
        if (!audio.current || audio.current.context !== context) return;
        if (time - last >= 80) {
          analyser.getByteTimeDomainData(samples);
          let sum = 0;
          for (const sample of samples) sum += ((sample - 128) / 128) ** 2;
          setLevel(Math.min(100, Math.round(Math.sqrt(sum / samples.length) * 300)));
          last = time;
        }
        audio.current.frame = requestAnimationFrame(tick);
      };
      audio.current = { context, frame: requestAnimationFrame(tick) };
    },
    [stopAnalysis],
  );
  const acquire = useCallback(
    async (kind: Kind, deviceId = '') => {
      if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) {
        setError((old) => ({
          ...old,
          [kind]: 'Device preview requires a supported browser on a secure connection.',
        }));
        return;
      }
      const request = ++requests.current[kind];
      setError((old) => ({ ...old, [kind]: '' }));
      try {
        const constraint = deviceId ? { deviceId: { exact: deviceId } } : true;
        const stream = await navigator.mediaDevices.getUserMedia(
          kind === 'camera'
            ? { video: constraint, audio: false }
            : { audio: constraint, video: false },
        );
        if (!mounted.current || requests.current[kind] !== request) {
          stopLocalStream(stream);
          return;
        }
        const track = stream.getTracks()[0];
        if (!track) {
          stopLocalStream(stream);
          throw new Error('No track');
        }
        track.addEventListener(
          'ended',
          () => {
            if (streams.current[kind] === stream) {
              release(kind);
              setError((old) => ({
                ...old,
                [kind]: `The ${kind} disconnected. Choose another device or retry.`,
              }));
              void refreshDevices();
            }
          },
          { once: true },
        );
        const previous = streams.current[kind];
        streams.current[kind] = stream;
        if (kind === 'camera' && video.current) {
          video.current.srcObject = stream;
          void video.current.play().catch(() => undefined);
        }
        if (kind === 'microphone') startAnalysis(stream);
        stopLocalStream(previous);
        setEnabled((old) => ({ ...old, [kind]: true }));
        onPreferenceChange?.(kind, true, deviceId);
        void refreshDevices();
      } catch (cause) {
        if (mounted.current && requests.current[kind] === request)
          setError((old) => ({ ...old, [kind]: mediaMessage(cause, kind) }));
      }
    },
    [refreshDevices, release, startAnalysis, onPreferenceChange],
  );
  useEffect(() => {
    mounted.current = true;
    void refreshDevices();
    const onChange = () => {
      void refreshDevices();
    };
    navigator.mediaDevices?.addEventListener?.('devicechange', onChange);
    return () => {
      mounted.current = false;
      navigator.mediaDevices?.removeEventListener?.('devicechange', onChange);
      release('camera');
      release('microphone');
    };
  }, [refreshDevices, release]);
  useEffect(() => {
    if (!active) {
      release('camera');
      release('microphone');
    }
  }, [active, release]);
  const changeDevice = (kind: Kind, deviceId: string) => {
    setSelected((old) => ({ ...old, [kind]: deviceId }));
    if (enabled[kind]) void acquire(kind, deviceId);
  };

  return (
    <section className="settings-card mt-6" aria-label="Local device preview">
      <h2 className="text-xl font-semibold">Check your devices</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Your camera and microphone stay on this device. They are not sent to the meeting while you
        wait.
      </p>
      <div className="mt-4 aspect-video overflow-hidden rounded-lg bg-black text-white">
        <video
          ref={video}
          autoPlay
          muted
          playsInline
          className={
            enabled.camera ? 'h-full w-full object-cover [transform:scaleX(-1)]' : 'hidden'
          }
          aria-label="Local camera preview"
        />
        {!enabled.camera && (
          <div className="flex h-full items-center justify-center">Camera off</div>
        )}
      </div>
      <div className="mt-4 flex flex-wrap gap-3">
        <button
          type="button"
          className="text-button"
          onClick={() => {
            if (enabled.camera) {
              release('camera');
              onPreferenceChange?.('camera', false, selected.camera);
            } else void acquire('camera', selected.camera);
          }}
        >
          {enabled.camera ? 'Turn camera off' : 'Turn camera on'}
        </button>
        <button
          type="button"
          className="text-button"
          onClick={() => {
            if (enabled.microphone) {
              release('microphone');
              onPreferenceChange?.('microphone', false, selected.microphone);
            } else void acquire('microphone', selected.microphone);
          }}
        >
          {enabled.microphone ? 'Turn microphone off' : 'Turn microphone on'}
        </button>
      </div>
      <div className="form-stack mt-4">
        <label htmlFor="preview-camera">Camera</label>
        <select
          id="preview-camera"
          value={selected.camera}
          onChange={(event) => changeDevice('camera', event.target.value)}
        >
          <option value="">Default camera</option>
          {devices.camera
            .filter((item) => item.deviceId)
            .map((item) => (
              <option key={item.deviceId} value={item.deviceId}>
                {item.label}
              </option>
            ))}
        </select>
        <label htmlFor="preview-microphone">Microphone</label>
        <select
          id="preview-microphone"
          value={selected.microphone}
          onChange={(event) => changeDevice('microphone', event.target.value)}
        >
          <option value="">Default microphone</option>
          {devices.microphone
            .filter((item) => item.deviceId)
            .map((item) => (
              <option key={item.deviceId} value={item.deviceId}>
                {item.label}
              </option>
            ))}
        </select>
      </div>
      {enabled.microphone && (
        <div
          className="mt-4"
          role="meter"
          aria-label="Microphone input level"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={level}
        >
          <div className="h-2 rounded bg-muted">
            <div
              className="h-full rounded bg-primary motion-reduce:transition-none"
              style={{ width: `${level}%` }}
            />
          </div>
        </div>
      )}
      {error.camera && (
        <p role="alert" className="form-error mt-3">
          {error.camera}
        </p>
      )}
      {error.microphone && (
        <p role="alert" className="form-error mt-3">
          {error.microphone}
        </p>
      )}
    </section>
  );
}
