import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setImmediate as yieldToSignals, setTimeout as delay } from 'node:timers/promises';
import { SignJWT } from 'jose';
import { root, baselinePath, migrationDir, pendingMigrations } from './migrations.mjs';

export const images = {
  db: 'public.ecr.aws/supabase/postgres:17.11.0.004',
  auth: 'public.ecr.aws/supabase/gotrue:v2.197.0',
  api: 'postgrest/postgrest:v13.0.7',
};
export const secret = () => randomBytes(32).toString('hex');
const digest = text => createHash('sha256').update(text).digest('hex');
const label = 'com.itemtraxx.integration';
const env = { HOME: process.env.HOME, PATH: process.env.PATH };

function docker(args, { input, vars, sensitive } = {}) {
  const run = spawnSync('docker', args, { encoding: 'utf8', env: { ...env, ...vars },
    input, timeout: 90_000, maxBuffer: 8 * 1024 * 1024 });
  if (run.status !== 0) {
    const error = sensitive ? 'sensitive diagnostics omitted' :
      (run.error?.message ?? run.stderr.trim().slice(-700));
    throw new Error('docker ' + args[0] + ' failed: ' + error);
  }
  return run.stdout.trim();
}

export function localDocker() {
  const endpoint = docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
  if (!endpoint.startsWith('unix:///')) throw new Error('Expected a local Docker socket');
  docker(['info', '--format', '{{.ServerVersion}}']);
}

export function cleanup(id) {
  if (!/^itx-[a-f0-9]{16}$/.test(id)) throw new Error('Invalid integration run ID');
  const filter = ['--filter', 'label=' + label + '=' + id];
  const ids = docker(['ps', '-aq', ...filter]).split(/\s+/).filter(Boolean);
  if (ids.length) docker(['rm', '-fv', ...ids]);
  const networks = docker(['network', 'ls', '-q', ...filter]).split(/\s+/).filter(Boolean);
  if (networks.length) docker(['network', 'rm', ...networks]);
  if (docker(['ps', '-aq', ...filter]) || docker(['network', 'ls', '-q', ...filter]))
    throw new Error('Docker resources remain for ' + id);
}

export async function startDatabase(id, report, signal) {
  for (const image of Object.values(images)) {
    try { docker(['image', 'inspect', '--format', '{{.Id}}', image]); }
    catch { throw new Error('Missing local image. Prepare with docker pull ' + image); }
  }
  report.docker = { label: label + '=' + id, containers: [id + '-db', id + '-auth', id + '-api'],
    networks: [id, id + '-loopback'] };
  const tags = ['--label', report.docker.label];
  const db = id + '-db';
  const api = id + '-api';
  const run = (name, image, vars, flags, args = []) => docker([
    'run', '--pull=never', '--name', name, '--network', id, ...tags, ...flags,
    ...Object.keys(vars).flatMap(key => ['-e', key]), image, ...args,
  ], { vars, sensitive: true });
  const sql = (input, { user = 'postgres', sensitive = false } = {}) => docker([
    'exec', '-i', db, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', 'postgres',
  ], { input, sensitive });
  const authPassword = secret();
  const apiPassword = secret();
  docker(['network', 'create', '--internal', ...tags, id]);
  run(db, images.db, { POSTGRES_PASSWORD: secret() }, ['-d']);
  report.docker.volumes = JSON.parse(docker(['inspect', '--format', '{{json .Mounts}}', db]))
    .filter(mount => mount.Type === 'volume').map(mount => mount.Name);
  for (let i = 0; ; i++) {
    signal.throwIfAborted();
    try {
      if (sql("select count(*) from pg_roles where rolname in ('authenticated','supabase_auth_admin','service_role');") === '3'
          && docker(['exec', db, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'])) break;
    } catch { /* Initial image setup restarts postgres. */ }
    if (i >= 90) throw new Error('Database startup timed out');
    await delay(1000);
  }
  sql("alter role supabase_auth_admin password '" + authPassword +
    "'; alter role authenticator password '" + apiPassword + "';", { user: 'supabase_admin', sensitive: true });
  const uri = (role, password) => 'postgres://' + role + ':' + password + '@' + db + ':5432/postgres?sslmode=disable';
  run(id + '-auth', images.auth, {
    GOTRUE_DB_DRIVER: 'postgres', GOTRUE_DB_DATABASE_URL: uri('supabase_auth_admin', authPassword),
    GOTRUE_SITE_URL: 'http://localhost', GOTRUE_JWT_SECRET: secret(), API_EXTERNAL_URL: 'http://localhost',
  }, ['--rm'], ['auth', 'migrate']);

  const baseline = readFileSync(baselinePath, 'utf8');
  const pending = pendingMigrations(baseline);
  report.schema = { baseline: digest(baseline), migrations: {} };
  console.log('Loading baseline and %d migrations', pending.length);
  const apply = (file, text) => {
    signal.throwIfAborted();
    try {
      const wrapped = /^\s*begin\s*;/im.test(text) && /^\s*commit\s*;/im.test(text);
      sql(wrapped ? text : 'begin;\n' + text + '\ncommit;');
    } catch (error) { throw new Error(file + ': ' + error.message); }
  };
  apply('baseline', baseline);
  for (const file of pending) {
    await yieldToSignals();
    signal.throwIfAborted();
    const text = readFileSync(resolve(migrationDir, file), 'utf8');
    apply(file, text);
    report.schema.migrations[file] = digest(text);
  }
  await yieldToSignals();
  signal.throwIfAborted();
  report.assertions = [];
  for (const name of ['checkout_return_atomicity', 'checkout_batch', 'offline_checkout_batch', 'offline_checkout_mvp', 'server_owned_admin_audit', 'borrower_plaintext_columns_removed', 'legal_acceptance']) {
    const file = name + '_assertions.sql';
    try { sql(readFileSync(resolve(root, 'supabase/tests', file), 'utf8')); }
    catch (error) { throw new Error(file + ': ' + error.message); }
    report.assertions.push(file);
  }
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 3072 });
  const jwk = key => ({ ...key.export({ format: 'jwk' }), kid: id, alg: 'RS256', use: 'sig' });
  const token = role => new SignJWT({ role }).setProtectedHeader({ alg: 'RS256', kid: id })
    .setIssuedAt().setExpirationTime('1h').sign(privateKey);
  const service = await token('service_role');
  const anon = await token('anon');
  // Docker does not publish ports on internal-only bridges. Only PostgREST
  // joins a second bridge, with a random port bound to host loopback.
  docker(['network', 'create', ...tags, id + '-loopback']);
  run(api, images.api, {
    PGRST_DB_URI: uri('authenticator', apiPassword), PGRST_DB_SCHEMAS: 'public,better_auth',
    PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: JSON.stringify({ keys: [jwk(publicKey)] }),
    PGRST_DB_CONFIG: 'false',
  }, ['--network', id + '-loopback', '-d', '-p', '127.0.0.1::3000']);
  const address = docker(['port', api, '3000/tcp']);
  if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error('Unexpected PostgREST binding ' + address);
  const rest = 'http://' + address;
  sql("notify pgrst, 'reload schema';");
  for (let i = 0; ; i++) {
    signal.throwIfAborted();
    const response = await fetch(rest + '/user?select=id&limit=1', {
      headers: { Authorization: 'Bearer ' + service, 'Accept-Profile': 'better_auth' },
      signal: AbortSignal.timeout(1000), redirect: 'error',
    }).catch(() => null);
    if (response?.ok && (await response.json()).length === 0) break;
    if (i >= 30) throw new Error('Data API readiness failed: ' + (response?.status ?? 'unreachable'));
    await delay(300);
  }
  console.log('Database, SQL assertions and Data API ready');
  return { sql, rest, service, anon, publicJwk: jwk(publicKey), privateJwk: jwk(privateKey) };
}
