-- Preserve the existing per-item transactions and log keys. The same submission
-- can arrive through either endpoint after an ambiguous network failure.
begin;

-- Called only after authorization and the item row lock. Normal actions share
-- one identity because auto may resolve differently after an earlier commit.
-- The administrative UI uses admin_return online and quick_return offline.
create or replace function public.checkout_item_operation_source(
  p_workspace_id uuid, p_item_id uuid, p_operation_id text, p_action text
)
returns text
language sql
stable
set search_path = ''
as $$
  -- Enumerate exact keys for the existing four-column unique index.
  select case when candidate.suffix = ':offline' then 'offline' else candidate.action end
  from (values
    ('checkout', ''), ('return', ''), ('checkout', ':offline'), ('return', ':offline'),
    ('admin_return', ''), ('quick_return', ''), ('quick_return', ':offline')
  ) as candidate(action, suffix)
  join public.item_logs l on l.workspace_id = p_workspace_id
    and l.item_id = p_item_id
    and l.action_type = candidate.action
    and l.operation_id = p_operation_id || ':' || p_item_id::text || ':' || candidate.action || candidate.suffix
  where (candidate.action in ('admin_return', 'quick_return'))
      = (p_action in ('admin_return', 'quick_return'))
  -- Old installations may already have both records for a single operation.
  order by l.action_time, l.id
  limit 1;
$$;

revoke all on function public.checkout_item_operation_source(uuid,uuid,text,text)
  from public, anon, authenticated, service_role;

create or replace function public.apply_checkout_return_item(
  p_workspace_id uuid,
  p_profile_id uuid,
  p_item_id uuid,
  p_operation_id text,
  p_action_type text,
  p_borrower_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_role text;
  requested_action text := lower(btrim(coalesce(p_action_type, '')));
  v_operation_id text := btrim(coalesce(p_operation_id, ''));
  item_row public.items%rowtype;
  resolved_action text;
  target_status text;
  target_borrower uuid;
  log_borrower uuid;
  log_operation_id text;
  existing_source text;
begin
  if p_workspace_id is null
     or p_profile_id is null
     or p_item_id is null
     or v_operation_id = ''
     or char_length(v_operation_id) > 128
     or requested_action not in ('checkout', 'return', 'auto', 'admin_return', 'quick_return') then
    raise exception 'Invalid checkout/return payload' using errcode = '22023';
  end if;

  select profile.role into actor_role
  from public.profiles profile
  join public.workspaces workspace on workspace.id = profile.workspace_id
  where profile.id = p_profile_id
    and profile.workspace_id = p_workspace_id
    and profile.role in ('tenant_account', 'workspace_admin', 'individual_account')
    and profile.is_active
    and profile.deleted_at is null
    and workspace.status = 'active';

  if actor_role is null then
    raise exception 'Checkout/return actor is not active' using errcode = '42501';
  end if;

  if requested_action in ('admin_return', 'quick_return')
     and actor_role not in ('workspace_admin', 'individual_account') then
    raise exception 'Administrative return requires an inventory manager' using errcode = '42501';
  end if;

  select item.* into item_row
  from public.items item
  where item.id = p_item_id
    and item.workspace_id = p_workspace_id
    and item.deleted_at is null
  for update;

  if not found then
    return jsonb_build_object('status', 'skipped', 'reason', 'item_unavailable');
  end if;

  if actor_role = 'tenant_account'
     and item_row.access_mode <> 'all'
     and not exists (
       select 1
       from public.item_access_grants grant_row
       where grant_row.item_id = p_item_id
         and grant_row.profile_id = p_profile_id
     ) then
    return jsonb_build_object('status', 'skipped', 'reason', 'item_unavailable');
  end if;

  if requested_action in ('checkout', 'return', 'auto') then
    if p_borrower_id is null or not exists (
      select 1
      from public.borrowers borrower
      where borrower.id = p_borrower_id
        and borrower.workspace_id = p_workspace_id
        and borrower.deleted_at is null
        and (
          actor_role = 'workspace_admin'
          or borrower.access_mode = 'all'
          or exists (
            select 1
            from public.borrower_access_grants grant_row
            where grant_row.borrower_id = borrower.id
              and grant_row.profile_id = p_profile_id
          )
        )
    ) then
      return jsonb_build_object('status', 'skipped', 'reason', 'borrower_unavailable');
    end if;
  end if;

  existing_source := public.checkout_item_operation_source(
    p_workspace_id, p_item_id, v_operation_id, requested_action
  );
  if existing_source is not null then
    -- Offline Quick Return already wrote its own per-item audit. Retrying an
    -- online operation must still retry its possibly failed summary insert.
    return jsonb_build_object('status', 'idempotent', 'retry_audit', existing_source = requested_action);
  end if;

  if requested_action = 'auto' then
    if lower(item_row.status) = 'available' and item_row.checked_out_by is null then
      resolved_action := 'checkout';
    elsif lower(item_row.status) = 'checked_out'
      and item_row.checked_out_by is not distinct from p_borrower_id then
      resolved_action := 'return';
    else
      return jsonb_build_object('status', 'skipped', 'reason', 'state_changed');
    end if;
  elsif requested_action = 'checkout' then
    if lower(item_row.status) <> 'available' or item_row.checked_out_by is not null then
      return jsonb_build_object('status', 'skipped', 'reason', 'state_changed');
    end if;
    resolved_action := 'checkout';
  elsif requested_action = 'return' then
    if lower(item_row.status) <> 'checked_out'
       or item_row.checked_out_by is distinct from p_borrower_id then
      return jsonb_build_object('status', 'skipped', 'reason', 'state_changed');
    end if;
    resolved_action := 'return';
  else
    if lower(item_row.status) <> 'checked_out' or item_row.checked_out_by is null then
      return jsonb_build_object('status', 'skipped', 'reason', 'state_changed');
    end if;
    resolved_action := requested_action;
  end if;

  if resolved_action = 'checkout' then
    target_status := 'checked_out';
    target_borrower := p_borrower_id;
    log_borrower := p_borrower_id;
  else
    target_status := 'available';
    target_borrower := null;
    log_borrower := coalesce(p_borrower_id, item_row.checked_out_by);
  end if;

  if log_borrower is null or not exists (
    select 1
    from public.borrowers borrower
    where borrower.id = log_borrower
      and borrower.workspace_id = p_workspace_id
  ) then
    raise exception 'Checkout/return log borrower is invalid' using errcode = '22023';
  end if;

  log_operation_id := v_operation_id || ':' || p_item_id::text || ':' || resolved_action;

  update public.items
  set status = target_status,
      checked_out_by = target_borrower,
      checked_out_at = case when target_status = 'checked_out' then now() else null end
  where id = p_item_id;

  insert into public.item_logs(
    workspace_id, item_id, checked_out_by, action_type, performed_by, operation_id
  ) values (
    p_workspace_id, p_item_id, log_borrower, resolved_action, p_profile_id, log_operation_id
  ) on conflict (workspace_id, item_id, action_type, operation_id) do nothing;

  return jsonb_build_object(
    'status', 'processed',
    'action_type', resolved_action
  );
end;
$$;

create or replace function public.apply_offline_checkout_item_unchecked(
  p_workspace_id uuid,
  p_profile_id uuid,
  p_device_id text,
  p_pack_id uuid,
  p_operation_id text,
  p_item_id uuid,
  p_barcode text,
  p_intent text,
  p_borrower_id uuid,
  p_expected_status text,
  p_expected_checked_out_by uuid,
  p_conflict_id uuid default null,
  p_force boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_role text;
  item_row public.items%rowtype;
  target_status text;
  target_borrower uuid;
  log_borrower uuid;
  log_operation_id text;
  already_at_target boolean;
begin
  if p_workspace_id is null or p_profile_id is null or p_pack_id is null
     or p_item_id is null or coalesce(btrim(p_device_id), '') = ''
     or char_length(p_device_id) > 128
     or coalesce(btrim(p_operation_id), '') = ''
     or char_length(p_operation_id) > 128
     or coalesce(btrim(p_barcode), '') = ''
     or char_length(p_barcode) > 64
     or p_intent not in ('checkout', 'return', 'quick_return')
     or p_expected_status not in ('available', 'checked_out') then
    raise exception 'Invalid offline checkout payload' using errcode = '22023';
  end if;
  if (
    p_intent = 'checkout'
    and (p_borrower_id is null or p_expected_status <> 'available'
      or p_expected_checked_out_by is not null)
  ) or (
    p_intent in ('return', 'quick_return')
    and (p_borrower_id is null or p_expected_status <> 'checked_out'
      or p_expected_checked_out_by is null
      or p_borrower_id is distinct from p_expected_checked_out_by)
  ) then
    raise exception 'Offline checkout intent does not match its snapshot' using errcode = '22023';
  end if;

  select profile.role into actor_role
  from public.profiles profile
  join public.workspaces workspace on workspace.id = profile.workspace_id
  where profile.id = p_profile_id
    and profile.workspace_id = p_workspace_id
    and profile.role in ('tenant_account', 'workspace_admin', 'individual_account')
    and profile.is_active
    and profile.deleted_at is null
    and workspace.status = 'active';
  if actor_role is null then
    raise exception 'Offline checkout actor is not active' using errcode = '42501';
  end if;
  if p_intent = 'quick_return' and actor_role not in ('workspace_admin', 'individual_account') then
    raise exception 'Quick Return requires an inventory manager' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.offline_checkout_packs pack
    where pack.id = p_pack_id
      and pack.workspace_id = p_workspace_id
      and pack.profile_id = p_profile_id
      and pack.device_id = p_device_id
      and pack.invalidated_at is null
      and exists (
        select 1 from public.account_sessions account_session
        where account_session.workspace_id = p_workspace_id
          and account_session.profile_id = p_profile_id
          and account_session.device_id = p_device_id
          and account_session.revoked_at is null
      )
  ) or not exists (
    select 1 from public.offline_checkout_pack_items packed_item
    where packed_item.pack_id = p_pack_id
      and packed_item.item_id = p_item_id
  ) then
    raise exception 'Offline checkout pack is not active' using errcode = '42501';
  end if;

  if p_force then
    if p_conflict_id is null or not exists (
      select 1
      from public.offline_checkout_conflicts conflict
      cross join lateral jsonb_array_elements(conflict.offline_payload) payload
      where conflict.id = p_conflict_id
        and conflict.pack_id = p_pack_id
        and conflict.workspace_id = p_workspace_id
        and conflict.profile_id = p_profile_id
        and conflict.device_id = p_device_id
        and conflict.operation_id = p_operation_id
        and conflict.status = 'pending'
        and payload ->> 'item_id' = p_item_id::text
        and payload ->> 'barcode' = p_barcode
        and payload ->> 'intent' = p_intent
        and coalesce(payload ->> 'borrower_id', '') = coalesce(p_borrower_id::text, '')
        and payload ->> 'expected_status' = p_expected_status
        and coalesce(payload ->> 'expected_checked_out_by', '') =
          coalesce(p_expected_checked_out_by::text, '')
    ) then
      raise exception 'Offline checkout conflict is not eligible for resolution' using errcode = '42501';
    end if;
  elsif p_conflict_id is not null then
    raise exception 'Unexpected offline checkout conflict' using errcode = '22023';
  end if;

  select item.* into item_row
  from public.items item
  where item.id = p_item_id
    and item.workspace_id = p_workspace_id
    and item.deleted_at is null
  for update;
  if not found or item_row.barcode is distinct from p_barcode then
    return jsonb_build_object('status', 'needs_review', 'reason', 'item_unavailable');
  end if;

  if actor_role = 'tenant_account'
     and item_row.access_mode <> 'all'
     and not exists (
       select 1 from public.item_access_grants grant_row
       where grant_row.item_id = p_item_id and grant_row.profile_id = p_profile_id
     ) then
    raise exception 'Offline item access changed' using errcode = '42501';
  end if;

  if p_intent = 'checkout' then
    if p_borrower_id is null or not exists (
      select 1 from public.borrowers borrower
      where borrower.id = p_borrower_id
        and borrower.workspace_id = p_workspace_id
        and borrower.deleted_at is null
        and (
          actor_role in ('workspace_admin', 'individual_account')
          or borrower.access_mode = 'all'
          or exists (
            select 1 from public.borrower_access_grants grant_row
            where grant_row.borrower_id = borrower.id
              and grant_row.profile_id = p_profile_id
          )
        )
    ) then
      raise exception 'Offline borrower access changed' using errcode = '42501';
    end if;
    target_status := 'checked_out';
    target_borrower := p_borrower_id;
  else
    target_status := 'available';
    target_borrower := null;
  end if;

  log_borrower := coalesce(
    p_borrower_id,
    p_expected_checked_out_by,
    item_row.checked_out_by
  );
  if log_borrower is null or not exists (
    select 1 from public.borrowers borrower
    where borrower.id = log_borrower and borrower.workspace_id = p_workspace_id
  ) then
    raise exception 'Offline checkout log borrower is invalid' using errcode = '22023';
  end if;
  -- The public wrapper checks expiry before the item lock. Transaction time
  -- does not advance while waiting, so read wall time again under the lock.
  if not exists (
    select 1 from public.offline_checkout_packs pack
    where pack.id = p_pack_id
      and pack.workspace_id = p_workspace_id
      and pack.profile_id = p_profile_id
      and pack.device_id = p_device_id
      and pack.download_complete
      and pack.invalidated_at is null
      and pack.expires_at > clock_timestamp()
  ) then
    raise exception 'Offline checkout pack is expired' using errcode = '42501';
  end if;

  -- Log uniqueness alone cannot protect an UPDATE that precedes the insert.
  -- Recognize a completed operation even if another borrower now has the item.
  if public.checkout_item_operation_source(
    p_workspace_id, p_item_id, p_operation_id, p_intent
  ) is not null then
    return jsonb_build_object(
      'status', 'idempotent',
      'refresh_state', lower(item_row.status) <> target_status
        or item_row.checked_out_by is distinct from target_borrower
    );
  end if;

  log_operation_id := p_operation_id || ':' || p_item_id::text || ':' || p_intent || ':offline';
  already_at_target := lower(item_row.status) = target_status
    and item_row.checked_out_by is not distinct from target_borrower;

  if not already_at_target and not p_force and (
    lower(item_row.status) <> lower(p_expected_status)
    or item_row.checked_out_by is distinct from p_expected_checked_out_by
  ) then
    return jsonb_build_object(
      'status', 'needs_review',
      'reason', 'server_state_changed',
      'server_state', jsonb_build_object(
        'id', item_row.id,
        'name', item_row.name,
        'barcode', item_row.barcode,
        'status', item_row.status,
        'checked_out_by', item_row.checked_out_by
      )
    );
  end if;

  if not already_at_target then
    update public.items
    set status = target_status,
        checked_out_by = target_borrower,
        checked_out_at = case when target_status = 'checked_out' then now() else null end
    where id = p_item_id;
  end if;

  insert into public.item_logs(
    workspace_id, item_id, checked_out_by, action_type, performed_by, operation_id
  ) values (
    p_workspace_id, p_item_id, log_borrower, p_intent, p_profile_id, log_operation_id
  ) on conflict (workspace_id, item_id, action_type, operation_id) do nothing;

  if p_intent = 'quick_return' then
    insert into public.admin_audit_logs(
      workspace_id, actor_id, action_type, entity_type, entity_id, metadata
    ) values (
      p_workspace_id,
      p_profile_id,
      'quick_return',
      null,
      null,
      jsonb_build_object(
        'count', 1,
        'barcodes', jsonb_build_array(p_barcode),
        'source', 'offline_replay',
        'operation_id', p_operation_id,
        'item_id', p_item_id
      )
    ) on conflict do nothing;
  end if;

  return jsonb_build_object('status', case when already_at_target then 'idempotent' else 'synced' end);
end;
$$;

revoke all on function public.apply_checkout_return_item(uuid,uuid,uuid,text,text,uuid)
  from public, anon, authenticated;
grant execute on function public.apply_checkout_return_item(uuid,uuid,uuid,text,text,uuid)
  to service_role;
revoke all on function public.apply_offline_checkout_item_unchecked(
  uuid,uuid,text,uuid,text,uuid,text,text,uuid,text,uuid,uuid,boolean
) from public, anon, authenticated, service_role;

commit;
