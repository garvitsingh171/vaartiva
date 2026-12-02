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
      <section className="auth-intro">
        <Link href="/" className="brand">
          vaarti<span>va</span>
        </Link>
        <p className="eyebrow">Your space for better conversations</p>
        <h1>{title}</h1>
        <p>{description}</p>
      </section>
      <section className="auth-card">{children}</section>
    </main>
  );
}
