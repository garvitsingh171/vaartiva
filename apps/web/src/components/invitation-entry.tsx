'use client';
import { useId, useState } from 'react';
import { invitationPath } from '../lib/invitation-link';
import { useMeetingWindow } from './meeting-launch';
import { Icon } from './icon';

export function InvitationEntry() {
  const { blocked, launch, resetLaunch } = useMeetingWindow();
  const [invalid, setInvalid] = useState(false);
  const id = useId();
  return (
    <form
      className="form-stack"
      onSubmit={(event) => {
        event.preventDefault();
        const input = event.currentTarget.elements.namedItem('invitation');
        if (!(input instanceof HTMLInputElement)) return;
        const path = invitationPath(input.value.trim(), window.location.origin);
        if (!path) {
          setInvalid(true);
          input.focus();
          return;
        }
        // A new document is needed even when pasting into /join itself.
        if (window.location.pathname === '/join') {
          window.history.replaceState(null, '', path);
          window.location.reload();
        } else if (
          event.nativeEvent instanceof SubmitEvent &&
          event.nativeEvent.submitter?.getAttribute('name') === 'same-tab'
        )
          window.location.assign(path);
        else launch(path);
      }}
    >
      <label htmlFor={id}>Meeting invitation link</label>
      <input
        type="url"
        name="invitation"
        id={id}
        autoComplete="off"
        spellCheck={false}
        required
        placeholder="Paste the link from your host"
        onChange={() => {
          resetLaunch();
          setInvalid(false);
        }}
        aria-invalid={invalid}
        aria-describedby={invalid ? id + '-error' : undefined}
      />
      {invalid && (
        <p id={id + '-error'} className="form-error" role="alert">
          Paste a complete invitation link for this Vaartiva site, including the part after #.
        </p>
      )}
      <button type="submit" className="secondary-button">
        <Icon name="link" />
        Continue to meeting
      </button>
      {blocked && (
        <div role="alert">
          The meeting tab was blocked.{' '}
          <button type="submit" className="text-button" name="same-tab">
            Continue in this tab
          </button>
        </div>
      )}
    </form>
  );
}
