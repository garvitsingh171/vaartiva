'use client';

import { displayLabel } from '../lib/presentation';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { Icon } from './icon';
import { WorkspaceShell, WorkspaceLoading } from './workspace-shell';

import { useRouter } from 'next/navigation';
import { authClient } from '../lib/auth-client';

import { MeetingExperience } from './meeting-experience';
import { accountRequest, type Profile } from '../lib/account-api';
import {
  createOrganization,
  getWorkspace,
  initializePersonalWorkspace,
  listAllWorkspaces,
  rememberWorkspace,
  restoreSelectedWorkspace,
  saveWorkspaceName,
  selectedWorkspaceKey,
  type Workspace,
} from '../lib/workspace-api';

const loading = () => (
  <p role="status" className="mt-5">
    Loading view…
  </p>
);
const KnowledgeLibrary = dynamic(
  () => import('./knowledge-library').then((m) => m.KnowledgeLibrary),
  { loading },
);
const WorkspaceCollaboration = dynamic(
  () => import('./workspace-collaboration').then((m) => m.WorkspaceCollaboration),
  { loading },
);
const IntegrationManagement = dynamic(
  () => import('./integration-management').then((m) => m.IntegrationManagement),
  { loading },
);
const WorkspaceAiSettings = dynamic(
  () => import('./workspace-ai-settings').then((m) => m.WorkspaceAiSettings),
  { loading },
);
type Mode = 'index' | 'new' | 'detail' | 'settings';
type Loaded = {
  routeKey: string;
  profile: Profile;
  workspaces: Workspace[];
  current: Workspace | null;
};

export function WorkspaceExperience({
  mode,
  workspaceId,
  section = 'home',
}: {
  mode: Mode;
  workspaceId?: string;
  section?: 'home' | 'collaboration' | 'knowledge' | 'integrations' | 'ai';
}) {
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
        rememberWorkspace(profile.id, selected.id);
        router.replace(`/workspaces/${selected.id}`);
        return;
      }
      const current = workspaceId ? await getWorkspace(workspaceId) : null;
      if (!active) return;
      if (current) {
        rememberWorkspace(profile.id, current.id);
        setName(current.name);
        if (
          mode === 'detail' &&
          new URLSearchParams(window.location.search).get('created') === '1' &&
          current.type === 'ORGANIZATION' &&
          current.role === 'OWNER'
        ) {
          setNotice(
            'You’re the owner of ' +
              current.name +
              '. Invite teammates from Members or create your first meeting.',
          );
          window.history.replaceState(null, '', window.location.pathname);
        }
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

  useEffect(() => {
    if (mode !== 'detail' || section !== 'home') return;
    // Older links and API evidence references point to anchors on the original home page.
    const followAnchor = () => {
      const hash = window.location.hash;
      if (hash === '#knowledge-library-heading') {
        router.replace('?view=knowledge' + hash);
      } else if (hash === '#files' || hash === '#tasks') {
        router.replace('?view=collaboration' + hash);
      }
    };
    followAnchor();
    window.addEventListener('hashchange', followAnchor);
    return () => window.removeEventListener('hashchange', followAnchor);
  }, [mode, section, router]);

  const data = loaded?.routeKey === routeKey ? loaded : null;
  const current = data?.current;
  const previous =
    mode === 'new' && data ? restoreSelectedWorkspace(data.profile.id, data.workspaces) : undefined;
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

  if (!data && !error) return <WorkspaceLoading message="Loading your workspace…" />;
  const view =
    mode === 'detail'
      ? section === 'ai'
        ? 'home'
        : section
      : mode === 'settings' && section === 'integrations'
        ? 'integrations'
        : mode === 'new'
          ? 'new'
          : 'settings';
  return (
    <WorkspaceShell
      current={current ?? previous}
      workspaces={data?.workspaces}
      view={view}
      displayName={data?.profile.displayName}
      signOut={
        data && (
          <button
            type="button"
            disabled={busy}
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
        )
      }
    >
      {error && (
        <div className="form-error mb-4" role="alert">
          {error} {!data && <Link href="/workspaces">Open your workspaces</Link>}
        </div>
      )}
      {notice && (
        <p className="form-success mb-4" role="status">
          {notice}
        </p>
      )}
      {data && mode === 'new' && (
        <section className="create-organization">
          <Icon name="members" />
          <h1 className="mb-3">Create an organization</h1>
          <p className="mb-7 text-muted-foreground">
            Invite teammates, schedule meetings and share documents in a workspace you own.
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
                rememberWorkspace(data.profile.id, created.id);
                router.push('/workspaces/' + created.id + '?created=1');
              });
            }}
          >
            <label htmlFor="organization-name">Organization name</label>
            <input
              id="organization-name"
              placeholder="Example Studio"
              required
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <div className="flex flex-wrap items-center gap-5">
              <button type="submit" className="primary-button" disabled={busy}>
                {busy ? 'Creating…' : 'Create organization'}
              </button>
              <Link href={previous ? '/workspaces/' + previous.id : '/workspaces'}>Cancel</Link>
            </div>
          </form>
        </section>
      )}

      {current && data && (
        <>
          {view === 'home' && (
            <>
              <MeetingExperience
                workspaceId={current.id}
                workspaceName={current.name}
                displayName={data.profile.displayName}
                canCreate={canRename}
              />
            </>
          )}
          {view === 'collaboration' && (
            <>
              <h1>Tasks &amp; files</h1>
              <WorkspaceCollaboration workspaceId={current.id} />
            </>
          )}
          {view === 'knowledge' && (
            <KnowledgeLibrary
              key={current.id}
              workspaceId={current.id}
              canManageWorkspace={current.type === 'ORGANIZATION' && canRename}
            />
          )}
          {mode === 'settings' && (
            <nav className="workspace-settings-nav" aria-label="Workspace settings">
              <Link
                href={`/workspaces/${current.id}/settings`}
                aria-current={section === 'home' ? 'page' : undefined}
              >
                <Icon name="settings" /> General
              </Link>
              <Link
                href={`/workspaces/${current.id}/settings?view=ai`}
                aria-current={section === 'ai' ? 'page' : undefined}
              >
                <Icon name="ai" /> AI &amp; Intelligence
              </Link>
              <Link
                href={`/workspaces/${current.id}/settings?view=integrations`}
                aria-current={section === 'integrations' ? 'page' : undefined}
              >
                <Icon name="integrations" /> Integrations
              </Link>
            </nav>
          )}
          {mode === 'settings' && section === 'ai' && (
            <WorkspaceAiSettings key={current.id} workspaceId={current.id} />
          )}
          {view === 'integrations' && (
            <>
              <h1>Integrations</h1>
              <IntegrationManagement workspaceId={current.id} />
            </>
          )}
          {view === 'settings' && section !== 'ai' && (
            <>
              <header className="collection-head">
                <div>
                  <h1>Workspace settings</h1>
                  <p>Manage the identity, AI preferences and integrations of {current.name}.</p>
                </div>
              </header>
              <div className="workspace-properties">
                <dl className="mb-7 grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-muted-foreground">Type</dt>
                    <dd>{current.type === 'PERSONAL' ? 'Personal' : 'Organization'}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Your role</dt>
                    <dd>{displayLabel(current.role)}</dd>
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
              <Link
                className="text-button mt-4"
                href={'/workspaces/' + current.id + '/settings?view=integrations'}
              >
                Manage integrations and approvals
              </Link>
            </>
          )}
        </>
      )}
    </WorkspaceShell>
  );
}
