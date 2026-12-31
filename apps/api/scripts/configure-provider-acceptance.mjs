import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs, parseEnv } from 'node:util';
import { resolve } from 'node:path';
import pg from 'pg';

const worker = fileURLToPath(new URL('../../../services/ai-worker/', import.meta.url));
const fixture = new URL(
  '../../../services/ai-worker/evaluation/provider-trial-v1.json',
  import.meta.url,
);
const reference = /^[A-Za-z0-9][A-Za-z0-9._-]{2,119}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const maxBudget = 1_000_000;
const secretNames = {
  text: 'OPENAI_TRIAL_ASSISTANT_API_KEY',
  embedding: 'OPENAI_TRIAL_EMBEDDING_API_KEY',
  speech: 'OPENAI_TRIAL_SPEECH_API_KEY',
};
const digest = (value) => createHash('sha256').update(value).digest('hex');
const integer = (n, lo, hi) => Number.isSafeInteger(n) && n >= lo && n <= hi;
const cost = (input, output, firstRate, secondRate) =>
  Math.ceil((input * firstRate + output * secondRate) / 1_000_000);

class TrialError extends Error {}
function requireTrial(test, reason) {
  if (!test) throw new TrialError(reason);
}

async function fixtures() {
  const raw = await readFile(fixture);
  return { cases: JSON.parse(raw), fixtureHash: digest(raw) };
}

export async function previewProviderTrial(config, now = Date.now()) {
  const keys = [
    'capability',
    'projectId',
    'budgetMicroUsd',
    'inputRate',
    'outputRate',
    'pricingRef',
    'expiresAt',
  ];
  requireTrial(
    config &&
      typeof config === 'object' &&
      Object.keys(config).length === keys.length &&
      keys.every((key) => Object.hasOwn(config, key)),
    'Supply exactly the synthetic trial plan fields.',
  );
  requireTrial(
    Object.hasOwn(secretNames, config.capability) &&
      typeof config.projectId === 'string' &&
      /^proj_[A-Za-z0-9_-]{1,95}$/.test(config.projectId),
    'Choose text, embedding or speech and supply the exact OpenAI project ID.',
  );
  requireTrial(
    integer(config.budgetMicroUsd, 1, maxBudget) &&
      integer(config.inputRate, 1, 1_000_000_000) &&
      (config.capability === 'embedding'
        ? config.outputRate === 0
        : integer(config.outputRate, 1, 1_000_000_000)) &&
      typeof config.pricingRef === 'string' &&
      reference.test(config.pricingRef),
    'Use reviewed rates per million units and a positive trial cap of at most 1000000 micro-USD.',
  );
  const expiry = Date.parse(config.expiresAt);
  requireTrial(
    typeof config.expiresAt === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(config.expiresAt) &&
      expiry > now + 60_000 &&
      expiry <= now + 86_400_000,
    'Use a future UTC expiry between one minute and 24 hours from now.',
  );
  const { cases, fixtureHash } = await fixtures();
  const trial = cases[config.capability];
  requireTrial(
    config.inputRate >= trial.inputRateFloor && config.outputRate >= trial.outputRateFloor,
    'Reviewed rates must meet the conservative fixture rate floors.',
  );
  const reservedMicroUsd = cost(
    trial.billableInputCeiling,
    trial.outputTokens,
    config.inputRate,
    config.outputRate,
  );
  requireTrial(
    reservedMicroUsd <= config.budgetMicroUsd,
    'The budget cannot cover the bounded request.',
  );
  const plan = {
    ...Object.fromEntries(keys.map((key) => [key, config[key]])),
    provider: 'openai',
    region: 'global',
    inputScope: 'built-in-fictional-fixture',
    model: trial.model,
    maxRequests: 1,
    maxInputTokens: trial.billableInputCeiling,
    expectedUsageInputLimit: trial.inputTokens,
    maxOutputTokens: trial.outputTokens,
    fixtureHash,
    reservedMicroUsd,
  };
  return { ...plan, planHash: digest(JSON.stringify(plan)) };
}

export async function approveProviderTrial(db, config, approval, confirm) {
  const plan = await previewProviderTrial(config);
  requireTrial(
    reference.test(approval ?? '') && plan.planHash === confirm,
    'Use a reviewed approval reference and the exact preview hash.',
  );
  const id = randomUUID();
  await db.query(
    `INSERT INTO provider_acceptance_trials
      (id,capability,project_id,fixture_hash,approval_hash,plan_hash,budget_micro_usd,reserved_micro_usd,input_rate,output_rate,pricing_ref,expires_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      id,
      plan.capability,
      plan.projectId,
      plan.fixtureHash,
      digest(approval),
      plan.planHash,
      plan.budgetMicroUsd,
      plan.reservedMicroUsd,
      plan.inputRate,
      plan.outputRate,
      plan.pricingRef,
      plan.expiresAt,
    ],
  );
  return { trialId: id, ...plan };
}

export async function runProviderTrial(db, id, prepare) {
  const {
    rows: [candidate],
  } = await db.query('SELECT * FROM provider_acceptance_trials WHERE id=$1', [id]);
  requireTrial(
    candidate && !candidate.revoked_at && !candidate.reserved_at,
    'Trial is unavailable or already attempted.',
  );
  const { cases, fixtureHash } = await fixtures();
  const trial = cases[candidate.capability];
  requireTrial(
    trial && fixtureHash === candidate.fixture_hash,
    'The approved fixture has changed.',
  );
  requireTrial(
    candidate.reserved_micro_usd ===
      cost(
        trial.billableInputCeiling,
        trial.outputTokens,
        candidate.input_rate,
        candidate.output_rate,
      ) &&
      candidate.input_rate >= trial.inputRateFloor &&
      candidate.output_rate >= trial.outputRateFloor,
    'The approved reservation no longer matches the fixture bounds.',
  );
  // Prepare reads only the chosen credential and validates the local output path.
  // Reservation happens in a single SQL update before the provider can be called.
  const execute = await prepare(candidate);
  const { rowCount } = await db.query(
    `UPDATE provider_acceptance_trials SET reserved_at=clock_timestamp()
     WHERE id=$1 AND revoked_at IS NULL AND reserved_at IS NULL AND fixture_hash=$2
       AND expires_at>clock_timestamp()+interval '30 seconds'`,
    [id, fixtureHash],
  );
  requireTrial(rowCount === 1, 'The trial was used, revoked, or is too close to expiry.');
  let observation = { status: 'UNCERTAIN' };
  let estimatedMicroUsd = null;
  try {
    const result = await execute({
      trialId: id,
      capability: candidate.capability,
      projectId: candidate.project_id,
      fixtureHash,
    });
    if (
      typeof result?.passed === 'boolean' &&
      integer(result.inputTokens, 1, trial.inputTokens) &&
      integer(result.outputTokens, trial.outputTokens === 0 ? 0 : 1, trial.outputTokens)
    ) {
      estimatedMicroUsd = cost(
        result.inputTokens,
        result.outputTokens,
        candidate.input_rate,
        candidate.output_rate,
      );
      observation = {
        status: result.passed ? 'PASSED' : 'CHECK_FAILED',
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
      };
    }
  } catch {
    // Do not serialize a subprocess or provider error. A request might have been billed.
  }
  await db.query(
    `UPDATE provider_acceptance_trials
     SET settled_at=clock_timestamp(),estimated_micro_usd=$2,observation=$3::jsonb
     WHERE id=$1 AND reserved_at IS NOT NULL AND settled_at IS NULL`,
    [id, estimatedMicroUsd, JSON.stringify(observation)],
  );
  return {
    trialId: id,
    reservedMicroUsd: candidate.reserved_micro_usd,
    estimatedMicroUsd,
    ...observation,
  };
}

async function projectCredential(path, capability, projectId) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    requireTrial(
      stat.isFile() &&
        stat.size <= 16384 &&
        (stat.mode & 0o777) === 0o600 &&
        stat.uid === process.getuid(),
      'Use a private operator-owned credential file with mode 0600.',
    );
    const values = parseEnv(await file.readFile('utf8'));
    requireTrial(
      values.OPENAI_TRIAL_PROJECT_ID === projectId,
      'Credential file project must match the approved project.',
    );
    const key = values[secretNames[capability]];
    requireTrial(
      typeof key === 'string' && /^sk-[A-Za-z0-9_-]{16,512}$/.test(key),
      'The selected capability credential is missing or invalid.',
    );
    return key;
  } finally {
    await file.close();
  }
}

async function main() {
  const [action, ...args] = process.argv.slice(2);
  if (action === '--help') {
    console.info(`Global OpenAI synthetic trial
  preview --config FILE
  approve --config FILE --approval REF --confirm PLAN_HASH
  run --id UUID --secrets-file FILE --execute [--sample-file WAV]
  status --id UUID
  revoke --id UUID --approval REF`);
    return;
  }
  const { values: flags } = parseArgs({
    args,
    options: {
      config: { type: 'string' },
      approval: { type: 'string' },
      confirm: { type: 'string' },
      id: { type: 'string' },
      'secrets-file': { type: 'string' },
      execute: { type: 'boolean' },
      'sample-file': { type: 'string' },
    },
  });
  const fields = {
    preview: ['config'],
    approve: ['config', 'approval', 'confirm'],
    run: ['id', 'secrets-file', 'execute', 'sample-file'],
    status: ['id'],
    revoke: ['id', 'approval'],
  };
  requireTrial(
    Object.hasOwn(fields, action) &&
      Object.keys(flags).every((key) => fields[action].includes(key)),
    'Use an exact command and its documented flags.',
  );
  if (action === 'preview' || action === 'approve')
    requireTrial(flags.config, 'A review JSON file is required.');
  if (action === 'preview') {
    console.info(
      JSON.stringify(
        await previewProviderTrial(JSON.parse(await readFile(flags.config, 'utf8'))),
        null,
        2,
      ),
    );
    return;
  }
  if (action !== 'approve')
    requireTrial(uuid.test(flags.id ?? ''), 'Specify the approved trial UUID.');
  if (action === 'run')
    requireTrial(
      flags.execute === true && flags['secrets-file'],
      'Run requires --execute and the explicit private credential file.',
    );
  if (action === 'revoke')
    requireTrial(reference.test(flags.approval ?? ''), 'Specify a reviewed revocation reference.');
  const url = new URL(process.env.PROVIDER_TRIAL_DATABASE_URL ?? '');
  requireTrial(
    ['postgresql:', 'postgres:'].includes(url.protocol) &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
      /^\/[a-z][a-z0-9_]*_(acceptance|test)$/.test(url.pathname) &&
      !url.search &&
      !url.hash,
    'The isolated operator database must be loopback with an _acceptance or _test database name.',
  );
  const db = new pg.Client({
    connectionString: url.toString(),
    connectionTimeoutMillis: 4000,
    statement_timeout: 5000,
  });
  try {
    await db.connect();
    const {
      rows: [identity],
    } = await db.query(
      `SELECT current_user=session_user AND pg_has_role(current_user,relowner,'USAGE') AS operator
       FROM pg_class WHERE oid=to_regclass('public.provider_acceptance_trials')`,
    );
    requireTrial(
      identity?.operator,
      'Use the isolated ledger owner after applying the additive migration.',
    );
    let result;
    if (action === 'approve')
      result = await approveProviderTrial(
        db,
        JSON.parse(await readFile(flags.config, 'utf8')),
        flags.approval,
        flags.confirm,
      );
    else if (action === 'run')
      result = await runProviderTrial(db, flags.id, async (row) => {
        const key = await projectCredential(flags['secrets-file'], row.capability, row.project_id);
        const sample = flags['sample-file'] ? resolve(flags['sample-file']) : undefined;
        requireTrial(
          !sample || row.capability === 'speech',
          'WAV output applies only to a speech trial.',
        );
        if (sample) {
          // Fail before reserving if the path is already occupied.
          try {
            await lstat(sample);
            throw new TrialError('Choose a new WAV path.');
          } catch (error) {
            if (error.code !== 'ENOENT') throw error;
          }
        }
        return async (request) => {
          const child = spawnSync(
            'uv',
            [
              'run',
              '--offline',
              '--locked',
              '--no-sync',
              'python',
              '-m',
              'app.evaluation.acceptance',
            ],
            {
              cwd: worker,
              input: JSON.stringify({ ...request, sample }),
              encoding: 'utf8',
              timeout: 30_000,
              maxBuffer: 8192,
              env: {
                PATH: process.env.PATH,
                VAARTIVA_TRIAL_RESERVED_ID: request.trialId,
                VAARTIVA_TRIAL_API_KEY: key,
                UV_CACHE_DIR: process.env.UV_CACHE_DIR ?? '/tmp/vaartiva-provider-trial-uv',
              },
            },
          );
          if (child.status !== 0) throw new TrialError('Provider attempt failed.');
          return JSON.parse(child.stdout);
        };
      });
    else {
      if (action === 'revoke')
        await db.query(
          `UPDATE provider_acceptance_trials SET revoked_at=COALESCE(revoked_at,clock_timestamp()),
           revocation_hash=COALESCE(revocation_hash,$2) WHERE id=$1`,
          [flags.id, digest(flags.approval)],
        );
      const {
        rows: [row],
      } = await db.query(
        `SELECT id,capability,project_id,plan_hash,budget_micro_usd,reserved_micro_usd,estimated_micro_usd,
          expires_at,reserved_at,settled_at,revoked_at,observation FROM provider_acceptance_trials WHERE id=$1`,
        [flags.id],
      );
      requireTrial(row, 'Trial does not exist.');
      result = row;
    }
    console.info(JSON.stringify(result, null, 2));
    if (action === 'run' && result.status !== 'PASSED') process.exitCode = 1;
  } finally {
    await db.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  main().catch((error) => {
    console.error(
      error instanceof TrialError ? error.message : 'Synthetic provider trial command failed.',
    );
    process.exitCode = 1;
  });
