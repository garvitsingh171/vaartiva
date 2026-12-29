'use client';
import { useEffect, useState } from 'react';
import { defaults, listenForSounds, playCue, readSounds, saveSounds } from '../lib/sounds';
export function SoundController() {
  useEffect(listenForSounds, []);
  return null;
}
export function SoundSettings() {
  const [settings, setSettings] = useState(defaults);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const sync = () => setSettings(readSounds());
    sync();
    window.addEventListener('storage', sync);
    window.addEventListener('vaartiva:sounds', sync);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('vaartiva:sounds', sync);
    };
  }, []);
  const change = (values: Partial<typeof defaults>) => {
    setMessage('');
    saveSounds({ ...settings, ...values });
  };
  return (
    <fieldset className="sound-settings form-stack mt-5">
      <legend>Application sounds</legend>
      <p className="muted text-sm">
        Saved in this browser. Meeting audio and your microphone are controlled separately.
      </p>
      {(['enabled', 'meeting', 'workspace'] as const).map((key, i) => (
        <label key={key}>
          <input
            type="checkbox"
            disabled={key !== 'enabled' && !settings.enabled}
            checked={settings[key]}
            onChange={(e) => change({ [key]: e.target.checked })}
          />{' '}
          {['Enable sounds', 'Meeting events', 'Workspace notifications'][i]}
        </label>
      ))}
      <label>
        Volume · {settings.volume}%
        <input
          type="range"
          min="0"
          max="100"
          value={settings.volume}
          disabled={!settings.enabled}
          onChange={(e) => change({ volume: Number(e.target.value) })}
        />
      </label>
      <button
        className="secondary-button"
        type="button"
        disabled={
          !settings.enabled || settings.volume === 0 || !(settings.meeting || settings.workspace)
        }
        onClick={async () =>
          setMessage(
            (await playCue(settings.meeting ? 'joined' : 'notification', undefined, true))
              ? 'Preview played.'
              : 'Audio unavailable. Check your browser permissions and try again.',
          )
        }
      >
        Preview sound
      </button>
      <span role="status" className="text-sm">
        {message}
      </span>
    </fieldset>
  );
}
