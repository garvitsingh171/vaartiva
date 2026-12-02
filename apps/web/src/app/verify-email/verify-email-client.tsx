'use client';

import { useState } from 'react';
import Link from 'next/link';
import { authClient } from '../../lib/auth-client';
import { AuthShell } from '../../components/auth-shell';

export function VerifyEmailClient({
  initialEmail,
  verified,
}: {
  initialEmail: string;
  verified: boolean;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <AuthShell
      title={verified ? 'Email verified' : 'Check your inbox'}
      description={
        verified
          ? 'Your account is ready. Sign in to continue.'
          : 'Open the verification link we sent to your email address.'
      }
    >
      {verified ? (
        <Link className="primary-button" href="/sign-in">
          Sign in
        </Link>
      ) : (
        <form
          className="form-stack"
          onSubmit={async (event) => {
            event.preventDefault();
            setBusy(true);
            setMessage('');
            try {
              const result = await authClient.sendVerificationEmail({
                email: email.trim(),
                callbackURL: '/verify-email?verified=1',
              });
              if (result.error) throw new Error(result.error.message || 'Please try again.');
              setMessage('If this account is eligible, a verification email has been sent.');
            } catch (cause) {
              setMessage(cause instanceof Error ? cause.message : 'Please try again.');
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Email address
            <input
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <button className="primary-button" disabled={busy}>
            Resend verification email
          </button>
          {message && <p role="status">{message}</p>}
        </form>
      )}
      <p className="auth-links">
        <Link href="/sign-in">Back to sign in</Link>
      </p>
    </AuthShell>
  );
}
