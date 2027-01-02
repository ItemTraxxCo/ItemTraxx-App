-- PostgREST computed field. Only the Super Admin backend requests this
-- explicitly. The rollout exemption is separate from evidence of a paper DPA.
create function public.signed_paper_dpa(p_workspace public.workspaces)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from private.signed_paper_dpas d where d.workspace_id = p_workspace.id
  )
$$;
revoke all on function public.signed_paper_dpa(public.workspaces) from public, anon, authenticated;
grant execute on function public.signed_paper_dpa(public.workspaces) to service_role;

-- As in super_create_encrypted_borrower, actor_id references legacy auth.users.
-- A Better Auth profile can be a valid Super Admin without a legacy user.
create function public.super_start_workspace_audit(
  p_actor_id uuid, p_action text, p_workspace_id uuid, p_metadata jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  audit_id uuid;
begin
  insert into public.super_admin_audit_logs (
    actor_id, actor_email, action_type, target_type, target_id, metadata
  )
  select (select u.id from auth.users u where u.id = p.id), p.auth_email,
    p_action, 'workspace', p_workspace_id::text,
    p_metadata || jsonb_build_object('actor_profile_id', p.id, 'audit_stage', 'started')
  from public.profiles p
  where p.id = p_actor_id and p.role = 'super_admin' and p.is_active and p.deleted_at is null
  returning id into audit_id;
  if audit_id is null then
    raise insufficient_privilege;
  end if;
  return audit_id;
end;
$$;
revoke all on function public.super_start_workspace_audit(uuid,text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.super_start_workspace_audit(uuid,text,uuid,jsonb) to service_role;

-- Save the same fields as the Super Admin form in one transaction, including
-- the private exemption. Null means the operator did not edit coverage.
create function public.super_save_workspace_settings(
  p_workspace_id uuid, p_actor_id uuid, p_name text, p_slug text,
  p_policy jsonb, p_signed_paper_dpa boolean default null
) returns void language plpgsql security definer set search_path = '' as $$
declare
  policy public.workspace_policies;
begin
  if not exists (
    select from public.profiles where id = p_actor_id and role = 'super_admin'
      and is_active and deleted_at is null
  ) then
    raise insufficient_privilege;
  end if;

  perform 1 from public.workspaces where id = p_workspace_id for update;
  if not found then
    raise no_data_found;
  end if;
  if exists (select from public.workspace_policies
             where workspace_id = p_workspace_id and account_category = 'individual')
     or exists (select from public.profiles where workspace_id = p_workspace_id
                and role = 'individual_account' and deleted_at is null) then
    raise exception 'Individual accounts must use the individual account manager';
  end if;

  -- An edit to coverage alone never rewrites the policy or the workspace.
  if p_policy is null then
    if p_signed_paper_dpa is null or p_name is not null or p_slug is not null then
      raise exception 'Invalid coverage update';
    end if;
  else
    policy := jsonb_populate_record(null::public.workspace_policies, p_policy);
    if policy.account_category not in ('workspace', 'education', 'custom') then
      raise exception 'Invalid workspace category';
    end if;
    update public.workspaces set name = p_name, slug = p_slug
      where id = p_workspace_id and (name, slug) is distinct from (p_name, p_slug);
    insert into public.workspace_policies (
      workspace_id, account_category, plan_code, max_items, max_borrowers,
      checkout_due_hours, feature_flags, contact_name, support_email, billing_email,
      billing_status, renewal_date, invoice_reference, updated_by, updated_at
    ) values (
      p_workspace_id, policy.account_category, policy.plan_code, policy.max_items, policy.max_borrowers,
      policy.checkout_due_hours, policy.feature_flags, policy.contact_name, policy.support_email, policy.billing_email,
      policy.billing_status, policy.renewal_date, policy.invoice_reference, p_actor_id, now()
    ) on conflict (workspace_id) do update set
      account_category = excluded.account_category, plan_code = excluded.plan_code,
      max_items = excluded.max_items, max_borrowers = excluded.max_borrowers,
      checkout_due_hours = excluded.checkout_due_hours, feature_flags = excluded.feature_flags,
      contact_name = excluded.contact_name, support_email = excluded.support_email,
      billing_email = excluded.billing_email, billing_status = excluded.billing_status,
      renewal_date = excluded.renewal_date, invoice_reference = excluded.invoice_reference,
      updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  end if;

  if p_signed_paper_dpa then
    insert into private.signed_paper_dpas (workspace_id) values (p_workspace_id)
      on conflict (workspace_id) do nothing;
  elsif p_signed_paper_dpa is false then
    delete from private.signed_paper_dpas where workspace_id = p_workspace_id;
  end if;
end;
$$;
revoke all on function public.super_save_workspace_settings(uuid,uuid,text,text,jsonb,boolean)
  from public, anon, authenticated;
grant execute on function public.super_save_workspace_settings(uuid,uuid,text,text,jsonb,boolean)
  to service_role;
