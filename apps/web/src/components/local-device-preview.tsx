'use client';

import { MeetingAvatar } from './room-elements';
import { SurfaceDialog } from './surface-dialog';
import { Icon } from './icon';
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
  children,
  active = true,
  initialDevices,
  entryDevices,
  heading = 'Check your devices',
  workspaceName,
  previewName,
  showJoiningAs = true,
  avatar,
  speaker = '',
  onSpeaker,
  status,
  onPreferenceChange,
}: {
  children?: React.ReactNode;
  active?: boolean;
  entryDevices?: Record<Kind, boolean>;
  initialDevices?: { camera: string; microphone: string };
  heading?: string;
  workspaceName?: string;
  previewName?: string;
  showJoiningAs?: boolean;
  avatar?: string | null;
  speaker?: string;
  onSpeaker?: (value: string) => void;
  status?: React.ReactNode;
  onPreferenceChange?: (kind: Kind, enabled: boolean, deviceId: string) => void;
}) {
  const [setup, setSetup] = useState(false);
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
  const [selected, setSelected] = useState(initialDevices ?? { camera: '', microphone: '' });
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
        camera: next.camera.some((d) => d.deviceId === old.camera) ? old.camera : '',
        microphone: next.microphone.some((d) => d.deviceId === old.microphone)
          ? old.microphone
          : '',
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
        if (!streams.current[kind]) onPreferenceChange?.(kind, false, deviceId);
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
              onPreferenceChange?.(kind, false, '');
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
        if (kind === 'microphone') {
          try {
            startAnalysis(stream);
          } catch {
            stopAnalysis();
          }
        }
        stopLocalStream(previous);
        setSelected((old) => ({ ...old, [kind]: deviceId }));
        setEnabled((old) => ({ ...old, [kind]: true }));
        onPreferenceChange?.(kind, true, deviceId);
        void refreshDevices();
      } catch (cause) {
        if (mounted.current && requests.current[kind] === request) {
          if (!streams.current[kind]) onPreferenceChange?.(kind, false, deviceId);
          setError((old) => ({ ...old, [kind]: mediaMessage(cause, kind) }));
        }
      }
    },
    [refreshDevices, release, startAnalysis, stopAnalysis, onPreferenceChange],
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
    if (enabled[kind]) void acquire(kind, deviceId);
    else {
      setSelected((old) => ({ ...old, [kind]: deviceId }));
      onPreferenceChange?.(kind, false, deviceId);
    }
  };

  return (
    <section className="settings-card device-preview" aria-label="Local device preview">
      <div className="preview-stage">
        <div className="preview-media">
          <span className="preview-mic">
            <Icon name={enabled.microphone ? 'mic' : 'micOff'} />
            {enabled.microphone ? 'Microphone on' : 'Microphone off'}
          </span>
          {enabled.microphone && (
            <meter aria-label="Microphone input level" max={100} value={level} />
          )}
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
            <div className="preview-off">
              {previewName ? (
                <MeetingAvatar name={previewName} />
              ) : (
                <span className="meeting-avatar placeholder">
                  <Icon name="user" />
                </span>
              )}
              <span className="camera-state">
                <Icon name="cameraOff" />
                Camera off
              </span>
            </div>
          )}
        </div>
        <div className="preview-controls">
          <button
            type="button"
            className="secondary-button"
            aria-pressed={enabled.camera}
            onClick={() => {
              if (enabled.camera) {
                release('camera');
                onPreferenceChange?.('camera', false, selected.camera);
              } else void acquire('camera', selected.camera);
            }}
          >
            <Icon name={enabled.camera ? 'meetings' : 'cameraOff'} />
            {enabled.camera ? 'Turn camera off' : 'Turn camera on'}
          </button>
          <button
            type="button"
            className="secondary-button"
            aria-pressed={enabled.microphone}
            onClick={() => {
              if (enabled.microphone) {
                release('microphone');
                onPreferenceChange?.('microphone', false, selected.microphone);
              } else void acquire('microphone', selected.microphone);
            }}
          >
            <Icon name={enabled.microphone ? 'mic' : 'micOff'} />
            {enabled.microphone ? 'Turn microphone off' : 'Turn microphone on'}
          </button>
          <button
            type="button"
            className="secondary-button"
            aria-label="Device settings"
            title="Device settings"
            aria-haspopup="dialog"
            onClick={() => setSetup(true)}
          >
            <Icon name="settings" />
          </button>
        </div>
      </div>
      <div className="preview-setup">
        {workspaceName && <p className="preview-workspace">{workspaceName}</p>}
        <h2>{heading}</h2>
        {showJoiningAs && previewName && (
          <p className="join-as">
            {avatar && (
              <span
                aria-hidden="true"
                className="joining-avatar"
                style={{ backgroundImage: "url('/me/avatar')" }}
              />
            )}{' '}
            Joining as <strong>{previewName}</strong>
          </p>
        )}
        {status}
        {(['camera', 'microphone'] as const).map(
          (kind) =>
            entryDevices?.[kind] &&
            !enabled[kind] && (
              <button
                key={kind}
                type="button"
                className="text-button"
                onClick={() => onPreferenceChange?.(kind, false, selected[kind])}
              >
                Keep {kind} off on entry
              </button>
            ),
        )}
        <p className="small">
          Only you can see and hear this preview. Your devices stay private until you join.
        </p>
        <SurfaceDialog label="Device settings" open={setup} onDismiss={() => setSetup(false)}>
          <h2>Device settings</h2>
          <div className="form-stack mt-4">
            {(['camera', 'microphone'] as const).map((kind) => (
              <label className="field" key={kind} htmlFor={'preview-' + kind}>
                {kind === 'camera' ? 'Camera' : 'Microphone'}
                <select
                  id={'preview-' + kind}
                  value={selected[kind]}
                  onChange={(e) => changeDevice(kind, e.target.value)}
                >
                  <option value="">Default</option>
                  {devices[kind]
                    .filter((d) => d.deviceId)
                    .map((item) => (
                      <option key={item.deviceId} value={item.deviceId}>
                        {item.label}
                      </option>
                    ))}
                </select>
              </label>
            ))}
            {onSpeaker && <SpeakerSelector value={speaker} onChange={onSpeaker} />}
            <button className="primary-button" type="button" onClick={() => setSetup(false)}>
              Done
            </button>
          </div>
        </SurfaceDialog>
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
        {children}
      </div>
    </section>
  );
}

export function SpeakerSelector({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const [outputs, setOutputs] = useState<Device[]>([]);
  useEffect(() => {
    if (!navigator.mediaDevices?.enumerateDevices || !('setSinkId' in HTMLMediaElement.prototype))
      return;
    let current = true;
    function refresh() {
      void navigator.mediaDevices
        .enumerateDevices()
        .then((list) => {
          if (current)
            setOutputs(
              list.filter(
                (d) => d.kind === 'audiooutput' && d.deviceId && d.deviceId !== 'default',
              ),
            );
        })
        .catch(() => {
          if (current) setOutputs([]);
        });
    }
    refresh();
    navigator.mediaDevices.addEventListener('devicechange', refresh);
    return () => {
      current = false;
      navigator.mediaDevices.removeEventListener('devicechange', refresh);
    };
  }, []);
  if (!outputs.length && !value) return null;
  return (
    <label>
      Speaker
      <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        <option value="">System default</option>
        {value && !outputs.some((d) => d.deviceId === value) && (
          <option disabled value={value}>
            Unavailable
          </option>
        )}
        {outputs.map((d, i) => (
          <option key={d.deviceId} value={d.deviceId}>
            {d.label || 'Speaker ' + (i + 1)}
          </option>
        ))}
      </select>
    </label>
  );
}
