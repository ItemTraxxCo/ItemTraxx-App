-- One operation (or the unattempted suffix after a state read) per transaction.
-- Authorization, history, mutation and Quick Return audit remain in the checked RPC.
begin;

create or replace function public.apply_offline_checkout_batch_v1(
  p_workspace_id uuid, p_profile_id uuid, p_device_id text, p_pack_id uuid,
  p_operation_id text, p_created_at timestamptz, p_items jsonb, p_encrypted_mode boolean
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor_role text;
  reasons text[];
  eligible uuid[];
  slot integer;
  entry jsonb;
  transition jsonb;
  results jsonb[] := '{}';
  n integer;
begin
  if p_workspace_id is null or p_profile_id is null or p_pack_id is null
    or p_created_at is null or p_encrypted_mode is null
    or char_length(coalesce(p_device_id,'')) not between 1 and 128
    or btrim(p_device_id) <> p_device_id
    or char_length(coalesce(p_operation_id,'')) not between 1 and 128
    or btrim(p_operation_id) <> p_operation_id
    or (p_device_id || p_operation_id) ~ U&'[\0001-\001F\007F\200B-\200F\202A-\202E\2060-\206F\FEFF]'
    or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Invalid offline operation' using errcode = '22023';
  end if;
  n := jsonb_array_length(p_items);
  if n not between 1 and 100 then
    raise exception 'Invalid offline operation size' using errcode = '22023';
  end if;
  -- Validate the entire input before applying any part of it. No resolution fields.
  for entry in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(entry) <> 'object'
      or not (entry ?& array['item_id','barcode','intent','borrower_id','expected_status','expected_checked_out_by'])
      or entry - array['item_id','barcode','intent','borrower_id','expected_status','expected_checked_out_by'] <> '{}'
      or jsonb_typeof(entry->'barcode') <> 'string'
      or char_length(entry->>'barcode') not between 1 and 64
      or btrim(entry->>'barcode') <> entry->>'barcode'
      or (entry->>'barcode') ~ U&'[\0001-\001F\007F\200B-\200F\202A-\202E\2060-\206F\FEFF]'
      or coalesce(entry->>'item_id','') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
      or coalesce(entry->>'borrower_id','') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
      or not coalesce((
        (entry->>'intent' = 'checkout' and entry->>'expected_status' = 'available'
          and entry->'expected_checked_out_by' = 'null')
        or (entry->>'intent' in ('return','quick_return') and entry->>'expected_status' = 'checked_out'
          and entry->>'expected_checked_out_by' = entry->>'borrower_id')
      ), false) then
      raise exception 'Invalid offline item' using errcode = '22023';
    end if;
  end loop;
  if (select count(distinct (value->>'item_id')::uuid) from jsonb_array_elements(p_items)) <> n then
    raise exception 'Duplicate offline item' using errcode = '22023';
  end if;

  select p.role into actor_role from public.profiles p
    where p.id = p_profile_id and p.workspace_id = p_workspace_id;
  if actor_role is null or not exists (
    select 1 from public.offline_checkout_packs pack
    where pack.id = p_pack_id and pack.workspace_id = p_workspace_id
      and pack.profile_id = p_profile_id and pack.device_id = p_device_id
      and p_created_at between date_trunc('milliseconds',pack.prepared_at) - interval '5 minutes'
                           and date_trunc('milliseconds',pack.expires_at)
  ) then
    raise exception 'Invalid offline pack context' using errcode = '42501';
  end if;

  -- A local preview may only add restrictions. Re-evaluate the live
  -- individual-account rule after waiting, as the wrapper exempts managers.
  if actor_role = 'individual_account' then
    p_encrypted_mode := p_encrypted_mode or public.borrower_workspace_encryption_enabled(p_workspace_id);
  end if;

  -- Match the handler's preflight reason order. These reads never authorize
  -- a write. The checked wrapper repeats live checks after lock acquisition.
  with preflight as (
    select input.pos, i.id,
      case when m.item_id is null or i.id is null then 'item_unavailable'
           when i.barcode is distinct from input.v->>'barcode' then 'item_identity_changed'
           when actor_role = 'tenant_account' and i.access_mode <> 'all' and not exists (
             select 1 from public.item_access_grants g where g.item_id=i.id and g.profile_id=p_profile_id
           ) then 'access_changed'
           when input.v->>'intent' <> 'quick_return' and (b.id is null or
             (b.access_mode <> 'all' and (
               (actor_role = 'individual_account' and p_encrypted_mode)
               or (actor_role = 'tenant_account' and not exists (
                 select 1 from public.borrower_access_grants g where g.borrower_id=b.id and g.profile_id=p_profile_id
               ))
             ))) then 'access_changed'
      end as reason
    from jsonb_array_elements(p_items) with ordinality input(v,pos)
    left join public.offline_checkout_pack_items m
      on m.pack_id=p_pack_id and m.item_id=(input.v->>'item_id')::uuid
    left join public.items i on i.id=m.item_id and i.workspace_id=p_workspace_id and i.deleted_at is null
    left join public.borrowers b on b.id=(input.v->>'borrower_id')::uuid
      and b.workspace_id=p_workspace_id and b.deleted_at is null
  )
  select array_agg(reason order by pos), array_agg(id order by pos)
    into reasons, eligible from preflight;

  -- Use the online batch lock order even for reverse-order replay.
  -- Do not wait on rows beyond an already known review boundary.
  for slot in 1..n loop
    if reasons[slot] is not null then
      eligible := eligible[1:slot-1];
      exit;
    end if;
  end loop;
  perform i.id from public.items i
    where i.workspace_id=p_workspace_id and i.deleted_at is null and i.id=any(eligible)
    order by i.id for update of i;

  for slot in 1..n loop
    entry := p_items->(slot-1);
    if reasons[slot] is not null then
      transition := jsonb_build_object('status','needs_review','reason',reasons[slot]);
    elsif p_encrypted_mode and entry->>'intent' <> 'quick_return' and exists (
      select 1 from public.profiles p join public.borrowers b on b.workspace_id=p.workspace_id
      where p.id=p_profile_id and p.workspace_id=p_workspace_id and p.role='individual_account'
        and b.id=(entry->>'borrower_id')::uuid and b.access_mode <> 'all'
    ) then
      transition := '{"status":"needs_review","reason":"access_changed"}';
    else
      begin
        transition := public.apply_offline_checkout_item(
          p_workspace_id, p_profile_id, p_device_id, p_pack_id, p_operation_id,
          (entry->>'item_id')::uuid, entry->>'barcode', entry->>'intent',
          (entry->>'borrower_id')::uuid, entry->>'expected_status',
          (entry->>'expected_checked_out_by')::uuid, p_conflict_id => null, p_force => false
        );
        if coalesce(transition->>'status','') not in ('synced','idempotent','needs_review') then
          raise exception 'Invalid offline transition';
        end if;
      exception
        when insufficient_privilege then
          transition := '{"status":"needs_review","reason":"access_or_pack_changed"}';
        when transaction_rollback or query_canceled then raise;
        when others then
          -- Roll back this item, commit the prefix, and fail the handler.
          transition := '{"status":"failed"}';
      end;
    end if;
    -- Do not forward raw server_state. Deno describes visible state before
    -- submitting any unattempted suffix, then saves the conflict as before.
    results := array_append(results, jsonb_strip_nulls(jsonb_build_object(
      'ordinal',slot, 'item_id',entry->>'item_id', 'status',transition->>'status',
      'reason',transition->>'reason', 'refresh_state',coalesce((transition->>'refresh_state')::boolean,false)
    )));
    exit when transition->>'status' in ('needs_review','failed') or (transition->>'refresh_state')::boolean;
  end loop;
  return jsonb_build_object('results',results,'remaining',n-cardinality(results));
end;
$$;

revoke all on function public.apply_offline_checkout_batch_v1(uuid,uuid,text,uuid,text,timestamptz,jsonb,boolean)
  from public, anon, authenticated;
grant execute on function public.apply_offline_checkout_batch_v1(uuid,uuid,text,uuid,text,timestamptz,jsonb,boolean)
  to service_role;

commit;
