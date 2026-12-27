import assert from 'node:assert/strict';
import {
  clear,
  codes,
  contextFor,
  invoke,
  ledger,
  loadLedger,
  operation,
  packFor,
  payload,
  replay,
  sync,
  unavailable,
} from './compare.mjs';

const offline = (page, action, body = {}) => invoke(page, { action, ...body }, 'offline-checkout');
const summary = (page) =>
  page.evaluate(async () =>
    (await import('/src/services/offlineCheckoutWorkflow.ts')).getOfflineWorkflowSummary()
  );

export async function offlineCases(
  { run, page, admin, pages, sql, tenant, trace, state, count, success, reset, loan },
) {
  const { ws, borrower } = tenant;
  const where = `where workspace_id='${ws}'`;
  const change = (barcode, update) =>
    sql(`update public.items set ${update} ${where} and barcode='${barcode}';`);
  const add = (n) =>
    sql(`insert into public.items(workspace_id,name,barcode,status)
    select '${ws}','Pack test','TEMP-'||i,'available' from generate_series(1,${n}) i;`);
  const remove = () => sql(`delete from public.items ${where} and barcode like 'TEMP-%';`);
  await run('P1 pack interruption, cancellation, activation failure', async () => {
    const prior = await packFor(page);
    assert.equal(Date.parse(prior.expires_at) - Date.parse(prior.prepared_at), 86400000);
    const actions = [];
    trace.chunk = (_name, body, send) => {
      const interrupt = body.action === 'prepare_pack_chunk' && !actions.includes(body.action);
      actions.push(body.action);
      return interrupt || body.action === 'activate_pack' ? unavailable() : send();
    };
    await assert.rejects(packFor(page));
    assert.equal((await summary(page)).pack.pack_version, prior.pack_version);
    const current = await page.evaluate(async () => {
      const workflow = await import('/src/services/offlineCheckoutWorkflow.ts');
      return workflow.prepareOfflineCheckoutPack({ reportProgress: false });
    });
    assert.notEqual(current.pack_version, prior.pack_version);
    assert.ok(actions.includes('cancel_pack') && actions.includes('activate_pack'));
    assert.equal(
      sql(`select count(*) from public.offline_checkout_packs where id in
      ('${prior.pack_version}','${current.pack_version}') and download_complete and invalidated_at is null;`),
      '2',
    );
  });
  await run('P1 pack byte limits', async () => {
    const manifest = (await offline(page, 'prepare_pack')).data.data;
    const args = { pack_version: manifest.pack_version };
    const chunk = () => offline(page, 'prepare_pack_chunk', args);
    sql(`update public.items set name=repeat('x',14000) ${where} and barcode like 'RUN-%';`);
    try {
      const huge = await chunk();
      assert.equal(huge.status, 413);
      assert.equal(huge.data.code, 'offline_pack_chunk_too_large');
    } finally {
      sql(`update public.items set name='Fixture' ${where} and barcode like 'RUN-%';`);
    }
    sql(
      `update public.offline_checkout_packs set downloaded_bytes=26214400 where id='${manifest.pack_version}';`,
    );
    assert.equal((await chunk()).status, 413);
    assert.equal((await offline(page, 'cancel_pack', args)).status, 200);
  });
  await run('P1 warning and record limits', async (record) => {
    const manifest = (await offline(page, 'prepare_pack')).data.data;
    const original = manifest.item_count + manifest.borrower_count;
    sql(`update public.workspace_policies set max_items=11000 ${where};`);
    try {
      add(2000 - original);
      const pack = await packFor(page);
      assert.equal(pack.items.length + pack.borrowers.length, 2000);
      change('TEMP-1', "barcode='TEMP-EXTRA'");
      add(1);
      record.warningAt = await page.evaluate(async () => {
        const workflow = await import('/src/services/offlineCheckoutWorkflow.ts');
        const prompt = await import('/src/services/offlinePackConfirmation.ts');
        let records;
        globalThis.addEventListener(prompt.OFFLINE_PACK_LARGE_WARNING_EVENT, (e) => {
          records = e.detail.totalRecords;
          prompt.resolveLargeOfflinePackConfirmation(false);
        }, { once: true });
        await workflow.prepareOfflineCheckoutPack().catch(() => {});
        return records;
      });
      assert.equal(record.warningAt, 2001);
      assert.equal((await summary(page)).pack.pack_version, pack.pack_version);
      remove();
      reset();
      add(10000 - original);
      const limit = await offline(page, 'prepare_pack');
      assert.equal(limit.status, 200);
      assert.equal(limit.data.data.item_count + limit.data.data.borrower_count, 10000);
      change('TEMP-1', "barcode='TEMP-EXTRA'");
      add(1);
      assert.equal((await offline(page, 'prepare_pack')).status, 413);
      await offline(page, 'cancel_pack', { pack_version: limit.data.data.pack_version });
    } finally {
      remove();
      sql(`update public.workspace_policies set max_items=1000 ${where};`);
    }
  });
  await run('P2 ordered overlay and interrupted sync', async (record) => {
    const pack = await packFor(page);
    // Workflow change events automatically start syncing an online tab.
    // Keep both intents offline until the interrupted ledger is durable.
    record.submissions = [];
    trace.chunk = (_name, body, send) => {
      if (body.action === 'sync') {
        record.submissions.push(body.operations.flatMap((op) => op.items.map((i) => i.intent)));
      }
      return send();
    };
    await page.context().setOffline(true);
    try {
      const result = await page.evaluate(async (pack) => {
        const w = await import('/src/services/offlineCheckoutWorkflow.ts');
        const scope = { workspaceId: pack.workspace_id, profileId: pack.profile_id };
        const borrower = await w.findOfflineBorrower(scope, 'STU-100');
        const actions = [];
        for (const intent of ['checkout', 'return']) {
          const item = await w.findOfflineItem(scope, 'RUN-1');
          await w.queueOfflineOperation({
            borrower,
            operationId: crypto.randomUUID(),
            items: [{ item, intent }],
          });
          actions.push(
            (await w.getOfflineCheckedOutItems(scope, borrower.id)).some((i) => i.barcode === 'RUN-1'),
          );
        }
        const ledger = await w.readOfflineLedger();
        ledger[0].status = 'syncing';
        await w.writeOfflineLedger(ledger);
        return actions;
      }, pack);
      assert.deepEqual(result, [true, false]);
      await assert.rejects(packFor(page), /pending offline transactions/);
      assert.deepEqual(record.submissions, []);
    } finally {
      await page.context().setOffline(false);
    }
    await sync(page);
    assert.deepEqual(record.submissions, [['checkout', 'return']]);
    const rows = await ledger(page);
    record.ledger = rows.map((e) => [e.items[0].intent, e.status]);
    assert.deepEqual(record.ledger, [['checkout', 'synced'], ['return', 'synced']]);
    for (const row of rows) assert.equal(count(row.operation_id), 1);
    assert.equal(state('RUN-1'), 'available:');
    assert.equal(
      sql(`select string_agg(action_type,',' order by action_time) from public.item_logs
      where split_part(operation_id,':',1) in ('${rows[0].operation_id}','${rows[1].operation_id}');`),
      'checkout,return',
    );
  });
  await run('P2 offline Quick Return', async () => {
    loan(['ITEM-2']);
    const pack = await packFor(admin);
    const op = operation(pack, ['ITEM-2'], 'quick_return');
    const result = await replay(admin, pack, [op]);
    assert.equal(result.data.data.operations[0].status, 'synced');
    assert.equal(state('ITEM-2'), 'available:');
    assert.equal(
      sql(`select count(*) from public.admin_audit_logs ${where} and metadata->>'source'='offline_replay'
      and metadata->>'operation_id'='${op.operation_id}';`),
      '1',
    );
  });
  for (const n of [49, 50, 51, 99, 100, 101]) {
    await run('P3 ' + n + (n < 60 ? ' operations' : ' items'), async (record) => {
      await clear(page);
      const pack = await packFor(page);
      const ops = n < 60 ? codes(n).map((code) => operation(pack, [code])) : [operation(pack, codes(n))];
      if (n === 51 || n === 101) assert.equal((await replay(page, pack, ops)).status, 400);
      await loadLedger(page, pack, ops);
      const sent = [];
      trace.chunk = async (_name, body, send) => {
        if (body.action === 'sync') {
          const saved = await ledger(page);
          sent.push({ batch: body.operations, durable: saved.map((row) => row.operation_id) });
        }
        return send();
      };
      const outcome = await sync(page);
      assert.equal(outcome.processed, n === 101 ? 2 : ops.length);
      const rows = sent.flatMap((s) => s.batch);
      record.batches = sent.map((s) => s.batch.flatMap((op) => op.items).length);
      assert.deepEqual(record.batches, n === 101 ? [100, 1] : n === 51 ? [50, 1] : [n]);
      assert.deepEqual(rows.flatMap((op) => op.items.map((i) => i.barcode)), codes(n));
      assert.deepEqual(rows.map((op) => op.operation_id), sent[0].durable);
      assert.equal(rows[0].operation_id, ops[0].operation_id);
      assert.equal(new Set(sent[0].durable).size, rows.length);
    });
  }
  await run('P3 duplicate IDs and incomplete operation results', async () => {
    await clear(page);
    const pack = await packFor(page);
    const op = operation(pack, codes(1));
    assert.equal((await replay(page, pack, [op, op])).status, 400);
    assert.equal((await replay(page, pack, [operation(pack, ['RUN-1', 'RUN-1'])])).status, 400);
    await loadLedger(page, pack, [op]);
    trace.chunk = () => Response.json({ data: { operations: [] } });
    assert.equal((await sync(page)).remaining, 1);
    assert.equal(count(op.operation_id), 0);
  });
  await run('P3 incomplete item results (synthetic response)', async (record) => {
    await clear(page);
    const pack = await packFor(page);
    const op = operation(pack, codes(2));
    await loadLedger(page, pack, [op]);
    trace.chunk = () =>
      Response.json({
        data: {
          operations: [{
            operation_id: op.operation_id,
            status: 'synced',
            item_results: [{
              item_id: op.items[0].item_id,
              barcode: 'RUN-1',
              status: 'synced',
            }],
          }],
        },
      });
    const result = await sync(page);
    const [entry] = await ledger(page);
    record.status = entry.status;
    record.itemStatuses = entry.items.map((i) => i.status);
    record.processed = result.processed;
    assert.equal(entry.status, 'pending');
    assert.deepEqual(record.itemStatuses, ['pending', 'pending']);
    assert.equal(result.processed, 0);
    assert.equal(result.remaining, 1);
    assert.equal(entry.operation_id, op.operation_id);
    assert.ok(entry.next_retry_at);
    delete trace.chunk;
    assert.equal((await sync(page)).processed, 1);
    assert.equal(count(op.operation_id), 2);
  });
  await run('P4 pack scope, incomplete, invalidation and lifetime', async () => {
    await clear(page);
    const pack = await packFor(page);
    const op = operation(pack, codes(1));
    for (const other of [admin, pages.individual_account]) {
      assert.equal((await replay(other, pack, [op])).status, 403);
    }
    const incomplete = (await offline(page, 'prepare_pack')).data.data;
    assert.equal((await replay(page, incomplete, [op])).status, 403);
    assert.equal((await replay(page, pack, [{ ...op, created_at: '2000-01-01T00:00:00Z' }])).status, 400);
    sql(
      `update public.offline_checkout_packs set prepared_at=now()-interval '25 hours',expires_at=now()-interval '1 hour'
      where id='${pack.pack_version}';`,
    );
    assert.equal((await replay(page, pack, [op])).status, 403);
    sql(
      `update public.offline_checkout_packs set prepared_at=now(),expires_at=now()+interval '24 hours',invalidated_at=now()
      where id='${pack.pack_version}';`,
    );
    assert.equal((await replay(page, pack, [op])).status, 403);
    assert.equal(count(op.operation_id), 0);
  });
  await run('P4 item identity, deletion and access changes', async () => {
    const pack = await packFor(page);
    const op = operation(pack, codes(3));
    change('RUN-1', "barcode='RENAMED'");
    change('RUN-2', 'deleted_at=now()');
    change('RUN-3', "access_mode='restricted'");
    try {
      const response = await replay(page, pack, [op]);
      const items = response.data.data.operations[0].item_results;
      assert.deepEqual(items.map((i) => i.reason), [
        'item_identity_changed',
        'item_unavailable',
        'access_changed',
      ]);
      assert.equal(items[2].server_state.unavailable, true);
      assert.equal(count(op.operation_id), 0);
    } finally {
      change('RENAMED', "barcode='RUN-1'");
      change('RUN-3', "access_mode='all'");
    }
  });
  for (const resolution of ['keep_server', 'apply_offline']) {
    await run('P5/R3 mixed conflict, lost response, ' + resolution, async (record) => {
      const pack = await packFor(page);
      const op = operation(pack, codes(2));
      success(await invoke(admin, payload(['RUN-2'], 'checkout', 'STU-101')), 1);
      const conflict = `from public.offline_checkout_conflicts where operation_id='${op.operation_id}'`;
      trace.chunk = async (_name, _body, send) => {
        const response = await send();
        await response.arrayBuffer();
        record.pendingBeforeDrop = Number(sql(`select count(*) ${conflict} and status='pending';`));
        return unavailable();
      };
      assert.equal((await replay(page, pack, [op])).status, 503);
      delete trace.chunk;
      assert.equal(record.pendingBeforeDrop, 1);
      const retry = await replay(page, pack, [op]);
      const rows = retry.data.data.operations[0].item_results;
      assert.deepEqual(rows.map((i) => i.status), ['synced', 'needs_review']);
      assert.equal(rows[1].server_state.checked_out_by, null);
      assert.equal(sql(`select jsonb_array_length(offline_payload) ${conflict};`), '1');
      assert.equal(count(op.operation_id), 1);
      const resolve = (client) => offline(client, 'resolve', { operation_id: op.operation_id, resolution });
      assert.equal((await resolve(admin)).status, 404);
      if (resolution === 'apply_offline') {
        change('RUN-2', "barcode='RENAMED'");
        try {
          assert.equal((await resolve(page)).status, 409);
          const snapshot = JSON.parse(sql(`select server_state ${conflict};`));
          assert.equal(snapshot.find((i) => i.barcode === 'RUN-2').reason, 'item_identity_changed');
          assert.equal(snapshot.find((i) => i.barcode === 'RUN-1').status, 'synced');
        } finally {
          change('RENAMED', "barcode='RUN-2'");
        }
      }
      trace.chunk = async (_name, body, send) => {
        const response = await send();
        if (body.action !== 'resolve') return response;
        await response.arrayBuffer();
        record.resolvedBeforeDrop = Number(sql(`select count(*) ${conflict} and status<>'pending';`));
        return unavailable();
      };
      assert.equal((await resolve(page)).status, 503);
      delete trace.chunk;
      assert.equal(record.resolvedBeforeDrop, 1);
      for (let i = 0; i < 2; i++) assert.equal((await resolve(page)).status, 200);
      const replayed = await replay(page, pack, [op]);
      assert.deepEqual(replayed.data.data.operations[0].item_results.map((i) => i.status), [
        'synced',
        resolution === 'keep_server' ? 'kept_server' : 'synced',
      ]);
      assert.equal(count(op.operation_id), resolution === 'keep_server' ? 1 : 2);
      assert.equal(state('RUN-1'), 'checked_out:' + borrower);
      assert.equal(state('RUN-2') === 'checked_out:' + borrower, resolution === 'apply_offline');
      assert.equal(
        sql(`select count(*) from public.admin_audit_logs where entity_id=(select id ${conflict})
        and action_type='offline_checkout_resolution_requested';`),
        resolution === 'keep_server' ? '1' : '2',
      );
    });
  }
  await run('P5 current borrower no longer visible', async () => {
    const pack = await packFor(page);
    const op = operation(pack, codes(1));
    success(await invoke(admin, payload(codes(1), 'checkout', 'STU-102')), 1);
    const original = state('RUN-1');
    const response = await replay(page, pack, [op]);
    const item = response.data.data.operations[0].item_results[0];
    assert.equal(item.status, 'needs_review');
    assert.ok(!item.server_state.checked_out_by && !item.server_state.borrower_username);
    const outcome = await offline(page, 'resolve', {
      operation_id: op.operation_id,
      resolution: 'apply_offline',
    });
    assert.equal(outcome.status, 409);
    assert.equal(state('RUN-1'), original);
    assert.equal(count(op.operation_id), 0);
  });
  await run('P6 transient failure, backoff and manual recovery', async (record) => {
    const pack = await packFor(page);
    await loadLedger(page, pack, [operation(pack, codes(101))]);
    record.sent = [];
    trace.chunk = (_name, body) => {
      record.sent.push(body.operations[0].items.length);
      return unavailable();
    };
    const result = await sync(page);
    assert.equal(result.remaining, 2);
    assert.equal(result.review, 0);
    assert.deepEqual(record.sent, [100, 100, 100]);
    delete trace.chunk;
    const entries = await ledger(page);
    assert.ok(entries[0].next_retry_at);
    assert.equal(entries[1].attempts, 0);
    assert.equal((await sync(page)).processed, 2);
    assert.deepEqual((await ledger(page)).map((e) => e.operation_id), entries.map((e) => e.operation_id));
  });
  await run('P6 two tabs, interrupted sync and reload', async (record) => {
    await clear(page);
    const pack = await packFor(page);
    const other = await page.context().newPage();
    try {
      await other.goto('/checkout');
      await other.getByRole('textbox', { name: 'Borrower ID' }).waitFor();
      const op = operation(pack, codes(1));
      await loadLedger(page, pack, [op]);
      const first = Promise.withResolvers();
      const release = Promise.withResolvers();
      record.attempts = 0;
      trace.chunk = async (_name, body, send) => {
        if (body.action !== 'sync') return send();
        const response = await send();
        if (++record.attempts === 1) {
          first.resolve();
          await release.promise;
        }
        return response;
      };
      const initial = sync(other).catch(() => null);
      try {
        await Promise.race([
          first.promise,
          initial.then(() => {
            throw new Error('First sync ended early');
          }),
        ]);
        assert.equal(count(op.operation_id), 1);
        assert.equal((await ledger(page))[0].status, 'syncing');
        await other.close();
        await sync(page);
      } finally {
        release.resolve();
      }
      await initial;
      assert.equal(count(op.operation_id), 1);
      assert.equal((await ledger(page))[0].status, 'synced');
      await page.reload();
      await page.getByRole('textbox', { name: 'Borrower ID' }).waitFor();
      assert.equal((await summary(page)).pendingCount, 0);
    } finally {
      await other.close();
    }
  });
  await run('L1 mixed legacy and modern records', async (record) => {
    await clear(page);
    const pack = await packFor(page);
    const modern = operation(pack, codes(1));
    const legacy = payload(['RUN-2'], 'checkout');
    const automatic = payload(['RUN-3']);
    // Finish the reload's mount-time sync. While online, each write can
    // trigger replay before the remaining records have even been queued.
    await page.evaluate(async () => {
      const service = await import('/src/services/checkoutService.ts');
      await service.syncCheckoutQueues({ force: true });
    });
    let reconnect;
    await page.context().setOffline(true);
    try {
      await loadLedger(page, pack, [modern]);
      reconnect = await page.evaluateHandle(async ({ legacy, automatic }) => {
        const queue = await import('/src/services/offlineCheckoutQueue.ts');
        const service = await import('/src/services/checkoutService.ts');
        await queue.queueCheckoutPayload(legacy);
        await queue.queueCheckoutPayload(automatic);
        // Join the first reconnect sync in the same event turn as the UI.
        return {
          queued: await queue.getBufferedCheckoutCount(),
          completed: new Promise(resolve => window.addEventListener('online',
            () => resolve(service.syncCheckoutQueues({ force: true })), { once: true, capture: true })),
        };
      }, { legacy, automatic });
      assert.equal(await reconnect.evaluate(value => value.queued), 2);
      assert.equal((await ledger(page))[0].status, 'pending');
      assert.equal(count(modern.operation_id) + count(legacy.operation_id), 0);
    } finally {
      await page.context().setOffline(false);
    }
    try {
      const result = await reconnect.evaluate(value => value.completed);
      record.processed = result.processed;
      assert.equal(result.processed, 2);
      assert.equal(result.review, 1);
      assert.equal(result.remaining, 0);
      assert.equal(count(modern.operation_id), 1);
      assert.equal(count(legacy.operation_id), 1);
      assert.equal(count(automatic.operation_id), 0);
      assert.equal(state('RUN-3'), 'available:');
      assert.equal(await page.evaluate(async id => {
        const queue = await import('/src/services/offlineCheckoutQueue.ts');
        const rows = await queue.readOfflineQueue();
        return rows.length === 1 && rows[0].review_required && rows[0].payload.operation_id === id;
      }, automatic.operation_id), true);
    } finally {
      await reconnect.dispose();
      await page.evaluate(async () =>
        (await import('/src/services/offlineCheckoutQueue.ts')).clearOfflineCheckoutQueue()
      );
    }
  });
  await run('L1 missing workflow key on read', async (record) => {
    await clear(page);
    const pack = await packFor(page);
    const op = operation(pack, codes(1));
    await loadLedger(page, pack, [op]);
    assert.equal((await ledger(page)).length, 1);
    // Only this synthetic browser context owns the IndexedDB database.
    // Simulate losing the key while an encrypted record still exists.
    const result = await page.evaluate(async () => {
      const workflow = await import('/src/services/offlineCheckoutWorkflow.ts');
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('itemtraxx-offline-workflow');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const read = (table, id) =>
          new Promise((resolve, reject) => {
            const req = db.transaction(table).objectStore(table).get(id);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
        const original = await read('records', 'ledger');
        await new Promise((resolve, reject) => {
          const tx = db.transaction('keys', 'readwrite');
          tx.objectStore('keys').delete('workflow-encryption');
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
        });
        const failure = await workflow.readOfflineLedger().then(() => null, (error) => error.name);
        const refresh = await workflow.prepareOfflineCheckoutPack().then(() => null, (error) => error.name);
        const retained = !!original &&
          JSON.stringify(original) === JSON.stringify(await read('records', 'ledger'));
        const replaced = !!(await read('keys', 'workflow-encryption'));
        globalThis.dispatchEvent(new CustomEvent('itemtraxx:offline-workflow-changed'));
        return { failure, refresh, retained, replaced };
      } finally {
        db.close();
      }
    });
    try {
      record.retained = result.retained;
      assert.deepEqual(result, {
        failure: 'OfflineDataRecoveryError',
        refresh: 'OfflineDataRecoveryError',
        retained: true,
        replaced: false,
      });
      await page.getByText(/This device cannot read saved offline transactions/).first().waitFor();
      assert.equal(count(op.operation_id), 0);
    } finally {
      // Isolate the next scenario from this deliberately damaged fixture.
      await page.evaluate(async () =>
        (await import('/src/services/offlineCheckoutWorkflow.ts')).clearOfflineCheckoutWorkflow()
      );
    }
  });
  await run('P7 no usable pack', async () => {
    const pack = await packFor(page);
    const saved = await page.evaluate(async (draft) => {
      const w = await import('/src/services/offlineCheckoutWorkflow.ts');
      await w.clearOfflineCheckoutWorkflow();
      return w.queueOfflineOperation({ ...draft, operationId: crypto.randomUUID() }).then(
        () => true,
        () => false,
      );
    }, contextFor(pack, codes(1)));
    assert.equal(saved, false);
    assert.equal((await sync(page)).processed, 0);
    assert.equal((await ledger(page)).length, 0);
  });
  await run('P7 abort ledger vs snapshot transaction', async () => {
    await clear(page);
    const pack = await packFor(page);
    const outcomes = await page.evaluate(async (context) => {
      const w = await import('/src/services/offlineCheckoutWorkflow.ts');
      const original = IDBObjectStore.prototype.put;
      const observations = [];
      try {
        for (const key of ['ledger', 'pack']) {
          let injected = false;
          IDBObjectStore.prototype.put = function (value, id) {
            const request = original.call(this, value, id);
            if (this.name === 'records' && id === key) {
              injected = true;
              this.transaction.abort();
            }
            return request;
          };
          const saved = await w.queueOfflineOperation({ ...context, operationId: crypto.randomUUID() }).then(
            () => true,
            () => false,
          );
          observations.push([injected, saved, (await w.readOfflineLedger()).length]);
        }
      } finally {
        IDBObjectStore.prototype.put = original;
      }
      return observations;
    }, contextFor(pack, codes(1)));
    assert.deepEqual(outcomes, [[true, false, 0], [true, true, 1]]);
    assert.equal((await sync(page)).processed, 1);
  });
}
