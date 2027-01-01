import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runtime } from './runtime.mjs';
import { fixtures } from '../../tests/integration/fixtures.mjs';

export async function runBrowserSuite(db, report, signal, save) {
  const scope = new AsyncDisposableStack();
  const cache = mkdtempSync(join(tmpdir(), report.id + '-'));
  report.runtimeCleaned = false;
  scope.defer(() => rmSync(cache, { recursive: true, force: true }));
  try {
    const start = performance.now();
    const workspaces = [randomUUID(), randomUUID()];
    const stack = await runtime(scope, db, report, cache, workspaces);
    report.runtimeMs = Math.round(performance.now() - start);
    const users = await fixtures(db, stack, workspaces);
    console.log('Encrypted fixtures ready');
    const includeUI = ['smoke', 'full'].includes(report.suite);
    if (includeUI) {
      const { journeys } = await import('../../tests/integration/checkout.mjs');
      await journeys(db, stack, users, report, signal);
      save();
    }
    const { compare } = await import('../../tests/integration/compare.mjs');
    await compare(db, stack, users, report, signal, save);
    if (!includeUI) return;
    // Exercise the actual bundled Worker, including its startup fetch policy.
    // A redirect must neither replay the signed request nor reach the browser.
    const probe = stack.trace.redirectProbe = { authenticated: false, forwarded: 0 };
    try {
      const result = await fetch(stack.edge + '/functions/checkout-borrower-lookup', {
        method: 'POST', body: '{}', headers: { Origin: stack.app },
        redirect: 'manual', signal: AbortSignal.timeout(5000),
      });
      if (!probe.authenticated || probe.forwarded || result.status !== 500 || result.headers.has('location'))
        throw new Error('Worker did not reject an authenticated upstream redirect');
      console.log('Worker redirect control passed');
    } finally {
      delete stack.trace.redirectProbe;
    }
    // A disconnected Deno runtime must not be masked by a mock or fallback.
    await stack.stopFunctions();
    // Status polling can exhaust the public GET bucket before teardown.
    // Require a real checkout lookup hop through the disconnected listener.
    const before = report.calls['function checkout-borrower-lookup'];
    const response = await fetch(stack.edge + '/functions/checkout-borrower-lookup', {
      method: 'POST', body: '{}',
      headers: { Origin: stack.app }, redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    if (response.status !== 502 || report.calls['function checkout-borrower-lookup'] !== before + 1)
      throw new Error('Disconnected function control did not return a gateway failure');
    report.disconnectedControl = response.status;
    console.log('Disconnected function control passed');
  } finally {
    await scope.disposeAsync();
    report.runtimeCleaned = true;
  }
}
