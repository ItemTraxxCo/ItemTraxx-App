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
