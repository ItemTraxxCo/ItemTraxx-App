begin;
create or replace function retention_internal.health()
returns table(exporter_recent boolean, reports int, mail int, jobs int,
              sources_present boolean, scheduled boolean, recent boolean,
              partial_failure boolean, cron_failure boolean)
language sql stable security definer set search_path=pg_catalog set timezone='UTC' as $$
with overdue as (select kind from retention_internal.due())
select
 exists(select 1 from retention_internal.export_status where verified_at between now()-interval '75 minutes' and now()) exporter_recent,
 (select count(*)::int from overdue where kind='client_error_reports') reports,
 (select count(*)::int from overdue where kind='email_delivery_logs') mail,
 (select count(*)::int from overdue where kind='async_jobs') jobs,
 (to_regclass('public.email_delivery_logs') is not null and to_regclass('public.async_jobs') is not null) sources_present,
 exists(select 1 from cron.job where jobname='itemtraxx-error-retention' and active) scheduled,
 exists(select 1 from retention_internal.runs where ran_at >= now()-interval '75 minutes') recent,
 exists(select 1 from retention_internal.runs where ran_at >= now()-interval '75 minutes'
   and jsonb_array_length(result->'errors') > 0) partial_failure,
 exists(select 1 from cron.job_run_details d join cron.job j using(jobid)
   where j.jobname in ('itemtraxx-error-retention','itemtraxx-audit-log-retention')
   and d.start_time >= now()-interval '75 minutes' and d.status='failed') cron_failure;
$$;
revoke all on function retention_internal.health() from public,anon,authenticated,service_role;
grant usage on schema retention_internal to supabase_read_only_user;
grant execute on function retention_internal.health() to supabase_read_only_user;
commit;
