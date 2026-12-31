import { randomUUID, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const digest = (value) => createHash('sha256').update(value).digest('hex');
function limit(value, minimum = 1) {
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < minimum || n > 100000000)
    throw new Error('Missing or invalid provider rate or budget in micro-USD.');
  return n;
}

// One bounded demo workspace. No credentials, workspace preferences or meeting consents are written.
export async function setupWorkspaceAI(client, database, workspace, env) {
  const project = env.ASSISTANT_OPENAI_PROJECT_ID;
  if (!/^proj_[a-zA-Z0-9_-]{1,95}$/.test(project) || !database || !workspace)
    throw new Error('Provide the project ID, database name and workspace UUID.');
  const budget = limit(env.AI_BUDGET_MICRO_USD, 2727);
  const voice = env.ASSISTANT_DEEPGRAM_SPEECH_MODEL || null;
  if (voice && !['flux-rohan-en', 'flux-rajesh-hi'].includes(voice))
    throw new Error('Select an English or Hindi Flux voice.');
  const speechRate = voice ? limit(env.AI_SPEECH_RATE_PER_MILLION) : null;
  const embedding = env.EMBEDDING_BUDGET_MICRO_USD ? limit(env.EMBEDDING_BUDGET_MICRO_USD) : null;
  const audio = env.TRANSCRIPTION_DAILY_MICRO_USD ? limit(env.TRANSCRIPTION_DAILY_MICRO_USD) : null;
  const mode = env.TRANSCRIPTION_MODE;
  if (audio && !['synthetic', 'production'].includes(mode))
    throw new Error('Choose a transcription mode.');
  const rate = audio ? limit(env.TRANSCRIPTION_COST_PER_MINUTE_MICRO_USD) : null;
  const deployment = randomUUID(),
    reference = 'workspace-' + deployment;
  const policy = 'APPROVED-GLOBAL-' + randomUUID();
  const result = { ASSISTANT_OPENAI_DEPLOYMENT_ID: deployment };
  const notice = [
    'OpenAI processes submitted text globally. Provider retention rules may apply.',
    voice && 'Deepgram receives public replies for speech synthesis.',
    audio && (mode === 'synthetic' ? 'Synthetic audio only.' : 'All participants must consent.'),
    audio && 'Deepgram Nova-3 processes microphone audio for transcription.',
  ]
    .filter(Boolean)
    .join(' ');
  const scope = {
    privateAssistantAllowed: env.AGENTS_ENABLED === 'true',
    publicAiAllowed: true,
    publicAiVoiceAllowed: Boolean(voice),
    publicAiMaxAgeSeconds: 900,
  };
  await client.query('BEGIN');
  try {
    const {
      rows: [identity],
    } = await client.query('SELECT current_database() AS name');
    if (identity.name !== database) throw new Error('Unexpected database.');
    const found = await client.query(
      'SELECT id FROM workspaces WHERE id=$1 AND closed_at IS NULL FOR UPDATE',
      [workspace],
    );
    if (
      !found.rowCount ||
      (
        await client.query('SELECT 1 FROM knowledge_governance_policies WHERE workspace_id=$1', [
          workspace,
        ])
      ).rowCount
    )
      throw new Error('Choose a fresh active workspace without an existing policy.');
    if (audio) {
      const id = randomUUID();
      await client.query(
        `INSERT INTO transcription_deployments
        (id,mode,approval_reference,expires_at,retention_seconds,reservation_seconds,rate_micro_usd,
         daily_micro_usd,workspace_daily_micro_usd,max_meetings,max_streams,max_workspace_streams,
         max_meeting_streams,max_meeting_audio_seconds,synthetic_audio_seconds)
         VALUES ($1,$2,$3,now()+interval '30 days',900,15,$4,$5,$5,1,6,6,6,3600,$6)`,
        [id, mode, reference, rate, audio, mode === 'synthetic' ? 300 : null],
      );
      Object.assign(scope, {
        liveTranscriptionAllowed: true,
        transcriptionMaxAgeSeconds: 900,
        managedDeepgram: {
          deploymentId: id,
          revoked: false,
          allowSavedTranscripts: true,
          notice,
          reference,
        },
      });
    }
    await client.query(
      `INSERT INTO assistant_provider_deployments
      (id,project_id,model,approval_reference,entitlement_reference,pricing_version,input_rate,output_rate,
      max_input_bytes,max_output_tokens,max_requests,budget_micro_usd,expires_at,speech_model,speech_rate)
      VALUES ($1,$2,'gpt-6-luna',$3,'operator-configured-unverified','standard-20261231',
       100000,500000,16000,2048,100,$4,now()+interval '30 days',$5,$6)`,
      [deployment, project, reference, budget, voice, speechRate],
    );
    await client.query(
      `INSERT INTO knowledge_governance_policies
      (workspace_id,version,approval_reference,notice,public_ai_provider_id,public_ai_max_age_seconds,
       approval_scope,transcription_provider_id,transcription_max_age_seconds)
      VALUES($1,$2,$3,$4,'openai',900,$5::jsonb,$6,$7)`,
      [
        workspace,
        policy,
        reference,
        notice,
        JSON.stringify(scope),
        audio ? 'deepgram' : null,
        audio ? 900 : null,
      ],
    );
    await client.query(
      `INSERT INTO assistant_provider_grants
      (deployment_id,workspace_id,meeting_id,policy_reference,approval_reference,max_requests,
       budget_micro_usd,meeting_micro_usd,user_micro_usd,speech_allowed)
      VALUES ($1,$2,NULL,$3,$3,100,$4,$4,$4,$5)`,
      [deployment, workspace, reference, budget, Boolean(voice)],
    );
    if (embedding) {
      const id = 'openai-small-1536-v1';
      const disclosure =
        'OpenAI processes authorized document chunks and approved search queries globally. Provider retention rules may apply.';
      await client.query(
        `INSERT INTO embedding_configurations
        (id,enabled,approved_policy_version,approval_reference,processing_notice,pricing_version,pricing_effective_at,
        pricing_reference,micro_usd_per_million_tokens,daily_micro_usd,monthly_micro_usd,processing_region,
        provider_project_id,expires_at,review_hash,retention_reference)
        VALUES($1,true,$2,$3,$4,'standard-20261231',now(),'https://openai.com/api/pricing/',20000,
        $5,$5,'global',$6,now()+interval '30 days',$7,$8)`,
        [
          id,
          policy,
          reference,
          disclosure,
          embedding,
          project,
          digest(JSON.stringify({ id, project, workspace, policy, embedding })),
          digest(disclosure),
        ],
      );
      await client.query(
        `INSERT INTO embedding_workspace_policies
        (workspace_id,configuration_id,approval_reference,queries_allowed,daily_micro_usd,monthly_micro_usd,policy_version)
        VALUES($1,$2,$3,true,$4,$4,$5)`,
        [workspace, id, reference, embedding, policy],
      );
      Object.assign(result, {
        EMBEDDING_APPROVED_POLICY_VERSION: policy,
        EMBEDDING_OPENAI_REGION: 'global',
        EMBEDDING_OPENAI_PROJECT_ID: project,
      });
    }
    // Text setup already creates an attributable deployment and grant pair.
    // Record the additional workspace scopes using the existing audit event types.
    const events = [];
    if (audio) events.push('workspace.transcription.approved');
    if (embedding) events.push('embedding.operator.grant');
    for (const event of events) {
      await client.query(
        `INSERT INTO security_events(event_type,actor_type,target_type,target_id,outcome,request_id,reason_code)
         VALUES($1,'SYSTEM','WORKSPACE',$2,'SUCCESS',$3,$4)`,
        [
          event,
          workspace,
          randomUUID(),
          'SETUP_' +
            digest(reference + event)
              .slice(0, 48)
              .toUpperCase(),
        ],
      );
    }
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  const [target, workspace] = process.argv.slice(2);
  const url = new URL(process.env.MIGRATION_DATABASE_URL);
  if (
    target !== url.host + url.pathname ||
    (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      url.searchParams.get('sslmode') !== 'verify-full')
  )
    throw new Error(
      'Specify the exact host[:port]/database and use verified TLS for remote hosts.',
    );
  const client = new pg.Client({ connectionString: url.href });
  try {
    await client.connect();
    console.info(
      JSON.stringify(
        await setupWorkspaceAI(
          client,
          decodeURIComponent(url.pathname.slice(1)),
          workspace,
          process.env,
        ),
      ),
    );
  } finally {
    await client.end();
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url))
  main().catch((error) => {
    console.error(
      error.constructor === Error
        ? error.message
        : 'Setup failed. Check target, permissions, rates and existing settings.',
    );
    process.exitCode = 1;
  });
