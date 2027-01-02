-- Standalone fixture for scripts/retention/test-db.sh only.
\set ON_ERROR_STOP on
create role anon;
create role supabase_read_only_user;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql as 'select null::uuid';
create function public.has_recent_privileged_step_up(text) returns boolean language sql as 'select false';
create table public.profiles (id uuid primary key, is_active boolean, role text);
create table public.workspaces (id uuid primary key default gen_random_uuid());
create table public.borrowers (id uuid primary key,deleted_at timestamptz);
create table public.items (id uuid primary key,deleted_at timestamptz);
create table public.item_logs (checked_out_by uuid not null references public.borrowers);
create table public.admin_audit_logs (created_at timestamptz);
create table public.super_admin_audit_logs (created_at timestamptz);
create schema cron;
create table cron.job(jobname text primary key, schedule text, command text, active boolean default true, jobid bigserial);
create table cron.job_run_details(jobid bigint,start_time timestamptz,status text);
create function cron.schedule(text,text,text) returns bigint language sql as $$
 insert into cron.job(jobname,schedule,command) values ($1,$2,$3) on conflict do nothing returning 1::bigint
$$;
\ir ../migrations/20261104120000_preserve_item_history_on_borrower_purge.sql
-- Staging has no retention_policies, job or delivery tables.
\ir ../migrations/20270102010000_error_retention.sql
do $$
begin
  assert (public.run_data_retention()#>>'{error_retention,remaining}')::int = 0;
  assert exists (select 1 from cron.job where jobname='itemtraxx-error-retention');
  assert not has_table_privilege('anon','public.client_error_reports','insert');
  assert not has_table_privilege('authenticated','public.client_error_reports','truncate');
  assert not has_schema_privilege('service_role','retention_internal','usage');
  assert not has_function_privilege('authenticated','public.run_data_retention()','execute');
  assert has_function_privilege('service_role','public.run_data_retention()','execute');
  assert (select relrowsecurity from pg_class where oid='public.client_error_reports'::regclass);
end $$;

create table public.data_retention_policies (key text, value jsonb);
insert into public.data_retention_policies values ('audit_logs','{"enabled":true}');
insert into public.admin_audit_logs values (now()-interval '731 days'),(now()-interval '91 days');
create table public.async_jobs(id uuid primary key default gen_random_uuid(),status text,
  completed_at timestamptz,updated_at timestamptz,last_error text,payload jsonb default '{"keep":true}');
create table public.email_delivery_logs(id uuid primary key default gen_random_uuid(), status text,
  updated_at timestamptz, error_message text);
-- Reapplication must not wrap the wrapper or erase an existing report.
insert into public.client_error_reports(title, message, reason) values ('recent','x','x');
\ir ../migrations/20270102010000_error_retention.sql
\ir ../migrations/20270102030500_retention_export_attestation.sql
\ir ../migrations/20270102031000_retention_monitor_health.sql
begin;
set local timezone='Pacific/Auckland';
insert into public.workspaces default values;
insert into public.client_error_reports(title,message,reason,created_at,workspace_id)
 select title,'x','x',now()-age,case when title='linked' then (select id from public.workspaces) end
 from (values ('linked',interval '92 days'),('anonymous',interval '90 days 1 microsecond'),
  ('boundary',interval '90 days'),('changed',interval '91 days')) as sample(title,age);
insert into public.email_delivery_logs(status,updated_at,error_message)
 select status, now()-age, 'x' from (values
 ('failed',interval '91 days'),('failed',interval '90 days'),('failed',interval '89 days'),
 ('sent',interval '120 days'),('queued',interval '120 days')) as sample(status,age);
insert into public.async_jobs(status,completed_at,updated_at,last_error)
 select status, now()-age, now()-interval '100 days','x' from (values
 ('completed',interval '91 days'),('failed',interval '91 days'),('failed',null),
 ('failed',interval '90 days'),('failed',interval '1 day'),('queued',null),('processing',null)) as sample(status,age);
do $$
declare result jsonb;
begin
  assert (select count(*) from retention_internal.due())=7;
  assert not exists(select from retention_internal.due() where kind='async_jobs' and document::jsonb ? 'payload');
  result := public.run_data_retention();
  assert (result->>'admin_audit_deleted')::int=1;
  assert (result#>>'{error_retention,remaining}')::int=7;
  insert into retention_internal.receipts select fingerprint, repeat('a',64),now()-interval '2 hours' from retention_internal.due();
  assert (retention_internal.cleanup()->>'remaining')::int=7;
  insert into retention_internal.receipts select fingerprint, repeat('b',64),now() from retention_internal.due();
  update public.client_error_reports set message='new' where title='changed';
  result := public.run_data_retention()->'error_retention';
  assert (result->>'reports_deleted')::int=2;
  assert (result->>'failed_mail_deleted')::int=1;
  assert (result->>'job_errors_cleared')::int=3;
  assert (result->>'remaining')::int=1;
  assert (select array_agg(title order by title) from public.client_error_reports)=array['boundary','changed','recent'];
  assert (select count(*) from public.email_delivery_logs)=4;
  assert (select count(*) from public.email_delivery_logs where status='failed'
    and updated_at >= now()-interval '90 days')=2;
  assert (select count(*) from public.email_delivery_logs where status in ('queued','sent'))=2;
  assert (select count(*) from public.async_jobs where status='failed' and
    completed_at >= now()-interval '90 days' and last_error='x')=2;
  assert (select count(*) from public.async_jobs where last_error is not null)=4;
  assert not exists(select from public.async_jobs where status in ('queued','processing') and last_error is null);
  assert (select count(*) from public.async_jobs where payload ? 'keep')=7;
end $$;
create function public.simulate_failure() returns trigger language plpgsql as $$
begin raise exception 'sensitive detail'; end $$;
create trigger simulate_failure before delete on public.client_error_reports for each row execute function public.simulate_failure();
-- Exercise the same privilege boundary and upsert as the backup host.
create role export_fixture;
grant usage on schema retention_internal to export_fixture;
grant execute on function retention_internal.due() to export_fixture;
grant execute on function retention_internal.attest_batch(text[],text) to export_fixture;
set local role export_fixture;
do $$begin
 assert not has_table_privilege('export_fixture','public.client_error_reports','delete');
 assert not has_function_privilege('export_fixture','retention_internal.cleanup()','execute');
 assert (select count(*) from retention_internal.due())=1;
 assert not has_table_privilege('export_fixture','retention_internal.receipts','insert');
 assert not has_function_privilege('authenticated','retention_internal.attest_batch(text[],text)','execute');
 begin
   perform retention_internal.attest_batch(array[repeat('a',64)], repeat('c',64));
   raise exception 'drift allowed';
 exception when raise_exception then assert sqlerrm='Recovery batch scope mismatch'; end;
 begin
   perform retention_internal.attest_batch(array(select fingerprint from retention_internal.due()), null);
   raise exception 'missing digest allowed';
 exception when raise_exception then assert sqlerrm='Recovery batch scope mismatch'; end;
 for i in 1..2 loop
   assert retention_internal.attest_batch(array(select fingerprint from retention_internal.due()),repeat('c',64))=1;
 end loop;
end $$;
reset role;
do $$
declare result jsonb:=public.run_data_retention();
begin
 assert result#>>'{errors,0,step}'='client_error_reports';
 assert result::text not like '%sensitive detail%';
end $$;
drop trigger simulate_failure on public.client_error_reports;
do $$begin
 assert (retention_internal.cleanup()->>'reports_deleted')::int=1;
 assert (retention_internal.cleanup()->>'reports_deleted')::int=0;
end $$;
do $$ begin
 assert retention_internal.attest_batch(array[]::text[],null)=0;
 assert (select row_count=0 from retention_internal.export_status);
end $$;
-- Exercise the same read-only query that Actions sends to the Management API.
insert into cron.job_run_details select jobid, now(), 'failed' from cron.job;
set local role supabase_read_only_user;
do $$ begin
 assert not has_function_privilege(current_user,'retention_internal.due()','execute');
 assert not has_function_privilege(current_user,'retention_internal.cleanup()','execute');
 assert not has_function_privilege('authenticated','retention_internal.health()','execute');
end $$;
create temporary view health as
-- include monitor.sql
do $$begin
 assert (select scheduled and recent and partial_failure and cron_failure
   and exporter_recent and reports = 0 and mail = 0 and jobs = 0 from health);
end $$;
rollback;
\echo 'Retention assertions passed'
