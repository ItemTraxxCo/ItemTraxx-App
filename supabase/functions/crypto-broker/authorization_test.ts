import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { createBrokerHandler } from './handler.ts';

const workspace = 'd8b57c2b-c473-451e-9d0b-a0989ac8a8a4';
const otherWorkspace = 'fe2c2477-e6aa-462b-ab3c-502ba53bcba3';
const id = 'e535bd49-df6a-4c94-8e77-f9497ab83e43';

function setup(options: { role?: string; valid?: boolean; missing?: boolean; rowWorkspace?: string; gatewayFailure?: boolean; nameOnly?: boolean; borrowerAccessMode?: string; borrowerDeleted?: boolean; modeUnavailable?: boolean; legacyMode?: boolean; realGateway?: (op: string, body: Record<string, unknown>) => Promise<Record<string, unknown>> } = {}) {
  let gatewayCalls = 0;
  const rateScopes: string[] = [];
  let createArgs: Record<string, unknown> | undefined;
  let restoreCalls = 0;
  const borrowerReaders: string[] = [];
  let layout: Record<string, unknown> = {};
  const query = (table: string) => {
    const filters: Record<string, unknown> = {};
    return {
      select() { return this; },
      match(owner: Record<string, string>) {
        assertEquals(owner, { workspace_id: workspace, profile_id: id });
        return this;
      },
      upsert(values: Record<string, unknown>) {
        const { workspace_id, profile_id, ...patch } = values;
        assertEquals(workspace_id, workspace);
        assertEquals(profile_id, id);
        layout = { ...layout, ...patch };
        return this;
      },
      eq(column: string, value: unknown) { filters[column] = value; return this; },
      is() { return this; },
      not() { return this; },
      maybeSingle() { if (table === "admin_layouts") return Promise.resolve({data:layout,error:null}); const matching = filters.workspace_id === (options.rowWorkspace ?? workspace) && (!filters.access_mode || filters.access_mode === (options.borrowerAccessMode ?? 'all')); return Promise.resolve({ data: matching ? { id, access_mode: options.borrowerAccessMode ?? 'all', encrypted_data: 'cipher', nonce: 'nonce', auth_tag: 'tag', key_version: 1 } : null, error: null }); },
      single() {
        if (table === 'admin_layouts') return Promise.resolve({data:layout,error:null});
        if (table === 'profiles') return Promise.resolve({ data: { workspace_id: workspace, role: options.role ?? 'workspace_admin', is_active: true }, error: null });
        return Promise.resolve({ data: { status: 'active' }, error: null });
      },
      order() { return this; },
      range() { return this.in(); },
      in() {
        const matching = filters.workspace_id === (options.rowWorkspace ?? workspace) && (!filters.access_mode || filters.access_mode === (options.borrowerAccessMode ?? 'all'));
        if (table === 'item_logs') return Promise.resolve({ data: matching ? [{ id, checked_out_by: id }] : [], error: null });
        return Promise.resolve({ data: matching ? [{ id, access_mode: options.borrowerAccessMode ?? 'all', deleted_at: options.borrowerDeleted ? '2026-01-01' : null, encrypted_data: 'cipher', nonce: 'nonce', auth_tag: 'tag', key_version: 1 }] : [], error: null });
      },
    };
  };
  let clientCount = 0;
  const client = (kind: string) => ({ from: (table: string) => { if (table === 'borrowers') borrowerReaders.push(kind); return query(table); }, rpc: (name: string, args: Record<string, unknown>) => { if (name === 'consume_rate_limit') rateScopes.push(String(args.p_scope)); if (name === 'borrower_workspace_encryption_enabled') { assertEquals(args.p_workspace_id, workspace); return Promise.resolve({ data: options.modeUnavailable ? null : !options.legacyMode, error: null }); } if (name === 'restore_encrypted_borrower') { restoreCalls++; return Promise.resolve({ data: true, error: null }); } if (name === 'create_encrypted_borrower') { createArgs = args; return Promise.resolve({ data: args.p_id, error: null }); } return Promise.resolve({ data: [{ allowed: true, retry_after_seconds: null }], error: null }); } });
  const handler = createBrokerHandler({
    createClient: () => client(++clientCount % 2 ? 'user' : 'admin') as never,
    getExternalAuthUser: async () => ({ data: { user: { id } }, error: null }) as never,
    validateAccountDeviceSession: async () => ({ valid: options.valid ?? true, relationMissing: options.missing ?? false }) as never,
    requireTrustedEdgeIngress: async () => null,
    isKillSwitchWriteBlocked: () => false,
    getEnv: (name: string) => ({ ITX_SUPABASE_URL: 'https://example.supabase.co', ITX_PUBLISHABLE_KEY: 'sb_publishable_test', ITX_SECRET_KEY: 'sb_secret_test', ITX_SGW_INTERNAL_SECRET: 's'.repeat(32) } as Record<string, string>)[name],
    callGateway: async (_op: unknown, body: Record<string, unknown>) => {
      gatewayCalls++;
      assertEquals(body.workspace_id, workspace);
      if (options.gatewayFailure) throw new Error('secret and plaintext must never be returned');
      if (options.realGateway) return await options.realGateway(String(_op), body);
      if (_op === 'encrypt') return { ciphertext: 'cipher', nonce: 'nonce', auth_tag: 'tag', borrower_id_hash: 'a'.repeat(64), borrower_email_hash: 'b'.repeat(64) };
      return { items: [{ id, payload: options.nameOnly ? { first_name: 'Ada', last_name: 'Lovelace', borrower_id: '123' } : { username: 'Alice', borrower_id: '123' } }] };
    },
  } as never);
  const run = (body: Record<string, unknown> = { action: 'decrypt', ids: [id] }) => handler(new Request('https://example.com/functions/crypto-broker', { method: 'POST', headers: { authorization: 'Bearer test', 'content-type': 'application/json' }, body: JSON.stringify({ ...body, device_id: 'device', workspace_id: otherWorkspace }) }));
  return { run, getGatewayCalls: () => gatewayCalls, getCreateArgs: () => createArgs, getRestoreCalls: () => restoreCalls, getBorrowerReaders: () => borrowerReaders, getRateScopes: () => rateScopes };
}

Deno.test('workspace mode is session scoped and fails closed when unavailable', async () => {
  const tenant = setup({ role: 'tenant_account' });
  const response = await tenant.run({ action: 'mode' });
  assertEquals(response.status, 200);
  assertEquals((await response.json()).data.encrypted, true);
  assertEquals(tenant.getGatewayCalls(), 0);
  assertEquals((await setup({ modeUnavailable: true }).run({ action: 'mode' })).status, 503);
  assertEquals((await setup({ valid: false }).run({ action: 'mode' })).status, 401);
});

Deno.test('encrypted creation fails closed before workspace cutover', async () => {
  const payload = { first_name: 'Synthetic', last_name: null, borrower_id: 'ABC123', email: null, access_mode: 'all', profile_ids: [] };
  for (const options of [{ legacyMode: true }, { modeUnavailable: true }]) {
    const t = setup(options);
    assertEquals((await t.run({ action: 'create', payload })).status, 503);
    assertEquals(t.getGatewayCalls(), 0);
    assertEquals(t.getCreateArgs(), undefined);
  }
});
Deno.test('directory pages use bounded read buckets while writes use the admin bucket', async () => {
  const t = setup();
  assertEquals((await t.run({ action: 'list', page: 0, page_size: 20 })).status, 200);
  assertEquals((await t.run({ action: 'list', archived: true, page: 0, page_size: 20 })).status, 200);
  assertEquals((await t.run()).status, 200);
  assertEquals(t.getRateScopes(), ['borrower_directory', 'borrower_directory_archived', 'admin']);
});
Deno.test('tenant directory reads through RLS and excludes private email', async () => {
  const t = setup({ role: 'tenant_account', nameOnly: true });
  const response = await t.run({ action: 'list', page: 0, page_size: 20 });
  assertEquals(response.status, 200);
  assertEquals(t.getBorrowerReaders(), ['user']);
  const result = await response.json();
  assertEquals(result.data.rows[0].username, 'Ada Lovelace');
  assertEquals('email' in result.data.rows[0], false);
});
Deno.test('tenant cannot use archived or privileged broker actions', async () => {
  for (const body of [{ action: 'list', archived: true, page: 0, page_size: 20 }, { action: 'decrypt', ids: [id] }, { action: 'hash-index', values: { borrower_id: '123' } }, { action: 'restore', id }]) {
    const t = setup({ role: 'tenant_account' });
    assertEquals((await t.run(body)).status, 403);
    assertEquals(t.getGatewayCalls(), 0);
  }
});
Deno.test('log names require visible workspace logs before decryption', async () => {
  const ok = setup({ nameOnly: true });
  const response = await ok.run({ action: 'decrypt-log-borrowers', ids: [id] });
  assertEquals(response.status, 200);
  assertEquals((await response.json()).data[0], { id, borrower: { username: 'Ada Lovelace', borrower_id: '123' } });
  const denied = setup({ rowWorkspace: otherWorkspace });
  assertEquals((await denied.run({ action: 'decrypt-log-borrowers', ids: [id] })).status, 404);
  assertEquals(denied.getGatewayCalls(), 0);
  const tenant = setup({ role: 'tenant_account' });
  assertEquals((await tenant.run({ action: 'decrypt-log-borrowers', ids: [id] })).status, 403);
});
Deno.test('individual accounts cannot decrypt restricted or archived borrower history', async () => {
  for (const options of [{ borrowerAccessMode: 'restricted' }, { borrowerDeleted: true }]) {
    const t = setup({ role: 'individual_account', ...options });
    assertEquals((await t.run({ action: 'decrypt-log-borrowers', ids: [id] })).status, 404);
    assertEquals(t.getGatewayCalls(), 0);
  }
});
Deno.test('individual account active reads use RLS and archived reads exclude restricted borrowers', async () => {
  const active = setup({ role: 'individual_account' });
  assertEquals((await active.run({ action: 'list', page: 0, page_size: 20 })).status, 200);
  assertEquals(active.getBorrowerReaders(), ['user']);
  const decrypt = setup({ role: 'individual_account' });
  assertEquals((await decrypt.run()).status, 200);
  assertEquals(decrypt.getBorrowerReaders(), ['user']);
  const archived = setup({ role: 'individual_account', borrowerAccessMode: 'restricted' });
  const response = await archived.run({ action: 'list', archived: true, page: 0, page_size: 20 });
  assertEquals(response.status, 200);
  assertEquals((await response.json()).data.rows, []);
  assertEquals(archived.getGatewayCalls(), 0);
  const restore = setup({ role: 'individual_account', borrowerAccessMode: 'restricted' });
  assertEquals((await restore.run({ action: 'restore', id })).status, 404);
  assertEquals(restore.getGatewayCalls(), 0);
  assertEquals(restore.getRestoreCalls(), 0);
});

Deno.test('broker authorizes an active admin and uses the profile workspace', async () => {
  const t = setup(); const response = await t.run();
  assertEquals(response.status, 200); assertEquals(t.getGatewayCalls(), 1);
});
Deno.test('broker denies another workspace borrower without decrypting', async () => {
  const t = setup({ rowWorkspace: otherWorkspace }); const response = await t.run();
  assertEquals(response.status, 404); assertEquals(t.getGatewayCalls(), 0);
});
Deno.test('broker denies tenant users, revoked sessions and unavailable session controls', async () => {
  for (const [options, status] of [[{ role: 'tenant_account' }, 403], [{ valid: false }, 401], [{ missing: true }, 503]] as const) {
    const t = setup(options); assertEquals((await t.run()).status, status); assertEquals(t.getGatewayCalls(), 0);
  }
});
Deno.test('broker fails closed if SGW is unavailable', async () => {
  const t = setup({ gatewayFailure: true }); const response = await t.run();
  assertEquals(response.status, 503); assertEquals((await response.text()).includes('plaintext'), false);
});

Deno.test('directory decrypts only a bounded page in the authenticated workspace', async () => {
  const t = setup();
  const response = await t.run({ action: 'list', page: 0, page_size: 50 });
  assertEquals(response.status, 200);
  const result = await response.json();
  assertEquals(result.data.rows[0].username, 'Alice');
  assertEquals(result.data.rows[0].workspace_id, workspace);
  assertEquals((await t.run({ action: 'list', page: 0, page_size: 101 })).status, 400);
});

Deno.test('directory accepts first and last names without a synthetic username', async () => {
  const t = setup({ nameOnly: true });
  const response = await t.run({ action: 'list', page: 0, page_size: 50 });
  assertEquals(response.status, 200);
  const result = await response.json();
  assertEquals(result.data.rows[0].display_name, 'Ada Lovelace');
  assertEquals(result.data.rows[0].first_name, 'Ada');
});

Deno.test('creation sends names and email only to encryption, never the database RPC', async () => {
  const t = setup();
  const response = await t.run({ action: 'create', payload: { first_name: 'Ada', last_name: 'Lovelace', borrower_id: 'ID123', email: 'ada@example.test', access_mode: 'all', profile_ids: [] } });
  assertEquals(response.status, 200);
  const stored = JSON.stringify(t.getCreateArgs());
  assertEquals(stored.includes('Ada'), false);
  assertEquals(stored.includes('ID123'), false);
  assertEquals(stored.includes('ada@example.test'), false);
});

Deno.test('encrypted creation rejects invalid identity, tenant role and unavailable gateway', async () => {
  const payload = { first_name: 'Ada', last_name: null, borrower_id: 'ABC123', email: null, access_mode: 'all', profile_ids: [] };
  for (const [options, input, expected] of [
    [{ role: 'tenant_account' }, payload, 403],
    [{}, { ...payload, first_name: '  ' }, 400],
    [{}, { ...payload, borrower_id: 'A-1' }, 400],
    [{ gatewayFailure: true }, payload, 503],
  ] as const) {
    const t = setup(options);
    assertEquals((await t.run({ action: 'create', payload: input })).status, expected);
    assertEquals(t.getCreateArgs(), undefined);
  }
});

Deno.test('named creation reaches the real local SGW and sends only ciphertext to the DB boundary', async () => {
  const { generateWorkspaceKeys } = await import('../../../cloudflare/sgw/crypto.mjs');
  const { handleRequest } = await import('../../../cloudflare/sgw/worker.mjs');
  const key = crypto.getRandomValues(new Uint8Array(32));
  const wrapped = await generateWorkspaceKeys(key, workspace);
  const secret = 's'.repeat(32);
  const env = { MASTER_KEK: btoa(String.fromCharCode(...key)), KMS_INTERNAL_SECRET: secret, KEYS: { get: async () => JSON.stringify(wrapped) } };
  const gateway = async (op: string, body: Record<string, unknown>) => {
    const response = await handleRequest(new Request('https://sgw.itemtraxx.com/v1/crypto/' + op, { method: 'POST', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }), env, async () => true);
    if (!response.ok) throw new Error('SGW failed');
    return await response.json();
  };
  const t = setup({ realGateway: gateway });
  const result = await t.run({ action: 'create', payload: { first_name: 'Ada', last_name: 'Lovelace', borrower_id: 'ABC123', email: 'ada@example.test', access_mode: 'all', profile_ids: [] } });
  assertEquals(result.status, 200);
  const args = t.getCreateArgs()!;
  const saved = JSON.stringify(args);
  assertEquals(saved.includes('Ada'), false);
  assertEquals(saved.includes('ABC123'), false);
  const decrypted: any = await gateway('decrypt', { workspace_id: workspace, items: [{ id: args.p_id, ciphertext: args.p_encrypted_data, nonce: args.p_nonce, auth_tag: args.p_auth_tag }] });
  assertEquals(decrypted.items[0].payload, { first_name: 'Ada', last_name: 'Lovelace', borrower_id: 'ABC123', email: 'ada@example.test' });
});

Deno.test('archived records use the broker and decrypt before restore', async () => {
  const t = setup({ nameOnly: true });
  const list = await t.run({ action: 'list', archived: true, page: 0, page_size: 50 });
  assertEquals(list.status, 200);
  assertEquals((await list.json()).data.rows[0].display_name, 'Ada Lovelace');
  const restore = await t.run({ action: 'restore', id });
  assertEquals(restore.status, 200);
  assertEquals((await restore.json()).data.display_name, 'Ada Lovelace');
  assertEquals(t.getRestoreCalls(), 1);
});
Deno.test('restore fails closed when decryption fails or the row is outside the workspace', async () => {
  for (const options of [{ gatewayFailure: true }, { rowWorkspace: otherWorkspace }]) {
    const t = setup(options);
    const response = await t.run({ action: 'restore', id });
    assertEquals(response.status === 503 || response.status === 404, true);
    assertEquals(t.getRestoreCalls(), 0);
  }
});

Deno.test('item updates use the authenticated workspace, active item and device and never accept a client author', async () => {
  const body = {action:'updates_post',item_id:id,text:'Repair note',photos:['/9j/2Q=='],author:'false'};
  for (const options of [{role:'tenant_account'},{valid:false},{rowWorkspace:otherWorkspace}]) {
    const handler=setup(options);
    assertEquals((await handler.run(body)).ok,false);
    assertEquals(handler.getGatewayCalls(),0);
  }
  const handler=setup({realGateway:async(op, payload)=>{
    assertEquals(op,'item-updates');
    assertEquals(payload.author,'Workspace member');
    assertEquals(payload.workspace_id,workspace);
    assertEquals(payload.item_id,id);
    return {update:{id}};
  }});
  assertEquals((await handler.run(body)).status,200);
  assertEquals((await handler.run({...body,photos:['not an image']})).status,400);
  assertEquals((await handler.run({...body,text:'',photos:[]})).status,400);
  assertEquals(handler.getGatewayCalls(),1);
  const failed=await setup({gatewayFailure:true}).run(body);
  assertEquals(failed.status,503);
  assertEquals((await failed.text()).includes(body.text),false);
});

Deno.test('individual discussion round trip through broker and local SGW stores only a sealed envelope', async () => {
  const { generateWorkspaceKeys } = await import('../../../cloudflare/sgw/crypto.mjs');
  const { handleRequest } = await import('../../../cloudflare/sgw/worker.mjs');
  const key = crypto.getRandomValues(new Uint8Array(32));
  const wrapped = await generateWorkspaceKeys(key, workspace);
  const objects = new Map<string, string>();
  const secret = 't'.repeat(32);
  const env = {
    MASTER_KEK: btoa(String.fromCharCode(...key)),
    KMS_INTERNAL_SECRET: secret,
    KEYS: { get: async () => JSON.stringify(wrapped) },
    ITEM_UPDATES: {
      put: async (path: string, data: string) => objects.set(path, data),
      get: async (path: string) => ({ json: async () => JSON.parse(objects.get(path)!) }),
      list: async ({ prefix }: { prefix: string }) => ({
        objects: [...objects.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key })),
      }),
    },
  };
  const handler = setup({
    role: 'individual_account',
    realGateway: async (op, body) => {
      const result = await handleRequest(new Request('https://example.test/v1/crypto/' + op, {
        method: 'POST', headers: { authorization: 'Bearer ' + secret }, body: JSON.stringify(body),
      }), env, async () => true);
      assertEquals(result.status, 200);
      return await result.json();
    },
  });
  const text = 'Synthetic photo update';
  const photos = [btoa('\xff\xd8\xff' + 'x'.repeat(180000) + '\xff\xd9')];
  const post = await handler.run({ action: 'updates_post', item_id: id, text, photos });
  assertEquals(post.status, 200);
  assertEquals(objects.size, 1);
  for (const [path, data] of objects) {
    assertEquals(path.startsWith('v1/' + workspace + '/' + id + '/'), true);
    assertEquals(Object.keys(JSON.parse(data)).sort(), ['auth_tag', 'ciphertext', 'nonce']);
    assertEquals(data.includes(text) || data.includes(photos[0]), false);
  }
  const result = await handler.run({ action: 'updates_list', item_id: id });
  const entry = (await result.json()).data.updates[0];
  assertEquals(entry.text, text);
  assertEquals(entry.photos, photos);
});

Deno.test('layout patches preserve independent preferences and use only the authenticated owner', async () => {
  for (const role of ['individual_account', 'workspace_admin']) {
    const client = setup({ role });
    const patch = { action: 'layout_save', profile_id: otherWorkspace };
    assertEquals((await client.run({ ...patch, collapsed: true })).status, 200);
    assertEquals((await client.run({ ...patch, shortcuts: ['export'] })).status, 200);
    assertEquals((await client.run({ ...patch, shortcuts: ['export', 'export'] })).status, 400);
    assertEquals((await client.run({ ...patch, shortcuts: ['unknown'] })).status, 400);
    const read = await client.run({ action: 'layout_get' });
    assertEquals((await read.json()).data, { collapsed: true, shortcuts: ['export'] });
  }
  const tenant = setup({ role: 'tenant_account' });
  assertEquals((await tenant.run({ action: 'layout_save', collapsed: true })).status, 403);
});
