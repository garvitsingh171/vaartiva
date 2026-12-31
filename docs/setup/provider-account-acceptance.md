# Vaartiva provider account acceptance

Use the dedicated Deepgram Vaartiva project and the OpenAI Vaartiva Global project. Record the Deepgram project UUID and the OpenAI API project ID beginning with `proj_` in the private review. Verify account grants, Standard tier and current balances before execution.

| Trial | Scope | Gate before the first request |
| --- | --- | --- |
| Deepgram captions | India Nova-3 multilingual, two synthetic participants, temporary captions | Confirm project and key, regional routing, opt-out, contractual retention, concurrency and price |
| Deepgram saved transcription | India Nova-3 multilingual, fresh synthetic meeting, separate saved-text grant and consent | Repeat the India checks and approve saved text, readers, retention and deletion |
| OpenAI text | One Global Responses request with a built-in fictional question and fact | Confirm `gpt-6-luna`, Responses, Standard and the text key's permissions |
| OpenAI embeddings | One Global batch with three built-in fictional strings | Confirm `text-embedding-3-small`, Embeddings and the embedding key's permissions |
| OpenAI speech | One Global Realtime response with a built-in bilingual script and optional local WAV | Confirm `gpt-realtime-2.1-mini` and Realtime access for the speech key |
| Deepgram Flux speech | Future India voice through the separate Flux synthesis adapter | Confirm India Flux **TTS** and the chosen voice with Deepgram and approve a separate voice workflow |

OpenAI lists January 6, 2027 as the shutdown date for `gpt-4o-mini-tts`. The speech trial uses `gpt-realtime-2.1-mini`, so the existing key label and legacy model access are only a starting point. Captions continue to use Nova-3. Flux TTS and Flux speech recognition are separate products. [OpenAI speech guide](https://developers.openai.com/api/docs/guides/text-to-speech), [Deepgram model reference](https://developers.deepgram.com/docs/models-languages-overview)

### Key and entitlement checks

- In [Deepgram Console](https://console.deepgram.com/), open **Vaartiva → API Keys** and find `vaartiva-stt`. Confirm that it belongs to the reviewed Vaartiva project and has `usage:write`. A project admin can use the read-only project model inventory via `GET /v1/projects/{project_id}/models`. Use an authorized management identity for that lookup as needed. Ask Deepgram to confirm India access for Nova-3 multilingual and Flux TTS, exact project concurrency, India voice availability, improvement opt-out, retention and rate for each SKU. Published limits apply per project. [Key roles](https://developers.deepgram.com/guides/deep-dives/working-with-roles), [project models](https://developers.deepgram.com/reference/manage/projects/models/list), [rate limits](https://developers.deepgram.com/reference/api-rate-limits)
- A `usage:write` key can authenticate Deepgram inference on its own project when the project and endpoint permit the chosen SKU. The project owner can issue a separately labeled, expiring `vaartiva-flux` project key for independent rotation and usage attribution. The keys share the project balance and throughput limits. [Deepgram key creation](https://developers.deepgram.com/docs/create-additional-api-keys)
- In [OpenAI Platform](https://platform.openai.com/settings/organization/projects), select Vaartiva. Under project limits confirm all three exact models for the trials. Confirm key permissions for Responses, Embeddings and Realtime respectively. Set the intended least-privilege permissions and project spend notifications before approval. Configure spend alerts and verify whether the account exposes hard spend controls. Vaartiva enforces its own request and reservation caps. [OpenAI project controls](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform)
- The India workspace text adapter remains bound to the fixed India origin. Future deployment requires its own India processing project, entitlements, retention review, credentials and runtime grant. Keep the actual Global keys in the operator acceptance file only. India-only workspace data and activity stay outside the Global profile, including real audio, documents, meeting transcripts and personal information. [OpenAI residency](https://developers.openai.com/api/docs/guides/data-residency)

## OpenAI synthetic profile

### 1. Install and configure locally

From the repository root, use the repository's locked Bun and uv installs. Node 24 runs the operator command.

```bash
bun install --frozen-lockfile
(cd services/ai-worker && uv sync --locked)
test -e services/ai-worker/.env.acceptance || \
  install -m 600 services/ai-worker/.env.acceptance.example services/ai-worker/.env.acceptance
chmod 600 services/ai-worker/.env.acceptance
git check-ignore services/ai-worker/.env.acceptance
```

Open `services/ai-worker/.env.acceptance` in your editor. Paste the saved values in the following rows. Keep the file local, with mode `0600`. Populate the speech key after its Realtime access is confirmed. All values are read directly from the file. The shell and the regular worker do not need these variables.

| Variable | Value to paste |
| --- | --- |
| `OPENAI_TRIAL_PROJECT_ID` | The actual `proj_...` ID of the Global Vaartiva project |
| `OPENAI_TRIAL_ASSISTANT_API_KEY` | Saved `vaartiva-assistant` value |
| `OPENAI_TRIAL_EMBEDDING_API_KEY` | Saved `vaartiva-embedding` value |
| `OPENAI_TRIAL_SPEECH_API_KEY` | Saved `vaartiva-tts` value with confirmed Realtime scope |

Use a dedicated PostgreSQL instance on loopback with a database ending in `_acceptance` and a ledger owner login. This example uses a dedicated container and a named ledger volume on port 56452. Check that the port is free first. Save the resulting operator URL in your secret manager for subsequent sessions. Preserve the volume so used approval references survive restarts.

```bash
TRIAL_DB_PASSWORD="$(openssl rand -hex 24)"
export PROVIDER_TRIAL_DATABASE_URL="postgresql://vaartiva_trial:${TRIAL_DB_PASSWORD}@127.0.0.1:56452/vaartiva_acceptance"
POSTGRES_PASSWORD="$TRIAL_DB_PASSWORD" docker run -d --name vaartiva-provider-acceptance \
  -v vaartiva-provider-acceptance-ledger:/var/lib/postgresql/data \
  -p 127.0.0.1:56452:5432 \
  -e POSTGRES_USER=vaartiva_trial -e POSTGRES_PASSWORD \
  -e POSTGRES_DB=vaartiva_acceptance pgvector/pgvector:0.8.7-pg17
docker exec vaartiva-provider-acceptance pg_isready -U vaartiva_trial -d vaartiva_acceptance

docker exec -i vaartiva-provider-acceptance psql -v ON_ERROR_STOP=1 \
  -U vaartiva_trial -d vaartiva_acceptance < infra/postgres/provision-roles.sql
MIGRATION_DATABASE_URL="$PROVIDER_TRIAL_DATABASE_URL" bun run db:migrate:deploy
unset TRIAL_DB_PASSWORD
```

Wait for `pg_isready` to report that it is accepting connections before running provisioning. If the file or database already exists, keep it and use the appropriate existing operator owner credentials. Keep the database URL out of routine runtime configuration.

### 2. Preview the three independent plans

Prepare one JSON file per capability. This command builds all three under a private temp directory without a credential or provider call. Enter the same project ID and replace the pricing reference with the approved rate record. The two-hour example expiry can be shortened. The CLI requires the deadline to be in UTC, between one minute and 24 hours away.

```bash
TRIAL_DIR="$(mktemp -d /tmp/vaartiva-acceptance.XXXXXXXX)"
export TRIAL_DIR
read -r -p 'Global OpenAI project ID: ' OPENAI_PROJECT_FOR_PREVIEW
export OPENAI_PROJECT_FOR_PREVIEW
export OPENAI_TRIAL_PRICING_REF=approved-standard-tariffs-v1
python3 - <<'PY'
import datetime as dt
import json
import os
import pathlib

expiry = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M:%SZ")
rates = {"text": (250000, 750000), "embedding": (20000, 0), "speech": (600000, 20000000)}
for scope, (input_rate, output_rate) in rates.items():
    plan = dict(capability=scope, projectId=os.environ["OPENAI_PROJECT_FOR_PREVIEW"],
                budgetMicroUsd=1000000, inputRate=input_rate, outputRate=output_rate,
                pricingRef=os.environ["OPENAI_TRIAL_PRICING_REF"], expiresAt=expiry)
    (pathlib.Path(os.environ["TRIAL_DIR"]) / f"{scope}.json").write_text(json.dumps(plan))
PY
TRIAL_CLI=apps/api/scripts/configure-provider-acceptance.mjs
for capability in text embedding speech; do
  node "$TRIAL_CLI" preview --config "$TRIAL_DIR/$capability.json"
done
```

Rates are micro-USD per million tokens. The example reservations are 262,596 micro-USD for text, 492 for embeddings, and 81,920 for speech. The text estimate reserves at conservative long-context/cache-write rates, and the speech estimate includes the published audio output rate. All three reserve a conservative input envelope, and each operation uses one fixed small input and the configured output limit. Confirm the current contractual rates and raise the plan values when needed. The CLI rejects estimates exceeding the plan cap or $1. Review tax, other account usage and provider invoice terms independently. [Luna pricing](https://developers.openai.com/api/docs/models/gpt-6-luna), [embedding pricing](https://developers.openai.com/api/docs/models/text-embedding-3-small), [OpenAI pricing](https://developers.openai.com/api/docs/pricing)

### 3. Approve, run, verify and close each capability

For each later approved trial set `capability` to just one of `text`, `embedding`, or `speech`. Use a distinct reviewed reference every time. Copy that capability's exact `planHash` from its preview. Approve creates a short-lived ledger record and performs zero provider calls.

```bash
capability=text
read -r -p 'Independent approval reference: ' APPROVAL_REF
read -r -p 'Reviewed planHash: ' PLAN_HASH
node "$TRIAL_CLI" approve --config "$TRIAL_DIR/$capability.json" \
  --approval "$APPROVAL_REF" --confirm "$PLAN_HASH"
read -r -p 'Approved trialId: ' TRIAL_ID
node "$TRIAL_CLI" status --id "$TRIAL_ID"
```

Only after you authorize the actual paid request, execute the exact approved trial. For text and embeddings use the first command. For speech optionally use the second command in its place. Reusing a trial ID cannot create a second provider attempt.

```bash
node "$TRIAL_CLI" run --id "$TRIAL_ID" \
  --secrets-file services/ai-worker/.env.acceptance --execute

node "$TRIAL_CLI" run --id "$TRIAL_ID" \
  --secrets-file services/ai-worker/.env.acceptance --execute \
  --sample-file "$TRIAL_DIR/synthetic-speech.wav"
```

Verify `status --id "$TRIAL_ID"`. `PASSED` means the text answer matched, the synthetic embedding pair outranked the unrelated fixture, or valid speech PCM arrived within bounds. For speech, listen to the local WAV and check both languages and intelligibility. Check usage and charges separately in the matching OpenAI project. Preserve the trial ID, rate and review reference. `UNCERTAIN` includes errors or missing usage and consumes the approval and its reservation. Review billing and require new authorization before any later request.

Revoke an unused approval or close the trial once reviewed:

```bash
read -r -p 'Independent closeout reference: ' CLOSEOUT_REF
node "$TRIAL_CLI" revoke --id "$TRIAL_ID" --approval "$CLOSEOUT_REF"
node "$TRIAL_CLI" status --id "$TRIAL_ID"
```

Expiry or revocation prevents a new reservation. To stop a call already underway, stop the operator process and confirm the outcome in the provider dashboard. Disable or rotate the concerned project key if the operator must stop further use outside the runner. Retain the nonsecret status with the review according to policy. Stop the container when finished and preserve its ledger volume. Remove the generated WAV when no longer needed.

## Deepgram India captions and saved transcription

1. Set the new key only on the dedicated AI worker. Edit existing `services/ai-worker/.env` in place, preserving the existing secret and service configuration. Paste `vaartiva-stt` into `TRANSCRIPTION_DEEPGRAM_API_KEY` and use `chmod 600 services/ai-worker/.env` from the repository root. Leave both transcription switches off initially. Set `TRANSCRIPTION_DEEPGRAM_ENDPOINT=wss://api.in.deepgram.com/v1/listen`, `TRANSCRIPTION_MAX_STREAMS=2`, `TRANSCRIPTION_MAX_MEETINGS=1`, and `TRANSCRIPTION_RETRY_ATTEMPTS=1`. For a host-run worker set `TRANSCRIPTION_API_URL=http://127.0.0.1:5000` and `TRANSCRIPTION_LIVEKIT_URL=ws://127.0.0.1:7880`. Compose sets `http://api:5000` and `ws://livekit:7880` inside its network. The existing Ed25519 trust and matching `TRANSCRIPT_PRODUCER_KEY` are required. `TRANSCRIPT_GRANT_SECRET` belongs to the API.
2. Prepare the [canonical local development stack](../../infra/README.md#prerequisites-and-initial-setup) and apply the normal forward migrations. Run the commands below from the repository root. The wrapper changes to `apps/api` and reads the operator connection from `infra/.env`. Prepare a new fictional meeting with two verified members and no guests. Record the exact workspace UUID, deployment and grant review references. Keep transcript indexing, assistant context, recording and voice disabled for these trials.
3. Prepare two deployment JSON files, each with its own deadline and confirmed rate. Use `retentionSeconds: 900`, `reservationSeconds: 60`, `dailyMicroUsd: 1000000`, `workspaceDailyMicroUsd: 1000000`, `maxMeetings: 1`, `maxStreams: 2`, `maxWorkspaceStreams: 2`, `maxMeetingStreams: 2`, `maxMeetingAudioSeconds: 120` and `syntheticAudioSeconds: 120`. Set `rateMicroUsd` to the confirmed cost per audio minute including the provider's minimum billing and rounding. Set `expiresAt` to a future UTC time within 24 hours. The two lifetime blocks total twice the per-block rate. The operator rejects a synthetic deployment whose estimated lifetime reservation exceeds $1. The UTC day caps also apply.
4. For the captions grant use `{"retentionSeconds":600,"allowSavedTranscripts":false,"notice":"..."}`. Write an approved notice with India processing, fictional audio only, purpose, withdrawal, and deletion or contact instructions. Preview the deployment, then append `--apply` after approval. Copy the returned deployment ID, preview the grant, then append `--apply` only after the independent grant review.

```bash
dg_managed() (
  cd apps/api || exit
  NODE_ENV=development node --env-file=../../infra/.env scripts/configure-managed-deepgram.mjs "$@"
)
read -r -p 'Absolute deployment JSON path: ' DEPLOYMENT_JSON
read -r -p 'Absolute workspace grant JSON path: ' GRANT_JSON
read -r -p 'Local test workspace UUID: ' WORKSPACE_ID
read -r -p 'Separate deployment review reference: ' DEPLOYMENT_REF
read -r -p 'Separate workspace grant review reference: ' GRANT_REF
dg_managed deploy --mode synthetic --reference "$DEPLOYMENT_REF" --config "$DEPLOYMENT_JSON"
dg_managed deploy --mode synthetic --reference "$DEPLOYMENT_REF" --config "$DEPLOYMENT_JSON" --apply
read -r -p 'Approved deployment UUID: ' DEPLOYMENT_ID
dg_managed grant --mode synthetic --deployment "$DEPLOYMENT_ID" --workspace "$WORKSPACE_ID" \
  --reference "$GRANT_REF" --config "$GRANT_JSON"
dg_managed grant --mode synthetic --deployment "$DEPLOYMENT_ID" --workspace "$WORKSPACE_ID" \
  --reference "$GRANT_REF" --config "$GRANT_JSON" --apply
dg_managed status --mode synthetic --deployment "$DEPLOYMENT_ID"
```

5. After explicit approval to spend, set `TRANSCRIPTION_MANAGED_ENABLED=true` in both `apps/api/.env` and `services/ai-worker/.env`, and set `TRANSCRIPTION_ENABLED=true` in the worker. Use `AI_WORKER_INTERNAL_URL=http://127.0.0.1:8000` for host-run API/worker or keep the Compose-supplied worker service URL. Restart both dedicated local processes to load their settings, or recreate both Compose services with `docker compose --env-file infra/.env -f infra/compose.yaml up -d --no-deps --force-recreate api ai-worker`. Read the [signed worker counters](../../infra/README.md#local-deepgram-transcription-test) before requesting capture.
6. The workspace owner enables live captions in **Workspace settings → AI & Intelligence** and reviews and saves the new policy. In the test meeting the host selects **Meeting privacy → Transcription → Request transcription**. Confirm that one participant's consent alone yields zero streams. Both participants then individually choose **I agree to transcription → Confirm consent**. With no personal content, speak brief invented Hindi, English and Hinglish and select **Show captions**. Check interim and final captions, speaker attribution and immediate stop after withdrawal. End the room, verify stable submitted audio and zero active streams, check operator and Deepgram usage, and verify there is no saved transcript.
7. Close out that scope before testing saved transcription. Preview then apply a deployment revocation with a distinct reference. Repeat with a fresh deployment, deadline, meeting, reviews and grant JSON selecting `allowSavedTranscripts:true`. The owner separately enables saved transcripts, and every participant reconsents to the new policy. Verify authorized reads after reload, denial for a user outside the approved scope, configured expiry, and deletion through meeting controls. Preserve the scoped acceptance evidence without storing participant media in the evidence file.
8. For rollback, stop the host request, disable both managed flags and the worker transcription flag, restart the affected services and confirm zero live streams. Use the following preview and reviewed apply to close each deployment. Leave applied migrations in place. Saved data follows its approved retention and deletion policy.

```bash
read -r -p 'Independent revocation reference: ' REVOCATION_REF
dg_managed revoke-deployment --mode synthetic --deployment "$DEPLOYMENT_ID" --reference "$REVOCATION_REF"
dg_managed revoke-deployment --mode synthetic --deployment "$DEPLOYMENT_ID" --reference "$REVOCATION_REF" --apply
dg_managed status --mode synthetic --deployment "$DEPLOYMENT_ID"
```

For a future approved India voice deployment use `ASSISTANT_DEEPGRAM_SPEECH_API_KEY` and `ASSISTANT_DEEPGRAM_SPEECH_MODEL` in the worker, for example the reviewed `flux-rajesh-hi` voice. It also needs the separate India assistant deployment, workspace speech grant and playback policy from [AI provider operations](ai-provider-operations.md). Keep `ASSISTANT_VOICE_ENABLED=false` for the current Global account and all five trial workflows.


## On-device private read-aloud

A requester can select **Read aloud on this device** on a completed private
answer. In the meeting, mute the microphone and stop screen sharing first.
Playback uses a browser voice marked as local for English or Hindi. Install
the matching on-device voice through the operating system if needed. Verify
that closing the private panel, unmuting, starting screen share, deleting the
thread or losing its authorization stops playback. Listen with headphones
where others can hear the device. This uses the existing private answer and
needs no provider key. [Browser local-voice property](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesisVoice/localService)
