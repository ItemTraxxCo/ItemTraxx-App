# Phase C.1 checkout regression results

27 December 2026 UTC · local working tree based on `2604ee516463`

**61 of 61 integration checks passed.** The final run includes all 59 checks from the [Phase C baseline](2026-12-27-checkout-baseline.md), including all eight earlier failures, plus two offline-first retries. The results cover all 17 scenario families. The application still commits each item separately.

| Behavior | Local result |
| --- | --- |
| Same operation retried online and offline | The [migration](../../../supabase/migrations/20261227020000_checkout_replay_guards.sql) checks existing log keys while holding the item lock. Checkout and Quick Return kept one item log each. Quick Return kept one audit. Replays preserved a newer return or checkout, including the browser overlay. The two new cases retry online after an offline commit. |
| Pack expires during a lock wait | The request waited behind a database lock for 2,262 ms with two seconds remaining on the pack. The post-lock wall-clock check sent the item to review. Inventory stayed unchanged. |
| Incomplete result | A simulated success with one of two items missing left both pending. Manual retry used the original ID and committed both items once. Mixed conflicts retained earlier successes across a failed resolution, a successful resolution and a repeated sync. |
| Missing key or unreadable record | Simulated key loss left the encrypted ledger byte-for-byte intact, blocked replacement, displayed recovery guidance and made no inventory write. Corrupt-record tests also verified retention. The app cannot decrypt records without their original key. Explicit sign-out still clears local data. |

The [offline workflow](../../../src/services/offlineCheckoutWorkflow.ts) checks each returned item against its submitted ID and barcode. A resolution may return only the conflicting subset. An incomplete reply keeps unconfirmed work pending and stops subsequent batches in that sync. The [offline handler](../../../supabase/functions/offline-checkout/index.ts) combines previously confirmed items with resolution results on replay. The [online handler](../../../supabase/functions/checkoutReturn/index.ts) counts an offline Quick Return as processed without adding a second audit. A retry of the original online action can still repair a failed summary insert.

## Verification

- Final matrix `itx-a12642b8ca683af7` and smoke `itx-f8162442a25359fa` used Chromium, both local Wrangler dry-run bundles, the Deno handlers, PostgREST and disposable Postgres. Their raw reports are under `artifacts/integration/<run-id>/report.json`. Both used the same baseline and 37 prior migration checksums as Phase C, plus the new migration. All four checkout SQL assertion suites passed.
- The first rerun exposed a race in the P2 test. The browser could automatically sync between the two simulated offline scans. The test now disconnects before queuing, checks that nothing was sent offline and requires one ordered checkout and return submission upon reconnect. Final inventory and both logs are asserted.
- 231 targeted Vitest tests, 35 mocked Chromium tests, 11 Deno contract tests and four migration and cleanup unit tests passed. The Vue typecheck, Deno checks for both handlers, in-memory Vite production build and whitespace checks passed.
- As in the baseline, background system-status polling encountered local rate limits. The matrix recorded 357 status-probe HTTP 429 responses. Fault tests also intentionally return errors. The smoke run passed its disconnected-function control and all test stacks were removed.
- This run covers correctness. The [baseline timings](2026-12-27-checkout-baseline.md) predate these fixes. No hosted systems, deployments or performance gates were involved. The migration prevents repeat writes where the existing operation history is available. It does not rewrite historical logs or repair previously overwritten inventory.

See [local test instructions](../../../tests/integration/README.md) for reproduction.
