import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { on, once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './migrations.mjs';

// Independent databases, identities, Worker bindings and browser storage.
// IPC carries only run IDs and round numbers. A failed child stops its peer.
export async function runPair(benchmark, axis, fixed) {
  const other = axis === 'online' ? 'offline' : 'online';
  const workers = [];
  const stop = () => {
    for (const { child } of workers) {
      if (child.exitCode === null && !child.signalCode) child.kill('SIGTERM');
    }
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    for (const mode of ['per-item', 'batch']) {
      const child = fork(new URL('./run.mjs', import.meta.url),
        ['--suite', benchmark ? 'baseline' : 'full', '--' + axis, mode, '--' + other, fixed]);
      const messages = on(child, 'message', { close: ['exit'] });
      const next = async () => {
        const result = await messages.next();
        assert.ok(!result.done, mode + ' exited before completing the comparison');
        return result.value[0];
      };
      const done = once(child, 'exit').then(([code]) => {
        if (code !== 0) stop();
        return code;
      });
      workers.push({ mode, child, next, done });
    }
    for (const worker of workers) {
      const { id } = await worker.next();
      assert.match(id, /^itx-[0-9a-f]{16}$/);
      worker.id = id;
    }
    if (benchmark) {
      for (let round = 0; round <= 30; round++) {
        for (const worker of workers) assert.equal((await worker.next()).round, round);
        // AB then BA. Each stack completes its entire round before the next starts.
        for (const worker of round % 2 ? workers.toReversed() : workers) {
          worker.child.send(round);
          assert.equal((await worker.next()).complete, round);
        }
      }
    }
    const dir = join(root, 'artifacts/integration');
    const reports = await Promise.all(workers.map(async ({ id, mode, done }) => {
      assert.equal(await done, 0, mode + ' did not complete');
      const report = JSON.parse(readFileSync(join(dir, id, 'report.json')));
      assert.ok(report.passed && report.cleaned);
      assert.deepEqual(report.engines, { [axis]: mode, [other]: fixed });
      return report;
    }));
    const [off, batch] = reports;
    assert.equal(batch.schemaChecksum, off.schemaChecksum);
    assert.equal(batch.revision, off.revision);
    assert.equal(batch.fixture, off.fixture);
    const comparison = { axis, fixed, revision: off.revision, schemaChecksum: off.schemaChecksum,
      perItem: off.id, batch: batch.id, suite: off.suite };
    if (benchmark) {
      comparison.workloads = {};
      for (const [key, samples] of Object.entries(off.samples)) {
        assert.equal(samples.length, 30);
        assert.deepEqual(batch.samples[key].map(s => s.committed), samples.map(s => s.committed));
        const before = off.summary[key], after = batch.summary[key];
        comparison.workloads[key] = { before, after,
          p95ChangePercent: Math.round((after.ms.p95 / before.ms.p95 - 1) * 1000) / 10 };
      }
    } else {
      assert.deepEqual(batch.journeys, off.journeys);
      const outcomes = report => report.checks.map(({ name, passed }) => ({ name, passed }));
      const candidateOnly = check => check.name.startsWith(axis === 'online' ? 'D ' : 'E ');
      const normalize = ({ ms, barrierMs, itemRpcs, batchRpcs, barcodeReads, ...check }) => {
        // Client scheduling determines who wins, not how many loans exist.
        // The individual cases check each winner against the resulting owner.
        if (check.name.startsWith('R1 ') && Array.isArray(check.processed))
          check.processed = check.processed.reduce((a, b) => a + b, 0);
        // Checked explicitly below because transaction cancellation differs.
        if (check.name === 'R3 statement cancellation at item 51' ||
            check.name === 'R3 offline cancellation in second operation') delete check.committedPrefix;
        return check;
      };
      assert.deepEqual(batch.checks.filter(check => !candidateOnly(check)).map(normalize),
        off.checks.map(normalize));
      comparison.checks = outcomes(off);
      comparison.candidateOnly = outcomes(batch).filter(candidateOnly);
      comparison.cancellationPrefix = reports.map(r =>
        r.checks.find(c => c.name === 'R3 statement cancellation at item 51').committedPrefix);
      assert.deepEqual(comparison.cancellationPrefix,
        reports.map(r => r.engines.online === 'batch' ? 0 : 50));
      comparison.offlineCancellationPrefix = reports.map(r =>
        r.checks.find(c => c.name === 'R3 offline cancellation in second operation').committedPrefix);
      assert.deepEqual(comparison.offlineCancellationPrefix,
        reports.map(r => r.engines.offline === 'batch' ? 0 : 1));
    }
    const path = join(dir, batch.id, 'comparison.json');
    writeFileSync(path, JSON.stringify(comparison, null, 2) + '\n');
    console.log('Comparison:', path);
  } finally {
    stop();
    await Promise.allSettled(workers.map(w => w.done));
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}
