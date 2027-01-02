begin;

-- One-time rollout boundary. Serialize the snapshot with workspace creation so
-- an in-flight insert lands entirely on one side of the cutover.
lock table public.workspaces in share row exclusive mode;
create table private.pre_rollout_legal_workspaces (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade
);
revoke all on private.pre_rollout_legal_workspaces from public, anon, authenticated, service_role;
insert into private.pre_rollout_legal_workspaces (workspace_id)
select id from public.workspaces;

-- Only an operator with private-schema access can record a signed paper DPA.
create table private.signed_paper_dpas (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  recorded_at timestamptz not null default now()
);
revoke all on private.signed_paper_dpas from public, anon, authenticated;

-- One SGW envelope contains both signatory fields, bound to workspace_id and id.
alter table public.legal_acceptances
  add column signatory_ciphertext text,
  add column signatory_nonce text,
  add column signatory_auth_tag text,
  add column signatory_key_version integer,
  add constraint legal_acceptances_signatory_check check (
    case when agreement_context = 'authorized_organization_signatory' then
      (signatory_key_version = 1
       and length(signatory_ciphertext) between 40 and 4096
       and signatory_ciphertext ~ '^[A-Za-z0-9+/]+={0,2}$'
       and signatory_nonce ~ '^[A-Za-z0-9+/]{16}$'
       and signatory_auth_tag ~ '^[A-Za-z0-9+/]{22}==$') is true
    else
      signatory_ciphertext is null and signatory_nonce is null
      and signatory_auth_tag is null and signatory_key_version is null
    end
  );

drop index public.legal_acceptances_profile_document_uidx;
create unique index legal_acceptances_profile_document_uidx
  on public.legal_acceptances (profile_id, workspace_id, agreement_context, document_type, document_version);
-- All new evidence must pass the eligibility and version checks below.
revoke insert on public.legal_acceptances from service_role;

-- Reject versions the Edge Function cannot parse, and do not let a hash edit
-- turn a signed version into an unsignable conflict with its own receipt.
alter table public.legal_document_versions
  add constraint legal_document_version_format check (version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  add constraint legal_document_canonical_path check (url_path = case document_type
    when 'terms_of_service' then '/legal/terms'
    when 'dpa' then '/legal/dpa'
    when 'privacy_policy' then '/legal/privacy'
    when 'student_privacy_notice' then '/legal/student-privacy' end);
create function private.protect_legal_version() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.document_type, new.version, new.content_sha256)
      is distinct from (old.document_type, old.version, old.content_sha256) then
    raise exception 'Register a new legal document version instead' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.protect_legal_version() from public, anon, authenticated;
create trigger protect_legal_version before update on public.legal_document_versions
  for each row execute function private.protect_legal_version();

-- SHA-256 of the UTF-8 Markdown after substituting legalTokens.ts.
insert into public.legal_document_versions
  (document_type, version, content_sha256, url_path, required_for_roles, effective_at)
values
  ('terms_of_service', '2026-12-31', '5361cdfa5bc8f95c55e508de0944b15c004b187175a4385b846612107721780f',
   '/legal/terms', array['individual_account','workspace_admin'], '2026-12-31 00:00:00+00'),
  ('dpa', '2026-12-31', '3a1304cc9f84e3ba2a54fe72eaf42a8e4c332fc4404098474e153c504946b24c',
   '/legal/dpa', array['workspace_admin'], '2026-12-31 00:00:00+00');

-- Resolve eligibility once for both status and recording. Registry role arrays
-- may narrow the audience but can never opt staff into a signing workflow.
create function private.current_legal_documents(p_profile_id uuid)
returns table (
  workspace_id uuid, agreement_context text, document_type text, document_version text,
  document_hash text, url_path text, effective_at timestamptz
)
language sql stable set search_path = '' as $$
  select distinct on (v.document_type)
    w.id, case when p.role = 'workspace_admin' then 'authorized_organization_signatory'
               else 'individual_terms' end, v.document_type, v.version,
    v.content_sha256, v.url_path, v.effective_at
  from public.profiles p
  join public.workspaces w on w.id = p.workspace_id
  join public.legal_document_versions v on p.role = any(v.required_for_roles)
  where p.id = p_profile_id and p.is_active and p.deleted_at is null
    and w.status = 'active' and w.archived_at is null
    and not exists (select 1 from private.pre_rollout_legal_workspaces e where e.workspace_id = w.id)
    and v.retired_at is null and v.effective_at <= now()
    and (
      (p.role = 'individual_account' and v.document_type = 'terms_of_service')
      or (p.role = 'workspace_admin' and w.primary_admin_profile_id = p.id
          and not exists (select 1 from private.signed_paper_dpas d where d.workspace_id = w.id))
    )
  order by v.document_type, v.effective_at desc, v.created_at desc, v.version desc
$$;
revoke all on function private.current_legal_documents(uuid) from public, anon, authenticated;

create or replace function public.list_pending_legal_acceptances(p_profile_id uuid)
returns table (
  document_type text, document_version text, document_hash text,
  url_path text, effective_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if current_setting('role', true) is distinct from 'service_role' then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;
  return query
  select c.document_type, c.document_version, c.document_hash, c.url_path, c.effective_at
  from private.current_legal_documents(p_profile_id) c
  where not exists (
    select 1 from public.legal_acceptances a
    where a.profile_id = p_profile_id and a.workspace_id = c.workspace_id
      and a.agreement_context = c.agreement_context
      and a.document_type = c.document_type and a.document_version = c.document_version
      and a.document_hash = c.document_hash
  )
  order by c.document_type;
end;
$$;

-- Remove the old overload so it cannot bypass the signatory requirement.
drop function public.record_legal_acceptance(uuid,text,text,text,text,text,text);
create function public.record_legal_acceptance(
  p_profile_id uuid, p_workspace_id uuid, p_documents jsonb, p_ip_address text, p_user_agent text
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  doc jsonb;
  registered record;
  parsed_ip inet;
  receipt_at timestamptz;
  already_accepted boolean := true;
begin
  if current_setting('role', true) is distinct from 'service_role' then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;

  -- Serialize retries and hold the profile and primary assignment through insert.
  perform 1 from public.profiles p join public.workspaces w on p.workspace_id = w.id
    where p.id = p_profile_id and w.id = p_workspace_id
    for update of p for share of w;
  if not found or not exists (select 1 from private.current_legal_documents(p_profile_id)) then
    raise exception 'Not applicable' using errcode = '42501';
  end if;
  if jsonb_typeof(p_documents) is distinct from 'array' or jsonb_array_length(p_documents) not between 1 and 4 then
    raise exception 'Invalid documents' using errcode = '22023';
  end if;
  -- Recheck the complete pending set after encryption. A new requirement
  -- may have become effective since the Edge Function read the registry.
  if exists (
    select 1 from public.list_pending_legal_acceptances(p_profile_id) pending
    where not exists (
      select 1 from jsonb_array_elements(p_documents) submitted
      where submitted->>'document_type' = pending.document_type
        and submitted->>'document_version' = pending.document_version
        and submitted->>'document_hash' = pending.document_hash
    )
  ) then
    raise exception 'Pending documents changed' using errcode = '22023';
  end if;

  begin
    parsed_ip := nullif(btrim(p_ip_address), '')::inet;
  exception when invalid_text_representation then
    parsed_ip := null;
  end;

  -- All documents from one click are committed together or rolled back together.
  for doc in select value from jsonb_array_elements(p_documents) loop
    select * into registered from private.current_legal_documents(p_profile_id) c
    where c.document_type = doc->>'document_type'
      and c.document_version = doc->>'document_version'
      and c.document_hash = doc->>'document_hash';
    if not found then
      raise exception 'Document version is not current' using errcode = '22023';
    end if;

    insert into public.legal_acceptances (
      id, profile_id, workspace_id, document_type, document_version, document_hash,
      terms_version, acceptance_method, agreement_context, ip_address, user_agent,
      signatory_ciphertext, signatory_nonce, signatory_auth_tag, signatory_key_version
    ) values (
      (doc->>'id')::uuid, p_profile_id, registered.workspace_id, registered.document_type,
      registered.document_version, registered.document_hash, left(registered.document_version, 32),
      'clickwrap', registered.agreement_context, parsed_ip, left(p_user_agent, 500),
      doc->>'ciphertext', doc->>'nonce', doc->>'auth_tag', (doc->>'key_version')::integer
    )
    on conflict (profile_id, workspace_id, agreement_context, document_type, document_version) do nothing
    returning accepted_at into receipt_at;
    if found then
      already_accepted := false;
    else
      select a.accepted_at into strict receipt_at from public.legal_acceptances a
      where a.profile_id = p_profile_id and a.workspace_id = registered.workspace_id
        and a.agreement_context = registered.agreement_context
        and a.document_type = registered.document_type and a.document_version = registered.document_version
        and a.document_hash = registered.document_hash;
    end if;
  end loop;
  return jsonb_build_object('accepted_at', receipt_at, 'already_accepted', already_accepted);
end;
$$;
revoke all on function public.record_legal_acceptance(uuid,uuid,jsonb,text,text) from public, anon, authenticated;
grant execute on function public.record_legal_acceptance(uuid,uuid,jsonb,text,text) to service_role;

notify pgrst, 'reload schema';
commit;
