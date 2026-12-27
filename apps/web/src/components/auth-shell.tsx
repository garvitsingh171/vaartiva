import Link from 'next/link';
import type { ReactNode } from 'react';

export function AuthShell({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <main className="auth-layout">
      <div className="auth-scene">
        <Link href="/" className="brand">
          vaartiva
        </Link>
        <p aria-hidden="true">
          Meet together.
          <br />
          <em>Think together.</em>
        </p>
      </div>
      <section className="auth-card">
        <h1>{title}</h1>
        <p>{description}</p>
        {children}
      </section>
    </main>
  );
}
