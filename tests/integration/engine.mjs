import assert from 'node:assert/strict';
import { codes, invoke, payload } from './compare.mjs';
import { blocked } from './lock.mjs';

export async function engineCases(args) {
  const { report, run, sql, tenant, page, admin, count, state, success, trace } = args;
  const batch = report.engines.online === 'batch';
  const rpc = batch ? 'rpc/apply_checkout_return_batch_v1' : 'rpc/apply_checkout_return_item';
  const where = `where workspace_id='${tenant.ws}' and barcode='RUN-1'`;

  await run('R1 grant revoked during item lock wait', async record => {
    const req = payload(codes(1));
    sql(`update public.items set access_mode='restricted' ${where};
      insert into public.item_access_grants(item_id,profile_id)
        select id,'${tenant.id}' from public.items ${where};`);
    try {
      const [response] = await blocked(args, record, () => [invoke(page, req)], 1, 0, input => {
        input.write(`delete from public.item_access_grants where profile_id='${tenant.id}'
          and item_id=(select id from public.items ${where});\n`);
      });
      success(response, 0, ['RUN-1']);
      assert.equal(count(req.operation_id), 0);
      assert.equal(state('RUN-1'), 'available:');
    } finally {
      sql(`update public.items set access_mode='all' ${where};`);
    }
  });

  await run('R3 statement cancellation at item 51', async record => {
    // Use the PostgreSQL cancellation SQLSTATE without relying on wall time.
    const req = payload(codes(100));
    sql(`create function public.local_cancel() returns trigger language plpgsql as $$
      begin if new.barcode='RUN-51' then raise exception 'Test cancellation' using errcode='57014';
      end if; return new; end; $$;
      create trigger local_cancel before update on public.items for each row execute function public.local_cancel();`);
    try {
      assert.equal((await invoke(page, req)).status, 500);
      record.committedPrefix = count(req.operation_id);
      assert.equal(record.committedPrefix, batch ? 0 : 50);
      assert.equal(state('RUN-51'), 'available:');
    } finally {
      sql('drop trigger local_cancel on public.items; drop function public.local_cancel();');
    }
    // A competing loan must survive the retry in either mode.
    if (!batch) success(await invoke(admin, payload(codes(1), 'return')), 1);
    success(await invoke(admin, payload(codes(1), 'checkout', 'STU-101')), 1);
    const competing = state('RUN-1');
    success(await invoke(page, req), batch ? 99 : 100, batch ? ['RUN-1'] : []);
    assert.equal(state('RUN-1'), competing);
    assert.equal(count(req.operation_id), batch ? 99 : 100);
  });

  await run('O5 unavailable transition RPC never switches engines', async () => {
    const req = payload(codes(2));
    const paths = [];
    trace.rest = (path, send) => {
      if (path.startsWith('rpc/apply_checkout_return_')) paths.push(path);
      return path === rpc ? Response.json({ code: 'PGRST202', message: 'Missing RPC' }, { status: 404 }) : send();
    };
    assert.equal((await invoke(page, req)).status, 500);
    assert.deepEqual(paths, [rpc]);
    assert.equal(count(req.operation_id), 0);
  });

  if (!batch) return;
  await run('D incomplete RPC after commit', async () => {
    const req = payload(codes(2));
    const paths = [];
    trace.rest = async (path, send) => {
      if (path.startsWith('rpc/apply_checkout_return_')) paths.push(path);
      const response = await send();
      if (path !== rpc) return response;
      return Response.json((await response.json()).slice(0, 1));
    };
    assert.equal((await invoke(page, req)).status, 500);
    assert.deepEqual(paths, [rpc]);
    assert.equal(count(req.operation_id), 2);
    delete trace.rest;
    success(await invoke(page, req), 2);
    assert.equal(count(req.operation_id), 2);
    assert.equal(state('RUN-1'), 'checked_out:' + tenant.borrower);
  });

  await run('D barcode renamed during lock wait', async record => {
    const req = payload(codes(1));
    try {
      const [response] = await blocked(args, record, () => [invoke(page, req)], 1, 0, input => {
        input.write(`update public.items set barcode='RENAMED' ${where};\n`);
      });
      success(response, 0, ['RUN-1']);
      assert.equal(state('RENAMED'), 'available:');
      assert.equal(count(req.operation_id), 0);
    } finally {
      sql(`update public.items set barcode='RUN-1' where workspace_id='${tenant.ws}' and barcode='RENAMED';`);
    }
  });
}
