begin;
-- Only the last successful verified batch is retained. No diagnostics or IDs.
create table if not exists retention_internal.export_status (
 singleton boolean primary key default true check(singleton),
 verified_at timestamptz not null,
 row_count integer not null check(row_count between 0 and 100)
);
revoke all on retention_internal.export_status from public, anon, authenticated, service_role;

create or replace function retention_internal.attest_batch(fingerprints text[], digest text)
returns integer language plpgsql security definer set search_path = pg_catalog set timezone='UTC' as $$
declare
 expected text[];
 n integer := cardinality(fingerprints);
begin
 perform pg_advisory_xact_lock(hashtext('itemtraxx.error.retention'));
 select coalesce(array_agg(fingerprint order by fingerprint collate "C"),array[]::text[])
 into expected from (select fingerprint from retention_internal.due() limit 101) as scope;
 if n is null or n>100 or fingerprints is distinct from expected
   or (n>0 and (digest is null or digest !~ '^[a-f0-9]{64}$'))
   or (n=0 and digest is not null) then
   raise exception 'Recovery batch scope mismatch';
 end if;
 insert into retention_internal.receipts(fingerprint,object_digest)
 select f, digest from unnest(expected) as f
 on conflict(fingerprint) do update set object_digest=excluded.object_digest, verified_at=now();
 insert into retention_internal.export_status(singleton,verified_at,row_count)
 values(true,now(),n)
 on conflict(singleton) do update set verified_at=now(),row_count=excluded.row_count;
 return n;
end $$;
revoke all on function retention_internal.attest_batch(text[],text) from public, anon, authenticated, service_role;
commit;
