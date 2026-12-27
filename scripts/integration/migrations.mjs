import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const root = fileURLToPath(new URL('../../', import.meta.url));
export const baselinePath = resolve(root, 'tests/security/postgres/baseline/schema.sql');
export const migrationDir = resolve(root, 'supabase/migrations');

export function selectPending(sql, files, superseded) {
  const [header, end] = sql.split('-- END MIGRATIONS');
  if (end === undefined) throw new Error('Missing baseline migration inventory');
  const versions = new Map();
  const names = new Set();
  for (const line of header.split('\n')) {
    const row = line.match(/^--\s+(\d{14})\s*(\S*)/);
    if (!row) continue;
    const name = row[2].replace(/^\d{14}_/, '');
    if (versions.has(row[1]) && versions.get(row[1]) !== name)
      throw new Error('Ambiguous baseline version ' + row[1]);
    versions.set(row[1], name);
    if (name) names.add(name);
  }
  if (!versions.size) throw new Error('Empty baseline migration inventory');
  const seenVersions = new Set();
  const seenNames = new Set();
  return files.filter(file => file.endsWith('.sql')).sort().filter(file => {
    const match = file.match(/^(\d{14})_(.+)\.sql$/);
    if (!match) throw new Error('Unexpected migration filename ' + file);
    const [, version, name] = match;
    if (Object.hasOwn(superseded, version + '_' + name)) return false;
    if (seenVersions.has(version) || seenNames.has(name) ||
        (versions.get(version) && versions.get(version) !== name))
      throw new Error('Ambiguous migration ' + file);
    seenVersions.add(version);
    seenNames.add(name);
    return !versions.has(version) && !names.has(name);
  });
}

export function pendingMigrations(sql) {
  const allowlist = JSON.parse(readFileSync(resolve(root, 'supabase/migration-drift-allowlist.json'), 'utf8'));
  return selectPending(sql, readdirSync(migrationDir), allowlist.superseded ?? {});
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(pendingMigrations(readFileSync(baselinePath, 'utf8'))));
}
