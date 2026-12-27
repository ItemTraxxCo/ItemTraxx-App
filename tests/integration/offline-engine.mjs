import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { blocked } from './lock.mjs';
import {
  codes, contextFor, invoke, ledger, operation, packFor, payload, replay, sync, unavailable,
} from './compare.mjs';

export async function offlineEngineCases(args) {
  const { report, run, stack, page, admin, tenant, sql, count, state, trace, success, loan } = args;
  const batch = report.engines.offline === 'batch';
  const single = 'rpc/apply_offline_checkout_item';
  const multiple = 'rpc/apply_offline_checkout_batch_v1';
  const rpc = batch ? multiple : single;
  const where = `where workspace_id='${tenant.ws}' and barcode='RUN-1'`;

  await run('P2 pending encrypted queue across offline engine switch', async () => {
    const pack = await packFor(page);
    const id = randomUUID();
    const paths = [];
    trace.rest = (path, send) => {
      if ([single, multiple].includes(path)) paths.push(path);
      return send();
    };
    await page.context().setOffline(true);
    try {
      await page.evaluate(async draft => {
        const workflow = await import('/src/services/offlineCheckoutWorkflow.ts');
        await workflow.queueOfflineOperation(draft);
      }, { ...contextFor(pack, codes(2)), operationId: id });
      const [saved] = (await ledger(page)).filter(row => row.operation_id === id);
      assert.equal(saved.status, 'pending');
      assert.equal(saved.pack_version, pack.pack_version);
      await assert.rejects(packFor(page), /pending offline transactions/);
      assert.equal(count(id), 0);
      await stack.switchEngine(true, 'offline');
      await page.context().setOffline(false);
      await sync(page);
      const [replayed] = (await ledger(page)).filter(row => row.operation_id === id);
      assert.equal(replayed.status, 'synced');
      assert.equal(replayed.pack_version, pack.pack_version);
      assert.equal(count(id), 2);
      assert.deepEqual(paths, batch ? [single, single] : [multiple]);
      for (const code of codes(2)) assert.equal(state(code), 'checked_out:' + tenant.borrower);
    } finally {
      await stack.switchEngine(false);
      await page.context().setOffline(false);
    }
  });

  await run('P4 later invalid timestamp preserves earlier operation', async () => {
    const pack = await packFor(page);
    const first = operation(pack, codes(2));
    const late = { ...operation(pack, codes(1, 3)), created_at: '2000-01-01T00:00:00Z' };
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.equal((await replay(page, pack, [first, late])).status, 400);
      assert.equal(count(first.operation_id), 2);
      assert.equal(count(late.operation_id), 0);
    }
  });

  await run('P4 missing membership pauses before the clean suffix', async () => {
    const pack = await packFor(page);
    const op = operation(pack, codes(3));
    sql(`delete from public.offline_checkout_pack_items where pack_id='${pack.pack_version}'
      and item_id='${op.items[1].item_id}';`);
    const response = await replay(page, pack, [op]);
    const items = response.data.data.operations[0].item_results;
    assert.deepEqual(items.map(i => i.reason ?? i.status), ['synced', 'item_unavailable', 'synced']);
    assert.deepEqual(items.map(i => i.item_id), op.items.map(i => i.item_id));
    assert.equal(count(op.operation_id), 2);
    assert.equal(state('RUN-2'), 'available:');
  });

  await run('P4 offline grant revoked during item lock wait', async record => {
    sql(`update public.items set access_mode='restricted' ${where};
      insert into public.item_access_grants(item_id,profile_id)
        select id,'${tenant.id}' from public.items ${where};`);
    try {
      const pack = await packFor(page);
      const op = operation(pack, codes(1));
      const [response] = await blocked(args, record, () => [replay(page, pack, [op])], 1, 0, input => {
        input.write(`delete from public.item_access_grants where profile_id='${tenant.id}'
          and item_id=(select id from public.items ${where});\n`);
      });
      const item = response.data.data.operations[0].item_results[0];
      assert.equal(item.reason, 'access_or_pack_changed');
      assert.equal(item.server_state.unavailable, true);
      assert.equal(count(op.operation_id), 0);
    } finally {
      sql(`update public.items set access_mode='all' ${where};
        delete from public.item_access_grants where profile_id='${tenant.id}'
          and item_id=(select id from public.items ${where});`);
    }
  });

  await run('P5/R3 offline Quick Return acknowledgement lost after transition', async () => {
    loan(codes(1));
    const pack = await packFor(admin);
    const op = operation(pack, codes(1), 'quick_return');
    const paths = [];
    trace.rest = async (path, send) => {
      const response = await send();
      if (![single, multiple].includes(path)) return response;
      paths.push(path);
      await response.arrayBuffer();
      return unavailable();
    };
    assert.equal((await replay(admin, pack, [op])).status, 500);
    assert.deepEqual(paths, [rpc]);
    delete trace.rest;
    assert.equal(count(op.operation_id), 1);
    const retry = await replay(admin, pack, [op]);
    assert.equal(retry.data.data.operations[0].item_results[0].status, 'idempotent');
    assert.equal(count(op.operation_id), 1);
    assert.equal(state('RUN-1'), 'available:');
    assert.equal(sql(`select count(*) from public.admin_audit_logs where action_type='quick_return'
      and metadata->>'operation_id'='${op.operation_id}';`), '1');
  });

  await run('P5/R3 missing conflict lookup or transition fails closed', async () => {
    const pack = await packFor(page);
    const op = operation(pack, codes(2));
    for (const fail of ['offline_checkout_conflicts', rpc]) {
      const paths = [];
      trace.rest = (path, send) => {
        if ([single, multiple].includes(path)) paths.push(path);
        return path === fail ? Response.json({ code: 'PGRST202' }, { status: 404 }) : send();
      };
      assert.equal((await replay(page, pack, [op])).status, 500);
      assert.deepEqual(paths, fail === rpc ? [rpc] : []);
      assert.equal(count(op.operation_id), 0);
    }
  });

  await run('R3 offline exception preserves prefix and newer return', async record => {
    const pack = await packFor(page);
    const op = operation(pack, codes(100));
    sql(`create function public.local_offline_failure() returns trigger language plpgsql as $$
      begin if new.barcode='RUN-51' then raise exception 'Offline item fault'; end if; return new; end; $$;
      create trigger local_failure before update on public.items for each row execute function public.local_offline_failure();`);
    try {
      assert.equal((await replay(page, pack, [op])).status, 500);
      record.committedPrefix = count(op.operation_id);
      assert.equal(record.committedPrefix, 50);
      assert.equal(state('RUN-51'), 'available:');
    } finally {
      sql('drop trigger local_failure on public.items; drop function public.local_offline_failure();');
    }
    success(await invoke(admin, payload(codes(1), 'return')), 1);
    const retry = await replay(page, pack, [op]);
    const items = retry.data.data.operations[0].item_results;
    assert.equal(items[0].server_state.status, 'available');
    assert.equal(items.length, 100);
    assert.equal(count(op.operation_id), 100);
    assert.equal(state('RUN-1'), 'available:');
  });

  await run('P4 restricted encrypted individual borrower', async () => {
    const client = args.pages.individual_account;
    const user = args.users.individual_account;
    const pack = await packFor(client);
    const op = operation(pack, codes(1));
    sql(`update public.borrowers set access_mode='restricted' where id='${user.borrower}';`);
    try {
      const response = await replay(client, pack, [op]);
      assert.equal(response.data.data.operations[0].item_results[0].reason, 'access_changed');
      assert.equal(count(op.operation_id), 0);
    } finally {
      sql(`update public.borrowers set access_mode='all' where id='${user.borrower}';`);
    }
  }, args.users.individual_account);

  await run('R1 offline duplicate in reverse item order', async record => {
    const pack = await packFor(page);
    const op = operation(pack, codes(2));
    const replies = await blocked(args, record, () => [
      replay(page, pack, [op]),
      replay(page, pack, [{ ...op, items: op.items.toReversed() }]),
    ]);
    const rows = replies.map(r => r.data.data.operations[0].item_results);
    assert.deepEqual(rows[0].map(i => i.barcode), codes(2));
    assert.deepEqual(rows[1].map(i => i.barcode), codes(2).reverse());
    assert.deepEqual(rows.flat().map(i => i.status).sort(), ['idempotent', 'idempotent', 'synced', 'synced']);
    assert.equal(count(op.operation_id), 2);
  });

  await run('R3 offline cancellation in second operation', async record => {
    const pack = await packFor(page);
    const first = operation(pack, codes(1));
    const second = operation(pack, codes(3, 2));
    sql(`create function public.offline_cancel() returns trigger language plpgsql as $$
      begin if new.barcode='RUN-3' then raise exception 'Test cancellation' using errcode='57014';
      end if; return new; end; $$;
      create trigger local_cancel before update on public.items for each row execute function public.offline_cancel();`);
    try {
      assert.equal((await replay(page, pack, [first, second])).status, 500);
      assert.equal(count(first.operation_id), 1);
      record.committedPrefix = count(second.operation_id);
      assert.equal(record.committedPrefix, batch ? 0 : 1);
      assert.equal(state('RUN-3'), 'available:');
      assert.equal(state('RUN-4'), 'available:');
    } finally {
      sql('drop trigger local_cancel on public.items; drop function public.offline_cancel();');
    }
    const retry = await replay(page, pack, [first, second]);
    assert.deepEqual(retry.data.data.operations.map(o => o.status), ['synced', 'synced']);
    assert.equal(count(first.operation_id), 1);
    assert.equal(count(second.operation_id), 3);
  });

  if (!batch) return;
  await run('E incomplete offline RPC after commit', async () => {
    const pack = await packFor(page);
    const op = operation(pack, codes(2));
    const paths = [];
    trace.rest = async (path, send) => {
      if ([single, multiple].includes(path)) paths.push(path);
      const response = await send();
      if (path !== rpc) return response;
      const data = await response.json();
      return Response.json({ ...data, results: data.results.slice(0, 1) });
    };
    assert.equal((await replay(page, pack, [op])).status, 500);
    assert.deepEqual(paths, [rpc]);
    assert.equal(count(op.operation_id), 2);
    delete trace.rest;
    const retry = await replay(page, pack, [op]);
    assert.deepEqual(retry.data.data.operations[0].item_results.map(i => i.status), ['idempotent', 'idempotent']);
    assert.equal(count(op.operation_id), 2);
  });
}
