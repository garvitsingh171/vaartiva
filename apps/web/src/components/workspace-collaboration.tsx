'use client';
import { useEffect, useState } from 'react';
import {
  listMeetings,
  getMeetingDetails,
  type Meeting,
  type MeetingDetails,
} from '../lib/meeting-api';
import { TaskBoard } from './task-board';
import { WorkspaceFiles } from './workspace-files';
export function WorkspaceCollaboration({ workspaceId }: { workspaceId: string }) {
  const [tab, setTab] = useState<'tasks' | 'files'>('tasks'),
    [meetings, setMeetings] = useState<Meeting[]>([]),
    [meetingId, setMeetingId] = useState(''),
    [details, setDetails] = useState<MeetingDetails | null>(null),
    [occurrenceId, setOccurrenceId] = useState(''),
    [error, setError] = useState('');
  useEffect(() => {
    const followAnchor = () => {
      if (location.hash === '#files') setTab('files');
      if (location.hash === '#tasks') setTab('tasks');
    };
    followAnchor();
    window.addEventListener('hashchange', followAnchor);
    return () => window.removeEventListener('hashchange', followAnchor);
  }, []);
  useEffect(() => {
    let active = true;
    listMeetings(workspaceId)
      .then((rows) => {
        if (active) setMeetings(rows);
      })
      .catch((cause) => {
        if (active)
          setError(cause instanceof Error ? cause.message : 'Meeting scopes unavailable.');
      });
    return () => {
      active = false;
    };
  }, [workspaceId]);
  useEffect(() => {
    if (!meetingId) return;
    let active = true;
    getMeetingDetails(meetingId)
      .then((row) => {
        if (active) setDetails(row);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Meeting scope unavailable.');
      });
    return () => {
      active = false;
    };
  }, [meetingId]);
  const current = details?.id === meetingId ? details : null,
    ready = !meetingId || Boolean(current && (!current.schedule || occurrenceId));
  const scope = {
    workspaceId,
    ...(meetingId ? { meetingId } : {}),
    ...(occurrenceId ? { occurrenceId } : {}),
  };
  return (
    <section className="mt-5 min-w-0" aria-label="Workspace collaboration">
      <div className="scope-toolbar">
        <div className="view-options" role="group" aria-label="Collaboration views">
          <button
            type="button"
            className="text-button"
            aria-pressed={tab === 'tasks'}
            onClick={() => setTab('tasks')}
          >
            Tasks
          </button>
          <button
            type="button"
            className="text-button"
            aria-pressed={tab === 'files'}
            onClick={() => setTab('files')}
          >
            Files
          </button>
        </div>
        <div className="artifact-filter mt-3 flex flex-wrap gap-3">
          <label>
            Resource scope
            <select
              aria-label="Resource scope"
              value={meetingId}
              onChange={(event) => {
                setMeetingId(event.target.value);
                setOccurrenceId('');
                setDetails(null);
                setError('');
              }}
            >
              <option value="">Workspace</option>
              {meetings.map((meeting) => (
                <option value={meeting.id} key={meeting.id}>
                  {meeting.title}
                </option>
              ))}
            </select>
          </label>
          {current?.schedule && (
            <label>
              Meeting occurrence
              <select
                aria-label="Meeting occurrence"
                value={occurrenceId}
                onChange={(event) => setOccurrenceId(event.target.value)}
              >
                <option value="">Choose occurrence</option>
                {current.occurrences?.map((occurrence) => (
                  <option key={occurrence.id} value={occurrence.id}>
                    {new Date(occurrence.startsAt).toLocaleString()} ·{' '}
                    {occurrence.status.toLowerCase()}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {error && (
          <p role="alert" className="form-error mt-2">
            {error}
          </p>
        )}
        {!ready && <p role="status">Choose an occurrence or wait for the meeting scope to load.</p>}
      </div>
      {ready &&
        (tab === 'tasks' ? (
          <TaskBoard key={`tasks:${meetingId}:${occurrenceId}`} {...scope} />
        ) : (
          <WorkspaceFiles key={`files:${meetingId}:${occurrenceId}`} {...scope} />
        ))}
    </section>
  );
}
