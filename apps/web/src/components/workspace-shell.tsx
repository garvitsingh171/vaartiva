'use client';
import { displayLabel } from '../lib/presentation';
import { openWorkspaceMeeting } from './meeting-launch';

import Link from 'next/link';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { listAllWorkspaces, type Workspace } from '../lib/workspace-api';
import { Icon } from './icon';
import { NotificationCenter } from './notification-center';

export type WorkspaceView =
  | 'home'
  | 'collaboration'
  | 'knowledge'
  | 'members'
  | 'settings'
  | 'integrations'
  | 'meetings'
  | 'new';

// A disclosure of ordinary links. Tab remains native, with optional arrow navigation.
function NavigationList({
  className,
  label,
  title,
  trigger,
  onOpen,
  children,
}: {
  className: string;
  label: string;
  title: string;
  trigger: ReactNode;
  onOpen?: () => void;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!expanded) return;
    function outside(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setExpanded(false);
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [expanded]);
  function show() {
    setExpanded(true);
    onOpen?.();
  }
  return (
    <div
      ref={root}
      className={className}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && expanded) {
          e.stopPropagation();
          setExpanded(false);
          button.current?.focus();
          return;
        }
        if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
        e.preventDefault();
        if (!expanded) show();
        const backwards = e.key === 'ArrowUp';
        const items = Array.from(
          e.currentTarget.querySelectorAll<HTMLElement>('[role="group"] :is(a,button:enabled)'),
        );
        const before = items.findIndex((item) => item === e.target);
        const next =
          before < 0
            ? backwards
              ? items.length - 1
              : 0
            : (before + (backwards ? -1 : 1) + items.length) % items.length;
        requestAnimationFrame(() => items[next]?.focus());
      }}
    >
      <button
        ref={button}
        type="button"
        className="menu-trigger"
        aria-label={label}
        title={title}
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => (expanded ? setExpanded(false) : show())}
      >
        {trigger}
      </button>
      <div
        id={id}
        role="group"
        aria-label={label}
        hidden={!expanded}
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest('a,button'))
            setExpanded(false);
        }}
      >
        {children}
      </div>
    </div>
  );
}

function WorkspacePicker({
  current,
  workspaces,
}: {
  current?: Workspace | null;
  workspaces?: Workspace[];
}) {
  const [options, setOptions] = useState<Workspace[]>();
  const [failed, setFailed] = useState(false);
  const list = workspaces ?? options;
  return (
    <NavigationList
      className="workspace-picker"
      title={current?.name ?? 'Workspaces'}
      label={current ? 'Switch workspace, ' + current.name : 'Choose workspace'}
      onOpen={() => {
        if (list) return;
        setFailed(false);
        void listAllWorkspaces()
          .then(setOptions)
          .catch(() => setFailed(true));
      }}
      trigger={
        <>
          <b aria-hidden="true">{current?.name.slice(0, 1).toUpperCase() ?? 'V'}</b>
          <span className="workspace-description">
            <span>{current?.name ?? 'Workspaces'}</span>
            {current && (
              <small>
                {current.type === 'PERSONAL' ? 'Personal' : 'Organization'} ·{' '}
                {displayLabel(current.role)}
              </small>
            )}
          </span>
          <Icon name="down" />
        </>
      }
    >
      {' '}
      {failed && !list ? (
        <p role="alert">Reopen to retry.</p>
      ) : !list ? (
        <p role="status">Loading workspaces…</p>
      ) : (
        list.map((space) => (
          <Link key={space.id} href={'/workspaces/' + space.id}>
            {space.name}
            <small>
              {space.type === 'PERSONAL' ? 'Personal' : 'Organization'}
              {space.id === current?.id ? ' · current' : ''}
            </small>
          </Link>
        ))
      )}
      <Link href="/workspaces/new" className="text-primary">
        + Create organization
      </Link>
    </NavigationList>
  );
}

export function WorkspaceShell({
  current,
  workspaces,
  view,
  children,
  signOut,
  displayName,
}: {
  displayName?: string;
  current?: Workspace | null;
  workspaces?: Workspace[];
  view: WorkspaceView;
  children: ReactNode;
  signOut?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [compact, setCompact] = useState(false);
  const search = useRef<HTMLDialogElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const root = '/workspaces/' + current?.id;
  const links = [
    ['home', 'Home', root, 'home'],
    ['meetings', 'Meetings', root + '/meetings', 'meetings'],
    ['collaboration', 'Tasks & files', root + '?view=collaboration', 'work'],
    ['knowledge', 'Knowledge', root + '?view=knowledge', 'knowledge'],
    ['members', 'Members', root + '/members', 'members'],
    ['settings', 'Workspace settings', root + '/settings', 'settings'],
  ] as const;
  const location =
    links.find(([key]) => key === (view === 'integrations' ? 'settings' : view))?.[1] ??
    'Workspaces';
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'k' &&
        search.current &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault();
        search.current.showModal();
      }
    }
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, []);
  const navigation = links
    .filter(([key]) => key !== 'members' || current?.type === 'ORGANIZATION')
    .map(([key, label, url, icon]) => (
      <Link
        key={key}
        href={url}
        aria-label={label}
        title={label}
        aria-current={(view === 'integrations' ? 'settings' : view) === key ? 'page' : undefined}
        onClick={() => setOpen(false)}
      >
        <Icon name={icon} />
        <span>{label}</span>
      </Link>
    ));
  return (
    <div
      className={compact ? 'app-shell compact' : 'app-shell'}
      data-view={view}
      onClickCapture={openWorkspaceMeeting}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        if (open && !(event.target instanceof Element && event.target.closest('dialog'))) {
          setOpen(false);
          toggle.current?.focus();
        }
      }}
    >
      <a className="skip-link" href="#content">
        Skip to content
      </a>
      <header className="app-bar">
        <button
          type="button"
          className="nav-toggle text-button"
          ref={toggle}
          aria-expanded={open}
          aria-controls="workspace-nav"
          aria-label={open ? 'Close navigation' : 'Open navigation'}
          title="Navigation"
          onClick={() => setOpen(!open)}
        >
          <Icon name={open ? 'close' : 'menu'} />
        </button>
        <button
          type="button"
          className="rail-toggle text-button"
          aria-controls="workspace-nav"
          aria-expanded={!compact}
          aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'}
          title={compact ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={() => setCompact(!compact)}
        >
          <Icon name="collapse" />
        </button>
        <div className="trail">
          {current && (
            <Link href={root} title={current.name}>
              {current.name}
            </Link>
          )}
          {current && <span aria-hidden="true">/</span>}
          <strong>{location}</strong>
        </div>
        {current && (
          <>
            <button
              type="button"
              title="Find a meeting (Ctrl or ⌘ K)"
              className="search-launch"
              aria-label="Find a meeting"
              onClick={() => search.current?.showModal()}
            >
              <Icon name="search" />
              <span>Find a meeting</span>
              <kbd>Ctrl / ⌘ K</kbd>
            </button>
            <dialog className="sheet finder" aria-label="Find a meeting" ref={search}>
              <form action={root + '/meetings'} role="search">
                <label htmlFor="quick-find">Find a meeting in {current.name}</label>
                <div className="flex gap-2 mt-2">
                  <input
                    autoFocus
                    type="search"
                    name="search"
                    id="quick-find"
                    placeholder="Meeting name"
                    maxLength={120}
                  />
                  <button className="primary-button">Search</button>
                </div>
              </form>
              <nav aria-label="Quick links">{navigation.slice(1, 4)}</nav>
              <button className="text-button" onClick={() => search.current?.close()}>
                Close
              </button>
            </dialog>
          </>
        )}
        <NotificationCenter />
        <NavigationList
          className="user-menu"
          label="Account menu"
          title={displayName || 'Account'}
          trigger={
            <>
              {displayName ? (
                displayName
                  .trim()
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((word) => Array.from(word)[0])
                  .join('')
                  .toUpperCase()
              ) : (
                <Icon name="user" />
              )}
            </>
          }
        >
          {' '}
          {displayName && <strong>{displayName}</strong>}
          <Link href="/settings">
            <Icon name="user" /> Account settings
          </Link>
          <Link href="/workspaces">
            <Icon name="home" />
            Workspaces
          </Link>
          {signOut}
        </NavigationList>
      </header>
      <aside id="workspace-nav" className={open ? 'rail rail-open' : 'rail'}>
        <Link
          className="brand"
          href={current ? root : '/workspaces'}
          aria-label="Vaartiva"
          title="Vaartiva"
        >
          <span>vaartiva</span>
        </Link>
        <WorkspacePicker current={current} workspaces={workspaces} />
        <nav aria-label="Workspace">
          {current ? (
            <>
              <span className="nav-group-title">Workspace</span>
              {navigation.slice(0, 4)}
              <div className="rail-manage">
                <span className="nav-group-title">Manage</span>
                {navigation.slice(4)}
              </div>
            </>
          ) : (
            <Link href="/workspaces" aria-label="Workspaces" title="Workspaces">
              <Icon name="home" />
              <span>Workspaces</span>
            </Link>
          )}
        </nav>
      </aside>
      <main id="content" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}

export function WorkspaceLoading({ message }: { message: string }) {
  return (
    <main className="settings-content">
      <p role="status">{message}</p>
      <div className="loading-lines" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
    </main>
  );
}
