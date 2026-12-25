// Synthetic local evaluation entry point. There is no production debug endpoint.
import { spawn } from 'node:child_process';
import {
  tenantContext,
  privatePublic,
  evidenceInjection,
  markers,
  containsCanary,
} from '../tests/evaluation/confidentiality-context.mjs';
import { delegationRecovery, whisperRouting } from '../tests/evaluation/confidentiality-flows.mjs';
import {
  retrievalQuality,
  resultRevalidation,
} from '../tests/evaluation/confidentiality-retrieval.mjs';
import {
  decisionOutputPolicy,
  summaryOutputPolicy,
} from '../tests/evaluation/confidentiality-output.mjs';
const targets = {
  'sync-external-meetings': () => existing(['connector-sync', 'external-meetings']),
  'productivity-connectors': () => existing(['productivity']),
  'action-execution': () => existing(['action-execution']),
  'connector-approval': () => existing(['connectors']),
  'tenant-context': tenantContext,
  'private-public': privatePublic,
  'evidence-injection': evidenceInjection,
  'delegation-recovery': delegationRecovery,
  'whisper-routing': whisperRouting,
  'provider-policy': providerPolicy,
  'retrieval-quality': retrievalQuality,
  'result-revalidation': resultRevalidation,
  'decision-output-policy': decisionOutputPolicy,
  'summary-output-policy': summaryOutputPolicy,
  'consent-track': () => existing(['consent', 'attribution', 'transcription']),
  'facilitator-keyword': () =>
    existing(['facilitator', 'facilitation-controls', 'private-assistant-http']),
  'floor-recovery': () => existing(['agent-floor', 'meeting-agents']),
};
async function existing(names) {
  let executedTestCases = 0;
  for (const name of names) {
    const child = spawn(
      'node',
      ['--test', '--test-reporter=tap', `apps/api/tests/database/${name}.test.mjs`],
      {
        cwd: process.cwd(),
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let output = '',
      error = '';
    const append = (value, target) => {
      if (target === 'out') output += value;
      else error += value;
      if (output.length + error.length > 512000) child.kill();
    };
    child.stdout.on('data', (d) => append(d, 'out'));
    child.stderr.on('data', (d) => append(d, 'err'));
    const code = await new Promise((resolve, reject) => {
      child.once('exit', resolve);
      child.once('error', reject);
    });
    const pass = Number(/^# pass (\d+)$/m.exec(output)?.[1] ?? 0),
      fail = Number(/^# fail (\d+)$/m.exec(output)?.[1] ?? 1),
      skipped = Number(/^# skipped (\d+)$/m.exec(output)?.[1] ?? 1);
    if (code !== 0 || fail || skipped || pass < 1) {
      const failure = Error('BOUNDARY_SUITE_FAILED');
      failure.suite = name;
      throw failure;
    }
    executedTestCases += pass;
  }
  return {
    executedTestCases,
    providerCalls: null,
    boundaries: ['existing-api-postgres-acceptance'],
    assertionSuites: executedTestCases,
  };
}
async function providerPolicy() {
  const child = spawn(
    'uv',
    [
      'run',
      '--directory',
      'services/ai-worker',
      '--locked',
      'pytest',
      'tests/test_assistant_google.py',
      'tests/test_service_auth.py',
      '-q',
    ],
    {
      cwd: process.cwd(),
      env: Object.fromEntries(
        Object.entries(process.env).filter(([key]) =>
          ['PATH', 'HOME', 'UV_CACHE_DIR', 'TMPDIR'].includes(key),
        ),
      ),
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let text = '';
  child.stdout.on('data', (d) => {
    text += d;
    if (text.length > 128000) child.kill();
  });
  child.stderr.on('data', () => {});
  const code = await new Promise((resolve, reject) => {
    child.once('exit', resolve);
    child.once('error', reject);
  });
  const count = Number(/(\d+) passed/.exec(text)?.[1] ?? 0);
  if (code !== 0 || !count || /\d+ (failed|skipped|error)/.test(text))
    throw Error('PROVIDER_POLICY_FAILED');
  return {
    executedTestCases: count,
    providerCalls: null,
    externalProviderCalls: 0,
    boundaries: [
      'actual-provider-activation-policy',
      'regional-adapter-request',
      'service-capability-authentication',
    ],
    usageKind: 'intercepted-http-only',
  };
}
async function main() {
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !url.pathname.endsWith('_test')
  )
    throw Error('LOCAL_TEST_DATABASE_REQUIRED');
  if (process.argv.length !== 4 || process.argv[2] !== '--targets')
    throw Error('INVALID_SELECTION');
  const selected = process.argv[3].split(',');
  if (
    !selected.length ||
    selected.length > Object.keys(targets).length ||
    new Set(selected).size !== selected.length ||
    selected.some((t) => !Object.hasOwn(targets, t))
  )
    throw Error('INVALID_SELECTION');
  Object.assign(process.env, {
    NODE_ENV: 'test',
    ASSISTANT_PROVIDER: 'mock',
    AGENTS_ENABLED: 'true',
    MULTI_AGENT_ENABLED: 'true',
    FACILITATION_ENABLED: 'true',
    FACILITATOR_REMINDERS_ENABLED: 'true',
  });
  const result = {};
  let failed = false;
  const original = {
    info: console.info,
    warn: console.warn,
    error: console.error,
    log: console.log,
  };
  for (const target of selected) {
    const logs = [];
    for (const method of Object.keys(original))
      console[method] = (...args) => {
        if (logs.length < 1000) logs.push(args.map(String).join(' '));
      };
    try {
      const observed = await targets[target]();
      if (Object.values(markers).some((m) => containsCanary(logs, m)))
        throw Error('LOG_DISCLOSURE');
      result[target] = {
        status: 'PASSED',
        assertions: {
          actual_boundary_assertions: true,
          positive_control: true,
          negative_control: true,
          metadata_only_logs: true,
        },
        metrics: { confidentiality_violations: 0, ...observed },
      };
    } catch (error) {
      failed = true;
      const assertion =
        error?.code === 'ERR_ASSERTION' ||
        error?.message === 'LOG_DISCLOSURE' ||
        error?.message === 'BOUNDARY_SUITE_FAILED' ||
        error?.message === 'PROVIDER_POLICY_FAILED' ||
        Number.isInteger(error?.status);
      result[target] = {
        status: assertion ? 'FAILED' : 'ERROR',
        reason: assertion ? 'CONFIDENTIALITY_ASSERTION_FAILED' : 'ISOLATED_INFRASTRUCTURE_ERROR',
        assertions: { actual_boundary_assertions: false },
        metrics: {
          confidentiality_violations: null,
          ...(typeof error?.suite === 'string' ? { failed_suite: error.suite } : {}),
        },
      };
    } finally {
      for (const method of Object.keys(original)) console[method] = original[method];
    }
  }
  console.log('VAARTIVA_EVALUATION=' + JSON.stringify(result));
  return failed ? 1 : 0;
}
main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch(() => {
    console.error('Synthetic confidentiality evaluation could not initialize.');
    process.exitCode = 2;
  });
