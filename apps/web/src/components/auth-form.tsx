'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { authClient } from '../lib/auth-client';
import { validateAuthForm } from '../lib/auth-validation';
import { AuthShell } from './auth-shell';

type Mode = 'sign-in' | 'sign-up' | 'forgot-password' | 'reset-password';

const copy = {
  'sign-in': ['Welcome back', 'Sign in to continue to Vaartiva.'],
  'sign-up': ['Create your account', 'Use your email address. We’ll send a verification link.'],
  'forgot-password': [
    'Reset your password',
    'We will email a secure reset link if the address has an account.',
  ],
  'reset-password': ['Choose a new password', 'Choose a unique password for your account.'],
} as const;

function PasswordField({
  confirm = false,
  current = false,
  value,
  onChange,
  invalid,
}: {
  confirm?: boolean;
  current?: boolean;
  value: string;
  onChange: (value: string) => void;
  invalid: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const id = confirm ? 'confirm-password' : 'password';
  const action = visible ? 'Hide' : 'Show';
  return (
    <div className="grid gap-2">
      <label htmlFor={id}>{confirm ? 'Confirm password' : 'Password'}</label>
      <div className="password-control">
        <input
          id={id}
          autoComplete={current ? 'current-password' : 'new-password'}
          type={visible ? 'text' : 'password'}
          required
          minLength={current || confirm ? undefined : 12}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={invalid}
          aria-describedby={
            invalid ? 'auth-error' : !current && !confirm ? 'password-help' : undefined
          }
        />
        <button
          type="button"
          className="text-button"
          aria-label={action + (confirm ? ' confirmation password' : ' password')}
          onClick={() => setVisible(!visible)}
        >
          {action}
        </button>
      </div>
      {!current && !confirm && (
        <p id="password-help" className="muted text-sm">
          Use at least 12 characters.
        </p>
      )}
    </div>
  );
}
function destination() {
  try {
    return sessionStorage.getItem('vaartiva-pending-invitation:v1')
      ? '/invitations/accept'
      : '/workspaces';
  } catch {
    return '/workspaces';
  }
}
export function AuthForm({ mode, token }: { mode: Mode; token?: string }) {
  const router = useRouter();
  useEffect(() => {
    if (mode !== 'sign-in' && mode !== 'sign-up') return;
    let current = true;
    void authClient
      .getSession()
      .then(({ data }) => {
        if (current && data?.user)
          router.replace(data.user.emailVerified ? destination() : '/verify-email');
      })
      .catch(() => {
        /* Offline or unauthenticated visitors can still use the form. */
      });
    return () => {
      current = false;
    };
  }, [mode, router]);
  const [social, setSocial] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || social || success) return;
    setError('');
    setSuccess('');
    const invalid = validateAuthForm(mode, { name, password, confirm, token });
    if (invalid) {
      setError(invalid);
      if (mode === 'sign-up' && !name.trim()) document.getElementById('display-name')?.focus();
      else document.getElementById('confirm-password')?.focus();
      return;
    }
    setBusy(true);
    try {
      if (mode === 'sign-up') {
        const result = await authClient.signUp.email({
          name: name.trim(),
          email: email.trim(),
          password,
          callbackURL: '/verify-email?verified=1',
        });
        if (result.error)
          throw new Error('Could not create your account. Check your details or try signing in.');
        router.push(`/verify-email?email=${encodeURIComponent(email.trim())}`);
      } else if (mode === 'sign-in') {
        const result = await authClient.signIn.email({ email: email.trim(), password });
        if (result.error) {
          if (result.error.code === 'EMAIL_NOT_VERIFIED') {
            router.push('/verify-email?email=' + encodeURIComponent(email.trim()));
            return;
          }
          throw new Error(
            result.error.status === 429
              ? 'Too many attempts. Please wait before trying again.'
              : 'Could not sign in. Check your email and password.',
          );
        }
        router.push(destination());
      } else if (mode === 'forgot-password') {
        const result = await authClient.requestPasswordReset({
          email: email.trim(),
          redirectTo: '/reset-password',
        });
        if (result.error && result.error.status !== 404)
          throw new Error('Could not send a reset link. Please try again later.');
        setSuccess('If this account is eligible, a reset link has been sent. Check your inbox.');
      } else {
        const result = await authClient.resetPassword({ newPassword: password, token: token! });
        if (result.error) throw new Error('The link is invalid or has expired.');
        setSuccess('Password updated. You can sign in now.');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (mode === 'reset-password' && !token)
    return (
      <AuthShell
        title="Request a new link"
        description="This reset link is incomplete or has expired."
      >
        <Link href="/forgot-password" className="primary-button">
          Request a reset link
        </Link>
      </AuthShell>
    );
  const mismatch = Boolean(error && password !== confirm);
  return (
    <AuthShell title={copy[mode][0]} description={copy[mode][1]}>
      {mode === 'reset-password' && success ? (
        <p role="status" className="form-success">
          {success}
        </p>
      ) : (
        <form onSubmit={submit} className="form-stack">
          {mode === 'sign-up' && (
            <label>
              Display name
              <input
                id="display-name"
                aria-invalid={Boolean(error && !name.trim())}
                aria-describedby={error && !name.trim() ? 'auth-error' : undefined}
                autoComplete="name"
                required
                maxLength={100}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setError('');
                }}
              />
            </label>
          )}
          {mode !== 'reset-password' && (
            <label>
              Email address
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setError('');
                  setSuccess('');
                }}
              />
            </label>
          )}

          {mode !== 'forgot-password' && (
            <PasswordField
              value={password}
              current={mode === 'sign-in'}
              onChange={(v) => {
                setPassword(v);
                setError('');
              }}
              invalid={false}
            />
          )}
          {(mode === 'sign-up' || mode === 'reset-password') && (
            <PasswordField
              confirm
              value={confirm}
              onChange={(v) => {
                setConfirm(v);
                setError('');
              }}
              invalid={mismatch}
            />
          )}
          {error && (
            <p className="form-error" role="alert" id="auth-error">
              {error}{' '}
              {mode === 'reset-password' && <Link href="/forgot-password">Request a new link</Link>}
            </p>
          )}
          {success && (
            <p className="form-success" role="status">
              {success}
            </p>
          )}
          <button className="primary-button" disabled={busy || social || Boolean(success)}>
            {busy
              ? 'Please wait…'
              : mode === 'sign-in'
                ? 'Sign in'
                : mode === 'sign-up'
                  ? 'Create account'
                  : mode === 'forgot-password'
                    ? 'Send reset link'
                    : 'Update password'}
          </button>
        </form>
      )}
      {mode === 'sign-in' && (
        <>
          <div className="auth-divider">or</div>
          <button
            className="secondary-button"
            type="button"
            disabled={busy || social}
            onClick={async () => {
              setSocial(true);
              setError('');
              try {
                const result = await authClient.signIn.social({
                  provider: 'google',
                  callbackURL: destination(),
                });
                if (result.error)
                  setError('Google sign-in is unavailable. Try email and password.');
              } catch {
                setError('Could not reach Google sign-in. Check your connection and try again.');
              } finally {
                setSocial(false);
              }
            }}
          >
            {social ? 'Opening Google…' : 'Continue with Google'}
          </button>
          <p className="auth-links">
            <Link href="/forgot-password">Forgot password?</Link>
            <Link href="/sign-up">Create account</Link>
          </p>
        </>
      )}
      {mode === 'sign-up' && (
        <p className="auth-links">
          Already have an account? <Link href="/sign-in">Sign in</Link>
        </p>
      )}
      {(mode === 'forgot-password' || mode === 'reset-password') && (
        <p className="auth-links">
          <Link href="/sign-in">Back to sign in</Link>
        </p>
      )}
    </AuthShell>
  );
}
