'use client';
import { useState } from 'react';
import { updateMeetingMetadata, type MeetingDetails, type Meeting } from '../lib/meeting-api';
import { BusinessRequestError } from '../lib/account-api';
import { SurfaceDialog } from './surface-dialog';
export function MeetingMetadataEditor({
  meeting,
  onSaved,
}: {
  meeting: MeetingDetails;
  onSaved: (updated: Meeting) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  return (
    <>
      <button
        className="secondary-button"
        type="button"
        onClick={() => {
          setOpen(true);
          setError('');
          setConflict(false);
        }}
        aria-haspopup="dialog"
      >
        Edit details
      </button>
      {open && (
        <SurfaceDialog label="Edit meeting" busy={busy} onDismiss={() => setOpen(false)}>
          <h2>Edit meeting</h2>
          <form
            className="form-stack mt-4"
            onSubmit={async (event) => {
              event.preventDefault();
              if (busy || conflict) return;
              const values = new FormData(event.currentTarget);
              const title = String(values.get('title')).trim();
              if (!title) {
                setError('Enter a title.');
                return;
              }
              setBusy(true);
              setError('');
              try {
                onSaved(
                  await updateMeetingMetadata(
                    meeting,
                    title,
                    String(values.get('description')).trim() || null,
                  ),
                );
                setOpen(false);
              } catch (cause) {
                setConflict(cause instanceof BusinessRequestError && cause.status === 409);
                setError(cause instanceof Error ? cause.message : 'Could not update this meeting.');
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              Meeting title
              <input required name="title" maxLength={200} defaultValue={meeting.title} />
            </label>
            <label>
              Description
              <textarea
                name="description"
                maxLength={5000}
                defaultValue={meeting.description ?? ''}
                rows={5}
              />
            </label>
            {error && (
              <p role="alert" className="form-error">
                {error}
              </p>
            )}
            {conflict ? (
              <button
                type="button"
                className="secondary-button"
                onClick={() => window.location.reload()}
              >
                Discard edits and reload current details
              </button>
            ) : (
              <button className="primary-button" disabled={busy}>
                {busy ? 'Saving…' : 'Save details'}
              </button>
            )}
          </form>
        </SurfaceDialog>
      )}
    </>
  );
}
