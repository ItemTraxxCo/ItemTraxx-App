-- Optional online engine only. The per-item RPC still owns authorization,
-- state transitions, operation keys and audit retry semantics.
begin;

create function public.apply_checkout_return_batch_v1(
  p_workspace_id uuid,
  p_profile_id uuid,
  p_operation_id text,
  p_action_type text,
  p_borrower_id uuid,
  p_barcodes text[]
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  ordered_ids uuid[];
  slot integer;
  transition jsonb;
  results jsonb[] := '{}';
  failed boolean := false;
begin
  if p_workspace_id is null or p_profile_id is null
    or p_operation_id is null or char_length(p_operation_id) not between 1 and 128
    or btrim(p_operation_id) <> p_operation_id
    or p_operation_id ~ U&'[[:cntrl:]\200B-\200F\202A-\202E\2060-\206F\FEFF]'
    or p_action_type is null
    or p_action_type not in ('checkout','return','auto','admin_return','quick_return')
    or (p_action_type in ('admin_return','quick_return')) <> (p_borrower_id is null)
    or p_barcodes is null or cardinality(p_barcodes) not between 1 and 100
    or array_ndims(p_barcodes) <> 1 or array_lower(p_barcodes, 1) <> 1
    or exists (select 1 from unnest(p_barcodes) code
               where code is null or code collate "C" !~ '^[A-Za-z0-9._:@/#-]{1,64}$')
  then
    raise exception 'Invalid checkout batch' using errcode = '22023';
  end if;

  -- Lock each live match once in a common order. FOR UPDATE rechecks the
  -- workspace, deletion and barcode predicates after waiting on an update.
  -- Join on the locked barcode, never a stale pre-lock barcode.
  with locked as materialized (
    select i.id, i.barcode
    from public.items i
    where i.workspace_id = p_workspace_id and i.deleted_at is null
      and i.barcode = any(p_barcodes)
    order by i.id
    for update of i
  )
  select array_agg(l.id order by input.pos) into ordered_ids
  from unnest(p_barcodes) with ordinality input(code, pos)
  left join locked l on l.barcode = input.code;

  -- Match maybeSingle's error if the active-barcode uniqueness invariant
  -- is ever absent. Repeated input positions are intentional.
  if cardinality(ordered_ids) <> cardinality(p_barcodes) then
    raise exception 'Ambiguous checkout barcode' using errcode = '21000';
  end if;

  for slot in 1..cardinality(ordered_ids) loop
    if failed then
      transition := '{"status":"unattempted"}';
    elsif ordered_ids[slot] is null then
      transition := '{"status":"skipped"}';
    else
      -- An item-local exception rolls back only this transition. Return a
      -- failure marker so PostgREST commits the prefix and the handler fails
      -- the request. Transaction aborts and cancellations must propagate.
      begin
        transition := public.apply_checkout_return_item(
          p_workspace_id, p_profile_id, ordered_ids[slot], p_operation_id, p_action_type, p_borrower_id
        );
        if coalesce(transition->>'status','') not in ('processed','idempotent','skipped') then
          raise exception 'Invalid checkout transition';
        end if;
      exception
        when transaction_rollback or query_canceled then raise;
        when others then
          failed := true;
          transition := '{"status":"failed"}';
      end;
    end if;
    results := array_append(results, jsonb_build_object(
      'ordinal', slot, 'status', transition->>'status',
      'retry_audit', coalesce((transition->>'retry_audit')::boolean, true)
    ));
  end loop;
  return to_jsonb(results);
end;
$$;

revoke all on function public.apply_checkout_return_batch_v1(uuid,uuid,text,text,uuid,text[])
  from public, anon, authenticated;
grant execute on function public.apply_checkout_return_batch_v1(uuid,uuid,text,text,uuid,text[])
  to service_role;

commit;
