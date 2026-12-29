'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { authClient } from '../../lib/auth-client';
import { accountRequest, jsonRequest } from '../../lib/account-api';
import type { Profile, Settings } from '../../lib/account-api';
import { SoundSettings } from '../../components/sound-settings';
import { applyTheme } from '../../components/theme-controller';
import { PrivacyDataSection } from '../../components/privacy-data-section';

export default function SettingsPage() {
  const router = useRouter();
  const [view, setView] = useState<'Profile' | 'Preferences' | 'Privacy & data'>('Profile');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [name, setName] = useState('');
  const [theme, setTheme] = useState<Settings['theme']>('SYSTEM');
  const [timezone, setTimezone] = useState('UTC');
  const [avatarVersion, setAvatarVersion] = useState(0);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    Promise.all([accountRequest<Profile>(''), accountRequest<Settings>('/settings')])
      .then(([p, s]) => {
        if (!active) return;
        setProfile(p);
        setSettings(s);
        setName(p.displayName);
        setTheme(s.theme);
        setTimezone(s.timezone);
        applyTheme(s.theme);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load settings.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await work();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const zones = Array.from(new Set(['UTC', timezone, ...Intl.supportedValuesOf('timeZone')]));
  return (
    <div className="settings-layout">
      <header className="settings-header">
        <Link href="/workspaces" className="brand">
          vaarti<span>va</span>
        </Link>
        <Link href="/workspaces">Workspaces</Link>
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const result = await authClient.signOut();
              if (result.error) {
                setError(result.error.message || 'Could not sign out. Please try again.');
                return;
              }
              router.push('/sign-in');
            })
          }
        >
          Sign out
        </button>
      </header>
      <main className="account-content">
        <h1>Account settings</h1>
        {loading && <p role="status">Loading your account…</p>}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {message && (
          <p className="form-success" role="status">
            {message}
          </p>
        )}
        {profile && settings && (
          <>
            <div className="view-options mt-5" role="group" aria-label="Account sections">
              {(['Profile', 'Preferences', 'Privacy & data'] as const).map((label) => (
                <button
                  key={label}
                  type="button"
                  disabled={busy}
                  className="text-button"
                  aria-pressed={view === label}
                  onClick={() => {
                    setView(label);
                    setError('');
                    setMessage('');
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="profile-editor" hidden={view !== 'Profile'}>
              <section className="settings-card">
                <h2>Profile picture</h2>
                <div className="avatar-row">
                  <div className="avatar" aria-label="Profile picture">
                    {preview || profile.avatarUrl ? (
                      // Authenticated avatars must be requested by this browser with its session cookie.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img alt="" src={preview || `/me/avatar?v=${avatarVersion}`} />
                    ) : (
                      profile.displayName
                        .trim()
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((part) => part[0]?.toUpperCase())
                        .join('')
                    )}
                  </div>
                  <div>
                    <label className="upload-button">
                      Choose image
                      <input
                        type="file"
                        disabled={busy}
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (!file) return;
                          if (file.size > 5 * 1024 * 1024) {
                            setError('Image must be 5 MB or smaller.');
                            return;
                          }
                          if (preview) URL.revokeObjectURL(preview);
                          const temporary = URL.createObjectURL(file);
                          setPreview(temporary);
                          run(async () => {
                            try {
                              const data = new FormData();
                              data.set('avatar', file);
                              const next = await accountRequest<Profile>('/avatar', {
                                method: 'PUT',
                                body: data,
                              });
                              setProfile(next);
                              setAvatarVersion((value) => value + 1);
                              setMessage('Profile picture updated.');
                            } finally {
                              URL.revokeObjectURL(temporary);
                              setPreview(null);
                            }
                          });
                        }}
                      />
                    </label>
                    {profile.avatarUrl && (
                      <button
                        className="text-button"
                        disabled={busy}
                        type="button"
                        onClick={() =>
                          run(async () => {
                            if (!window.confirm('Remove your profile picture?')) return;
                            const next = await accountRequest<Profile>('/avatar', {
                              method: 'DELETE',
                            });
                            setProfile(next);
                            setPreview(null);
                            setMessage('Profile picture removed.');
                          })
                        }
                      >
                        Remove picture
                      </button>
                    )}
                    <p className="muted small">JPEG, PNG, or WebP. Maximum 5 MB.</p>
                  </div>
                </div>
              </section>
              <section className="settings-card">
                <h2>Profile</h2>
                <form
                  className="form-stack"
                  onSubmit={(event) => {
                    event.preventDefault();
                    run(async () => {
                      const next = await jsonRequest<Profile>('', 'PATCH', { displayName: name });
                      setProfile(next);
                      setName(next.displayName);
                      setMessage('Profile saved.');
                    });
                  }}
                >
                  <label>
                    Display name
                    <input
                      required
                      maxLength={100}
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                    />
                  </label>
                  <label>
                    Email address
                    <input value={profile.email} readOnly aria-describedby="email-note" />
                  </label>
                  <p id="email-note" className="muted small">
                    Your email address cannot be changed here.
                  </p>
                  <button
                    className="primary-button"
                    disabled={busy || !name.trim() || name === profile.displayName}
                  >
                    {busy ? 'Saving…' : 'Save profile'}
                  </button>
                </form>
              </section>
            </div>
            <section hidden={view !== 'Preferences'} className="settings-card">
              <h2>Preferences</h2>
              <form
                className="form-stack"
                onSubmit={(event) => {
                  event.preventDefault();
                  run(async () => {
                    const next = await jsonRequest<Settings>('/settings', 'PATCH', {
                      theme,
                      timezone,
                    });
                    setSettings(next);
                    setTheme(next.theme);
                    setTimezone(next.timezone);
                    applyTheme(next.theme);
                    setMessage('Preferences saved.');
                  });
                }}
              >
                <label>
                  Theme
                  <select
                    value={theme}
                    onChange={(event) => setTheme(event.target.value as Settings['theme'])}
                  >
                    <option value="SYSTEM">System</option>
                    <option value="LIGHT">Light</option>
                    <option value="DARK">Dark</option>
                  </select>
                </label>
                <label>
                  Time zone
                  <select value={timezone} onChange={(event) => setTimezone(event.target.value)}>
                    {zones.map((zone) => (
                      <option key={zone} value={zone}>
                        {zone}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="primary-button"
                  disabled={busy || (theme === settings.theme && timezone === settings.timezone)}
                >
                  {busy ? 'Saving…' : 'Save preferences'}
                </button>
              </form>
              <SoundSettings />
            </section>
            <div hidden={view !== 'Privacy & data'}>
              <PrivacyDataSection />
            </div>
          </>
        )}
      </main>
    </div>
  );
}
