import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

// Hold an actual database row until both handlers reach the transition RPC.
// The lock owner has no ability to access a database outside this test run.
export async function blocked({ report, tenant, sql }, record, launch, expected = 2, holdMs = 0, duringWait) {
  const child = spawn('docker', [
    'exec',
    '-i',
    report.id + '-db',
    'psql',
    '-XAtq',
    '-v',
    'ON_ERROR_STOP=1',
    '-U',
    'postgres',
  ], {
    env: { HOME: process.env.HOME, PATH: process.env.PATH },
  });
  const exit = once(child, 'exit');
  const ready = once(child.stdout, 'data', { signal: AbortSignal.timeout(5000) });
  child.stdin.write(`begin;
    set local idle_in_transaction_session_timeout='12s';
    select id from public.items where workspace_id='${tenant.ws}' and barcode='RUN-1' for update;
  `);
  let pending;
  try {
    await ready;
    const start = performance.now();
    // A cancellation may reject a request before we release the row.
    // Observe every promise immediately and surface errors after teardown.
    pending = Promise.allSettled(launch());
    const until = start + 5000;
    do {
      await delay(20);
      record.waiters = Number(sql(`select count(*) from pg_stat_activity where wait_event_type='Lock'
        and (query like '%apply%checkout%item%' or query like '%apply_checkout_return_batch_v1%'
          or query like '%apply_offline_checkout_batch_v1%');`));
      if (record.waiters >= expected) break;
    } while (performance.now() < until);
    assert.ok(record.waiters >= expected, 'Did not observe expected database waiters');
    if (duringWait) await duringWait(child.stdin);
    if (holdMs) await delay(holdMs);
    record.barrierMs = Math.round(performance.now() - start);
  } finally {
    child.stdin.end(duringWait ? 'commit;\n' : 'rollback;\n');
    await exit;
    await pending;
  }
  return (await pending).map(result => {
    if (result.status === 'rejected') throw result.reason;
    return result.value;
  });
}
