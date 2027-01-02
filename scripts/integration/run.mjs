import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, statfsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { root } from './migrations.mjs';
import { assertionDiff, ciReport } from './report.mjs';
import { localDocker, cleanup, startDatabase, images } from './database.mjs';

// Vite and child processes must not inherit provider settings from the shell.
const githubOutput = process.env.GITHUB_OUTPUT;
const allowed = new Set(['HOME', 'PATH', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'USER', 'SystemRoot']);
for (const name of Object.keys(process.env)) if (!allowed.has(name)) delete process.env[name];

const { values } = parseArgs({ options: {
  suite: { type: 'string', default: 'full' },
  offline: { type: 'string' },
  online: { type: 'string' },
  ci: { type: 'boolean' },
  'negative-control': { type: 'boolean' },
  cleanup: { type: 'string' },
  'keep-on-failure': { type: 'boolean' },
} });
if (values.cleanup !== undefined) {
  localDocker();
  cleanup(values.cleanup);
  process.exit(0);
}
if (values.ci && (values['keep-on-failure'] || values['negative-control'] || !githubOutput))
  throw new Error('CI requires GITHUB_OUTPUT and normal teardown and expectations');
const online = values.online ?? 'per-item';
const offline = values.offline ?? 'per-item';
for (const mode of [online, offline]) {
  if (!['per-item', 'batch', 'paired'].includes(mode)) throw new Error('Invalid checkout engine');
}
if (values.suite === 'compare' || online === 'paired' || offline === 'paired') {
  if (values.ci || values['negative-control'] || values['keep-on-failure'] ||
      !['compare', 'baseline'].includes(values.suite) || (online === 'paired' && offline === 'paired'))
    throw new Error('Use --suite compare or --suite baseline with one paired engine');
  const { runPair } = await import('./pair.mjs');
  if (!values.online && !values.offline) {
    for (const fixed of ['per-item', 'batch']) await runPair(false, 'offline', fixed);
  } else if (offline === 'paired') {
    await runPair(values.suite === 'baseline', 'offline', online);
  } else if (online === 'paired') {
    await runPair(values.suite === 'baseline', 'online', offline);
  } else throw new Error('Choose a paired engine for comparison');
  process.exit(0);
}
if (process.version !== 'v24.24.0') throw new Error('Use Node 24.24.0');
if (values['negative-control'] && values.suite !== 'smoke') throw new Error('Negative control requires smoke');
if (!['full', 'database', 'smoke', 'matrix', 'baseline'].includes(values.suite)) throw new Error('Use --suite full, database, smoke, matrix or baseline');
localDocker();
const disk = statfsSync(root);
if (disk.bavail * disk.bsize < 2 ** 30) throw new Error('At least 1 GiB free required');
const id = 'itx-' + randomBytes(8).toString('hex');
const dir = resolve(root, 'artifacts/integration', id);
const report = {
  id, suite: values.suite, images, node: process.version, passed: false,
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  engines: { online, offline },
  negativeControl: Boolean(values['negative-control']),
};
if (values.suite !== 'database') {
  const deno = execFileSync('deno', ['--version'], { encoding: 'utf8' }).split('\n')[0];
  if (!deno.startsWith('deno 2.')) throw new Error('Deno 2 required');
  report.tools = { deno };
  for (const pkg of ['wrangler', 'miniflare', '@playwright/test', 'vite']) {
    const path = resolve(root, 'node_modules', pkg, 'package.json');
    if (!existsSync(path)) throw new Error('Missing ' + pkg + '. Run npm ci --ignore-scripts.');
    report.tools[pkg] = JSON.parse(readFileSync(path, 'utf8')).version;
  }
}
mkdirSync(dir, { recursive: true, mode: 0o700 });
if (values.ci) appendFileSync(githubOutput, 'run_id=' + id + '\n');
const save = () => {
  writeFileSync(resolve(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  writeFileSync(resolve(dir, 'ci.json'), JSON.stringify(ciReport(report), null, 2) + '\n');
};
const controller = new AbortController();
if (process.send) process.once('disconnect', () => controller.abort(new Error('Coordinator disconnected')));
for (const name of ['SIGINT', 'SIGTERM']) process.on(name, () => controller.abort(new Error(name)));
const timer = setTimeout(() => controller.abort(new Error('Run timeout')), ({ full: 1_200_000, matrix: 900_000, baseline: 3_300_000 })[values.suite] ?? 240_000);
const start = Date.now();
console.log('Integration run', id);
if (process.send) process.send({ id });
save();
try {
  const db = await startDatabase(id, report, controller.signal);
  report.databaseMs = Date.now() - start;
  report.schemaChecksum = createHash('sha256').update(JSON.stringify(report.schema)).digest('hex');
  save();
  if (['database', 'full'].includes(values.suite)) {
    const { databaseRace } = await import('../../tests/integration/database.mjs');
    await databaseRace(db, report, controller.signal);
    const { paperDpa } = await import('../../tests/integration/paper-dpa.mjs');
    await paperDpa(db, controller.signal);
  }
  if (values.suite !== 'database') {
    const { runBrowserSuite } = await import('./smoke.mjs');
    await runBrowserSuite(db, report, controller.signal, save);
  }
  controller.signal.throwIfAborted();
  if (report.negativeControl) throw new Error('Negative control was not detected');
  report.passed = true;
} catch (error) {
  // Playwright errors and assertion messages may contain form values or payloads.
  report.failure = error.name;
  if (error.code === 'ERR_ASSERTION') report.diff = assertionDiff(error);
  const location = error.stack?.match(/(?:scripts|tests)\/integration\/[\w-]+\.mjs:\d+:\d+/)?.[0];
  console.error(!values.ci && report.runtimeCleaned === undefined
    ? error.message.replace(/[a-f0-9]{64}/gi, '[redacted]')
    : 'Integration failed: ' + report.failure, location ?? '', report.diff ?? '');
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
  if (process.connected) process.disconnect();
  if (!report.passed && values['keep-on-failure'] && !controller.signal.aborted) {
    console.log('Kept local database. Clean up with npm run test:integration -- --cleanup', id);
  } else {
    try {
      cleanup(id);
      report.cleaned = report.runtimeCleaned !== false;
      if (!report.cleaned) process.exitCode = 1;
    } catch (error) {
      report.cleaned = false;
      process.exitCode = 1;
      console.error(error.message, 'Retry --cleanup', id);
    }
  }
  report.elapsedMs = Date.now() - start;
  save();
  console.log('Report:', dir + '/report.json');
}
