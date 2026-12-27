import assert from 'node:assert/strict';
import { blocked } from './lock.mjs';
import {
  clear,
  codes,
  contextFor,
  invoke,
  ledger,
  online,
  operation,
  packFor,
  payload,
  replay,
  sync,
  unavailable,
} from './compare.mjs';

export async function races(args) {
  const { run, sql, page, admin, tenant, loan, success, state, count, trace } = args;
  const { borrower } = tenant;
  for (const kind of ['same item', 'opposite order', 'same operation', 'offline vs online']) {
    await run('R1 ' + kind, async (record) => {
      const request = payload(codes(1), 'checkout');
      const retry = kind === 'same operation';
      const opposite = kind === 'opposite order';
      const pack = kind === 'offline vs online' ? await packFor(page) : null;
      if (opposite) request.item_barcodes.push('RUN-2');
      const other = retry ? request : payload([...request.item_barcodes].reverse(), 'checkout', 'STU-101');
      const [a, b] = await blocked(args, record, () => [
        pack
          ? replay(page, pack, [operation(pack, codes(1), 'checkout', request.operation_id)])
          : invoke(page, request),
        invoke(admin, other),
      ]);
      assert.equal(a.status, 200);
      assert.equal(b.status, 200);
      record.processed = [
        pack ? Number(a.data.data.operations[0].status === 'synced') : a.data.processed,
        b.data.processed,
      ];
      assert.equal(record.processed[0] + record.processed[1], retry || opposite ? 2 : 1);
      assert.equal(count(request.operation_id) + (retry ? 0 : count(other.operation_id)), opposite ? 2 : 1);
      const owners = request.item_barcodes.map(state);
      const secondBorrower = sql(`select borrower_id from public.borrower_access_grants
        where profile_id='${tenant.id}';`);
      assert.equal(owners.filter(value => value === 'checked_out:' + borrower).length, record.processed[0]);
      if (!retry) {
        assert.equal(owners.filter(value => value === 'checked_out:' + secondBorrower).length, record.processed[1]);
      }
    });
  }
  await run('P4 expiry during lock wait', async (record) => {
    const pack = await packFor(page);
    sql(
      `update public.offline_checkout_packs set expires_at=now()+interval '2 seconds' where id='${pack.pack_version}';`,
    );
    const [response] = await blocked(
      args,
      record,
      () => [replay(page, pack, [operation(pack, codes(1))])],
      1,
      2150,
    );
    record.http = response.status;
    assert.equal(record.http, 200);
    assert.equal(response.data.data.operations[0].status, 'needs_review');
    assert.equal(response.data.data.operations[0].item_results[0].reason, 'access_or_pack_changed');
    record.committed = state('RUN-1') !== 'available:';
    assert.equal(record.committed, false, 'Expired pack wrote inventory after lock release');
  });
  for (const quick of [false, true]) {
    for (const scenario of ['simple', 'competing', 'switch']) {
      const competing = scenario !== 'simple';
      const switchMode = scenario === 'switch';
      const client = quick ? admin : page;
      await run(
        'R2 ' + (quick ? 'Quick Return' : 'checkout') + (competing ? ' after newer write' : ' no new write') +
          (switchMode ? ' across flag switch' : ''),
        async (record) => {
          await clear(client);
          if (quick) loan(codes(1));
          const pack = await packFor(client);
          const request = payload(codes(1), quick ? 'admin_return' : 'auto');
          const id = request.operation_id;
          let attempts = 0;
          // The UI can start its own periodic replay. Hold it at the local
          // gateway until the online retry and any independent change finish.
          const resume = Promise.withResolvers();
          trace.chunk = async (_name, body, send) => {
            if (body.action === 'sync') await resume.promise;
            if (body.operation_id !== id) return send();
            if (++attempts === 1) {
              const committed = await send();
              await committed.arrayBuffer();
              record.firstStatus = committed.status;
              record.logsBeforeDrop = count(id);
            }
            return unavailable();
          };
          let before;
          try {
            const queued = await online(client, request, contextFor(pack, codes(1), quick));
            assert.equal(record.firstStatus, 200);
            assert.equal(record.logsBeforeDrop, 1);
            assert.equal(attempts, 3);
            assert.equal(queued.queuedItemCount, 1);
            assert.equal((await ledger(client))[0].operation_id, id);
            trace.chunk = async (_name, body, send) => {
              if (body.action === 'sync') await resume.promise;
              return send();
            };
            if (switchMode) await args.stack.switchEngine(true);
            const switchedRpc = args.report.engines.online === 'batch'
              ? 'rest rpc/apply_checkout_return_item' : 'rest rpc/apply_checkout_return_batch_v1';
            const prior = args.report.calls[switchedRpc] ?? 0;
            try {
              success(await invoke(client, request), 1);
              if (switchMode) assert.equal(args.report.calls[switchedRpc], prior + 1);
            } finally {
              if (switchMode) await args.stack.switchEngine(false);
            }
            record.logsAfterRetry = count(id);
            assert.equal(record.logsAfterRetry, 1);
            if (competing) {
              success(await invoke(quick ? page : admin, payload(codes(1), quick ? 'checkout' : 'return')), 1);
            }
            before = state('RUN-1');
            assert.equal(before, quick === competing ? 'checked_out:' + borrower : 'available:');
            record.before = before.split(':')[0];
          } finally {
            resume.resolve();
          }
          await sync(client);
          const after = state('RUN-1');
          record.replay = (await ledger(client))[0].status;
          assert.equal(record.replay, 'synced');
          const overlay = await client.evaluate(async (pack) => {
            const { findOfflineItem } = await import('/src/services/offlineCheckoutWorkflow.ts');
            const item = await findOfflineItem(
              { workspaceId: pack.workspace_id, profileId: pack.profile_id },
              'RUN-1',
            );
            return item.status + ':' + (item.checked_out_by ?? '');
          }, pack);
          assert.equal(overlay, before);
          record.after = after.split(':')[0];
          record.overwrote = before !== after;
          record.logCount = count(id);
          record.audits = Number(
            sql(`select count(*) from public.admin_audit_logs where action_type='quick_return'
        and metadata->>'operation_id'='${id}';`),
          );
          assert.deepEqual([record.overwrote, record.logCount, record.audits], [false, 1, Number(quick)]);
        },
      );
    }
  }
  await run('R2 offline retry after an independent return', async (record) => {
    await clear(page);
    const pack = await packFor(page);
    const op = operation(pack, codes(1));
    const first = await replay(page, pack, [op]);
    assert.equal(first.data.data.operations[0].status, 'synced');
    assert.equal(state('RUN-1'), 'checked_out:' + borrower);
    success(await invoke(admin, payload(codes(1), 'return')), 1);
    assert.equal(state('RUN-1'), 'available:');
    const retry = await replay(page, pack, [op]);
    record.replay = retry.data.data.operations[0].status;
    record.logCount = count(op.operation_id);
    record.overwrote = state('RUN-1') !== 'available:';
    assert.deepEqual([record.overwrote, record.logCount], [false, 1]);
  });
  for (const quick of [false, true]) {
    await run('R2 offline first, then online ' + (quick ? 'Quick Return' : 'auto'), async () => {
      const client = quick ? admin : page;
      await clear(client);
      if (quick) loan(codes(1));
      const pack = await packFor(client);
      const req = payload(codes(1), quick ? 'admin_return' : 'auto');
      const op = operation(pack, codes(1), quick ? 'quick_return' : 'checkout', req.operation_id);
      assert.equal((await replay(client, pack, [op])).data.data.operations[0].status, 'synced');
      success(await invoke(quick ? page : admin, payload(codes(1), quick ? 'checkout' : 'return')), 1);
      const before = state('RUN-1');
      success(await invoke(client, req), 1);
      assert.equal(state('RUN-1'), before);
      assert.equal(count(req.operation_id), 1);
      assert.equal(
        sql(`select count(*) from public.admin_audit_logs where action_type='quick_return'
        and metadata->>'operation_id'='${req.operation_id}';`),
        String(Number(quick)),
      );
    });
  }
  await run('R3 item 51 exception and competing return', async (record) => {
    const req = payload(codes(100), 'auto');
    sql(`create function public.local_item_failure() returns trigger language plpgsql as $$
      begin if new.barcode='RUN-51' then raise exception 'Local item 51 fault'; end if; return new; end; $$;
      create trigger local_failure before update on public.items for each row execute function public.local_item_failure();`);
    try {
      assert.equal((await invoke(page, req)).status, 500);
      record.committedPrefix = count(req.operation_id);
      assert.equal(record.committedPrefix, 50);
      assert.equal(state('RUN-50'), 'checked_out:' + borrower);
      assert.equal(state('RUN-51'), 'available:');
    } finally {
      sql('drop trigger local_failure on public.items; drop function public.local_item_failure();');
    }
    success(await invoke(admin, payload(codes(1), 'return')), 1);
    success(await invoke(page, req), 100);
    assert.equal(count(req.operation_id), 100);
    assert.equal(state('RUN-1'), 'available:');
  });
  await run('R3 drop chunk two after commit', async (record) => {
    const request = payload(codes(101));
    record.chunks = [];
    trace.chunk = async (_name, body, send) => {
      if (body.operation_id !== request.operation_id) return send();
      record.chunks.push(body.item_barcodes.length);
      const response = await send();
      if (record.chunks.length !== 2) return response;
      await response.arrayBuffer();
      record.beforeDrop = count(request.operation_id);
      return unavailable();
    };
    assert.equal((await online(page, request)).processedItemCount, 101);
    assert.deepEqual(record.chunks, [100, 1, 1]);
    assert.equal(record.beforeDrop, 101);
    assert.equal(count(request.operation_id), 101);
  });
}
