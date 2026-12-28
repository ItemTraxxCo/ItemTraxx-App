import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { load } from 'js-yaml';
import { changedFiles, selectSuites } from '../../scripts/integration/scope.mjs';
import { pullImage } from '../../scripts/integration/prepare-ci.mjs';
import { assertionDiff, ciReport } from '../../scripts/integration/report.mjs';

const both = { smoke: true, database: true };
const base = 'a'.repeat(40);
const head = 'b'.repeat(40);

test('registry throttling retries only the requested image with increasing delays', async () => {
  const image = 'public.ecr.aws/supabase/gotrue:v2.197.0';
  const failures = [
    { stderr: 'toomanyrequests: Rate exceeded' },
    { stdout: 'Error response from daemon: toomanyrequests: Data limit exceeded' },
    { stderr: '429 Too Many Requests' },
  ];
  const waits = [];
  let calls = 0;
  await pullImage(image, (command, args) => {
    assert.equal(command, 'docker');
    assert.deepEqual(args, ['pull', '--quiet', image]);
    const failure = failures[calls++];
    if (failure) throw Object.assign(new Error('docker pull failed'), failure);
  }, ms => waits.push(ms));
  assert.equal(calls, 4);
  assert.equal(waits.length, 3);
  for (const [i, base] of [15_000, 30_000, 60_000].entries()) {
    assert.ok(waits[i] >= base && waits[i] < base + 5_000);
  }
});

test('image pull failures stay fatal after the retry limit or immediately for other errors', async () => {
  for (const [details, attempts] of [
    [{ stderr: 'toomanyrequests: Rate exceeded' }, 4],
    [{ stderr: 'manifest unknown' }, 1],
    [{ stderr: 'unauthorized' }, 1],
    [{ stderr: '429 Too Many Requests', signal: 'SIGTERM' }, 1],
  ]) {
    const failure = Object.assign(new Error('docker pull failed'), details);
    let calls = 0;
    await assert.rejects(pullImage('test-image', () => {
      calls++;
      throw failure;
    }, async () => {}), error => error === failure);
    assert.equal(calls, attempts);
  }
});

test('integration scope includes browser, auth, workers, locks, schema and the harness', () => {
  for (const path of [
    'src/pages/workspace/Checkout.vue', 'src/services/offlineCheckoutWorkflow.ts', 'src/router/index.ts',
    'src/services/authService.ts', 'public/sw.js', 'cloudflare/edge-proxy/src/index.ts',
    'cloudflare/sgw/worker.mjs', 'supabase/functions/_shared/auth.ts', 'deno.lock',
    'cloudflare/edge-proxy/package-lock.json', 'package-lock.json', '.nvmrc', 'scripts/integration/run.mjs',
    'tests/integration/fixtures.mjs', '.github/actions/checkout-integration/action.yml',
    '.github/workflows/ci-validation.yml', '.github/workflows/checkout-integration.yml',
  ]) assert.deepEqual(selectSuites([path]), { smoke: true, database: false }, path);
  for (const path of [
    'supabase/migrations/new.sql', 'supabase/tests/offline_checkout_mvp_assertions.sql',
    'supabase/migration-drift-allowlist.json', 'tests/security/postgres/baseline/schema.sql',
  ]) assert.deepEqual(selectSuites([path]), both, path);
  assert.deepEqual(selectSuites(['docs/example.md']), { smoke: false, database: false });
});

test('unknown history is conservative and renamed or unusual filenames cannot hide changes', () => {
  for (const sha of [undefined, '', '0'.repeat(40), head, '--help', '123']) {
    assert.deepEqual(selectSuites(changedFiles(sha, head)), both);
  }
  assert.deepEqual(selectSuites(changedFiles(base, head, () => base)), both);
  assert.deepEqual(selectSuites(changedFiles(base, head, args => {
    if (args[0] === 'rev-parse') return head;
    throw new Error('shallow');
  })), both);
  const paths = changedFiles(base, head, args => {
    if (args[0] === 'rev-parse') return head + '\n';
    assert.deepEqual(args, ['diff', '--no-renames', '--name-only', '-z', base, head, '--']);
    return 'supabase/migrations/old name.sql\0docs/moved\nname.sql\0';
  });
  assert.deepEqual(paths, ['supabase/migrations/old name.sql', 'docs/moved\nname.sql']);
  assert.deepEqual(selectSuites(paths), both);
});

test('CI report omits diagnostic data and shows numeric expectation mismatches', () => {
  const sensitive = 'sensitive-fixture';
  const diff = assertionDiff({ operator: 'strictEqual', expected: 100, actual: 99 });
  const report = ciReport({
    revision: head, schemaChecksum: base, samples: [sensitive], blockedHosts: [sensitive],
    calls: { ['rest ' + sensitive]: 7, 'rest items': 2 },
    checks: [{ name: 'O2', passed: false, diff, request: sensitive },
      { name: 'P2', diff: assertionDiff({ expected: sensitive, actual: { value: sensitive } }) }],
  });
  assert.ok(!JSON.stringify(report).includes(sensitive));
  assert.deepEqual(report.calls, { rest: 9 });
  assert.equal(report.checks[0].diff.expected, 100);
  assert.equal(report.checks[0].diff.actual, 99);
});

const yaml = file => load(readFileSync(new URL('../../.github/' + file, import.meta.url), 'utf8'));
test('nightly and manual suites run behind preflight with isolated runners and short-lived reports', () => {
  const workflow = yaml('workflows/checkout-integration.yml');
  const job = workflow.jobs.integration;
  assert.ok(workflow.on.schedule[0].cron);
  assert.ok(Object.hasOwn(workflow.on, 'workflow_dispatch'));
  assert.equal(job.needs, 'kill-switch-preflight');
  assert.match(job.if, /needs\.kill-switch-preflight\.outputs\.active == 'false'/);
  assert.deepEqual(job.strategy.matrix.suite, ['full', 'baseline']);
  assert.deepEqual(job.strategy.matrix.online, ['per-item', 'batch']);
  assert.equal(job.steps.at(-1).with.online, '${{ matrix.online }}');
  assert.deepEqual(job.strategy.matrix.offline, ['per-item', 'batch']);
  assert.equal(job.steps.at(-1).with.offline, '${{ matrix.offline }}');
  assert.equal(job.strategy['fail-fast'], false);
  assert.equal(job.strategy['max-parallel'], 2);
  assert.equal(job.steps[0].with.ref, '${{ github.sha }}');
  const pilot = yaml('workflows/ci-validation.yml').jobs['checkout-integration'];
  const smoke = pilot.steps.find(s => s.id === 'smoke');
  assert.match(smoke.if, /scope.outputs.smoke == 'true'/);
  assert.equal(smoke['continue-on-error'], true);
  const database = pilot.steps.find(s => s.with?.suite === 'database');
  assert.match(database.if, /scope.outputs.database == 'true'/);
  assert.ok(!database['continue-on-error']);
  const action = yaml('actions/checkout-integration/action.yml');
  assert.equal(action.inputs.online.default, 'per-item');
  assert.equal(action.inputs.offline.default, 'per-item');
  const steps = action.runs.steps;
  assert.equal(steps.find(s => s.id === 'integration').env.OFFLINE, '${{ inputs.offline }}');
  assert.match(steps.find(s => s.id === 'integration').run, /--offline "\$OFFLINE"/);
  assert.equal(steps.find(s => s.id === 'integration').env.ONLINE, '${{ inputs.online }}');
  const cleanup = steps.find(s => s.run?.includes('--cleanup'));
  assert.match(cleanup.if, /always\(\)/);
  assert.equal(cleanup.env.RUN_ID, '${{ steps.integration.outputs.run_id }}');
  const upload = steps.find(s => s.uses?.startsWith('actions/upload-artifact@'));
  assert.match(upload.with.name, /inputs\.online/);
  assert.match(upload.with.name, /inputs\.offline/);
  assert.equal(upload.with.path, 'artifacts/integration/${{ steps.integration.outputs.run_id }}/ci.json');
  assert.ok(upload.with['retention-days'] <= 7);
  for (const j of [job, pilot]) {
    assert.deepEqual(j.permissions, { contents: 'read' });
    assert.equal(j.steps[0].with['persist-credentials'], false);
    assert.ok(j['timeout-minutes'] > 0);
  }
  for (const step of [...job.steps, ...pilot.steps, ...steps]) {
    assert.doesNotMatch(JSON.stringify(step), /secrets\./i);
    if (step.uses && !step.uses.startsWith('./')) assert.match(step.uses, /@[a-f0-9]{40}$/);
    if (step.run) execFileSync('bash', ['-n'], { input: step.run });
  }
});
