import Link from 'next/link';
import { AuthShell } from '../components/auth-shell';

export default function NotFound() {
  return (
    <AuthShell
      title="Page not found"
      description="Check the address or return home to open your workspace."
    >
      <Link className="primary-button" href="/">
        Return to Vaartiva
      </Link>
    </AuthShell>
  );
}
