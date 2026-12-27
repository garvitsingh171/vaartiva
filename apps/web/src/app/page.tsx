import Link from 'next/link';
import { InvitationEntry } from '../components/invitation-entry';
import { Icon } from '../components/icon';

export default function HomePage() {
  return (
    <div className="entry">
      <header className="settings-header">
        <span className="brand">
          vaarti<span>va</span>
        </span>
        <nav className="flex items-center gap-3 text-sm">
          <Link className="text-button" href="/sign-in">
            Sign in
          </Link>
          <Link className="secondary-button" href="/sign-up">
            Create account
          </Link>
        </nav>
      </header>
      <main>
        <section className="entry-intro">
          <h1>
            Meet together.
            <br />
            <em>Think together.</em>
          </h1>
          <p>Bring your team, notes and decisions into one meeting space.</p>
          <Link className="primary-button" href="/workspaces">
            Open workspace <Icon name="arrow" />
          </Link>
        </section>
        <section className="entry-form">
          <h2>Join a meeting</h2>
          <p className="muted text-sm mt-2 mb-6">Check your devices before you enter.</p>
          <InvitationEntry />
        </section>
      </main>
      <div className="entry-art" aria-hidden="true" />
    </div>
  );
}
