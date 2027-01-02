-- Run with psql on a disposable, empty PostgreSQL database only.
\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema private;
create table public.workspaces (
  id uuid primary key, primary_admin_profile_id uuid, status text default 'active', archived_at timestamptz
);
create table public.profiles (
  id uuid primary key, workspace_id uuid, role text, is_active boolean default true, deleted_at timestamptz
);
\ir ../archive/sql-legacy/legal_acceptances.sql
\ir ../migrations/20261104140000_legal_acceptance_audit_trail.sql
-- These workspaces exist at cutover. Their signers are added afterwards.
insert into public.workspaces (id) values
  ('00000000-0000-4000-8000-000000000001'), ('00000000-0000-4000-8000-000000000002');
\ir ../migrations/20270101010000_role_aware_legal_acceptance.sql
\ir legal_acceptance_assertions.sql

begin;
do $$
declare
  org uuid := gen_random_uuid();
  personal uuid := gen_random_uuid();
  signer uuid := gen_random_uuid();
  secondary uuid := gen_random_uuid();
  staff uuid := gen_random_uuid();
  individual uuid := gen_random_uuid();
  existing_org uuid := '00000000-0000-4000-8000-000000000001';
  existing_personal uuid := '00000000-0000-4000-8000-000000000002';
  existing_admin uuid := gen_random_uuid();
  existing_owner uuid := gen_random_uuid();
  docs jsonb;
  individual_docs jsonb;
  receipt jsonb;
begin
  assert (select count(*) = 2 from private.pre_rollout_legal_workspaces);
  assert not exists (select from private.signed_paper_dpas);
  update public.workspaces set primary_admin_profile_id = existing_admin where id = existing_org;
  insert into public.workspaces (id, primary_admin_profile_id) values (org, signer), (personal, null);
  insert into public.profiles (id, workspace_id, role) values
    (existing_admin, existing_org, 'workspace_admin'), (existing_owner, existing_personal, 'individual_account'),
    (signer, org, 'workspace_admin'), (secondary, org, 'workspace_admin'),
    (staff, org, 'tenant_account'), (individual, personal, 'individual_account');

  set local role service_role;
  assert not exists (select from public.list_pending_legal_acceptances(existing_admin));
  assert not exists (select from public.list_pending_legal_acceptances(existing_owner));
  assert not exists (select from public.list_pending_legal_acceptances(secondary));
  assert not exists (select from public.list_pending_legal_acceptances(staff));
  select jsonb_agg(to_jsonb(d) || jsonb_build_object('id', gen_random_uuid()))
    into individual_docs from public.list_pending_legal_acceptances(individual) d;
  assert jsonb_array_length(individual_docs) = 1 and individual_docs->0->>'document_type' = 'terms_of_service';
  perform public.record_legal_acceptance(individual, personal, individual_docs, null, null);
  assert not exists (select from public.list_pending_legal_acceptances(individual));
  assert exists (select from public.legal_acceptances where workspace_id = personal and profile_id = individual
    and signatory_ciphertext is null and agreement_context = 'individual_terms');
  -- A personal receipt is never evidence of authority to sign for an organization.
  reset role;
  update public.profiles set role = 'workspace_admin' where id = individual;
  update public.workspaces set primary_admin_profile_id = individual where id = personal;
  set local role service_role;
  assert (select count(*) = 2 from public.list_pending_legal_acceptances(individual));

  select jsonb_agg(to_jsonb(d) || jsonb_build_object(
    'id', gen_random_uuid(), 'ciphertext', repeat('a', 80), 'nonce', repeat('b', 16),
    'auth_tag', repeat('c', 22) || '==', 'key_version', 1
  ) order by d.document_type) into docs from public.list_pending_legal_acceptances(signer) d;
  assert jsonb_array_length(docs) = 2;
  begin
    perform public.record_legal_acceptance(existing_admin, existing_org, docs, null, null);
    raise exception 'pre-rollout workspace signed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.record_legal_acceptance(existing_owner, existing_personal, individual_docs, null, null);
    raise exception 'pre-rollout individual signed';
  exception when insufficient_privilege then null;
  end;
  perform public.record_legal_acceptance(individual, personal,
    (select jsonb_agg(d || jsonb_build_object('id', gen_random_uuid())) from jsonb_array_elements(docs) d),
    null, null);
  assert (select count(*) = 2 from public.legal_acceptances
    where profile_id = individual and document_type = 'terms_of_service');
  reset role;
  update public.profiles set role = 'individual_account' where id = individual;
  set local role service_role;
  assert not exists (select from public.list_pending_legal_acceptances(individual));
  -- Simulate a new requirement appearing between the Edge read and the write.
  begin
    perform public.record_legal_acceptance(signer, org, docs - 1, null, null);
    raise exception 'partial agreement allowed';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.record_legal_acceptance(secondary, org, docs, null, null);
    raise exception 'secondary admin accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.record_legal_acceptance(signer, personal, docs, null, null);
    raise exception 'accepted under wrong workspace';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.record_legal_acceptance(signer, org, docs #- '{1,nonce}', null, null);
    raise exception 'missing envelope allowed';
  exception when check_violation then null;
  end;
  begin
    perform public.record_legal_acceptance(signer, org,
      jsonb_set(docs, '{1,document_hash}', to_jsonb(repeat('0', 64))), null, null);
    raise exception 'wrong hash allowed';
  exception when invalid_parameter_value then null;
  end;
  assert not exists (select from public.legal_acceptances where workspace_id = org);
  reset role;
  insert into private.signed_paper_dpas(workspace_id) values (org);
  set local role service_role;
  assert not exists (select from public.list_pending_legal_acceptances(signer));
  begin
    perform public.record_legal_acceptance(signer, org, docs, null, null);
    raise exception 'signed paper workspace accepted';
  exception when insufficient_privilege then null;
  end;
  reset role;
  delete from private.signed_paper_dpas where workspace_id = org;
  set local role service_role;
  receipt := public.record_legal_acceptance(signer, org, docs, '203.0.113.1', 'test');
  assert receipt->>'already_accepted' = 'false';
  receipt := public.record_legal_acceptance(signer, org, docs, null, null);
  assert receipt->>'already_accepted' = 'true';
  assert (select count(*) = 2 from public.legal_acceptances a join public.legal_document_versions v
    on a.document_type = v.document_type and a.document_version = v.version and a.document_hash = v.content_sha256
    where a.profile_id = signer and a.workspace_id = org and a.signatory_ciphertext = repeat('a', 80)
      and a.agreement_context = 'authorized_organization_signatory');
  assert not exists (select from public.list_pending_legal_acceptances(signer));

  begin
    update public.legal_document_versions set content_sha256 = repeat('0',64) where document_type = 'dpa';
    raise exception 'signed content replaced under the same version';
  exception when invalid_parameter_value then null;
  end;
  begin
    insert into public.legal_document_versions(document_type, version, content_sha256, url_path)
      values ('dpa','v 2',repeat('0',64),'/legal/dpa');
    raise exception 'unsubmittable version accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.legal_document_versions(document_type, version, content_sha256, url_path)
      values ('dpa','v2',repeat('0',64),'/legal/terms');
    raise exception 'incorrect document link accepted';
  exception when check_violation then null;
  end;
  insert into public.legal_document_versions(document_type, version, content_sha256, url_path, effective_at)
    values ('dpa','new',repeat('d',64),'/legal/dpa', now()),
           ('dpa','future',repeat('f',64),'/legal/dpa',now() + interval '1 day');
  assert (select count(*) = 1 and min(document_version) = 'new' from public.list_pending_legal_acceptances(signer));
  assert not exists (select from public.list_pending_legal_acceptances(individual));
  assert not exists (select from public.list_pending_legal_acceptances(staff));
  begin
    perform public.record_legal_acceptance(signer, org, docs, null, null);
    raise exception 'superseded version allowed';
  exception when invalid_parameter_value then null;
  end;
  insert into public.legal_document_versions(document_type, version, content_sha256, url_path, effective_at)
    values ('terms_of_service','new',repeat('e',64),'/legal/terms',now());
  assert (select count(*) = 1 and min(document_version) = 'new' from public.list_pending_legal_acceptances(individual));
  assert not exists (select from public.list_pending_legal_acceptances(existing_admin));
  assert not exists (select from public.list_pending_legal_acceptances(existing_owner));
  assert not exists (select from public.legal_acceptances where workspace_id in (existing_org, existing_personal));
  reset role;
  update public.workspaces set primary_admin_profile_id = secondary where id = org;
  set local role service_role;
  assert not exists (select from public.list_pending_legal_acceptances(signer));
  assert (select count(*) = 2 from public.list_pending_legal_acceptances(secondary));
end;
$$;
rollback;
