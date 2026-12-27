import assert from 'node:assert/strict';
import { once } from 'node:events';
import { codes, loadLedger, online, operation, packFor, payload, sync } from './compare.mjs';

const round = (n) => Math.round(n * 100) / 100;
function stats(values) {
  const v = values.toSorted((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return {
    n: v.length,
    median: round((v[mid] + v[Math.floor((v.length - 1) / 2)]) / 2),
    p95: v[Math.ceil(v.length * .95) - 1],
    worst: v.at(-1),
  };
}

export async function baseline({ page, admin, tenant, sql, reset, trace, report, signal, save }) {
  const { ws, borrower } = tenant;
  sql('create extension if not exists pg_stat_statements with schema extensions;');
  // Only Data API role statements. Exclude fixture setup, verification and
  // nested statements already accounted for in the enclosing RPC.
  const counters = () =>
    JSON.parse(sql(`set search_path=extensions,public;
    select json_build_array(coalesce(sum(total_exec_time),0),
      (select count(*) from public.item_logs where workspace_id='${ws}'),
      (select deadlocks from pg_stat_database where datname=current_database()))
    from pg_stat_statements where toplevel and dbid=(select oid from pg_database where datname=current_database())
      and userid in ('authenticated'::regrole,'service_role'::regrole,'anon'::regrole,'authenticator'::regrole);`));
  const started = performance.now();
  const pack = await packFor(page);
  report.packMs = round(performance.now() - started);
  const samples = report.samples = {};
  const summary = report.summary = {};
  const cases = [
    'online1',
    'online10',
    'online50',
    'online100',
    'online500',
    'mixed100',
    'retry100',
    'offline1x100',
    'offline50x2',
    'conflict100',
    'disjoint',
    'overlap',
  ];
  for (const key of cases) samples[key] = [];
  for (let run = 0; run <= 30; run++) {
    if (process.send) {
      const grant = once(process, 'message', { signal });
      process.send({ id: report.id, round: run });
      const [roundNumber] = await grant;
      assert.equal(roundNumber, run);
    }
    const roundStart = performance.now();
    for (const key of cases) {
      signal.throwIfAborted();
      const paired = ['disjoint', 'overlap'].includes(key);
      const offline = key.startsWith('offline') || key === 'conflict100';
      const n = paired ? 10 : key.startsWith('online') ? Number(key.slice(6)) : 100;
      const request = payload(codes(n), paired ? 'checkout' : 'auto');
      let expected = key === 'disjoint' ? 20 : n;
      const mixed = key === 'mixed100';
      const conflict = key === 'conflict100';
      reset(
        tenant,
        mixed || conflict
          ? `update public.items set status='checked_out',
        checked_out_by='${borrower}',checked_out_at=now() where workspace_id='${ws}'
        and barcode in ('${codes(mixed ? 50 : 1).join("','")}');`
          : '',
      );
      if (offline) {
        const ops = key === 'offline50x2'
          ? Array.from({ length: 50 }, (_, i) => operation(pack, codes(2, i * 2 + 1)))
          : [operation(pack, codes(n))];
        if (conflict) {
          // Change item identity after pack download for one reviewable row.
          sql(`update public.items set barcode='REPLACED' where workspace_id='${ws}' and barcode='RUN-1';`);
          expected--;
        }
        await loadLedger(page, pack, ops);
      }
      if (key === 'retry100') {
        assert.equal((await online(page, request)).processedItemCount, n);
        expected = 0;
      }
      const [before, logs, deadlocks] = counters();
      const stages = {};
      const chunks = [];
      let barcodeReads = 0;
      let replayReads = 0;
      trace.rest = (path, send, barcodeLookup, replayLookup) => {
        if (replayLookup) replayReads++;
        if (barcodeLookup) barcodeReads++;
        stages[path] = (stages[path] ?? 0) + 1;
        return send();
      };
      trace.chunk = async (name, body, send) => {
        if (name === 'offline-checkout' && body.action !== 'sync') return send();
        const start = performance.now();
        const response = await send();
        chunks.push({
          ms: round(performance.now() - start),
          status: response.status,
          size: body.item_barcodes?.length ?? body.operations.flatMap((op) => op.items).length,
        });
        return response;
      };
      let ms;
      try {
        if (offline) {
          const outcome = await sync(page);
          ms = outcome.ms;
          assert.equal(outcome.processed, conflict ? 0 : key === 'offline50x2' ? 50 : 1);
          assert.equal(outcome.review, Number(conflict));
          assert.equal(outcome.remaining, 0);
        } else if (paired) {
          const responses = await Promise.all([
            online(page, request),
            online(admin, payload(codes(10, key === 'disjoint' ? 11 : 1), 'checkout')),
          ]);
          ms = Math.max(...responses.map((r) => r.ms));
          assert.equal(
            responses.reduce((sum, r) => sum + (r.processedItemCount ?? r.data?.processed), 0),
            expected,
          );
        } else {
          const result = await online(page, request);
          ms = result.ms;
          assert.equal(result.processedItemCount, n, key + ' HTTP ' + result.status);
        }
      } finally {
        delete trace.rest;
        delete trace.chunk;
      }
      const [after, total, endDeadlocks] = counters();
      assert.equal(total - logs, expected, key + ' committed transitions');
      assert.equal(endDeadlocks, deadlocks);
      assert.ok(after > before, 'Missing SQL execution counters');
      if (conflict) {
        sql(`update public.items set barcode='RUN-1' where workspace_id='${ws}' and barcode='REPLACED';`);
      }
      const retries = chunks.length - (paired ? 2 : Math.ceil(n / 100));
      assert.ok(retries >= 0 && chunks.every((chunk) => chunk.status === 200));
      if (!offline) {
        const batch = report.engines.online === 'batch';
        assert.equal(stages['rpc/apply_checkout_return_batch_v1'] ?? 0, batch ? chunks.length : 0);
        assert.equal(stages['rpc/apply_checkout_return_item'] ?? 0, batch ? 0 : paired ? 20 : n);
        assert.equal(barcodeReads, batch ? 0 : paired ? 20 : n, 'Unexpected per-barcode reads');
      } else {
        assert.equal(stages['rpc/apply_checkout_return_batch_v1'] ?? 0, 0);
        const batch = report.engines.offline === 'batch';
        const operations = key === 'offline50x2' ? 50 : 1;
        assert.equal(stages['rpc/apply_offline_checkout_batch_v1'] ?? 0, batch ? operations + Number(conflict) : 0);
        assert.equal(stages['rpc/apply_offline_checkout_item'] ?? 0, batch ? 0 : expected);
        assert.equal(stages.offline_checkout_pack_items ?? 0, batch ? 0 : n);
        // Keep background inventory refreshes in total calls, but count
        // per-ID reads separately from list requests.
        if (!conflict) assert.equal(replayReads, batch ? 0 : 2 * n, 'Unexpected clean replay lookups');
      }
      if (!run) continue;
      const values = samples[key];
      values.push({
        ms: round(ms),
        functionMs: round(chunks.reduce((s, c) => s + c.ms, 0)),
        sqlMs: round(after - before),
        calls: Object.values(stages).reduce((a, b) => a + b, 0),
        stages,
        barcodeReads,
        replayReads,
        retries,
        chunks,
        committed: total - logs,
      });
      summary[key] = Object.fromEntries(
        ['ms', 'functionMs', 'sqlMs', 'calls', 'retries'].map((metric) => [
          metric,
          stats(values.map((v) => v[metric])),
        ]),
      );
      summary[key].chunkMs = chunks.map((_, i) =>
        stats(values.map((v) => v.chunks[i]?.ms).filter(Number.isFinite))
      );
    }
    if (!run) report.warmupMs = round(performance.now() - roundStart);
    save();
    console.log('Baseline', report.engines.online, report.engines.offline, run || 'warmup', 'complete');
    if (process.send) process.send({ complete: run });
  }
}
