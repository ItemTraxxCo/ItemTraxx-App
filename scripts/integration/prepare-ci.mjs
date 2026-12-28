// Only the hosted setup phase fetches dependencies. The runner is cache-only.
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { images } from './database.mjs';
import { names } from './handlers.mjs';

// Public ECR can throttle the manifest request or a later layer download.
// Retry only that image. Never restart a suite that may have already written data.
export async function pullImage(image, exec = execFileSync, wait = delay) {
  const backoff = [15_000, 30_000, 60_000];
  for (let attempt = 0; ; attempt++) {
    console.log('Pulling', image);
    try {
      exec('docker', ['pull', '--quiet', image], { encoding: 'utf8', stdio: 'pipe' });
      return;
    } catch (error) {
      const output = [error.stderr, error.stdout].join('\n');
      const throttled = /toomanyrequests|too many requests|\b429\b|(?:rate|data limit) exceeded/i.test(output);
      if (error.signal || !throttled || attempt >= backoff.length) throw error;
      const ms = backoff[attempt] + Math.floor(Math.random() * 5_000);
      console.warn(`Registry throttled ${image}. Retrying in ${Math.ceil(ms / 1000)}s.`);
      await wait(ms);
    }
  }
}

if (import.meta.main) {
  for (const image of Object.values(images)) await pullImage(image);
  if (process.argv[2] === 'database') process.exit(0);

  const run = (command, args) => execFileSync(command, args, { stdio: 'inherit' });
  run('npm', ['ci', '--ignore-scripts', '--prefix', 'cloudflare/edge-proxy']);
  run('node_modules/.bin/playwright', ['install', '--with-deps', '--only-shell', 'chromium']);
  // Match the child process's default Deno cache location.
  delete process.env.DENO_DIR;
  const flags = ['--node-modules-dir=none', '--frozen'];
  run('deno', ['install', ...flags]);
  // Start from the runtime entrypoint. The first handler has its own deno.json
  // and would otherwise select a different dependency graph and lockfile.
  run('deno', ['cache', ...flags, '--lock=deno.lock', '--import-map=scripts/integration/import-map.json',
    'scripts/integration/functions.ts',
    ...names.split(',').map(name => `supabase/functions/${name}/index.ts`)]);
}
