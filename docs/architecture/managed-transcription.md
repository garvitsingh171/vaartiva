# Managed Deepgram activation

Managed activation applies to a reviewed deployment and specific workspaces. An
operator approves a deployment revision and then grants a workspace access to that
revision. The workspace owner enables live transcription and can separately enable
saved transcripts if the grant permits it. Host or co-host intent is specific to
the media session. Each participant gives their own consent to the current policy.
A new recurring occurrence needs its own intent and consent.

Capture uses verified microphone track identity, the current connection revision,
and the current registered host or admission for the occurrence. Every registered
participant with a current connection must be an active, email-verified workspace
member and must have granted consent. An active guest admission pauses the room.
Presence without consent, a device handoff, an expired admission, a replaced track,
or a withdrawn grant invalidates the applicable leases. Live captions are visible
only to registered participants authorized for the current occurrence. Admission
does not confer a durable meeting role or access to saved history.

The default managed setting provides temporary captions. Temporary final text
uses an unlogged PostgreSQL table with a live read window of up to 12 seconds
and the workspace age ceiling. The worker maintenance command purges expired
rows, and stream stop removes its temporary text. PostgreSQL memory and ephemeral
storage still handle the text. Saved mode uses the existing transcript ledger,
retention, deletion and retention-hold workflow. Changing saved mode versions the
processing policy and requires new consent. Disabling saved mode stops new durable
text writes. Previously saved and authorized history follows its existing expiry
and deletion workflow. Managed approval grants neither indexing nor other derived use.

## Runtime configuration

| Owner | Settings |
| --- | --- |
| API | `TRANSCRIPTION_MANAGED_ENABLED=true`, `AI_WORKER_INTERNAL_URL`, existing Ed25519 service signing settings, `TRANSCRIPT_PRODUCER_KEY`, `TRANSCRIPT_GRANT_SECRET` and existing LiveKit URLs and credentials |
| AI worker | `TRANSCRIPTION_MANAGED_ENABLED=true`, `TRANSCRIPTION_ENABLED=true`, `TRANSCRIPTION_DEEPGRAM_API_KEY`, `TRANSCRIPTION_DEEPGRAM_ENDPOINT=wss://api.in.deepgram.com/v1/listen`, `TRANSCRIPTION_API_URL`, `TRANSCRIPTION_LIVEKIT_URL`, the matching producer secret and API signing public key |
| Deployment operator | `NODE_ENV=development` and canonical local `MIGRATION_DATABASE_URL` for a synthetic deployment. Production requires `NODE_ENV=production` and `DEEPGRAM_OPERATOR_DATABASE_URL` with `sslmode=verify-full` and the authorized database owner identity. |

Runtime databases keep their existing restricted identities. Keep the operator
URL out of runtime environments and source control. Production requires HTTPS
API and WSS LiveKit callback origins. Worker bounds and timeouts are documented
in [the environment guide](../../infra/ENVIRONMENT.md). The worker opens
only the fixed India endpoint with Nova-3, `language=multi`, improvement opt-out,
linear16 mono at 16 kHz, 20 ms frames, interim results and 300 ms endpointing.
Its WebSocket refuses redirects and suppresses wire logs.

## Operator workflow

Record a separate authorization for each deployment, workspace grant and
revocation. Reference the reviewed processor agreement, approved workspace
notice, model and regional entitlement, opt-out, retention terms, billing
limit, quoted rate and the operator who reviewed them. Approval references
are mandatory for mutations and recorded as fingerprints in the system audit.
A workspace owner controls workspace preferences inside the approved scope.

Run these commands from the repository root. Use the canonical local migration
procedure before running the CLI. Commands shown below are previews. Append
`--apply` after checking each target and matching the reference to its review.
The apply result for `deploy` provides the deployment UUID.

```bash
cd apps/api
NODE_ENV=development node --env-file=../../infra/.env scripts/configure-managed-deepgram.mjs \
  deploy --mode synthetic --reference "$DEPLOYMENT_REVIEW" --config "$DEPLOYMENT_CONFIG_FILE"

NODE_ENV=development node --env-file=../../infra/.env scripts/configure-managed-deepgram.mjs \
  grant --mode synthetic --deployment "$DEPLOYMENT_ID" \
  --workspace 10c16617-cf93-4291-944f-df56361a6ad6 \
  --reference "$WORKSPACE_REVIEW" --config "$WORKSPACE_CONFIG_FILE"

NODE_ENV=development node --env-file=../../infra/.env scripts/configure-managed-deepgram.mjs \
  status --mode synthetic --deployment "$DEPLOYMENT_ID"
```

Use that workspace UUID only for the existing local **Vaartiva AI Testing**
organization. For an authorized production installation, use
`bun run --cwd apps/api ai:deepgram-managed` with `--mode production`, the
production operator environment and the reviewed production workspace UUID.
Each workspace needs a grant. Ordinary meetings inside a granted workspace need
no operator command.

The deployment config is a JSON object. Use these fields and reviewed values.

| Field | Value |
| --- | --- |
| `expiresAt` | UTC timestamp, e.g. `2030-01-02T12:00:00Z` format. Synthetic validity is at most 24 hours. Production validity is at most 366 days. |
| `retentionSeconds` | Maximum workspace retention, from 1 second to one year |
| `reservationSeconds` | Audio and wall-time block per attempted stream, from 1 to 600 seconds. Use 60 for the supervised test. |
| `rateMicroUsd` | Approved micro-USD per audio minute |
| `dailyMicroUsd`, `workspaceDailyMicroUsd` | Reviewed UTC-day deployment and workspace budgets. Both must cover at least one reservation. |
| `maxMeetings`, `maxStreams`, `maxWorkspaceStreams`, `maxMeetingStreams` | Concurrent meetings and streams. The per-meeting ceiling is currently six, with tighter reviewed values supported. Set all limits to match contract entitlement and measured worker capacity. |
| `maxMeetingAudioSeconds` | Cumulative reserved audio across streams for one media session, at most 86,400 seconds |
| `syntheticAudioSeconds` | Synthetic mode only. Set 300 or fewer for one reviewed test window. The CLI caps the sum of lifetime stream reservations at 1,000,000 micro-USD. |

The workspace config has exactly three fields. Set `retentionSeconds` within
the deployment limit, `allowSavedTranscripts` to the reviewed Boolean choice, and
`notice` to the reviewed text including purpose, withdrawal, and contact or
deletion instructions. Start the supervised test with saved transcripts disabled
unless the review explicitly includes saved text.

## Supervised local acceptance

For the Vaartiva project, use the [separately reviewed caption and saved-text trials](../setup/provider-account-acceptance.md#deepgram-india-captions-and-saved-transcription).

1. Have the owner invite a second registered test account from workspace
   **Members**. The second user verifies their email and accepts membership.
   Start a fresh instant or scheduled meeting with no guests. The older
   **Deepgram Transcription Acceptance Test** meeting has guest records from
   an earlier attempt. Use a new meeting to avoid that audience.
2. In **Workspace settings → AI & Intelligence**, confirm the Deepgram
   provider and notice. Turn on **Live captions and transcription**, choose any
   reviewed retention and select **Review and save → Confirm and save**.
3. Admit the second test account through the meeting lobby. Keep both
   microphones muted. In **Meeting privacy → Transcription**, the host chooses
   **Request transcription**. Have one person consent and confirm the room
   remains waiting. The second account reviews the same version and selects
   **I agree to transcription → Confirm consent**. Each user can separately use
   **Show captions**.
4. Check zero active streams before the test and record counters using the
   [signed local check](../../infra/README.md#local-deepgram-transcription-test).
   Speak invented Hindi, English and Hinglish examples for no more than
   45 seconds with two registered microphones. Record time to first interim
   and final in each browser and check speaker attribution and replacement.
   The existing browser poll interval is two seconds in the live view.
5. Revoke consent and confirm capture stops for the room. Stop the host request
   and end the meeting. Check zero active streams, stable submitted audio, and
   the operator `status` output. With one approval and a 300-second aggregate
   reservation ceiling, retries and silence remain within the reviewed PCM
   cap. Use a separate approval for a later test after reviewing its budget.
6. Check that caption-only text is absent from saved history. If saved mode is
   explicitly approved, test it using a separate policy version and fresh
   consent, then reload and test authorized read, expiry and host deletion.

## Spend, operations and rollback

PostgreSQL serializes managed reservations across replicas. A reservation is
idempotent by stream UUID and spends a full block even if connection or delivery
fails. Stream permits are at most one second and the worker independently
limits attempted PCM frames. Reservations are charged to their UTC day and
bounded by the approval deadline. Estimated reserved cost and acknowledged
audio are reported separately in operator `status`. Reconcile invoices with
Deepgram usage and contracted billing rules. Establish the external account
spend guard before activation.

Run the existing `knowledge:process` worker for retention maintenance. Use the
signed worker capability endpoint for per-process activity, audio counters,
first-caption latency samples and billing/rate-limit classifications. Worker
restart clears those process counters. Use the durable operator figures for
cross-worker estimates. If a worker stops, its stream authority expires.
Hosts use **Retry transcription start** to reconnect a current request.
Deployment-wide supervisor failover and multi-replica load acceptance remain
rollout checks.

For a release, run the forward migration with the deployment migration identity,
refresh generated Prisma and release the API, web and worker with the flags off.
Verify signed services and synthetic acceptance, then authorize the production
deployment and named workspaces. Keep the local two-person pilot separate.
For rollback, set `TRANSCRIPTION_MANAGED_ENABLED=false` in API and worker,
disable `TRANSCRIPTION_ENABLED` on the affected worker when needed, and revoke
the reviewed workspace or deployment through the operator command. A deployment
revocation invalidates every workspace envelope for that revision. Apply the
same CLI prefix with `revoke-workspace --workspace "$WORKSPACE_ID"` or
`revoke-deployment`, plus `--mode`, `--deployment`, a distinct `--reference`
and finally `--apply` after preview. Keep the forward migration in place.
Check for zero active streams and monitor retained records under their policy.
