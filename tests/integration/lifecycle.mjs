// Opt-in failure drills. Only the private copy contains a broken migration.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { localDocker } from '../../scripts/integration/database.mjs';
import { root } from '../../scripts/integration/migrations.mjs';

localDocker();
const env = { HOME: process.env.HOME, PATH: process.env.PATH };
const tmp = join(root, 'tmp');
mkdirSync(tmp, { recursive: true });
const cwd = mkdtempSync(join(tmp, 'itx-failure-'));
try {
  for (const file of [
    'scripts/integration', 'tests/security/postgres/baseline/schema.sql',
    'supabase/migrations', 'supabase/migration-drift-allowlist.json',
  ]) cpSync(join(root, file), join(cwd, file), { recursive: true });
  const broken = '20991230000000_deliberate_failure.sql';
  writeFileSync(join(cwd, 'supabase/migrations', broken), 'select 1/0;');
  for (const interrupt of [false, true]) {
    const child = spawn(process.execPath, ['scripts/integration/run.mjs', '--suite', 'database'],
      { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', chunk => {
      output += chunk;
      if (interrupt && chunk.toString().includes('Loading baseline')) child.kill('SIGTERM');
    });
    child.stderr.on('data', chunk => { output += chunk; });
    const [status] = await once(child, 'exit');
    assert.equal(status, 1, output);
    const id = output.match(/Integration run (itx-[a-f0-9]{16})/)?.[1];
    assert.ok(id, output);
    assert.ok(output.includes(interrupt ? 'SIGTERM' : broken), output);
    const report = JSON.parse(readFileSync(join(cwd, 'artifacts/integration', id, 'report.json')));
    assert.equal(report.passed, false);
    assert.equal(report.cleaned, true);
    assert.equal(report.assertions, undefined);
    for (const args of [['ps', '-aq'], ['network', 'ls', '-q']]) {
      const leftover = execFileSync('docker', [...args, '--filter', 'label=com.itemtraxx.integration=' + id], { env });
      assert.equal(leftover.toString().trim(), '');
    }
    console.log(id, interrupt ? 'interruption' : 'migration failure', 'stopped before assertions and cleaned up');
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
