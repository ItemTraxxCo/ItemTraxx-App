\set ON_ERROR_STOP on
begin;
do $$
declare
  fn regprocedure := 'public.apply_checkout_return_batch_v1(uuid,uuid,text,text,uuid,text[])'::regprocedure;
  ws uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  borrower uuid := gen_random_uuid();
  bad text[];
  result jsonb;
begin
  if has_function_privilege('anon', fn, 'execute')
    or has_function_privilege('authenticated', fn, 'execute')
    or not has_function_privilege('service_role', fn, 'execute')
    or not exists (select 1 from pg_proc where oid = fn and prosecdef
                   and 'search_path=""' = any(proconfig)) then
    raise exception 'Unexpected checkout batch permissions or search path';
  end if;
  for bad in select * from (values
    (null::text[]), ('{}'::text[]), (array[null::text]), (array['']), (array['bad code']),
    (array[repeat('x',65)]), (array_fill('X'::text,array[101])), (array[['A','B']])
  ) invalid(codes) loop
    begin
      perform public.apply_checkout_return_batch_v1(ws,actor,'op','auto',borrower,bad);
      raise exception 'Invalid barcode array accepted';
    exception when invalid_parameter_value then null;
    end;
  end loop;
  begin
    perform public.apply_checkout_return_batch_v1(ws,actor,repeat('x',129),'auto',borrower,array['A']);
    raise exception 'Invalid operation accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.apply_checkout_return_batch_v1(ws,actor,'op','auto',null,array['A']);
    raise exception 'Missing borrower accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.apply_checkout_return_batch_v1(ws,actor,'op','invalid',borrower,array['A']);
    raise exception 'Invalid action accepted';
  exception when invalid_parameter_value then null;
  end;

  insert into public.workspaces(id,name,slug,status) values (ws,'Batch fixture','batch-fixture','suspended');
  insert into public.sgw_workspace_key_lifecycle(workspace_id,state) values (ws,'active');
  perform public.initialize_empty_workspace_borrower_encryption(ws);
  update public.workspaces set status='active' where id=ws;
  insert into public.profiles(id,workspace_id,role,auth_email,is_active)
    values (actor,ws,'tenant_account','batch@example.test',true);
  insert into public.borrowers(id,workspace_id,encrypted_data,nonce,auth_tag,key_version,borrower_id_hash)
    values (borrower,ws,'cipher','nonce','tag',1,repeat('a',64));
  insert into public.items(workspace_id,name,barcode,status,deleted_at,access_mode) values
    (ws,'First','A','available',null,'all'), (ws,'Second','B','available',null,'all'),
    (ws,'Old','A','available',now(),'all'), (ws,'Restricted','C','available',null,'restricted');
  result := public.apply_checkout_return_batch_v1(ws,actor,'op','auto',borrower,array['B','C','A','B','MISSING']);
  if jsonb_path_query_array(result,'$[*].ordinal') <> '[1,2,3,4,5]'::jsonb
    or jsonb_path_query_array(result,'$[*].status') <> '["processed","skipped","processed","idempotent","skipped"]'::jsonb
    or (select count(*) from public.items where workspace_id=ws and checked_out_by=borrower
        and checked_out_at=now() and deleted_at is null) <> 2
    or (select count(*) from public.item_logs where workspace_id=ws and action_time=now()) <> 2 then
    raise exception 'Incorrect checkout batch order, timestamp or duplicate behavior';
  end if;
  result := public.apply_checkout_return_batch_v1(ws,actor,'op','auto',borrower,array['A','B']);
  if jsonb_path_query_array(result,'$[*].status') <> '["idempotent","idempotent"]'::jsonb
    or (select count(*) from public.item_logs where workspace_id=ws) <> 2 then
    raise exception 'Replay changed item history';
  end if;
end $$;
rollback;
