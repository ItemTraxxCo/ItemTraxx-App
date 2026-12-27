# Phase D online checkout batching

27 December 2026 UTC · local working tree based on `2604ee516463`

**Batching stays off by default.** The [checkout handler](../../../supabase/functions/checkoutReturn/index.ts) reads the server-only `ITX_CHECKOUT_BATCH_ENABLED` setting after authentication, authorization, device, rate-limit and borrower checks. Only the exact value `true` opts in. No browser setting, public request field or offline format changed. The [new migration](../../../supabase/migrations/20261227030000_checkout_return_batch_v1.sql) adds a service-role-only function. The prior RPC and indexes remain in place.

## Compatibility and rollout decision

- One call to `apply_checkout_return_batch_v1` resolves live workspace items for up to 100 submitted barcodes. It locks matches in item ID order, joins the locked barcodes back to their input positions and calls the original transition in scan order. Repeated barcodes remain repeated. The existing partial unique index covers active workspace barcodes. An unexpected ambiguous match fails before writing.
- The [response decoder](../../../supabase/functions/checkoutReturn/batch.ts) checks cardinality, ordinals, statuses and audit flags before reporting success. Mixed results retain the existing HTTP 200 envelope and ordered skips. The existing audit builder still handles both administrative actions. A failure never triggers a second write path in the same request.
- An ordinary item exception rolls back the affected item in a nested SQL block. The function stops processing, marks the failed and unattempted positions, and returns so the completed prefix can commit. The handler returns HTTP 500. An injected item 51 error preserved the first 50 logs in both modes. A competing return survived retry.
- **Transaction-wide failures differ.** A simulated cancellation at item 51 using PostgreSQL SQLSTATE `57014` preserved 50 prior writes with per-item calls and zero within that batch. The test then gave the first item to a different borrower and retried the original operation. The retry reported 100 processed on the per-item path, including the prior idempotent result, and 99 processed plus one skip on the batch path. Both preserved the new owner. This test injects the database error code and does not measure real client disconnect timing. A whole-transaction abort, including a deadlock victim or cancellation, can roll back the current chunk. Previously committed chunks remain independent.
- The existing transition uses `now()`. Items processed in one RPC share the transaction start time for checkout and item history. That timestamp can precede lock acquisition. Timestamps alone cannot reconstruct scan order inside a batch. All locks remain held until the batch finishes.

Keep the flag off until the transaction and timestamp differences are accepted. If exact prefix commits are required even on cancellation, retain the per-item path. For any future rollout, apply the additive migration before enabling the flag and verify a full comparison on the exact candidate revision. Disabling the flag selects the original path for new requests. No schema rollback or client storage cleanup is needed. Nothing was deployed.

## Regression evidence

All runs used disposable local services and Chromium. Node 24.24.0 matches the executable package engine, harness, CI and `.nvmrc`. Both Worker bundles came from local Wrangler dry runs. Each database loaded the baseline and 39 migrations. The combined input checksum was `51cb8ac5ae65d1e28f7bc440d46865bc87225b5131194d2ed895d8e061eb4739`. The revision recorded in the reports identifies the uncommitted working tree’s base.

| Configuration | Matrix | Run |
| --- | ---: | --- |
| Pre-D handler, expanded schema | 61/61 | `itx-164adda0176df723` |
| New handler, flag absent | 66/66 | `itx-b4e926f55842c1e9` |
| New handler, flag true | 68/68 | `itx-a59c1f621c8bd80c` |

The previous 61 cases remain in both new runs. The [matrix](../../../tests/integration/matrix.mjs) includes encrypted offline pack and queue recovery, legacy data, receipt retries, mixed results, partial outages, grant and role checks, locking, conflicts, Quick Return and the [four replay fixes](2026-12-27-checkout-replay-fixes.md). The [comparison controller](../../../scripts/integration/pair.mjs) checks shared case names and outcomes against the same independent assertions. Opposite-order concurrent requests can split the winning items between clients on the per-item path or give both to one client on the batch path. The comparison allows either valid distribution and checks ownership against each response. The cancellation case explicitly expects different commit counts.

- Five shared additions cover checkout and Quick Return retries across a flag switch in each direction, grant removal while waiting, cancellation and an unavailable RPC. Each cross-mode retry left one log, one Quick Return audit where applicable, and no overwrite of a newer transaction. Two additional batch cases reject an incomplete result after a real commit and skip an item renamed while waiting for its lock.
- All five SQL assertion files passed. The [batch assertions](../../../supabase/tests/checkout_batch_assertions.sql) check effective grants, input constraints, duplicate and restricted items, ordered results, replay and timestamps. PostgREST returned 401 to the anonymous role and 200 to the service role. The multi-connection test observed two waiting requests and one committed transition.
- Controlled same-item, opposite-order, same-operation and offline-versus-online tests observed both expected waiters. Time to observe and release each barrier ranged from 181–598 ms with batching off and 108–171 ms with batching on. These intervals include request setup and polling. They are not isolated SQL wait durations.
- The first pre-D run passed its 61 matrix cases but failed its final disconnected-listener check after status polling exhausted the public rate limit. The control now uses the checkout borrower lookup, requires exactly one upstream attempt and expects HTTP 502 after Deno stops. The pre-D rerun used a temporary copy with the original handler. It and both new runs passed the control. The matrix recorded 344 and 359 background status 429 responses respectively with batching off and on.
- An intermediate per-item run reported zero processed in the mixed legacy queue case. An online page can start a sync while the test is still queuing records. The revised test finishes any mount-time sync, seeds the two queue formats offline, verifies no early writes and joins the first reconnect sync. It requires two processed records, exactly one retained automatic record for review, no retryable remainder and one log per completed operation. Both modes passed the revised test. This adjustment is confined to the test harness.
- Additional checks passed across 35 mocked Chromium tests, 231 focused Vitest tests, 13 Deno tests, 12 Node tests, Deno typechecking of both handlers, environment parity and edge contract checks. The nightly/manual workflow now selects both engines on separate runners. Hosted CI was not run. All 11 local runs, including intermediate failures, cleaned up. A final check found no remaining labeled containers, networks or runtime directories.

## Paired performance comparison

Run `npm run bench:checkout -- --online paired` in the [local harness](../../../tests/integration/README.md). Two independently seeded stacks share the same machine. Each warms up once. The controller alternates round order so each mode runs first 15 times. The other stack remains idle apart from background work. Browser timing starts at service invocation and includes retries and local persistence. Fixture setup, scanning, pack creation, encrypted ledger seeding and rendering are outside the measured interval. The offline workloads are controls using unchanged per-item replay.

**The online path met both provisional local targets.** Online 100-item p95 fell 88.3% from 687.1 to 80.1 ms, exceeding the 50% goal. It finished sooner in all 30 pairs. Single-item p95 increased 1.9 ms, within the 50 ms allowance. At 500 items p95 fell 81.2%. These are local estimates on Apple Silicon. No hosted latency or throughput claims follow from them.

One clean 100-item chunk went from 100 barcode lookups and 100 item transition requests to one batch RPC. Median total Data API calls fell from 217 to 18. Median SQL execution dropped from 32.42 to 17.40 ms. The much larger browser service difference includes the saved round trips and request handling. The measurements include background activity. One per-item retry window, for example, recorded 102 item reads and exactly 100 transition calls. The final matrix counts barcode-filtered reads separately so a background inventory refresh cannot be mistaken for checkout lookup work.

Offline replay retained the same call counts in both modes. The p95 for one 100-item operation was 16.7% lower on the batch stack, while 50 two-item operations and a single-conflict workload were 12.3% and 12.5% higher. Both stacks use the same offline engine. Treat the variation as a control and measure again against a paired reference for Phase E. The offline optimization target remains open.

Times are milliseconds in **median / p95 / maximum** order. The p95 uses the 29th ordered sample of 30. Total calls are median Data API requests during measurement, including session and background traffic. The final column counts pairs where the batch stack finished sooner.

| Workload | Off | On | p95 change | Calls off / on | Faster pairs |
| --- | ---: | ---: | ---: | ---: | ---: |
| Online 1 | 63.75 / 126.10 / 180.20 | 69.95 / 128.00 / 139.50 | +1.5% | 22 / 24 | 15/30 |
| Online 10 | 82.70 / 129.70 / 194.80 | 49.65 / 82.90 / 89.20 | -36.1% | 37 / 18 | 29/30 |
| Online 50 | 225.35 / 340.30 / 608.30 | 55.20 / 92.70 / 142.00 | -72.8% | 117 / 18 | 30/30 |
| Online 100 | 473.85 / 687.10 / 798.30 | 63.05 / 80.10 / 99.50 | -88.3% | 217 / 18 | 30/30 |
| Online 500 | 2456.20 / 2687.30 / 2971.70 | 328.35 / 506.20 / 574.50 | -81.2% | 1085 / 90 | 30/30 |
| 50 checkouts and 50 returns | 466.25 / 571.10 / 577.30 | 65.05 / 78.40 / 85.40 | -86.3% | 217 / 18 | 30/30 |
| Repeat 100 with same ID | 447.60 / 566.70 / 630.20 | 57.40 / 79.70 / 105.30 | -85.9% | 217 / 18 | 30/30 |
| Offline 1 × 100 | 872.15 / 1293.90 / 1349.00 | 855.65 / 1077.40 / 1276.10 | -16.7% | 417 / 417 | 17/30 |
| Offline 50 × 2 | 987.05 / 1311.60 / 1486.30 | 1016.05 / 1473.50 / 1526.10 | +12.3% | 466 / 466 | 9/30 |
| Offline, one conflict in 100 | 873.80 / 1133.20 / 1149.10 | 908.10 / 1274.50 / 1394.90 | +12.5% | 422 / 422 | 9/30 |
| Two devices, disjoint | 94.15 / 146.50 / 166.90 | 82.70 / 104.90 / 105.60 | -28.4% | 71 / 48 | 20/30 |
| Two devices, overlapping | 84.90 / 121.10 / 249.80 | 49.95 / 59.30 / 75.90 | -51% | 71 / 33 | 29/30 |

### Function and SQL durations

Function duration runs through Deno response headers and sums all calls. In concurrent cases, the browser column above measures the slower device. SQL duration uses top-level Data API role execution time from `pg_stat_statements`. These windows include concurrent background work.

| Workload | Function off | Function on | SQL off | SQL on |
| --- | ---: | ---: | ---: | ---: |
| Online 1 | 31.93 / 45.44 / 49.21 | 32.53 / 50.86 / 54.51 | 2.51 / 4.86 / 4.98 | 2.73 / 6.13 / 6.59 |
| Online 10 | 64.14 / 109.98 / 163.23 | 31.49 / 60.70 / 66.28 | 5.49 / 8.49 / 12.02 | 3.65 / 9.13 / 9.53 |
| Online 50 | 207.22 / 282.21 / 459.75 | 37.92 / 62.83 / 90.96 | 19.07 / 28.71 / 41.07 | 9.82 / 12.77 / 15.85 |
| Online 100 | 449.54 / 642.15 / 764.04 | 45.60 / 57.37 / 67.39 | 32.42 / 53.18 / 79.03 | 17.40 / 22.12 / 25.76 |
| Online 500 | 2327.38 / 2531.81 / 2843.63 | 234.23 / 366.09 / 406.45 | 165.02 / 206.79 / 228.29 | 88.74 / 137.31 / 200.23 |
| 50 checkouts and 50 returns | 446.23 / 540.61 / 558.03 | 45.74 / 56.88 / 58.55 | 33.21 / 47.87 / 61.11 | 16.76 / 19.21 / 24.59 |
| Repeat 100 with same ID | 428.25 / 548.37 / 610.73 | 39.11 / 53.30 / 66.66 | 24.06 / 40.04 / 40.46 | 11.66 / 14.38 / 22.37 |
| Offline 1 × 100 | 831.86 / 1255.65 / 1317.09 | 818.99 / 1030.63 / 1231.90 | 43.17 / 66.32 / 77.53 | 43.46 / 61.29 / 66.89 |
| Offline 50 × 2 | 945.30 / 1244.26 / 1435.98 | 971.56 / 1426.14 / 1489.58 | 50.59 / 70.63 / 75.43 | 47.63 / 72.08 / 79.61 |
| Offline, one conflict in 100 | 837.07 / 1097.29 / 1110.85 | 869.80 / 1210.99 / 1345.83 | 47.93 / 62.04 / 65.99 | 45.36 / 76.02 / 79.82 |
| Two devices, disjoint | 131.36 / 176.79 / 257.48 | 65.72 / 87.89 / 108.96 | 12.29 / 19.36 / 28.40 | 9.16 / 14.12 / 19.13 |
| Two devices, overlapping | 130.43 / 188.87 / 380.28 | 61.36 / 70.28 / 98.14 | 11.25 / 22.94 / 32.71 | 8.22 / 10.69 / 10.93 |

The 500-item request still sends five sequential 100-item chunks. Each row is one function duration.

| Chunk | Off | On |
| --- | ---: | ---: |
| 1 | 454.70 / 566.15 / 569.57 | 44.91 / 71.57 / 82.00 |
| 2 | 462.98 / 548.79 / 565.68 | 45.91 / 105.74 / 131.99 |
| 3 | 467.08 / 655.11 / 694.54 | 44.68 / 70.79 / 104.12 |
| 4 | 461.76 / 561.23 / 670.89 | 46.91 / 81.91 / 167.65 |
| 5 | 470.17 / 537.31 / 549.55 | 45.61 / 89.57 / 96.03 |

All 720 samples matched their log deltas. Both modes produced 32,700 measured transitions each, with zero extra writes on the explicit retry. All 1,080 measured function requests returned HTTP 200. No automatic retries, timeouts or deadlocks were observed. Run `itx-b107148f75c64c11` (per-item) recorded 160 background status 429s and 2 optional workspace slug 403s. Run `itx-b43d372fcfeca8a3` (batch) recorded 158 background status 429s and 2 optional workspace slug 403s.

Local raw reports live under `artifacts/integration/<run-id>/report.json`. The batch report directory for each pair also contains `comparison.json`. Reproduce with `npm run test:integration -- --suite compare` and `npm run bench:checkout -- --online paired`. Use the same Node pin and cached dependencies documented in the harness README.
