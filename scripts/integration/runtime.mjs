import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { bundleWorker } from './bundles.mjs';
import { convertV4MiniflareOptions, Miniflare, Response as WorkerResponse, Log, LogLevel } from 'miniflare';
import { createServer as createVite } from 'vite';
import vue from '@vitejs/plugin-vue';
import { root } from './migrations.mjs';
import { secret } from './database.mjs';
import { names } from './handlers.mjs';

const host = '127.0.0.1';

async function listener(scope, route) {
  const server = createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const url = new URL(req.url, origin);
      if (url.origin !== origin || req.headers.host !== url.host) return res.writeHead(400).end();
      const headers = new Headers(req.headers);
      for (const key of ['host', 'connection', 'content-length', 'transfer-encoding', 'accept-encoding']) headers.delete(key);
      const init = { method: req.method, headers, redirect: 'manual',
        body: chunks.length ? Buffer.concat(chunks) : undefined };
      const result = await route(url, init);
      for (const [key, value] of result.headers) {
        if (!['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'set-cookie'].includes(key))
          res.setHeader(key, value);
      }
      const cookies = result.headers.getSetCookie();
      if (cookies.length) res.setHeader('set-cookie', cookies);
      res.writeHead(result.status).end(Buffer.from(await result.arrayBuffer()));
    } catch (error) {
      console.error('Loopback handler failed:', error.name);
      if (!res.headersSent) res.writeHead(502);
      res.end();
    }
  });
  server.listen(0, host);
  await once(server, 'listening');
  const origin = 'http://' + host + ':' + server.address().port;
  scope.defer(async () => {
    server.close();
    server.closeAllConnections();
    await once(server, 'close');
  });
  return origin;
}

async function worker(scope, bundle, api, options) {
  const mf = new Miniflare({
    ...convertV4MiniflareOptions({
      host, port: 0, cf: false, modules: true, ...bundle,
      log: new Log(LogLevel.NONE),
      outboundService: async req => {
        if (new URL(req.url).origin !== api) return new WorkerResponse(null, { status: 503 });
        const response = await fetch(req.url, { method: req.method, headers: [...req.headers],
          body: req.body ? await req.arrayBuffer() : undefined, redirect: 'error' });
        return new WorkerResponse(response.body ? await response.arrayBuffer() : null,
          { status: response.status, headers: [...response.headers] });
      },
      ...options,
    }),
    // Never forward logs containing request metadata.
    handleStructuredLogs: () => {},
  });
  scope.defer(() => mf.dispose());
  await mf.ready;
  return mf;
}

async function startDeno(scope, bindings) {
  const child = spawn('deno', ['run', '--no-prompt', '--frozen', '--cached-only',
    '--node-modules-dir=none', '--allow-env', '--allow-read=supabase/functions',
    '--allow-net=127.0.0.1', '--import-map=scripts/integration/import-map.json',
    'scripts/integration/functions.ts'], {
    cwd: root, env: { PATH: process.env.PATH, HOME: process.env.HOME, DENO_NO_UPDATE_CHECK: '1', ...bindings },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(child, 'exit');
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
  };
  scope.defer(stop);
  child.stderr.resume();
  const lines = createInterface({ input: child.stdout });
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Deno readiness timeout')), 20_000);
    lines.on('line', line => {
      if (/^READY \d+$/.test(line)) {
        clearTimeout(timeout);
        resolve({ origin: 'http://127.0.0.1:' + line.slice(6), stop });
      }
    });
    exited.then(() => {
      clearTimeout(timeout);
      reject(new Error('Deno exited. Verify frozen Deno cache and function listener imports.'));
    }, reject);
  });
}

export async function runtime(scope, db, report, cacheDir, workspaces) {
  let functions, proxy;
  const calls = report.calls = {};
  report.localServices = ['Vue', 'Worker', 'Better Auth', 'Deno', 'PostgREST', 'Postgres', 'SGW', 'KV'];
  report.excluded = ['hosted workspace redirect', 'external identification', 'Turnstile', 'email delivery'];
  const count = name => { calls[name] = (calls[name] ?? 0) + 1; };
  const trace = {};
  const authApiKey = 'sb_secret_' + secret();
  const serviceApiKey = 'sb_secret_' + secret();
  const publishableApiKey = 'sb_publishable_' + secret();
  const api = await listener(scope, (url, init) => {
    if (trace.redirectProbe) {
      if (url.pathname === '/redirect-target') {
        trace.redirectProbe.forwarded++;
        return Response.json(true);
      }
      if (url.pathname === '/functions/v1/checkout-borrower-lookup') {
        trace.redirectProbe.authenticated = init.headers.get('apikey') === publishableApiKey &&
          init.headers.has('x-itx-edge-proxy-signature');
        return Response.redirect(new URL('/redirect-target', url), 307);
      }
    }
    if (url.pathname.startsWith('/rest/v1/')) {
      count('rest ' + url.pathname.slice(9));
      // Only the local gateway sees the database role JWTs. Preserve user
      // authorization and reject any mixing of Better Auth and other clients.
      const apiKey = init.headers.get('apikey');
      const authClient = init.headers.get('x-client-info') === 'itemtraxx-better-auth-server';
      const bearer = init.headers.get('authorization');
      if (authClient !== (apiKey === authApiKey) || (authClient && bearer !== null))
        return new Response(null, { status: 401 });
      if (!authClient && apiKey !== serviceApiKey && apiKey !== publishableApiKey)
        return new Response(null, { status: 401 });
      init.headers.delete('apikey');
      if (bearer === null || bearer === 'Bearer ' + apiKey)
        init.headers.set('authorization', 'Bearer ' + (apiKey === publishableApiKey ? db.anon : db.service));
      const send = () => fetch(db.rest + url.pathname.slice(8) + url.search, init);
      // Background inventory refreshes share this listener. Pass only a
      // classification to the counter, never the barcode or query string.
      const barcodeLookup = url.pathname === '/rest/v1/items' && url.searchParams.has('barcode');
      const path = url.pathname.slice(9);
      const replayLookup = (['items', 'borrowers'].includes(path) && url.searchParams.get('id')?.startsWith('eq.')) ||
        ['item_access_grants', 'borrower_access_grants'].includes(path);
      return trace.rest ? trace.rest(path, send, barcodeLookup, replayLookup) : send();
    }
    if (functions && url.pathname.startsWith('/functions/v1/')) {
      count('function ' + url.pathname.slice(14));
      const send = () => fetch(functions.origin + url.pathname + url.search, init)
        .catch(() => new Response(null, { status: 502 }));
      const name = url.pathname.slice(14);
      if (!trace.chunk || init.method !== 'POST' || !['checkoutReturn', 'offline-checkout'].includes(name))
        return send();
      return trace.chunk(name, JSON.parse(init.body), send);
    }
    return new Response(null, { status: 404 });
  });
  const edge = await listener(scope, (url, init) => {
    if (url.pathname === '/identify/identify') {
      // External browser identification is intentionally unavailable locally.
      return new Response(null, { status: 204, headers: { 'access-control-allow-origin': app } });
    }
    count('worker ' + url.pathname);
    return proxy.dispatchFetch(url.href, init);
  });
  const vite = await createVite({
    root, configFile: false, envDir: false, cacheDir: join(cacheDir, 'vite'), plugins: [vue()], logLevel: 'error',
    server: { host, port: 0, hmr: false, cors: false, watch: null },
    optimizeDeps: { exclude: ['boneyard-js'] },
    define: Object.fromEntries(Object.entries({
      VITE_SUPABASE_URL: edge, VITE_SUPABASE_PUBLISHABLE_KEY: publishableApiKey, VITE_EDGE_PROXY_URL: edge,
      VITE_TURNSTILE_SITE_KEY: '', VITE_E2E_TEST_UTILS: 'false', VITE_BETTER_AUTH_IDENTIFY_URL: edge + '/identify',
    }).map(([name, value]) => ['import.meta.env.' + name, JSON.stringify(value)])),
  });
  scope.defer(() => vite.close());
  await vite.listen();
  const app = 'http://' + host + ':' + vite.httpServer.address().port;
  const common = {
    SUPABASE_URL: api,
    ITX_ENVIRONMENT: 'local', ITX_EDGE_PROXY_SHARED_SECRET: secret(), ITX_INTERNAL_AUTH_SECRET: secret(),
    BETTER_AUTH_JWT_ISSUER: edge, BETTER_AUTH_JWT_AUDIENCE: 'authenticated',
  };
  const gatewaySecret = secret();
  const kek = randomBytes(32);
  const gateway = await worker(scope, bundleWorker('sgw', cacheDir, report), api, {
    kvNamespaces: ['KEYS'], r2Buckets: ['KMS_BACKUPS', 'ITEM_UPDATES'], bindings: {
      SUPABASE_URL: api, SGW_SUPABASE_SECRET_KEY: serviceApiKey, SGW_LOCAL_DEV: 'true',
      KMS_INTERNAL_SECRET: gatewaySecret, MASTER_KEK: kek.toString('base64'),
    },
  });
  const sgw = await listener(scope, (url, init) => {
    count('gateway ' + url.pathname);
    return gateway.dispatchFetch(url.href, init);
  });
  const functionBindings = {
    ...common, ALLOWED_FUNCTIONS: names, ITX_ALLOWED_ORIGINS: app,
    ITX_SECRET_KEY: serviceApiKey, ITX_PUBLISHABLE_KEY: publishableApiKey,
    ITX_SGW_INTERNAL_SECRET: gatewaySecret, ITX_SGW_LOCAL_ORIGIN: sgw,
    BETTER_AUTH_JWKS_URL: edge + '/api/auth/.well-known/jwks.json',
    ITX_LOGIN_NOTIFY_ENABLED: 'false', ITX_TRUSTED_INGRESS_REPLAY_STORE: 'database',
  };
  const startEngine = ({ online, offline }, onlineScope = 'all') => startDeno(scope, {
    ...functionBindings,
    ...(online === 'batch' ? {
      ITX_CHECKOUT_BATCH_ENABLED: 'true', ITX_CHECKOUT_BATCH_WORKSPACES: onlineScope,
    } : {}),
    ...(offline === 'batch' ? {
      ITX_OFFLINE_CHECKOUT_BATCH_ENABLED: 'true', ITX_OFFLINE_CHECKOUT_BATCH_WORKSPACES: workspaces.join(','),
    } : {}),
  });
  const primary = functions = await startEngine(report.engines);
  const alternates = {};
  // Only the test controller can redirect a retry to another Deno process.
  const switchEngine = async (enabled, axis = 'online') => {
    if (!enabled) { functions = primary; return; }
    alternates[axis] ??= await startEngine({
      ...report.engines, [axis]: report.engines[axis] === 'batch' ? 'per-item' : 'batch',
    }, axis === 'online' ? workspaces.join(',') : 'all');
    functions = alternates[axis];
  };
  proxy = await worker(scope, bundleWorker('edge-proxy', cacheDir, report), api, {
    r2Buckets: ['ORGANIZATION_LOGOS'],
    bindings: { ...common, ALLOWED_FUNCTIONS: names, ALLOWED_ORIGINS: app,
      SUPABASE_SECRET_KEY: authApiKey, SUPABASE_PUBLISHABLE_KEY: publishableApiKey,
      BETTER_AUTH_URL: edge, BETTER_AUTH_TRUSTED_ORIGINS: app, BETTER_AUTH_SECRET: secret(),
      BETTER_AUTH_PASSKEY_RP_ID: host, BETTER_AUTH_PASSKEY_ORIGIN: app,
      BETTER_AUTH_JWT_PRIVATE_JWK: JSON.stringify(db.privateJwk),
      BETTER_AUTH_JWT_PUBLIC_JWK: JSON.stringify({ keys: [db.publicJwk] }),
    },
    ratelimits: Object.fromEntries(Object.entries({
      PUBLIC_AUTH: 30, PUBLIC_STATUS: 60, PUBLIC_SUBMISSION: 6, SESSION_EXCHANGE: 120, SESSION_REFRESH: 60,
    }).map(([key, limit], index) => [key + '_RATE_LIMITER',
      { namespace_id: String(index + 1), simple: { limit, period: 60 } }])),
  });
  console.log('Local Worker, Deno functions, SGW and Vue ready');
  return { app, edge, trace, switchEngine, stopFunctions: primary.stop, kek, keys: (await gateway.getBindings()).KEYS, sgw, gatewaySecret };
}
