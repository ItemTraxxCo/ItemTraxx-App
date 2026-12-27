import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { baselinePath, migrationDir, pendingMigrations, selectPending } from '../../scripts/integration/migrations.mjs';
import { cleanup } from '../../scripts/integration/database.mjs';

const header = [
  '--   20260101000001',
  '--   20260101000002 by_name',
  '--   20260101000003 20251231000001_prefixed',
  '-- END MIGRATIONS',
  '--   20260101000004 outside',
].join('\n');

test('matches recorded versions, names and timestamp-prefixed names only in the inventory', () => {
  assert.deepEqual(selectPending(header, [
    '20260101000005_new.sql', '20260101000004_outside.sql',
    '20260101000001_by_version.sql', '20251111000001_by_name.sql',
    '20251231000001_prefixed.sql', 'README.md',
  ], {}), ['20260101000004_outside.sql', '20260101000005_new.sql']);
});

test('superseded entries never run and ambiguous histories stop startup', () => {
  assert.deepEqual(selectPending(header, ['20261001000000_old.sql'],
    { '20261001000000_old': 'superseded' }), []);
  for (const files of [
    ['20260101000002_other.sql'], ['malformed.sql'],
    ['20260101000004_a.sql', '20260101000004_b.sql'],
    ['20260101000004_a.sql', '20260101000005_a.sql'],
  ]) assert.throws(() => selectPending(header, files, {}));
  assert.throws(() => selectPending('', [], {}));
  assert.throws(() => selectPending('-- END MIGRATIONS', [], {}));
});

test('real pending files match original baseline selection rules', () => {
  const sql = readFileSync(baselinePath, 'utf8');
  const rows = sql.split('-- END MIGRATIONS')[0].split('\n')
    .map(line => line.match(/^--\s+(\d{14})\s*(\S*)/)).filter(Boolean);
  const allowlist = JSON.parse(readFileSync(new URL('../../supabase/migration-drift-allowlist.json', import.meta.url)));
  const expected = readdirSync(migrationDir).filter(file => {
    const [, version, name] = file.match(/^(\d{14})_(.+)\.sql$/) ?? [];
    return version && !Object.hasOwn(allowlist.superseded, file.slice(0, -4))
      && !rows.some(row => row[1] === version || row[2].replace(/^\d{14}_/, '') === name);
  }).sort();
  assert.deepEqual(pendingMigrations(sql), expected);
});

test('cleanup refuses unscoped names before invoking Docker', () => {
  for (const id of ['', '*', 'itx-', 'itx-baseline-local', 'itx-1234567890123456-other'])
    assert.throws(() => cleanup(id), /Invalid integration run ID/);
});
