'use client';
import Link from 'next/link';
import { AuthShell } from '../components/auth-shell';

export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <AuthShell
      title="This page couldn’t load"
      description="Try again or return home to open another page."
    >
      <button className="primary-button" type="button" onClick={reset}>
        Try again
      </button>
      <Link className="text-button" href="/">
        Return home
      </Link>
    </AuthShell>
  );
}
