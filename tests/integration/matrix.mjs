import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import {
  clear,
  codes,
  contextFor,
  invoke,
  ledger,
  online,
  packFor,
  payload,
  sync,
  unavailable,
} from './compare.mjs';
import { offlineEngineCases } from './offline-engine.mjs';
import { offlineCases } from './offline.mjs';
import { engineCases } from './engine.mjs';
import { races } from './races.mjs';
import { assertionDiff } from '../../scripts/integration/report.mjs';

const smokeCases = [
  'O2 oversized, all skipped and mixed',
  'P5/R3 mixed conflict, lost response, keep_server',
  'R2 checkout after newer write',
];

export async function matrix(args) {
  const { report, signal, save, page, admin, users, tenant, pages, sql, trace, reset } = args;
  const { ws, borrower } = tenant;
  const tests = report.checks = [];
  const run = async (name, test, user = tenant) => {
    if (report.suite === 'smoke' && !smokeCases.includes(name)) return;
    signal.throwIfAborted();
    const started = performance.now();
    const record = { name, passed: false };
    tests.push(record);
    try {
      reset(user);
      await test(record);
      record.passed = true;
      console.log('PASS', name);
    } catch (error) {
      record.failure = error.name;
      if (error.code === 'ERR_ASSERTION') record.diff = assertionDiff(error);
      console.error('FAIL', name, record.failure, record.diff ?? '');
    } finally {
      record.ms = Math.round(performance.now() - started);
      delete trace.chunk;
      delete trace.rest;
      save();
    }
  };
  const loan = (barcodes) =>
    sql(`update public.items set status='checked_out',checked_out_at=now(),
    checked_out_by='${borrower}' where workspace_id='${ws}' and barcode in ('${barcodes.join("','")}');`);
  const count = (id) => Number(sql(`select count(*) from public.item_logs where operation_id like '${id}:%';`));
  const state = (barcode) =>
    sql(`select status||':'||coalesce(checked_out_by::text,'') from public.items
    where workspace_id='${ws}' and barcode='${barcode}';`);
  const success = (response, processed, skipped_barcodes = []) =>
    assert.deepEqual(response, { status: 200, data: { success: true, processed, skipped_barcodes } });
  const common = { ...args, run, loan, count, state, success };

  for (const user of Object.values(users)) {
    const client = pages[user.role];
    await run('O1 actions and duplicates ' + user.role, async () => {
      success(await invoke(client, payload(codes(1), 'checkout')), 1);
      success(await invoke(client, payload(codes(1), 'return')), 1);
      success(await invoke(client, payload(codes(1), 'checkout')), 1);
      const request = payload(['RUN-1', 'MISSING', 'RUN-2', 'RUN-2', 'ITEM-3']);
      for (let i = 0; i < 2; i++) success(await invoke(client, request), 3, ['MISSING', 'ITEM-3']);
      assert.equal(count(request.operation_id), 2);
      assert.equal(
        sql(
          `select string_agg(barcode||':'||status||':'||coalesce(checked_out_by::text,''),',' order by barcode)
        from public.items where workspace_id='${user.ws}' and barcode in ('RUN-1','RUN-2');`,
        ),
        'RUN-1:available:,RUN-2:checked_out:' + user.borrower,
      );
      const restricted = await invoke(client, payload(['LOCKED-1', 'LOCKED-2']));
      if (user === tenant) {
        success(restricted, 1, ['LOCKED-2']);
        success(await invoke(client, payload(['RUN-2'], 'auto', 'STU-101')), 0, ['RUN-2']);
        assert.equal((await invoke(client, payload(codes(1), 'checkout', 'STU-102'))).status, 404);
        assert.equal((await invoke(client, payload(codes(1), 'admin_return'))).status, 403);
      } else success(restricted, 2);
    }, user);
  }
  for (const n of [1, 10, 99, 100, 101, 200, 500]) {
    await run('O2 chunks ' + n, async (record) => {
      const request = payload(codes(n));
      const sent = [];
      const batch = report.engines.online === 'batch';
      const calls = {};
      record.barcodeReads = 0;
      trace.rest = (path, send, barcodeLookup) => {
        if (barcodeLookup) record.barcodeReads++;
        calls[path] = (calls[path] ?? 0) + 1;
        return send();
      };
      trace.chunk = (name, body, send) => {
        if (name === 'checkoutReturn') sent.push(body);
        return send();
      };
      const result = await online(page, request);
      assert.equal(result.processedItemCount, n);
      assert.equal(result.queuedItemCount, 0);
      assert.equal(count(request.operation_id), n);
      assert.deepEqual(sent.flatMap((b) => b.item_barcodes), request.item_barcodes);
      assert.ok(sent.every((b) => b.operation_id === request.operation_id));
      record.chunks = sent.map((b) => b.item_barcodes.length);
      record.itemRpcs = calls['rpc/apply_checkout_return_item'] ?? 0;
      record.batchRpcs = calls['rpc/apply_checkout_return_batch_v1'] ?? 0;
      assert.equal(record.itemRpcs, batch ? 0 : n);
      assert.equal(record.batchRpcs, batch ? sent.length : 0);
      assert.equal(record.barcodeReads, batch ? 0 : n);
      assert.deepEqual(
        record.chunks,
        Array.from({ length: Math.ceil(n / 100) }, (_, i) => Math.min(100, n - i * 100)),
      );
    });
  }
  await run('O2 oversized, all skipped and mixed', async () => {
    assert.equal((await invoke(page, payload(codes(101)))).status, 400);
    success(await invoke(page, payload(['BAD', 'ITEM-3'])), 0, ['BAD', 'ITEM-3']);
    const mixed = await online(page, payload(['BAD', ...codes(99), 'ITEM-3']));
    assert.equal(mixed.status, 409);
    if (report.negativeControl) assert.equal(mixed.data.processed, 100);
    assert.deepEqual(mixed.data, { success: true, processed: 99, skipped_barcodes: ['BAD', 'ITEM-3'] });
  });

  for (const quick of [false, true]) {
    const client = quick ? admin : page;
    await run('O3 partial outage ' + (quick ? 'Quick Return' : 'checkout'), async (record) => {
      if (quick) loan(codes(101));
      const pack = await packFor(client);
      if (quick) {
        sql(`update public.items set status='available',checked_out_by=null,checked_out_at=null
        where workspace_id='${ws}' and barcode='RUN-100';`);
      } else loan(['RUN-100']);
      const request = payload(codes(101), quick ? 'admin_return' : 'checkout');
      record.chunks = [];
      trace.chunk = (name, body, send) => {
        if (name !== 'checkoutReturn') return send();
        record.chunks.push(body.item_barcodes.length);
        return body.item_barcodes.length === 1 ? unavailable() : send();
      };
      const result = await online(client, request, contextFor(pack, codes(101), quick));
      assert.equal(result.processedItemCount, 99);
      assert.deepEqual(result.skippedBarcodes, ['RUN-100']);
      assert.equal(result.queuedItemCount, 1);
      assert.deepEqual(record.chunks, [100, 1, 1, 1]);
      const entries = await ledger(client);
      assert.equal(entries.length, 1);
      assert.equal(entries[0].operation_id, request.operation_id);
      assert.deepEqual(entries[0].items.map((i) => i.barcode), ['RUN-101']);
      assert.equal(count(request.operation_id), 99);
      await client.reload();
      await client.getByRole('textbox', { name: quick ? /barcode/i : 'Borrower ID' }).first().waitFor();
      await sync(client);
      assert.equal(count(request.operation_id), 100);
      assert.deepEqual(record.chunks, [100, 1, 1, 1]);
    });
    await clear(client);
  }
  for (const user of [users.workspace_admin, users.individual_account]) {
    for (const action of ['quick_return', 'admin_return']) {
      await run('O4 audit retry ' + user.role + ' ' + action, async () => {
        const client = pages[user.role];
        const empty = payload(codes(1), action);
        success(await invoke(client, empty), 0, codes(1));
        success(await invoke(client, payload(codes(2), 'checkout')), 2);
        const req = payload(codes(2).reverse(), action);
        trace.rest = (path, send) => path === 'admin_audit_logs' ? unavailable() : send();
        assert.equal((await invoke(client, req)).status, 500);
        delete trace.rest;
        assert.equal(count(req.operation_id), 2);
        success(await invoke(client, req), 2);
        req.item_barcodes.reverse();
        success(await invoke(client, req), 2);
        assert.equal(count(req.operation_id), 2);
        const fingerprint = createHash('sha256').update(JSON.stringify({
          operationId: req.operation_id,
          actionType: action,
          itemBarcodes: codes(2),
        })).digest('hex');
        assert.equal(
          sql(`select metadata->>'operation_fingerprint' from public.admin_audit_logs
          where workspace_id='${user.ws}' and actor_id='${user.id}' and action_type='quick_return'
          and metadata->>'checkout_action'='${action}' and metadata->>'count'='2'
          and metadata->>'operation_id'='${req.operation_id}';`),
          fingerprint,
        );
        assert.equal(
          sql(
            `select count(*) from public.admin_audit_logs where metadata->>'operation_id'='${empty.operation_id}';`,
          ),
          '0',
        );
      }, user);
    }
  }

  await run('O5 throttle and retry limits', async (record) => {
    for (let i = 0; i < 10; i++) success(await invoke(page, payload(['NOT-FOUND'])), 0, ['NOT-FOUND']);
    const result = await invoke(page, payload(codes(1)));
    assert.equal(result.status, 429);
    assert.ok(result.data.retry_after_seconds > 0);
    reset();
    record.attempts = [];
    for (const status of [429, 503]) {
      let attempts = 0;
      trace.chunk = () => {
        attempts++;
        return unavailable(status);
      };
      const outcome = await online(page, payload(codes(1)));
      assert.equal(outcome.status, status);
      record.attempts.push(attempts);
    }
    assert.deepEqual(record.attempts, [2, 3]);
    assert.equal(state('RUN-1'), 'available:');
    assert.equal((await ledger(page)).length, 0);
  });
  await run('O5 transport interruption with reachable status probe', async (record) => {
    const pack = await packFor(page);
    const pattern = /\/functions(?:\/v1)?\/checkoutReturn(?:\?|$)/;
    record.attempts = 0;
    const stop = (route) => {
      record.attempts++;
      return route.abort('failed');
    };
    await page.route(pattern, stop);
    try {
      const result = await online(page, payload(codes(1)), contextFor(pack, codes(1)));
      assert.equal(result.status, 0);
      assert.equal(record.attempts, 3);
      assert.equal((await ledger(page)).length, 0);
      assert.equal(state('RUN-1'), 'available:');
    } finally {
      await page.unroute(pattern, stop);
    }
  });
  await run('O6 camera, double submit and receipt retry', async (record) => {
    await page.setViewportSize({ width: 390, height: 844 });
    try {
      await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 240;
        canvas.height = 180;
        const ctx = canvas.getContext('2d');
        navigator.mediaDevices.getUserMedia = () => {
          const stream = canvas.captureStream(10);
          const timer = setInterval(() => {
            for (let x = 0; x < 240; x += 4) {
              ctx.fillStyle = x % 8 ? '#222' : '#ccc';
              ctx.fillRect(x, 0, 4, 180);
            }
            if (!stream.active) clearInterval(timer);
          }, 80);
          return Promise.resolve(stream);
        };
        globalThis.BarcodeDetector = class {
          detect() {
            return Promise.resolve([{ rawValue: 'RUN-1' }]);
          }
        };
      });
      const input = page.getByRole('textbox', { name: 'Borrower ID' });
      await input.fill('STU-100');
      await input.press('Enter');
      await expect(page.getByRole('textbox', { name: 'Item barcode' })).toBeFocused();
      await page.getByRole('button', { name: 'Use device camera' }).click();
      const camera = page.getByRole('dialog', { name: 'Scan item barcode' });
      await expect(camera).toContainText('RUN-1');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('list', { name: 'Scanned items' }).getByRole('listitem')).toHaveCount(1);
      record.submits = 0;
      trace.chunk = (name, _body, send) => {
        if (name === 'checkoutReturn') record.submits++;
        return send();
      };
      await page.getByRole('button', { name: 'Complete transaction' }).evaluate((button) => {
        button.click();
        button.click();
      });
      const receipt = page.getByRole('button', { name: 'Download transaction receipt' });
      await expect(receipt).toBeVisible();
      await page.evaluate(() => {
        const original = URL.createObjectURL;
        URL.createObjectURL = function (blob) {
          if (blob.type === 'application/pdf') {
            URL.createObjectURL = original;
            throw new Error('Local receipt save failure');
          }
          return original(blob);
        };
      });
      await receipt.click();
      await expect(page.getByText('Receipt download failed.')).toBeVisible();
      const download = page.waitForEvent('download');
      await receipt.click();
      assert.match((await download).suggestedFilename(), /^transaction-receipt-.*pdf$/);
      assert.equal(record.submits, 1);
      assert.equal(state('RUN-1'), 'checked_out:' + borrower);
    } finally {
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.reload();
      await page.getByRole('textbox', { name: 'Borrower ID' }).waitFor();
    }
  });
  await offlineEngineCases(common);
  await offlineCases(common);
  await races(common);
  await engineCases(common);
  await run('P6 sign-out cleanup and sign-in on the same device', async () => {
    const client = pages.individual_account;
    const user = users.individual_account;
    const pack = await packFor(client);
    const outcome = await client.evaluate(async (context) => {
      const w = await import('/src/services/offlineCheckoutWorkflow.ts');
      const auth = await import('/src/services/authService.ts');
      await w.queueOfflineOperation({ ...context, operationId: crypto.randomUUID() });
      const result = await auth.signOut();
      return [result.ok, (await w.readOfflineLedger()).length];
    }, contextFor(pack, codes(1)));
    assert.deepEqual(outcome, [true, 0]);
    await client.goto('/checkout');
    await client.getByLabel('Email', { exact: true }).fill(user.email);
    await client.getByRole('textbox', { name: /Password/ }).fill(user.password);
    await client.getByRole('button', { name: 'Sign in', exact: true }).click();
    await client.getByRole('textbox', { name: 'Borrower ID' }).waitFor();
    assert.equal((await ledger(client)).length, 0);
  }, users.individual_account);
  await run('O5 disabled workspace', async () => {
    sql(`update public.workspaces set status='suspended' where id='${users.individual_account.ws}';`);
    try {
      assert.equal((await invoke(pages.individual_account, payload(codes(1)))).status, 403);
    } finally {
      sql(`update public.workspaces set status='active' where id='${users.individual_account.ws}';`);
    }
  }, users.individual_account);
  await run('O5 revoked device session', async () => {
    sql(
      `update public.account_sessions set revoked_at=now() where profile_id='${tenant.id}' and revoked_at is null;`,
    );
    const result = await invoke(page, payload(codes(1)));
    assert.equal(result.status, 401);
    assert.equal(state('RUN-1'), 'available:');
  });
  if (report.suite === 'smoke') {
    assert.deepEqual(tests.map(t => t.name), smokeCases, 'Smoke selection changed');
  } else {
    const expected = 76 + (report.engines.online === 'batch' ? 2 : 0) + Number(report.engines.offline === 'batch');
    assert.equal(tests.length, expected, 'Review matrix coverage before changing the case count');
  }
  const failures = tests.filter((t) => !t.passed);
  if (failures.length) throw new Error(failures.length + ' matrix checks failed out of ' + tests.length);
}
