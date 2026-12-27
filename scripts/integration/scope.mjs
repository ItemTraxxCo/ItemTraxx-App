import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const databasePath = /^(supabase\/(migrations\/|tests\/|migration-drift-allowlist\.json$)|tests\/security\/postgres\/baseline\/)/;
const runtimePath = /^(src\/|public\/|cloudflare\/(edge-proxy|sgw)\/|supabase\/(functions\/|config\.toml$)|scripts\/integration\/|tests\/(integration|e2e)\/|\.github\/(actions\/checkout-integration\/|workflows\/(ci|ci-validation|checkout-integration)\.yml$))/;
const dependencyPath = /(^|\/)(package(-lock)?\.json|deno\.(lock|jsonc?)|\.nvmrc|\.npmrc|vite\.config\..+|tsconfig[^/]*\.json|index\.html)$/;

export function selectSuites(paths) {
  if (paths === null) return { smoke: true, database: true };
  const database = paths.some(path => databasePath.test(path));
  return { smoke: database || paths.some(path => runtimePath.test(path) || dependencyPath.test(path)), database };
}

export function changedFiles(base, head, git = args => execFileSync('git', args, { encoding: 'utf8' })) {
  // Both callers may pass a fallback SHA when no previous ref is available.
  const valid = value => /^[a-f0-9]{40}$/i.test(value) && !/^0+$/.test(value);
  if (!valid(base) || !valid(head) || base === head) return null;
  try {
    if (git(['rev-parse', 'HEAD']).trim() !== head) return null;
    // Include both sides of renames and preserve whitespace in paths.
    return git(['diff', '--no-renames', '--name-only', '-z', base, head, '--']).split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

if (import.meta.main) {
  const paths = changedFiles(process.env.DIFF_BASE, process.env.DIFF_HEAD);
  if (paths === null) console.log('Diff unavailable, running both integration suites');
  const { smoke, database } = selectSuites(paths);
  appendFileSync(process.env.GITHUB_OUTPUT, `smoke=${smoke}\ndatabase=${database}\n`);
  appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    `Checkout integration selection — smoke ${smoke ? 'requested' : 'out of scope'}, database ${database ? 'requested' : 'out of scope'}\n`);
}
