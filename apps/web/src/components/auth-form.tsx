'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { authClient } from '../lib/auth-client';
import { validateAuthForm } from '../lib/auth-validation';
import { AuthShell } from './auth-shell';

type Mode = 'sign-in' | 'sign-up' | 'forgot-password' | 'reset-password';

const copy = {
  'sign-in': ['Welcome back', 'Sign in to continue to Vaartiva.'],
  'sign-up': ['Create your account', 'Bring your conversations together in one place.'],
  'forgot-password': [
    'Reset your password',
    'We will email a secure reset link if the address has an account.',
  ],
  'reset-password': ['Choose a new password', 'Use a unique password with at least 12 characters.'],
} as const;

export function AuthForm({ mode, token }: { mode: Mode; token?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSuccess('');
    const invalid = validateAuthForm(mode, { name, password, confirm, token });
    if (invalid) {
      setError(invalid);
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
        if (result.error) throw new Error(result.error.message || 'Registration failed.');
        router.push(`/verify-email?email=${encodeURIComponent(email.trim())}`);
      } else if (mode === 'sign-in') {
        const result = await authClient.signIn.email({ email: email.trim(), password });
        if (result.error) throw new Error(result.error.message || 'Sign in failed.');
        router.push(
          sessionStorage.getItem('vaartiva-pending-invitation:v1')
            ? '/invitations/accept'
            : '/settings',
        );
      } else if (mode === 'forgot-password') {
        const result = await authClient.requestPasswordReset({
          email: email.trim(),
          redirectTo: '/reset-password',
        });
        if (result.error && result.error.status !== 404)
          throw new Error(result.error.message || 'Please try again.');
        setSuccess('If this account is eligible, a reset link has been sent. Check your inbox.');
      } else {
        const result = await authClient.resetPassword({ newPassword: password, token: token! });
        if (result.error)
          throw new Error(result.error.message || 'The link is invalid or has expired.');
        setSuccess('Password updated. You can sign in now.');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title={copy[mode][0]} description={copy[mode][1]}>
      <form onSubmit={submit} className="form-stack">
        {mode === 'sign-up' && (
          <label>
            Display name
            <input
              autoComplete="name"
              required
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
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
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
        )}
        {mode !== 'forgot-password' && (
          <label>
            Password
            <input
              type="password"
              autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'}
              required
              minLength={mode === 'sign-in' ? undefined : 12}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
        )}
        {(mode === 'sign-up' || mode === 'reset-password') && (
          <label>
            Confirm password
            <input
              type="password"
              autoComplete="new-password"
              required
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
            />
          </label>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {success && (
          <p className="form-success" role="status">
            {success}
          </p>
        )}
        <button className="primary-button" disabled={busy}>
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
      {mode === 'sign-in' && (
        <>
          <button
            className="secondary-button"
            type="button"
            onClick={async () => {
              setError('');
              const result = await authClient.signIn.social({
                provider: 'google',
                callbackURL: '/settings',
              });
              if (result.error) setError(result.error.message || 'Google sign-in is unavailable.');
            }}
          >
            Continue with Google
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
