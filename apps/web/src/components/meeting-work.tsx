'use client';
import Link from 'next/link';
import { Icon } from './icon';
import { useEffect, useState, type ReactNode } from 'react';

// Preserve editor state, live subscriptions and linked decision/task events while switching views.
export function MeetingWork({
  children,
  workspaceId,
  transcriptTarget,
}: {
  workspaceId?: string;
  children: Partial<
    Record<
      'Agenda' | 'Notes' | 'Decisions' | 'Tasks' | 'Files' | 'Polls' | 'Whiteboard' | 'Transcript',
      ReactNode
    >
  >;
  transcriptTarget?: string;
}) {
  const [view, setView] = useState(transcriptTarget ? 'Transcript' : 'Agenda');
  const [lastSegment, setLastSegment] = useState(transcriptTarget);
  if (lastSegment !== transcriptTarget) {
    setLastSegment(transcriptTarget);
    if (transcriptTarget) setView('Transcript');
  }
  const hasTasks = Boolean(children.Tasks);
  const hasFiles = Boolean(children.Files);
  useEffect(() => {
    const showTarget = () => {
      const hash = window.location.hash;
      if ((hash === '#tasks' && hasTasks) || (hash === '#files' && hasFiles)) {
        setView(hash === '#tasks' ? 'Tasks' : 'Files');
      }
    };
    const showTask = () => {
      if (!hasTasks) return;
      setView((current) => (current === 'All' ? current : 'Tasks'));
      requestAnimationFrame(() =>
        document.getElementById('tasks')?.scrollIntoView({ block: 'start' }),
      );
    };
    showTarget();
    window.addEventListener('hashchange', showTarget);
    window.addEventListener('vaartiva:create-decision-task', showTask);
    return () => {
      window.removeEventListener('hashchange', showTarget);
      window.removeEventListener('vaartiva:create-decision-task', showTask);
    };
  }, [hasTasks, hasFiles]);
  const items = Object.entries(children);
  return (
    <div className="meeting-work" id="meeting-work" tabIndex={-1}>
      <div role="group" aria-label="Meeting work" className="view-options">
        <label className="meeting-section-picker">
          <span className="sr-only">Meeting section</span>
          <select value={view} onChange={(event) => setView(event.target.value)}>
            {[...Object.keys(children), 'All'].map((key) => (
              <option value={key} key={key}>
                {key === 'All' ? 'All sections' : key}
              </option>
            ))}
          </select>
        </label>
        {[...Object.keys(children), 'All'].map((key) => (
          <button
            type="button"
            className="text-button"
            key={key}
            aria-pressed={view === key}
            onClick={() => setView(key)}
          >
            {key}
          </button>
        ))}
        {workspaceId && (
          <Link
            href={'/workspaces/' + workspaceId + '?view=knowledge'}
            target="_blank"
            rel="noopener noreferrer"
            title="Open knowledge in another tab"
          >
            Knowledge <Icon name="external" />
          </Link>
        )}
      </div>
      {items.map(([key, node]) => (
        <div key={key} hidden={view !== 'All' && view !== key}>
          {node}
        </div>
      ))}
    </div>
  );
}
