begin;

-- Legacy production bootstrap omitted this table on staging. Preserve existing
-- data and expose only the privileges actually used by the two RLS policies.
create table if not exists public.client_error_reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  title text not null, message text not null, reason text not null,
  error_name text, stack text, context text, page_url text, environment text,
  release text, user_agent text, is_authenticated boolean not null default false,
  auth_role text, request_id text, client_fingerprint_hash text, ip_hash text,
  diagnostics jsonb not null default '{}'::jsonb,
  slack_notified_at timestamptz, slack_delivery_error text,
  workspace_id uuid references public.workspaces(id) on delete set null
);
create index if not exists client_error_reports_created_at_idx on public.client_error_reports(created_at desc);
create index if not exists client_error_reports_environment_idx on public.client_error_reports(environment);
create index if not exists client_error_reports_page_url_idx on public.client_error_reports(page_url);
create index if not exists client_error_reports_release_idx on public.client_error_reports(release);
create index if not exists idx_client_error_reports_workspace_id on public.client_error_reports(workspace_id);
alter table public.client_error_reports enable row level security;
revoke all on public.client_error_reports from public, anon, authenticated;
grant select on public.client_error_reports to authenticated;
grant all on public.client_error_reports to service_role;
drop policy if exists deny_all_client_error_reports on public.client_error_reports;
create policy deny_all_client_error_reports on public.client_error_reports for all using (false) with check (false);
drop policy if exists super_admin_select_client_error_reports on public.client_error_reports;
create policy super_admin_select_client_error_reports on public.client_error_reports for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid())
    and p.is_active and p.role = 'super_admin')
    and (select public.has_recent_privileged_step_up('super_admin')));

-- Deliberately outside PostgREST. No raw errors or payloads in receipts, cron
-- return values or run history. Only the trusted export runner can attest.
create schema if not exists retention_internal;
revoke all on schema retention_internal from public, anon, authenticated, service_role;
create table if not exists retention_internal.receipts (
  fingerprint text primary key check (fingerprint ~ '^[0-9a-f]{64}$'),
  object_digest text not null check (object_digest ~ '^[0-9a-f]{64}$'),
  verified_at timestamptz not null default now()
);
create table if not exists retention_internal.runs (
  ran_at timestamptz primary key default clock_timestamp(),
  result jsonb not null
);

-- Canonical UTC, including sub-second precision. Recheck the whole row at
-- mutation time so concurrent retries, changes and reused IDs cannot match.
create or replace function retention_internal.fingerprint(kind text, doc jsonb)
returns text language sql immutable set search_path = pg_catalog as $$
  select encode(sha256(convert_to(kind || ':' || doc::text, 'UTF8')), 'hex')
$$;

create or replace function retention_internal.due()
returns table(kind text, row_id uuid, fingerprint text, document text)
language plpgsql stable security definer set search_path = pg_catalog set timezone = 'UTC' as $$
declare cutoff timestamptz := now() - interval '90 days';
begin
  return query select 'client_error_reports'::text, t.id,
    retention_internal.fingerprint('client_error_reports', to_jsonb(t)), to_jsonb(t)::text
    from public.client_error_reports t where t.created_at < cutoff;
  if to_regclass('public.email_delivery_logs') is not null then
    return query select 'email_delivery_logs'::text, t.id,
      retention_internal.fingerprint('email_delivery_logs', to_jsonb(t)), to_jsonb(t)::text
      from public.email_delivery_logs t where t.status = 'failed' and t.updated_at < cutoff;
  end if;
  if to_regclass('public.async_jobs') is not null then
    -- Only the diagnostic is cleared. Never copy the job payload to recovery.
    return query select 'async_jobs'::text, t.id,
      retention_internal.fingerprint('async_jobs', to_jsonb(t)),
      jsonb_build_object('id',t.id,'last_error',t.last_error,'completed_at',t.completed_at,
                         'updated_at',t.updated_at,'status',t.status)::text
      from public.async_jobs t where t.status in ('completed','failed') and t.last_error is not null
        and coalesce(t.completed_at,t.updated_at) < cutoff;
  end if;
end $$;

create or replace function retention_internal.cleanup()
returns jsonb language plpgsql security definer set search_path = pg_catalog set timezone = 'UTC' as $$
declare
  cutoff timestamptz := now() - interval '90 days';
  reports int := 0; mail int := 0; jobs int := 0;
  failures jsonb := '[]'; remaining bigint; result jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('itemtraxx.error.retention'));
  delete from retention_internal.receipts where verified_at <= now() - interval '1 hour' or verified_at > now();
  begin
    delete from public.client_error_reports t using retention_internal.receipts r
      where t.created_at < cutoff and r.fingerprint =
        retention_internal.fingerprint('client_error_reports',to_jsonb(t));
    get diagnostics reports = row_count;
  exception when others then
    failures := failures || jsonb_build_object('step','client_error_reports','sqlstate',sqlstate);
  end;
  if to_regclass('public.email_delivery_logs') is not null then
    begin
      delete from public.email_delivery_logs t using retention_internal.receipts r
        where t.status = 'failed' and t.updated_at < cutoff and r.fingerprint =
          retention_internal.fingerprint('email_delivery_logs',to_jsonb(t));
      get diagnostics mail = row_count;
    exception when others then
      failures := failures || jsonb_build_object('step','email_delivery_logs','sqlstate',sqlstate);
    end;
  end if;
  if to_regclass('public.async_jobs') is not null then
    begin
      update public.async_jobs t set last_error = null from retention_internal.receipts r
        where t.status in ('completed','failed') and t.last_error is not null
          and coalesce(t.completed_at,t.updated_at) < cutoff and r.fingerprint =
            retention_internal.fingerprint('async_jobs',to_jsonb(t));
      get diagnostics jobs = row_count;
    exception when others then
      failures := failures || jsonb_build_object('step','async_jobs','sqlstate',sqlstate);
    end;
  end if;
  select count(*) into remaining from retention_internal.due();
  result := jsonb_build_object('reports_deleted',reports,'failed_mail_deleted',mail,
    'job_errors_cleared',jobs,'remaining',remaining,'errors',failures);
  insert into retention_internal.runs(result) values (result);
  delete from retention_internal.runs where ran_at < cutoff;
  return result;
end $$;

-- Keep all existing soft-delete and audit behavior, including partial failures.
-- Moving the original preserves its implementation even on divergent staging.
do $$
begin
  if to_regprocedure('retention_internal.run_data_retention()') is null then
    alter function public.run_data_retention() set schema retention_internal;
  end if;
end $$;
revoke all on all functions in schema retention_internal from public, anon, authenticated, service_role;
revoke all on all tables in schema retention_internal from public, anon, authenticated, service_role;
create or replace function public.run_data_retention()
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare legacy jsonb; errors_result jsonb;
begin
  legacy := retention_internal.run_data_retention();
  errors_result := retention_internal.cleanup();
  return legacy || jsonb_build_object('error_retention',errors_result,
    'errors', coalesce(legacy->'errors','[]'::jsonb) || (errors_result->'errors'));
end $$;
revoke all on function public.run_data_retention() from public, anon, authenticated;
grant execute on function public.run_data_retention() to service_role;

-- Also run on projects without the legacy audit job. No receipts = no purges.
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.schedule('itemtraxx-error-retention','10 * * * *',
      'select retention_internal.cleanup()');
  end if;
end $$;
notify pgrst, 'reload schema';
commit;
