BEGIN;
-- This ledger is restricted to operators. Meeting and knowledge runtime roles
-- have neither a grant nor a function that can reserve a Global trial.
CREATE TABLE provider_acceptance_trials (
 id uuid PRIMARY KEY,
 capability varchar(12) NOT NULL CHECK (capability IN ('text','embedding','speech')),
 project_id varchar(100) NOT NULL CHECK (project_id ~ '^proj_[A-Za-z0-9_-]+$'),
 fixture_hash varchar(64) NOT NULL CHECK (fixture_hash ~ '^[0-9a-f]{64}$'),
 approval_hash varchar(64) NOT NULL UNIQUE,
 plan_hash varchar(64) NOT NULL,
 budget_micro_usd integer NOT NULL CHECK (budget_micro_usd BETWEEN 1 AND 1000000),
 reserved_micro_usd integer NOT NULL CHECK (reserved_micro_usd BETWEEN 1 AND budget_micro_usd),
 estimated_micro_usd integer CHECK (estimated_micro_usd BETWEEN 1 AND reserved_micro_usd),
 input_rate integer NOT NULL CHECK (input_rate BETWEEN 1 AND 1000000000),
 output_rate integer NOT NULL CHECK (output_rate BETWEEN 0 AND 1000000000),
 pricing_ref varchar(120) NOT NULL,
 expires_at timestamptz(6) NOT NULL,
 approved_at timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 reserved_at timestamptz(6),
 settled_at timestamptz(6),
 revoked_at timestamptz(6),
 revocation_hash varchar(64),
 observation jsonb,
 CHECK (expires_at>approved_at AND expires_at<=approved_at+interval '24 hours'),
 CHECK (settled_at IS NULL OR reserved_at IS NOT NULL)
);
ALTER TABLE provider_acceptance_trials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON provider_acceptance_trials FROM PUBLIC,vaartiva_app,vaartiva_auth,vaartiva_privacy,vaartiva_meeting_worker;
COMMIT;
