'use client';

import { AuthShell } from '../../../components/auth-shell';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { acceptInvitation, inspectInvitation } from '../../../lib/access-api';
import { authClient } from '../../../lib/auth-client';

const key = 'vaartiva-pending-invitation:v1';
export default function AcceptInvitationPage() {
  const router = useRouter();
  const [token, setToken] = useState('');
  const [details, setDetails] = useState<{
    status: string;
    workspaceName?: string;
    role?: string;
  } | null>(null);
  const [profile, setProfile] = useState<{ email: string; emailVerified: boolean } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    const fragment = new URLSearchParams(window.location.hash.slice(1)).get('token');
    if (fragment) sessionStorage.setItem(key, fragment);
    window.history.replaceState(null, '', '/invitations/accept');
    const saved = fragment ?? sessionStorage.getItem(key);
    if (!saved) {
      queueMicrotask(() => {
        if (active)
          setError('This invitation link has no token. Open the link from your email again.');
      });
      return () => {
        active = false;
      };
    }
    queueMicrotask(() => {
      if (active) setToken(saved);
    });
    void inspectInvitation(saved)
      .then((result) => {
        if (active) setDetails(result);
      })
      .catch((cause: unknown) => {
        if (active)
          setError(cause instanceof Error ? cause.message : 'Could not inspect invitation.');
      });
    void authClient
      .getSession()
      .then((result) => {
        if (active && result.data?.user)
          setProfile({
            email: result.data.user.email,
            emailVerified: result.data.user.emailVerified,
          });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  async function accept() {
    setBusy(true);
    setError('');
    try {
      const accepted = await acceptInvitation(token);
      sessionStorage.removeItem(key);
      router.push(`/workspaces/${accepted.workspaceId}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not accept invitation.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <AuthShell
      title="Organization invitation"
      description="Review the workspace and the invited role before joining."
    >
      {!details && !error && <p role="status">Checking invitation…</p>}
      {details && (
        <div className="settings-card mt-6">
          <p className="text-lg font-semibold">{details.workspaceName ?? 'Invitation'}</p>
          <p className="mt-2">Status: {details.status.toLowerCase()}</p>
          {details.role && <p>Invited role: {details.role.toLowerCase()}</p>}
        </div>
      )}
      {profile && (
        <p className="mt-5 text-sm">
          Signed in as {profile.email}. If this is not the invited address,{' '}
          <button
            className="text-button"
            onClick={() => void authClient.signOut().then(() => router.push('/sign-in'))}
          >
            switch accounts
          </button>
          .
        </p>
      )}
      {details?.status === 'PENDING' && (
        <div className="mt-5 space-y-4">
          {!profile && (
            <p>Sign in or create an account with the invited email address, then verify it.</p>
          )}
          {profile?.emailVerified ? (
            <button className="primary-button" disabled={busy} onClick={() => void accept()}>
              {busy ? 'Accepting…' : 'Accept invitation'}
            </button>
          ) : profile ? (
            <p>
              Verify this address before accepting.{' '}
              <Link
                className="text-primary"
                href={`/verify-email?email=${encodeURIComponent(profile.email)}`}
              >
                Open email verification
              </Link>
            </p>
          ) : (
            <div className="flex gap-5">
              <Link href="/sign-in" className="text-primary">
                Sign in
              </Link>
              <Link href="/sign-up" className="text-primary">
                Create account
              </Link>
            </div>
          )}
        </div>
      )}
      {error && (
        <p className="form-error mt-5" role="alert">
          {error} <Link href="/">Return home</Link>
        </p>
      )}
      {details && details.status !== 'PENDING' && (
        <p className="mt-5">This invitation can no longer be accepted.</p>
      )}
    </AuthShell>
  );
}
