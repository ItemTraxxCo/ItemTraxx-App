import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Exercise both PostgREST's computed field and the same private exemption used at sign-in.
export async function paperDpa({ sql, service, anon, rest }, signal) {
  assert.equal(sql(`select count(*) from pg_proc
    where oid in ('public.signed_paper_dpa(public.workspaces)'::regprocedure,
      'public.super_start_workspace_audit(uuid,text,uuid,jsonb)'::regprocedure,
      'public.super_save_workspace_settings(uuid,uuid,text,text,jsonb,boolean)'::regprocedure)
      and (has_function_privilege('anon', oid, 'execute')
        or has_function_privilege('authenticated', oid, 'execute'))`), '0');
  const [ws, personal, actor, primary] = Array.from({ length: 4 }, () => randomUUID());
  sql(`begin;
    insert into public.workspaces(id,name,slug,status) values
      ('${ws}','School','paper-school','suspended'), ('${personal}','Personal','paper-personal','suspended');
    insert into public.workspace_policies(workspace_id,account_category) values ('${personal}','individual');
    insert into public.profiles(id,workspace_id,role,auth_email,is_active) values
      ('${actor}',null,'super_admin','operator@example.test',true),
      ('${primary}','${ws}','workspace_admin','primary@example.test',true);
    insert into public.sgw_workspace_key_lifecycle(workspace_id,state) values ('${ws}','active');
    select public.initialize_empty_workspace_borrower_encryption('${ws}');
    update public.workspaces set status='active',primary_admin_profile_id='${primary}' where id='${ws}';
    commit;`);
  const request = (path, body, token = service) => fetch(rest + path, {
    method: body ? 'POST' : 'GET', redirect: 'error', body: JSON.stringify(body),
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  const save = (changes, token) => request('/rpc/super_save_workspace_settings', {
    p_workspace_id: ws, p_actor_id: actor, p_name: 'School', p_slug: 'paper-school',
    p_policy: { account_category: 'education', plan_code: 'education', checkout_due_hours: 72, feature_flags: {} },
    ...changes,
  }, token);
  const check = async (covered, pending) => {
    const res = await request('/workspaces?id=eq.' + ws + '&select=name,signed_paper_dpa,workspace_policies(account_category)');
    assert.equal(res.status, 200);
    const [row] = await res.json();
    assert.equal(row.name, 'School');
    assert.equal(row.signed_paper_dpa, covered);
    const docs = await request('/rpc/list_pending_legal_acceptances', { p_profile_id: primary });
    assert.equal(docs.status, 200);
    assert.equal((await docs.json()).length, pending);
  };
  const enable = { p_signed_paper_dpa: true };
  const coverageOnly = { p_name: null, p_slug: null, p_policy: null };
  const audit = (id, token) => request('/rpc/super_start_workspace_audit', {
    p_actor_id: id, p_action: 'update_workspace', p_workspace_id: ws, p_metadata: { signed_paper_dpa: true },
  }, token);
  assert.ok([401, 403, 404].includes((await audit(actor, anon)).status));
  assert.equal((await audit(primary)).status, 403);
  // New Super Admins have only a profile. Migrated operators also have a legacy user.
  for (const legacy of [false, true]) {
    if (legacy) sql(`insert into auth.users(id) values ('${actor}')`);
    const response = await audit(actor);
    assert.equal(response.status, 200);
    const id = await response.json();
    const row = JSON.parse(sql(`select to_jsonb(a) from public.super_admin_audit_logs a where id='${id}'`));
    assert.equal(row.actor_id, legacy ? actor : null);
    assert.equal(row.target_id, ws);
    assert.deepEqual(row.metadata, { actor_profile_id: actor, audit_stage: 'started', signed_paper_dpa: true });
  }
  assert.ok([401, 403, 404].includes((await save(enable, anon)).status));
  assert.equal((await save({ ...enable, p_actor_id: primary })).status, 403);
  assert.equal((await save({ ...enable, p_workspace_id: personal, p_slug: 'paper-personal' })).status, 400);
  assert.equal((await save({ ...coverageOnly, ...enable, p_workspace_id: personal })).status, 400);
  assert.equal((await save(coverageOnly)).status, 400);
  await check(false, 2);
  assert.equal((await save(enable)).status, 204);
  await check(true, 0);
  const recorded = () => sql(`select recorded_at from private.signed_paper_dpas where workspace_id='${ws}'`);
  const first = recorded();
  assert.ok(first);
  assert.equal((await save(enable)).status, 204);
  assert.equal((await save({})).status, 204);
  assert.equal(recorded(), first);
  // Invalid policy must roll back the rename and leave coverage intact.
  assert.equal((await save({ p_name: 'Failed edit', p_signed_paper_dpa: false, p_policy: {} })).status, 400);
  await check(true, 0);
  sql(`update public.workspace_policies set billing_email='changed@example.test',
    feature_flags='{"future_flag":true}', checkout_due_hours=48 where workspace_id='${ws}'`);
  const policy = () => sql(`select to_jsonb(p) from public.workspace_policies p where workspace_id='${ws}'`);
  const before = policy();
  assert.equal((await save({ ...coverageOnly, p_signed_paper_dpa: false })).status, 204);
  await check(false, 2);
  assert.equal((await save({ ...coverageOnly, ...enable })).status, 204);
  await check(true, 0);
  assert.equal(policy(), before);
  assert.equal((await save({ ...coverageOnly, p_signed_paper_dpa: false })).status, 204);
  // An existing test workspace remains exempt even after the operator clears a paper DPA.
  sql(`insert into private.pre_rollout_legal_workspaces(workspace_id) values ('${ws}')`);
  await check(false, 0);
  assert.equal((await save(enable)).status, 204);
  await check(true, 0);
  assert.equal((await save({ p_signed_paper_dpa: false })).status, 204);
  await check(false, 0);
  assert.equal(sql(`select count(*) from public.legal_acceptances where workspace_id='${ws}'`), '0');
  console.log('PASS Super Admin paper DPA coverage and pending agreements');
}
