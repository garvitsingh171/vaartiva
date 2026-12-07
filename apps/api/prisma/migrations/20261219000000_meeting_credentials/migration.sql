BEGIN;

-- Historical rooms remain readable. They have no recoverable creation credentials.
ALTER TABLE meetings
  ADD COLUMN public_meeting_id varchar(12),
  ADD COLUMN invitation_token_digest varchar(64),
  ADD COLUMN requires_passcode boolean NOT NULL DEFAULT false,
  ADD COLUMN passcode_hash text;
ALTER TABLE meetings ADD CONSTRAINT meetings_public_id_format
  CHECK (public_meeting_id IS NULL OR public_meeting_id ~ '^[0-9]{12}$');
ALTER TABLE meetings ADD CONSTRAINT meetings_invitation_digest_format
  CHECK (invitation_token_digest IS NULL OR invitation_token_digest ~ '^[0-9a-f]{64}$');
ALTER TABLE meetings ADD CONSTRAINT meetings_passcode_consistent
  CHECK (requires_passcode = (passcode_hash IS NOT NULL));
CREATE UNIQUE INDEX meetings_public_meeting_id_uq ON meetings(public_meeting_id);
CREATE UNIQUE INDEX meetings_invitation_token_digest_uq ON meetings(invitation_token_digest);

-- Ordinary business reads cannot accidentally select the stored verifiers.
REVOKE SELECT ON meetings FROM vaartiva_app;
GRANT SELECT (id,workspace_id,created_by_membership_id,title,description,status,version,
  scheduled_at,started_at,ended_at,created_at,updated_at,public_meeting_id,requires_passcode)
  ON meetings TO vaartiva_app;

GRANT INSERT (public_meeting_id,invitation_token_digest,requires_passcode,passcode_hash)
  ON meetings TO vaartiva_app;

DROP POLICY meetings_create ON meetings;
CREATE POLICY meetings_create ON meetings FOR INSERT TO vaartiva_app WITH CHECK (
  current_setting('vaartiva.purpose',true) = 'meeting_create'
  AND id = public.vaartiva_meeting_scope()
  AND workspace_id = public.vaartiva_workspace_scope()
  AND status = 'SCHEDULED' AND version = 1
  AND started_at IS NULL AND ended_at IS NULL
  AND public_meeting_id IS NOT NULL AND invitation_token_digest IS NOT NULL
  AND public.vaartiva_can_create_meeting(workspace_id,created_by_membership_id)
);

COMMIT;
