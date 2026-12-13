'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { KnowledgeLibrary } from './knowledge-library';
import { NotificationCenter, ActivityFeed } from './notification-center';
import { useRouter } from 'next/navigation';
import { authClient } from '../lib/auth-client';
import { WorkspaceCollaboration } from './workspace-collaboration';
import { MeetingExperience } from './meeting-experience';
import { accountRequest, type Profile } from '../lib/account-api';
import {
  createOrganization,
  getWorkspace,
  initializePersonalWorkspace,
  listAllWorkspaces,
  restoreSelectedWorkspace,
  saveWorkspaceName,
  selectedWorkspaceKey,
  type Workspace,
} from '../lib/workspace-api';

type Mode = 'index' | 'new' | 'detail' | 'settings';
type Loaded = {
  routeKey: string;
  profile: Profile;
  workspaces: Workspace[];
  current: Workspace | null;
};

export function WorkspaceExperience({ mode, workspaceId }: { mode: Mode; workspaceId?: string }) {
  const router = useRouter();
  const routeKey = `${mode}:${workspaceId ?? ''}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  useEffect(() => {
    let active = true;
    async function load() {
      const [profile] = await Promise.all([
        accountRequest<Profile>(''),
        initializePersonalWorkspace(),
      ]);
      const workspaces = await listAllWorkspaces();
      if (!active) return;
      if (mode === 'index') {
        const selected = restoreSelectedWorkspace(profile.id, workspaces);
        if (!selected) throw new Error('No accessible workspace was found. Try again.');
        localStorage.setItem(selectedWorkspaceKey(profile.id), selected.id);
        router.replace(`/workspaces/${selected.id}`);
        return;
      }
      const current = workspaceId ? await getWorkspace(workspaceId) : null;
      if (!active) return;
      if (current) {
        localStorage.setItem(selectedWorkspaceKey(profile.id), current.id);
        setName(current.name);
      }
      setLoaded({ routeKey, profile, workspaces, current });
    }
    load().catch((cause: unknown) => {
      if (!active) return;
      if (workspaceId) {
        // A revoked or invalid selection should not be restored on the next visit.
        accountRequest<Profile>('')
          .then((profile) => {
            if (localStorage.getItem(selectedWorkspaceKey(profile.id)) === workspaceId) {
              localStorage.removeItem(selectedWorkspaceKey(profile.id));
            }
          })
          .catch(() => undefined);
      }
      setError(cause instanceof Error ? cause.message : 'Could not load workspaces.');
    });
    return () => {
      active = false;
    };
  }, [mode, workspaceId, routeKey, router]);

  const data = loaded?.routeKey === routeKey ? loaded : null;
  const current = data?.current;
  const canRename =
    current?.role === 'OWNER' || (current?.type === 'ORGANIZATION' && current?.role === 'ADMIN');

  async function submit(work: () => Promise<void>) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Please try again.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen">
      <header className="border-b border-border px-5 py-5 sm:px-8">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4">
          <Link href="/" className="brand">
            vaarti<span>va</span>
          </Link>
          <nav className="flex items-center gap-5 text-sm" aria-label="Account navigation">
            <NotificationCenter />
            <Link href="/settings">Account settings</Link>
            <button
              type="button"
              className="text-button"
              onClick={() =>
                submit(async () => {
                  const result = await authClient.signOut();
                  if (result.error) throw new Error(result.error.message || 'Could not sign out.');
                  router.push('/sign-in');
                })
              }
            >
              Sign out
            </button>
          </nav>
        </div>
      </header>
      <div className="mx-auto grid max-w-5xl gap-8 px-5 py-10 sm:px-8 md:grid-cols-[240px_minmax(0,1fr)]">
        <aside aria-label="Workspace navigation">
          <h2 className="mb-3 text-xs font-bold uppercase tracking-widest text-muted-foreground">
            Workspaces
          </h2>
          {data ? (
            <>
              <label className="form-stack text-sm font-semibold" htmlFor="workspace-switcher">
                Current workspace
              </label>
              <select
                id="workspace-switcher"
                className="mt-2 w-full rounded-lg border border-border bg-surface p-3"
                value={current?.id ?? ''}
                onChange={(event) => {
                  const id = event.target.value;
                  if (id) router.push(`/workspaces/${id}`);
                }}
              >
                <option value="" disabled>
                  Select a workspace
                </option>
                <optgroup label="Personal">
                  {data.workspaces
                    .filter((workspace) => workspace.type === 'PERSONAL')
                    .map((workspace) => (
                      <option key={workspace.id} value={workspace.id}>
                        {workspace.name}
                      </option>
                    ))}
                </optgroup>
                <optgroup label="Organizations">
                  {data.workspaces
                    .filter((workspace) => workspace.type === 'ORGANIZATION')
                    .map((workspace) => (
                      <option key={workspace.id} value={workspace.id}>
                        {workspace.name}
                      </option>
                    ))}
                </optgroup>
              </select>
              <ul className="mt-5 space-y-1 text-sm">
                {data.workspaces.map((workspace) => (
                  <li key={workspace.id}>
                    <Link
                      className="block break-words rounded-lg px-3 py-2 hover:bg-raised"
                      aria-current={current?.id === workspace.id ? 'page' : undefined}
                      href={`/workspaces/${workspace.id}`}
                    >
                      <span className="mr-2 text-muted-foreground">
                        {workspace.type === 'PERSONAL' ? 'Personal' : 'Organization'}
                      </span>
                      {workspace.name}
                    </Link>
                  </li>
                ))}
              </ul>
              {data.workspaces.every((workspace) => workspace.type !== 'ORGANIZATION') && (
                <p className="mt-4 text-sm text-muted-foreground">No organizations yet.</p>
              )}
              <Link
                className="mt-5 inline-block text-sm font-semibold text-primary"
                href="/workspaces/new"
              >
                + Create organization
              </Link>
            </>
          ) : (
            <p role="status" className="text-sm text-muted-foreground">
              Loading workspaces…
            </p>
          )}
        </aside>
        <section className="min-w-0" aria-live="polite">
          {error && (
            <div className="form-error" role="alert">
              {error}{' '}
              <Link href="/workspaces" className="underline">
                Open your workspaces
              </Link>
            </div>
          )}
          {notice && (
            <p className="form-success" role="status">
              {notice}
            </p>
          )}
          {!data && !error && <p role="status">Loading your workspace…</p>}
          {data && mode === 'new' && (
            <>
              <p className="eyebrow mt-0">New workspace</p>
              <h1 className="mb-3 text-3xl font-semibold tracking-tight">Create an organization</h1>
              <p className="mb-7 text-muted-foreground">
                Create a shared workspace for your team. You will be its owner.
              </p>
              <form
                className="form-stack settings-card"
                onSubmit={(event) => {
                  event.preventDefault();
                  const trimmed = name.trim();
                  if (!trimmed || Array.from(trimmed).length > 100) {
                    setError('Enter a name of 1 to 100 characters.');
                    return;
                  }
                  submit(async () => {
                    const created = await createOrganization(trimmed);
                    localStorage.setItem(selectedWorkspaceKey(data.profile.id), created.id);
                    router.push(`/workspaces/${created.id}`);
                  });
                }}
              >
                <label htmlFor="organization-name">Organization name</label>
                <input
                  id="organization-name"
                  required
                  maxLength={100}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
                <div className="flex flex-wrap items-center gap-5">
                  <button type="submit" className="primary-button" disabled={busy}>
                    {busy ? 'Creating…' : 'Create organization'}
                  </button>
                  <Link href="/workspaces">Cancel</Link>
                </div>
              </form>
            </>
          )}
          {data && current && mode === 'detail' && (
            <>
              <p className="eyebrow mt-0">
                {current.type === 'PERSONAL' ? 'Personal workspace' : 'Organization workspace'}
              </p>
              <h1 className="break-words text-4xl font-semibold tracking-tight">{current.name}</h1>
              <p className="mt-3 text-muted-foreground">Your role: {current.role.toLowerCase()}</p>
              {current.type === 'ORGANIZATION' && (
                <Link
                  className="mt-5 inline-block font-semibold text-primary"
                  href={`/workspaces/${current.id}/members`}
                >
                  Members and invitations
                </Link>
              )}
              <div className="settings-card mt-8">
                <h2 className="mb-2 text-xl font-semibold">Workspace</h2>
                <p className="text-muted-foreground">
                  Your workspace settings and meeting tools are available here.
                </p>
                <Link
                  className="mt-5 inline-block font-semibold text-primary"
                  href={`/workspaces/${current.id}/settings`}
                >
                  Workspace settings
                </Link>
              </div>
              <KnowledgeLibrary
                key={`knowledge-${current.id}`}
                workspaceId={current.id}
                canManageWorkspace={current.type === 'ORGANIZATION' && canRename}
              />
              <ActivityFeed key={`activity-${current.id}`} workspaceId={current.id} />
              <WorkspaceCollaboration key={current.id} workspaceId={current.id} />
              <MeetingExperience
                key={current.id}
                workspaceId={current.id}
                workspaceName={current.name}
                canCreate={canRename}
              />
            </>
          )}
          {data && current && mode === 'settings' && (
            <>
              <Link className="text-sm text-primary" href={`/workspaces/${current.id}`}>
                ← Back to workspace
              </Link>
              <h1 className="mb-6 mt-4 text-3xl font-semibold tracking-tight">
                Workspace settings
              </h1>
              <div className="settings-card">
                <dl className="mb-7 grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-muted-foreground">Type</dt>
                    <dd>{current.type === 'PERSONAL' ? 'Personal' : 'Organization'}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Your role</dt>
                    <dd>{current.role}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Created</dt>
                    <dd>{new Date(current.createdAt).toLocaleDateString()}</dd>
                  </div>
                </dl>
                <form
                  className="form-stack"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const trimmed = name.trim();
                    if (!trimmed || Array.from(trimmed).length > 100) {
                      setError('Enter a name of 1 to 100 characters.');
                      return;
                    }
                    submit(async () => {
                      const updated = await saveWorkspaceName(current.id, trimmed);
                      setLoaded({
                        ...data,
                        current: updated,
                        workspaces: data.workspaces.map((item) =>
                          item.id === updated.id ? updated : item,
                        ),
                      });
                      setName(updated.name);
                      setNotice('Workspace name saved.');
                    });
                  }}
                >
                  <label htmlFor="workspace-name">Workspace name</label>
                  <input
                    id="workspace-name"
                    required
                    maxLength={100}
                    readOnly={!canRename}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                  {canRename && (
                    <button
                      type="submit"
                      className="primary-button"
                      disabled={busy || name.trim() === current.name}
                    >
                      {busy ? 'Saving…' : 'Save name'}
                    </button>
                  )}
                  {!canRename && (
                    <p className="text-sm text-muted-foreground">
                      Only workspace owners and organization admins can rename this workspace.
                    </p>
                  )}
                </form>
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
