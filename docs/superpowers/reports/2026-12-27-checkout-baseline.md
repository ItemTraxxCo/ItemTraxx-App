# Phase C checkout baseline

27 December 2026 UTC · local only · base `2604ee516463db5b227434e1c0d034185680a43f`

**Hold batching.** The current engine can reverse a later transaction when a lost response causes the same operation to be replayed offline. The integrity checks stay red until the behavior is addressed. No checkout implementation, migration, feature flag or deployment changed during this measurement.

## Performance

The [benchmark](../../../tests/integration/baseline.mjs) ran one warm-up round followed by 30 measured rounds on the same local stack. Each row has 30 observations. Values in the timing columns are milliseconds, in **median / p95 / worst** order. The p95 is the 29th ordered sample. Calls are median Data API requests in the measurement window.

| Workload | Browser service | Function | PostgreSQL execution | Calls |
| --- | ---: | ---: | ---: | ---: |
| Online 1 | 49.20 / 63.60 / 128.50 | 28.60 / 44.80 / 75.87 | 1.60 / 3.31 / 3.91 | 16 |
| Online 10 | 76.50 / 119.90 / 152.70 | 58.77 / 100.95 / 130.22 | 4.15 / 7.05 / 10.74 | 35.5 |
| Online 50 | 207.05 / 330.40 / 354.50 | 186.58 / 312.34 / 333.02 | 14.26 / 25.46 / 30.97 | 115.5 |
| Online 100 | 430.10 / 876.60 / 896.70 | 411.59 / 850.82 / 871.02 | 25.65 / 59.60 / 68.12 | 217 |
| Online 500 | 2293.45 / 2933.20 / 2994.90 | 2165.83 / 2792.61 / 2847.71 | 119.75 / 182.90 / 188.52 | 1,085 |
| Online 50 checkouts and 50 returns | 432.45 / 574.50 / 591.70 | 408.08 / 553.33 / 572.25 | 23.34 / 36.10 / 47.52 | 215.5 |
| Online 100 repeated with same ID | 422.35 / 641.30 / 646.80 | 401.36 / 603.18 / 615.62 | 13.16 / 24.82 / 33.13 | 217 |
| Offline 1 × 100 | 877.50 / 1017.60 / 1034.60 | 837.73 / 972.97 / 996.09 | 32.99 / 44.06 / 51.48 | 417 |
| Offline 50 × 2 | 911.40 / 1117.90 / 1348.50 | 871.29 / 1037.81 / 1303.74 | 31.63 / 48.41 / 58.32 | 466 |
| Offline 99 valid and one renamed | 830.40 / 1005.90 / 1255.00 | 791.65 / 969.87 / 1214.32 | 31.72 / 45.30 / 48.52 | 422 |
| Two devices, 10 each, disjoint | 94.20 / 146.00 / 218.30 | 129.15 / 211.73 / 356.18 | 10.93 / 19.14 / 22.33 | 71 |
| Two devices, 10 each, same items | 78.25 / 111.70 / 150.70 | 119.00 / 165.54 / 219.84 | 9.93 / 14.66 / 16.11 | 69.5 |

The 500-item submission uses five sequential 100-item requests. Each row below measures a single function call.

| Chunk | Median ms | p95 ms | Worst ms |
| --- | ---: | ---: | ---: |
| 1 | 402.29 | 613.15 | 740.38 |
| 2 | 436.74 | 630.37 | 662.13 |
| 3 | 450.53 | 590.82 | 651.57 |
| 4 | 462.41 | 560.30 | 572.17 |
| 5 | 442.45 | 540.58 | 553.71 |

**Where the time goes.** A clean online 100 uses 100 item reads and 100 transition RPCs. Offline 1 × 100 adds 100 membership checks and 100 borrower reads. Splitting into 50 operations adds 49 conflict lookups. At the median, PostgreSQL execution accounts for about 26 ms of 430 ms online and 33 ms of 878 ms offline. The remaining time includes request handling, authorization, serialization, transport and browser work. These measurements support reducing round trips. They do not isolate the savings of a proposed RPC.

**Measurement boundaries**

- Browser timing runs from Chromium calling `submitCheckoutReturn` or `syncOfflineCheckoutLedger` until the service returns. This excludes scanning, rendering, fixture setup and pack download. Database startup took 3.524 s, fixture expansion and two sign-ins took 3.591 s, and the initial pack took 529 ms. Offline records were written via the encrypted ledger writer before timing.
- Function duration measures loopback dispatch to Deno response headers. For concurrent devices the browser column uses the slower client and function time sums both calls. The overlapped case commits 10 transitions versus 20 for disjoint items.
- SQL uses top-level execution-time deltas for Data API roles. API totals and SQL include background work in the same window. The benchmark saw 312 background `system-status` HTTP 429 responses and two expected workspace-slug 403s. None of the 540 measured checkout and sync calls returned an error. All 360 samples matched their log deltas, including zero new logs on the explicit online retry. No automatic retries, observed request timeouts or database deadlocks occurred in those samples.
- Each iteration restores the synthetic items and clears only the fixture workspace's rate counters before submitting. It leaves request validation and throttling in place. The matrix tests actual throttling separately. The contention tests below measure a controlled lock barrier. This benchmark does not attribute exact lock wait time to each SQL statement.
- These are loopback measurements on Apple Silicon. The online 100 tail is noisy. Repeat and interleave baseline and candidate measurements before drawing speedup conclusions. Based on the [plan](../plans/2026-12-26-checkout-batching-and-integration.md), provisional local p95 comparisons would be ≤438.3 ms for online 100, ≤712.3 ms for offline 1 × 100 and ≤113.6 ms for online 1. No performance gates are enabled.

## Integrity findings

The final [matrix](../../../tests/integration/matrix.mjs) ran **59 checks across all 17 scenario families**. 51 passed and 8 failed. The failures concern four behaviors.

| Failing checks | Observation | Impact |
| --- | --- | --- |
| R2 × 4, online commit followed by offline replay | The harness consumed the real HTTP 200 after verifying one committed item log, returned a synthetic 503 instead, then blocked the next two attempts. The client queued one item. A same-ID online retry still had one log. Offline replay produced two logs and Quick Return produced two audits. | Without a competing write, history overcounts. After a newer return the stale checkout changed available to checked out. After a newer checkout the stale Quick Return changed checked out to available. Both replays reported synced. |
| R2 × 1, offline-only repeat | Checkout via sync, an independent online return, then the same offline request again resulted in checked out with only one log for that offline operation. | A stale replay undid the return even though log deduplication succeeded. |
| P4 × 1, expiry while waiting | A real request began with an active pack and waited on a row lock. The barrier lasted 2,263 ms against a two-second remaining pack lifetime. The handler returned 200 and inventory changed after expiry. | Validation before the lock permits a late write. Recheck wall-clock validity after lock acquisition. |
| P3 × 1, incomplete item results | A synthetic success response omitted one of two item results. The client marked the entry synced and counted one processed operation. Its item states were synced and pending. | The current handler was not observed emitting this response. Reject an incomplete response before treating the operation as complete. |
| L1 × 1, missing encryption key | A test deleted only the workflow key from a disposable browser context. Reading the previously populated ledger returned zero entries and removed the encrypted record. | The data could no longer be decrypted. The app silently discarded the remaining record. Preserve unreadable records and expose a recovery warning. |

The [online SQL and offline transition](../../../supabase/migrations/20260919120000_individual_accounts.sql) use different operation keys. The offline transition can update inventory before the log insert encounters a duplicate. The [expiry wrapper](../../../supabase/migrations/20261003121000_authorize_offline_conflict_current_borrower.sql) compares against transaction time. The [browser workflow](../../../src/services/offlineCheckoutWorkflow.ts) contains the record read and result merge paths. These are observations of the existing code under local test conditions. The tests provide no estimate of occurrence in production.

### Decisions before optimization

1. **Replay identity.** Resolve cross-path and offline-only idempotency before batching. A repeated operation must preserve a later independent transaction and must not create duplicate history or audits. Check the current state and history independently.
2. **Transaction boundary.** Item 51 threw a database exception and the first 50 changes stayed committed. A competing return on item 1 survived retry of the entire request. Preserve this behavior with read batching and per-item writes unless the team explicitly accepts whole-chunk rollback for unexpected errors.
3. **Dependent operations.** The same-item offline checkout and return produced two ordered logs and ended available. Keep sequential operation semantics and conflict snapshots. Do not mark incomplete responses as successful.

## Coverage and evidence

| Scenario | Checks exercised |
| --- | --- |
| O1 | All three roles, explicit checkout and return, mixed auto, borrower ownership, ordinary and restricted access, repeated requests and duplicate barcodes. A repeated valid barcode counts as processed twice with one transition. |
| O2 | 1, 10, 99, 100, 101, 200 and 500, ordered chunk contents and shared ID, oversize rejection, all skipped, and the local 409 for mixed results. |
| O3 | Both checkout and Quick Return retained 99 processed, one skipped and one queued. Chunk sizes were 100, 1, 1, 1. Only the unfinished tail replayed after reload. |
| O4 | Both administrative actions for workspace admin and individual, zero work, failed audit after commit, retry, sorted fingerprint, actor and audit cardinality. |
| O5 | Real rate limit and hint, synthetic 429 and 503 retry ceilings, network abort with reachable status probe, browser offline, disabled workspace, revoked device, initializing session and mocked maintenance screens. |
| O6 | Keyboard and synthetic camera, mobile and desktop, focus, duplicate feedback, remove, undo, borrower-change confirmation, double submit, mixed retry and a failed PDF save followed by download with one inventory submission. |
| P1 | Real pack lifecycle, interruption, cancellation and failed activation. Warning at 2,001, record limit at 10,000, oversized chunk, simulated full 25 MiB byte counter and 24-hour lifetime. Preference and mid-download account changes also covered by existing tests. |
| P2 | Offline overlay, checkout followed by return, encrypted IndexedDB, recovery from syncing, Quick Return, pending-work refresh refusal and browser reopen. |
| P3 | 49/50/51 operations and 99/100/101 items, durable split before send, duplicate IDs, missing operations and incomplete item response. |
| P4 | Different account/device and workspace, incomplete, invalidated and expired packs, invalid timestamps, renamed/deleted/restricted items, masked state and lock wait. |
| P5 | One success plus one conflict, replay, server and offline resolutions, failed 409, second account, repeat resolution, restricted current borrower, sanitized snapshots and audit counts. |
| P6 | Retryable first batch, manual override, second tab takes over after commit and page close, reload, sign-out cleanup and sign-in. |
| P7 | Immediate offline return after confirmed online checkout, no pack, aborted ledger transaction versus aborted cache write after durable save. |
| L1 | Existing v1 encryption and plaintext migration, corruption warning, review of unbound and automatic transactions, mixed queue and ledger, missing workflow key. |
| R1 | Separate database connections observed two lock waiters for each same-item, reverse-order, same-ID and online/offline race. Controlled barriers lasted 109–166 ms. All four produced serialized outcomes. |
| R2 | Five failing replay checks detailed above. |
| R3 | Item 51 failure, dropped second response after 101 commits with requests of 100, 1 and 1, and lost conflict response after one pending row was saved. |

The [run instructions](../../../tests/integration/README.md) describe the fixtures and isolation. These scenarios combine real-stack checks with targeted mocks and fault injection. They do not cover every role-by-fault combination. No candidate engine, expanded schema, flag switch, cross-release upgrade or staging test was run. The browser's public slug lookup was denied locally as expected. The synthetic camera tests exercise scan handling without hardware or optical decoding.

### Local runs

- Performance run `itx-aae4a2159fcf9be7` completed in 293.4 s. The raw samples, per-stage counts and checksums are in `artifacts/integration/itx-aae4a2159fcf9be7/report.json`.
- Correctness run `itx-8baef042fb677931` intentionally returns nonzero while the failures remain. See `artifacts/integration/itx-8baef042fb677931/report.json`. Smoke run `itx-a095e9cbaa020a24` passed including the disconnected service control. Each boot ran four SQL assertion files against the schema baseline plus 37 migrations.
- 191 Vitest checks, 35 mocked Chromium tests, 10 Deno contracts and 4 migration selection and lifecycle unit checks passed. These counts overlap the scenario coverage above.
- Node 24.24.0 from the checkout pin, Deno 2.9.10, Playwright 1.66.0, Vite 8.4.4, Wrangler 4.174.0, Miniflare 5.20261210.0, Supabase Postgres 17.11.0.004 and PostgREST 13.0.7. Both Worker bundles came from isolated Wrangler dry runs. All owned Docker resources and temporary build directories were removed. Reports remain local under ignored artifacts.
