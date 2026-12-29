'use client';
import { MeetingKnowledgeSearch } from './meeting-knowledge-search';
import { Icon } from './icon';
import { useEffect, useState, type ReactNode } from 'react';

// Preserve editor state, live subscriptions and linked decision/task events while switching views.
export function MeetingWork({
  children,
  workspaceId,
  meetingId,
  transcriptTarget,
}: {
  workspaceId?: string;
  meetingId?: string;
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
      setView('Tasks');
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
  const groups = [
    { label: 'Preparation', tools: ['Agenda', 'Files'] },
    { label: 'Collaboration', tools: ['Notes', 'Whiteboard', 'Polls'] },
    { label: 'Outcomes', tools: ['Decisions', 'Tasks', 'Transcript'] },
    { label: 'Resources', tools: ['Knowledge'] },
  ]
    .map((group) => ({
      ...group,
      tools: group.tools.filter((key) =>
        key === 'Knowledge'
          ? workspaceId && meetingId
          : items.some(([id, node]) => id === key && node),
      ),
    }))
    .filter((group) => group.tools.length);
  const icons = {
    Agenda: 'notes',
    Files: 'folder',
    Notes: 'notes',
    Whiteboard: 'share',
    Polls: 'activity',
    Decisions: 'check',
    Tasks: 'work',
    Transcript: 'transcript',
    Knowledge: 'knowledge',
  } as const;
  return (
    <div className="meeting-work" id="meeting-work" tabIndex={-1} data-tool={view}>
      <div role="group" aria-label="Meeting work">
        <div className="view-options">
          <label className="meeting-section-picker">
            <span className="sr-only">Meeting section</span>
            <select value={view} onChange={(event) => setView(event.target.value)}>
              {groups.map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.tools.map((key) => (
                    <option key={key}>{key}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          {groups
            .flatMap((g) => g.tools)
            .map((key) => (
              <button
                type="button"
                className="text-button"
                key={key}
                aria-pressed={view === key}
                onClick={() => setView(key)}
              >
                <Icon name={icons[key as keyof typeof icons]} />
                {key}
              </button>
            ))}
        </div>
      </div>
      {view === 'Knowledge' && workspaceId && meetingId && (
        <section className="settings-card mt-4">
          <h3>Meeting knowledge</h3>
          <MeetingKnowledgeSearch
            openTool={setView}
            workspaceId={workspaceId}
            meetingId={meetingId}
          />
        </section>
      )}
      {items.map(([key, node]) => (
        <div key={key} hidden={view !== key}>
          {node}
        </div>
      ))}
    </div>
  );
}
