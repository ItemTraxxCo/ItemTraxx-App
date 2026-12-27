import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './migrations.mjs';

const workers = {
  'edge-proxy': { config: 'wrangler.toml', sources: ['src'] },
  sgw: { config: 'wrangler.jsonc', sources: ['worker.mjs', 'crypto.mjs', 'itemUpdates.mjs'] },
};

// Use the same pinned root Wrangler as both deploy scripts. Copy the project
// config verbatim into a clean directory without .env, .dev.vars or .wrangler.
// Only the built JS and compatibility settings go into the local simulator.
export function bundleWorker(name, temp, report) {
  const { config, sources } = workers[name];
  const source = join(root, 'cloudflare', name);
  const cwd = join(temp, name);
  const outdir = join(cwd, 'dist');
  mkdirSync(cwd);
  copyFileSync(join(source, config), join(cwd, config));
  for (const entry of sources) symlinkSync(join(source, entry), join(cwd, entry));
  const settings = readFileSync(join(cwd, config), 'utf8');
  const date = settings.match(/^\s*"?compatibility_date"?\s*[:=]\s*"(\d{4}-\d{2}-\d{2})"/m)?.[1];
  const flags = settings.match(/^\s*"?compatibility_flags"?\s*[:=]\s*(\[[^\]]+\])/m)?.[1];
  if (!date || !flags) throw new Error('Review compatibility settings for ' + name);
  const result = spawnSync(process.execPath, [
    '--import', join(root, 'scripts/integration/wrangler-offline.mjs'),
    join(root, 'node_modules/wrangler/bin/wrangler.js'),
    'deploy', '--dry-run', '--outdir', outdir, '--config', config,
  ], {
    cwd, timeout: 60_000, encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: cwd, TMPDIR: cwd, XDG_CONFIG_HOME: cwd,
      CI: 'true', WRANGLER_SEND_METRICS: 'false', WRANGLER_WRITE_LOGS: 'false',
      WRANGLER_NO_SKILLS_UPDATE_PROMPTS: 'true', NO_UPDATE_NOTIFIER: '1' },
  });
  if (result.status !== 0) throw new Error(name + ' Wrangler dry-run failed: ' +
    (result.error?.message ?? result.stderr.slice(-650)));
  const files = readdirSync(outdir, { recursive: true })
    .filter(file => !file.endsWith('.map') && file !== 'README.md');
  if (files.length !== 1 || !/\.m?js$/.test(files[0]))
    throw new Error(name + ' unexpected Wrangler outputs: ' + files.join(', '));
  const scriptPath = join(outdir, files[0]);
  const compatibilityFlags = JSON.parse(flags);
  // Loading the emitted bytes avoids module paths outside Miniflare's root.
  const script = readFileSync(scriptPath, 'utf8');
  report.bundles ??= {};
  report.bundles[name] = { config, file: files[0], date, compatibilityFlags,
    sha256: createHash('sha256').update(script).digest('hex') };
  console.log('Wrangler dry-run:', name, files[0], date);
  return { script, compatibilityDate: date, compatibilityFlags };
}
