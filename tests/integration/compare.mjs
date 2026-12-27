import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { signIn } from './checkout.mjs';

export const codes = (count, start = 1) => Array.from({ length: count }, (_, i) => 'RUN-' + (start + i));
export const payload = (barcodes, action = 'auto', borrower = 'STU-100') => ({
  operation_id: randomUUID(),
  action_type: action,
  item_barcodes: barcodes,
  borrower_id: borrower,
});
export const online = (page, request, context) =>
  page.evaluate(async ({ request, context }) => {
    const { submitCheckoutReturn } = await import('/src/services/checkoutService.ts');
    const start = performance.now();
    try {
      const result = await submitCheckoutReturn(request, context);
      return { ms: performance.now() - start, ...result };
    } catch (error) {
      return { ms: performance.now() - start, status: error.status, data: error.data, message: error.message };
    }
  }, { request, context });

export const invoke = (page, body, name = 'checkoutReturn') =>
  page.evaluate(async ({ body, name }) => {
    const { invokeEdgeFunction } = await import('/src/services/edgeFunctionClient.ts');
    const { getOrCreateDeviceSession } = await import('/src/utils/deviceSession.ts');
    const { deviceId } = getOrCreateDeviceSession();
    const { status, data } = await invokeEdgeFunction(name, {
      method: 'POST',
      preserveErrorData: true,
      body: { device_id: deviceId, ...body },
    });
    return { status, data };
  }, { body, name });

export const replay = (page, pack, operations) =>
  invoke(page, {
    action: 'sync',
    pack_version: pack.pack_version,
    operations,
  }, 'offline-checkout');

export const operation = (pack, barcodes, intent = 'checkout', id = randomUUID()) => ({
  operation_id: id,
  created_at: new Date().toISOString(),
  items: barcodes.map((barcode) => {
    const item = pack.items.find((row) => row.barcode === barcode);
    assert.ok(item, 'Missing pack item ' + barcode);
    return {
      item_id: item.id,
      barcode,
      intent,
      expected_status: item.status,
      expected_checked_out_by: item.checked_out_by,
      borrower_id: intent === 'checkout'
        ? pack.borrowers.find((row) => row.borrower_id === 'STU-100').id
        : item.checked_out_by,
    };
  }),
});

export const packFor = (page) =>
  page.evaluate(async () => {
    const workflow = await import('/src/services/offlineCheckoutWorkflow.ts');
    await workflow.prepareOfflineCheckoutPack({ reportProgress: false });
    return (await workflow.getOfflineWorkflowSummary()).pack;
  });

export const loadLedger = (page, pack, operations) =>
  page.evaluate(async ({ pack, operations }) => {
    const workflow = await import('/src/services/offlineCheckoutWorkflow.ts');
    // Seed the encrypted records outside the measurement. Use the application
    // queue writer separately in the browser journeys and fault tests.
    await workflow.writeOfflineLedger(operations.map((op) => ({
      ...op,
      id: crypto.randomUUID(),
      schema_version: 1,
      workspace_id: pack.workspace_id,
      profile_id: pack.profile_id,
      device_id: pack.device_id,
      pack_version: pack.pack_version,
      attempts: 0,
      status: 'pending',
      last_error: null,
      items: op.items.map((item) => ({
        ...item,
        name: 'Fixture',
        status: 'pending',
        borrower_display_id: null,
        borrower_username: null,
      })),
    })));
  }, { pack, operations });

export const sync = (page, force = true) =>
  page.evaluate(async (force) => {
    const workflow = await import('/src/services/offlineCheckoutWorkflow.ts');
    const start = performance.now();
    const result = await workflow.syncOfflineCheckoutLedger({ force });
    return { ms: performance.now() - start, ...result };
  }, force);

export const unavailable = (status = 503) =>
  Response.json({
    error: 'Local interruption',
    retry_after_seconds: 1,
  }, { status });
export const ledger = (page) =>
  page.evaluate(async () => (await import('/src/services/offlineCheckoutWorkflow.ts')).readOfflineLedger());
export const clear = (page) =>
  page.evaluate(async () => (await import('/src/services/offlineCheckoutWorkflow.ts')).writeOfflineLedger([]));
export const contextFor = (pack, barcodes, quick = false) => ({
  borrower: quick ? null : pack.borrowers.find((b) => b.borrower_id === 'STU-100'),
  items: barcodes.map((barcode) => ({
    item: pack.items.find((item) => item.barcode === barcode),
    intent: quick ? 'quick_return' : 'checkout',
  })),
});

export async function compare(db, stack, users, report, signal, save) {
  const { sql } = db;
  report.browserErrors ??= [];
  report.httpErrors ??= {};
  const browser = await chromium.launch({
    args: [
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  });
  const abort = () => void browser.close();
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    report.fixture = 'checkout-v1';
    const tenant = users.tenant_account;
    const start = performance.now();
    const pages = {};
    for (const user of Object.values(users)) {
      if (user.role === 'individual_account' && ['baseline', 'smoke'].includes(report.suite)) continue;
      if (user.role !== 'workspace_admin') {
        sql(`update public.workspace_policies set max_items=1000 where workspace_id='${user.ws}';
          insert into public.items(workspace_id,name,barcode,status)
          select '${user.ws}', 'Fixture', 'RUN-'||n,'available' from generate_series(1,500) n;`);
      }
      const page = await signIn(
        browser,
        stack,
        user,
        user.role === 'workspace_admin' ? '/admin/return' : '/checkout',
        report,
      );
      await page.getByRole('button', { name: 'Not now', exact: true }).click();
      await page.evaluate(async () => {
        const { ensureAccountSessionReady } = await import('/src/services/accountSessionService.ts');
        await ensureAccountSessionReady();
      });
      pages[user.role] = page;
    }
    report.fixtureAndLoginMs = Math.round(performance.now() - start);
    // Restore synthetic inventory and the fixture actors' rate windows only
    // between cases. No changes to policies, counters or limits during requests.
    const reset = (user = tenant, setup = '') =>
      sql(`begin;
      delete from public.rate_limits where workspace_id='${user.ws}';
      update public.items set status='available',checked_out_by=null,checked_out_at=null,deleted_at=null
        where workspace_id='${user.ws}' and barcode like 'RUN-%' and
        (status <> 'available' or checked_out_by is not null or deleted_at is not null);
      ${setup}
      commit;`);
    const args = {
      db,
      sql,
      pages,
      users,
      tenant,
      page: pages.tenant_account,
      admin: pages.workspace_admin,
      report,
      reset,
      trace: stack.trace,
      signal,
      save,
      stack,
    };
    if (report.suite === 'baseline') await (await import('./baseline.mjs')).baseline(args);
    else await (await import('./matrix.mjs')).matrix(args);
    assert.deepEqual(report.browserErrors, []);
    assert.deepEqual(report.blockedHosts ?? [], []);
  } finally {
    signal.removeEventListener('abort', abort);
    await browser.close();
  }
}
