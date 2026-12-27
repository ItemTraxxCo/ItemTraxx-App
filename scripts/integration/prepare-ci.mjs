// Only the hosted setup phase fetches dependencies. The runner is cache-only.
import { execFileSync } from 'node:child_process';
import { images } from './database.mjs';
import { names } from './handlers.mjs';

const run = (command, args) => execFileSync(command, args, { stdio: 'inherit' });
for (const image of Object.values(images)) run('docker', ['pull', image]);
if (process.argv[2] !== 'database') {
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
