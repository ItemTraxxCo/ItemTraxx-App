\set ON_ERROR_STOP on
begin;
do $$
declare
  fn regprocedure := 'public.apply_offline_checkout_batch_v1(uuid,uuid,text,uuid,text,timestamptz,jsonb,boolean)'::regprocedure;
  ws uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  borrower uuid := gen_random_uuid();
  pack uuid := gen_random_uuid();
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  first_item jsonb := jsonb_build_object('item_id',a,'barcode','A','intent','checkout',
    'borrower_id',borrower,'expected_status','available','expected_checked_out_by',null);
  second_item jsonb := first_item || jsonb_build_object('item_id',b,'barcode','B');
  bad jsonb;
  result jsonb;
begin
  if has_function_privilege('anon',fn,'execute') or has_function_privilege('authenticated',fn,'execute')
    or not has_function_privilege('service_role',fn,'execute')
    or not exists (select 1 from pg_proc where oid=fn and prosecdef and 'search_path=""'=any(proconfig)) then
    raise exception 'Unexpected offline batch permissions or search path';
  end if;
  insert into public.workspaces(id,name,slug,status) values (ws,'Offline fixture','offline-fixture','suspended');
  insert into public.sgw_workspace_key_lifecycle(workspace_id,state) values (ws,'active');
  perform public.initialize_empty_workspace_borrower_encryption(ws);
  update public.workspaces set status='active' where id=ws;
  insert into public.profiles(id,workspace_id,role,auth_email,is_active)
    values (actor,ws,'tenant_account','batch@example.test',true);
  insert into public.borrowers(id,workspace_id,encrypted_data,nonce,auth_tag,key_version,borrower_id_hash)
    values (borrower,ws,'cipher','nonce','tag',1,repeat('a',64));
  insert into public.items(id,workspace_id,name,barcode,status,access_mode) values
    (a,ws,'First','A','available','all'), (b,ws,'Second','B','available','all');
  insert into public.account_sessions(workspace_id,profile_id,device_id,auth_session_id)
    values (ws,actor,'device',gen_random_uuid());
  insert into public.offline_checkout_packs(id,workspace_id,profile_id,device_id,expires_at,item_count,borrower_count)
    values (pack,ws,actor,'device',now()+interval '1 hour',2,1);
  insert into public.offline_checkout_pack_items(pack_id,item_id,snapshot_status) values (pack,a,'available');
  foreach bad in array array[
    null::jsonb, '{}', '[]', '[null]', to_jsonb(array_fill(first_item,array[101])),
    jsonb_build_array(first_item,first_item),
    jsonb_build_array(first_item,second_item || '{"force":true}'::jsonb),
    jsonb_build_array(first_item,second_item || '{"intent":"return"}'::jsonb),
    jsonb_build_array(first_item,second_item || '{"borrower_id":null}'::jsonb),
    jsonb_build_array(first_item,second_item - 'barcode')
  ] loop
    begin
      perform public.apply_offline_checkout_batch_v1(ws,actor,'device',pack,'op',now(),bad,true);
      raise exception 'Malformed operation accepted';
    exception when invalid_parameter_value then null;
    end;
  end loop;
  result := public.apply_offline_checkout_batch_v1(ws,actor,'device',pack,'op',now(),
    jsonb_build_array(second_item,first_item),true);
  if result->>'remaining' <> '1' or result#>>'{results,0,reason}' <> 'item_unavailable'
    or exists (select 1 from public.item_logs where workspace_id=ws) then
    raise exception 'Invalid membership or pause';
  end if;
  insert into public.offline_checkout_pack_items(pack_id,item_id,snapshot_status) values (pack,b,'available');
  result := public.apply_offline_checkout_batch_v1(ws,actor,'device',pack,'op',now(),
    jsonb_build_array(second_item,first_item),true);
  if jsonb_path_query_array(result,'$.results[*].item_id') <> jsonb_build_array(b,a)
    or jsonb_path_query_array(result,'$.results[*].status') <> '["synced","synced"]'
    or result->>'remaining' <> '0' then
    raise exception 'Invalid ordered transitions: %',result;
  end if;
  result := public.apply_offline_checkout_batch_v1(ws,actor,'device',pack,'op',now(),
    jsonb_build_array(second_item,first_item),true);
  if jsonb_path_query_array(result,'$.results[*].status') <> '["idempotent","idempotent"]'
    or (select count(*) from public.item_logs where workspace_id=ws) <> 2 then
    raise exception 'Invalid replay';
  end if;
end $$;
rollback;
