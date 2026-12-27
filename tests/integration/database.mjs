import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { blocked } from './lock.mjs';

// Separate workspace so these rows never alter the UI fixture or its counters.
export async function databaseRace({ sql, service, anon, rest }, report, signal) {
  const [ws, actor, borrower, item] = Array.from({ length: 4 }, () => randomUUID());
  sql(`begin;
    insert into public.workspaces(id,name,slug,status) values ('${ws}','DB race','db-race','suspended');
    insert into public.sgw_workspace_key_lifecycle(workspace_id,state) values ('${ws}','active');
    select public.initialize_empty_workspace_borrower_encryption('${ws}');
    update public.workspaces set status='active' where id='${ws}';
    insert into public.profiles(id,workspace_id,role,auth_email,is_active)
      values ('${actor}','${ws}','workspace_admin','race@example.test',true);
    insert into public.borrowers(id,workspace_id,encrypted_data,nonce,auth_tag,key_version,borrower_id_hash)
      values ('${borrower}','${ws}','cipher','nonce','tag',1,repeat('a',64));
    insert into public.items(id,workspace_id,name,barcode,status)
      values ('${item}','${ws}','Fixture','RUN-1','available');
    commit;`);
  const pack = randomUUID();
  sql(`insert into public.offline_checkout_packs(id,workspace_id,profile_id,device_id,expires_at)
    values ('${pack}','${ws}','${actor}','db-race',now()+interval '1 hour');`);
  const record = report.databaseRace = { name: 'R1 concurrent auto retry', passed: false };
  const body = JSON.stringify({
    p_workspace_id: ws, p_profile_id: actor, p_borrower_id: borrower, p_item_id: item,
    p_operation_id: randomUUID(), p_action_type: 'auto',
  });
  const batchRequest = token => fetch(rest + '/rpc/apply_checkout_return_batch_v1', {
    method: 'POST', redirect: 'error',
    body: JSON.stringify({
      p_workspace_id: ws, p_profile_id: actor, p_borrower_id: borrower,
      p_operation_id: randomUUID(), p_action_type: 'checkout', p_barcodes: ['MISSING'],
    }),
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  const denied = await batchRequest(anon);
  assert.ok([401, 403, 404].includes(denied.status));
  await denied.arrayBuffer();
  const allowed = await batchRequest(service);
  assert.equal(allowed.status, 200);
  assert.deepEqual(await allowed.json(), [{ ordinal: 1, status: 'skipped', retry_audit: true }]);
  record.batchApi = { anon: denied.status, service: allowed.status };
  const offlineRequest = token => fetch(rest + '/rpc/apply_offline_checkout_batch_v1', {
    method: 'POST', redirect: 'error',
    body: JSON.stringify({
      p_workspace_id: ws, p_profile_id: actor, p_device_id: 'db-race', p_pack_id: pack,
      p_operation_id: randomUUID(), p_created_at: new Date().toISOString(), p_encrypted_mode: true,
      p_items: [{ item_id: item, barcode: 'RUN-1', borrower_id: borrower, intent: 'checkout',
        expected_status: 'available', expected_checked_out_by: null }],
    }),
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  const offlineDenied = await offlineRequest(anon);
  assert.ok([401, 403, 404].includes(offlineDenied.status));
  await offlineDenied.arrayBuffer();
  const offlineAllowed = await offlineRequest(service);
  assert.equal(offlineAllowed.status, 200);
  assert.deepEqual(await offlineAllowed.json(), { remaining: 0, results: [{
    ordinal: 1, item_id: item, status: 'needs_review', reason: 'item_unavailable', refresh_state: false,
  }] });
  record.offlineBatchApi = { anon: offlineDenied.status, service: offlineAllowed.status };
  const submit = () => fetch(rest + '/rpc/apply_checkout_return_item', {
    method: 'POST', redirect: 'error', body,
    headers: { authorization: 'Bearer ' + service, 'content-type': 'application/json' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
  });
  const results = await blocked({ report, tenant: { ws }, sql }, record, () => [submit(), submit()]);
  const statuses = [];
  for (const response of results) {
    assert.equal(response.status, 200);
    statuses.push((await response.json()).status);
  }
  assert.deepEqual(statuses.sort(), ['idempotent', 'processed']);
  assert.equal(sql(`select count(*) from public.items where id='${item}' and status='checked_out'
    and checked_out_by='${borrower}' and (select count(*) from public.item_logs where item_id='${item}')=1;`), '1');
  record.passed = true;
  console.log('PASS', record.name);
}
