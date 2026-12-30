'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { authClient } from '../../lib/auth-client';
import { AuthShell } from '../../components/auth-shell';
import { Icon } from '../../components/icon';

type Registration = {
  verified?: boolean;
  email?: string;
  name?: string;
  retryAt?: number;
  expires?: number;
};
export function VerifyEmailClient({ invalid }: { invalid: boolean }) {
  const [context, setContext] = useState<Registration | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    async function load() {
      try {
        const r = await fetch('/api/auth/pending-registration', {
          signal: abort.signal,
          cache: 'no-store',
        });
        if (!r.ok) throw Error();
        const data: Registration = await r.json();
        if (!abort.signal.aborted) {
          setContext(data);
          setNow(Date.now());
        }
      } catch {
        if (!abort.signal.aborted)
          setError('Could not check your registration. Refresh this page to retry.');
      }
    }
    void load();
    window.addEventListener('focus', load);
    return () => {
      abort.abort();
      window.removeEventListener('focus', load);
    };
  }, []);
  const remaining = Math.max(0, Math.ceil(((context?.retryAt ?? 0) - now) / 1000));
  const expiry = context?.expires;
  useEffect(() => {
    if (!expiry || expiry <= now) return;
    const timer = setTimeout(() => setNow(Date.now()), remaining ? 1000 : expiry - now);
    return () => clearTimeout(timer);
  }, [remaining, expiry, now]);
  const email = expiry && expiry > now ? context?.email : undefined;
  const first = context?.name?.split(/\s+/)[0];
  const verified = context?.verified && !invalid;
  async function resend() {
    if (!email || busy || remaining) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await authClient.sendVerificationEmail({
        email,
        callbackURL: '/verify-email?verified=1',
      });
      if (response.error) {
        setError(
          response.error.status === 429
            ? 'Too many attempts. Please wait and try again.'
            : 'Sign in again to request a new link.',
        );
        return;
      }
      setNow(Date.now());
      setContext({ ...context, retryAt: Date.now() + 60000 });
      setNotice('If the account is eligible, a new email is on its way.');
    } catch {
      setError('Could not reach Vaartiva. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <AuthShell
      title={
        verified
          ? 'Email verified'
          : invalid
            ? 'Link expired or invalid'
            : email && first
              ? 'Check your inbox, ' + first
              : 'Check your inbox'
      }
      description={
        verified
          ? 'Your account is ready. Sign in to continue.'
          : invalid
            ? 'This verification link could not be used.'
            : 'Open the link in your verification email to finish setting up Vaartiva.'
      }
    >
      <div className="verify-inbox">
        <Icon name={verified ? 'check' : 'send'} />
        {!verified && email && (
          <>
            <strong>{email}</strong>
            <p>Check spam or junk mail if you don’t see it.</p>
            <button
              className="primary-button"
              disabled={!!remaining || busy}
              onClick={() => void resend()}
            >
              {busy
                ? 'Sending…'
                : remaining
                  ? 'Resend in ' + remaining + 's'
                  : 'Resend verification email'}
            </button>
          </>
        )}
        {!verified && !email && context && (
          <p>Sign in to request a new link, or restart registration to use a different address.</p>
        )}
        {notice && <p role="status">{notice}</p>}
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <Link className={verified ? 'primary-button' : 'text-button'} href="/sign-in">
          {verified ? 'Sign in' : 'Back to sign in'}
        </Link>
        {!verified && (
          <Link className="text-button" href="/sign-up">
            Register with a different email
          </Link>
        )}
      </div>
    </AuthShell>
  );
}
