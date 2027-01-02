import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openSignatory, unwrapWorkspaceKeys } from '../../cloudflare/sgw/crypto.mjs';

export async function signIn(browser, stack, user, route, report) {
  const context = await browser.newContext({ baseURL: stack.app, serviceWorkers: 'block' });
  context.setDefaultTimeout(12_000);
  await context.route('**/*', request => {
    const url = new URL(request.request().url());
    if ([stack.app, stack.edge].includes(url.origin)) return request.continue();
    report.blockedHosts ??= [];
    if (!report.blockedHosts.includes(url.hostname)) report.blockedHosts.push(url.hostname);
    return request.abort('blockedbyclient');
  });
  await context.addCookies([{
    url: stack.app, name: 'itemtraxx-cookie-consent',
    value: encodeURIComponent(JSON.stringify({ version: 2, updatedAt: new Date().toISOString(),
      preferences: { analytics: false, diagnostics: false } })),
  }]);
  await context.addInitScript(({ role, app }) => {
    if (window.top !== window || location.origin !== app) return;
    localStorage.setItem('itemtraxx:onboarding:v1:' + role, new Date().toISOString());
  }, { role: user.role, app: stack.app });
  const page = await context.newPage();
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.origin !== stack.edge || response.status() < 400) return;
    const key = response.status() + ' ' + url.pathname;
    report.httpErrors[key] = (report.httpErrors[key] ?? 0) + 1;
  });
  context.on('weberror', event => {
    const error = event.error();
    console.error('Browser error:', error.name);
    report.browserErrors.push(error.name);
  });
  const email = page.getByLabel('Email', { exact: true });
  if (!report.loginPageMs) {
    // Same unauthenticated route, first Vite transform vs warm dev server.
    // Context routing disables the browser HTTP cache for both navigations.
    report.loginPageMs = {};
    for (const visit of ['cold', 'warm']) {
      const started = performance.now();
      if (visit === 'cold') await page.goto(route);
      else await page.reload();
      await email.waitFor();
      report.loginPageMs[visit] = Math.round(performance.now() - started);
    }
  } else await page.goto(route);
  assert.equal(await page.evaluate(() => '__itemtraxxTest' in window), false);
  await email.fill(user.email);
  await page.getByRole('textbox', { name: /Password/ }).fill(user.password);
  const status = user.role === 'tenant_account' ? null : page.waitForResponse(response =>
    new URL(response.url()).pathname === '/functions/legal-acceptance' &&
    response.request().postDataJSON()?.action === 'status');
  const [response] = await Promise.all([
    status,
    page.getByRole('button', { name: 'Sign in', exact: true }).click(),
    page.waitForURL(stack.app + route),
  ]);
  if (response) {
    assert.equal(response.status(), 200);
    const { data: { pending } } = await response.json();
    const organization = user.role === 'workspace_admin';
    if (pending.length) {
      const dialog = page.getByRole('dialog', { name: organization ? 'Organization agreement' : 'Individual terms' });
      if (organization) {
        await dialog.getByLabel('Full name').fill('Local Signer');
        await dialog.getByLabel('Work email').fill('signer@example.test');
      } else {
        await expect(dialog.getByRole('textbox')).toHaveCount(0);
      }
      await dialog.getByRole('checkbox').check();
      await dialog.getByRole('button', { name: 'Agree and continue' }).click();
      await expect(dialog).toBeHidden();
    }
  }
  console.log('Signed in:', user.role);
  return page;
}

async function scan(page) {
  await page.getByRole('textbox', { name: 'Borrower ID' }).fill('STU-100');
  await page.getByRole('button', { name: 'Load borrower' }).click();
  await page.getByRole('textbox', { name: 'Item barcode' }).fill('ITEM-1');
  await page.getByRole('button', { name: 'Add barcode' }).click();
  await page.getByRole('button', { name: 'Complete transaction' }).click();
}

// The Worker returns the read before its signed audit finishes. Check the
// persisted evidence for that request, not just the browser's 200 response.
async function checkArchivedActivity(sql, admin, stack, users) {
  const { ws, id } = users.workspace_admin;
  const archived = workspace => sql(`select id from public.items
    where workspace_id='${workspace}' and barcode='ITEM-3' and deleted_at is not null;`);
  const own = archived(ws);
  const foreign = archived(users.individual_account.ws);
  assert.ok(own && foreign && own !== foreign);
  const localLog = randomUUID();
  const foreignLog = randomUUID();
  // Simulate a bad reference in a log that is itself visible to this admin.
  // Its item must still be classified as a confirmed foreign target.
  sql(`insert into public.item_logs(id, workspace_id, item_id, action_type) values
    ('${localLog}', '${ws}', '${own}', 'return'),
    ('${foreignLog}', '${ws}', '${foreign}', 'return');`);
  try {
    const read = async (path, expectedRows, expectedActions) => {
      const response = await admin.request.get(stack.edge + '/rest/v1/' + path, {
        headers: { origin: stack.app }, maxRedirects: 0,
      });
      assert.equal(response.status(), 200);
      assert.equal((await response.json()).length, expectedRows);
      const requestId = response.headers()['x-request-id'];
      assert.match(requestId, /^[a-zA-Z0-9_-]+$/);
      await expect.poll(() => sql(`select string_agg(action || ':' || target_resource_id, ',' order by action)
        from public.security_audit_logs where request_id='${requestId}'
        and workspace_id='${ws}' and actor_id='${id}';`)).toBe(expectedActions);
    };
    const history = 'item_logs?select=id,workspace_id,item_id';
    await read(`${history}&id=eq.${localLog}`, 1, 'read_activity:' + own);
    const mixed = `${history}&id=in.(${localLog},${foreignLog})`;
    await read(mixed, 2, 'confirmed_unauthorized_read:' + foreign + ',read_activity:' + own);
    // An incomplete projection is insufficient even when a readable sibling exists.
    await read(`item_logs?select=item_id&id=eq.${localLog}`, 1, 'denied_read_target:' + own);
    await read(`items?select=id&id=eq.${own}`, 0, 'denied_read_target:' + own);

    // Simulate one unexpected log alongside the real row for the SAME item.
    // The caller's actual RLS recheck must verify both log IDs.
    let inject = true;
    stack.trace.rest = async (path, send) => {
      if (path !== 'item_logs' || !inject) return send();
      inject = false;
      const logs = await (await send()).json();
      return Response.json([...logs, { id: randomUUID(), workspace_id: ws, item_id: own }]);
    };
    await read(`${history}&id=eq.${localLog}`, 2, 'denied_read_target:' + own);

    // Let the original read succeed, then fail only the audit's RLS recheck.
    // A verification outage must not drop the confirmed foreign read.
    let logReads = 0;
    stack.trace.rest = (path, send) => {
      if (path === 'item_logs' && ++logReads === 2) return new Response(null, { status: 403 });
      return send();
    };
    await read(mixed, 2, 'confirmed_unauthorized_read:' + foreign + ',denied_read_target:' + own);
    assert.equal(logReads, 2);
    console.log('Archived activity and cross-workspace audit confirmed');
  } finally {
    delete stack.trace.rest;
    sql(`delete from public.item_logs where id in ('${localLog}', '${foreignLog}');`);
  }
}

export async function journeys({ sql }, stack, users, report, signal) {
  report.httpErrors = {};
  report.browserErrors = [];
  const browser = await chromium.launch({ args: [
    '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] });
  const abort = () => void browser.close();
  signal.addEventListener('abort', abort, { once: true });
  const user = users.tenant_account;
  const state = barcode => sql(`select status || ':' || coalesce(checked_out_by::text,'')
    from public.items where workspace_id='${user.ws}' and barcode='${barcode}';`);
  try {
    signal.throwIfAborted();
    const page = await signIn(browser, stack, user, '/checkout', report);
    const offer = page.getByRole('alertdialog', { name: 'Download offline pack?' });
    await offer.getByRole('button', { name: 'Download', exact: true }).click();
    await expect(page.getByText('Offline pack ready', { exact: true })).toBeVisible({ timeout: 15_000 });
    await scan(page);
    await expect(page.getByRole('button', { name: 'Download transaction receipt' })).toBeVisible();
    assert.equal(state('ITEM-1'), 'checked_out:' + user.borrower);
    console.log('Online checkout confirmed');
    const context = page.context();
    await context.setOffline(true);
    const notice = page.getByRole('region', { name: 'Checkout and offline status' });
    await expect(notice).toContainText('Offline checkout active');
    await scan(page);
    await expect(notice).toContainText('1 pending');
    const persisted = await page.evaluate(() => new Promise((resolve, reject) => {
      const request = indexedDB.open('itemtraxx-offline-workflow');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const read = db.transaction('records').objectStore('records').get('ledger');
        read.onsuccess = () => resolve(read.result?.version === 1 && !!read.result.cipher && !!read.result.iv);
        read.onerror = () => reject(read.error);
        db.close();
      };
    }));
    assert.ok(persisted, 'No encrypted ledger was stored');
    const offlineRpc = report.engines.offline === 'batch'
      ? 'rest rpc/apply_offline_checkout_batch_v1' : 'rest rpc/apply_offline_checkout_item';
    assert.equal(report.calls[offlineRpc] ?? 0, 0);
    assert.equal(state('ITEM-1'), 'checked_out:' + user.borrower);
    // Close while offline. Only a fresh page can replay the persisted transaction.
    await page.close();
    await context.setOffline(false);
    const restored = await context.newPage();
    await restored.goto('/checkout');
    await expect.poll(() => state('ITEM-1'), { timeout: 20_000 }).toBe('available:');
    await expect(restored.getByRole('textbox', { name: 'Borrower ID' })).toBeVisible();
    await expect.poll(() => restored.evaluate(async () => {
      const { getOfflineWorkflowSummary } = await import('/src/services/offlineCheckoutWorkflow.ts');
      const summary = await getOfflineWorkflowSummary();
      return [!!summary.pack, summary.pendingCount, summary.syncingCount, summary.reviewCount];
    }), { timeout: 10_000 }).toEqual([true, 0, 0, 0]);
    assert.equal(sql(`select string_agg(l.action_type, ',' order by l.action_time)
      from public.item_logs l join public.items i on i.id=l.item_id
      where i.workspace_id='${user.ws}' and i.barcode='ITEM-1';`), 'checkout,return');
    console.log('Offline return and replay confirmed');
    await context.close();
    const individual = users.individual_account;
    const personal = await signIn(browser, stack, individual, '/checkout', report);
    await personal.getByRole('textbox', { name: 'Borrower ID' }).waitFor();
    assert.equal(sql(`select document_type from public.legal_acceptances
      where profile_id='${individual.id}' and workspace_id='${individual.ws}'
      and signatory_ciphertext is null;`), 'terms_of_service');
    await personal.context().close();
    console.log('Individual terms confirmed');
    const admin = await signIn(browser, stack, users.workspace_admin, '/admin/return', report);
    const signer = users.workspace_admin;
    const evidence = JSON.parse(sql(`select json_agg(a) from public.legal_acceptances a
      where profile_id='${signer.id}' and workspace_id='${signer.ws}';`));
    assert.deepEqual(evidence.map(row => row.document_type).sort(), ['dpa', 'terms_of_service']);
    const { dek } = await unwrapWorkspaceKeys(stack.kek, signer.ws, JSON.parse(await stack.keys.get(signer.ws)));
    for (const row of evidence) {
      assert(!JSON.stringify(row).includes('Local Signer') && !JSON.stringify(row).includes('signer@example.test'));
      assert.deepEqual(await openSignatory(dek, signer.ws, row.id, {
        ciphertext: row.signatory_ciphertext, nonce: row.signatory_nonce, auth_tag: row.signatory_auth_tag,
      }), { full_name: 'Local Signer', work_email: 'signer@example.test' });
    }
    console.log('Primary admin legal acceptance and encrypted evidence confirmed');
    await admin.getByRole('button', { name: 'Not now', exact: true }).click();
    await admin.getByPlaceholder('Scan or enter barcode').fill('ITEM-2');
    await admin.getByRole('button', { name: 'Add barcode' }).click();
    await admin.getByRole('button', { name: 'Complete quick return' }).click();
    await expect(admin.getByRole('status').getByText('Quick return completed.', { exact: true })).toBeVisible();
    assert.equal(state('ITEM-2'), 'available:');
    assert.equal(sql(`select count(*) from public.admin_audit_logs where workspace_id='${user.ws}'
      and actor_id='${users.workspace_admin.id}' and action_type='quick_return'
      and metadata->>'source'='server_checkout';`), '1');
    assert.equal(sql(`select count(distinct device_id) from public.account_sessions where workspace_id='${user.ws}';`), '2');
    await checkArchivedActivity(sql, admin, stack, users);
    const onlineRpc = report.engines.online === 'batch'
      ? 'rest rpc/apply_checkout_return_batch_v1' : 'rest rpc/apply_checkout_return_item';
    for (const name of ['worker /api/auth/sign-in/email', 'function admin-ops', 'function checkoutReturn',
      'function checkout-borrower-lookup', 'function offline-checkout', 'gateway /v1/crypto/decrypt',
      onlineRpc, offlineRpc]) {
      assert.ok(report.calls[name], 'Missing hop ' + name);
    }
    assert.equal(report.calls[onlineRpc], 2);
    assert.equal(report.calls[offlineRpc], 1);
    assert.deepEqual(report.browserErrors, []);
    assert.deepEqual(report.blockedHosts ?? [], []);
    // The public workspace slug lookup is not permitted by the edge RPC
    // allowlist. Its existing fallback keeps this test on the local origin.
    for (const key of Object.keys(report.httpErrors))
      assert.equal(key, '403 /rest/v1/rpc/resolve_public_workspace_by_id');
    report.journeys = ['online checkout', 'offline return after reopening', 'admin Quick Return'];
    console.log('Quick Return and audit confirmed');
  } finally {
    signal.removeEventListener('abort', abort);
    await browser.close();
  }
}
