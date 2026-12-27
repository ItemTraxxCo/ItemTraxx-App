# Phase E offline checkout batching

Local verification on the uncommitted working tree based on `2604ee516463db5b227434e1c0d034185680a43f`. Both batch flags default to off. No hosted environment was used.

## Results

Batching finished sooner in all 180 offline pairs across two independent comparisons. Both exceeded the proposed 30% reduction in clean 100-item p95. The first and second results below are separate sets of 30 pairs each.

| Offline workload | First p95 off → on | Repeat p95 off → on | Reduction across runs |
| --- | ---: | ---: | ---: |
| 1 × 100 | 1,523.2 → 94.9 ms | 1,190.1 → 116.8 ms | 90.2–93.8% |
| 50 × 2 | 1,344.5 → 374.9 ms | 1,220.0 → 519.0 ms | 57.5–72.1% |
| One conflict in 100 | 1,047.1 → 120.2 ms | 1,327.7 → 135.4 ms | 88.5–89.8% |

A clean 100-item operation went from 100 transition RPCs and 300 pack, item and borrower lookups to one RPC and zero per-item network reads. Median total Data API requests fell from 414 to 15. The 50-operation case required 50 RPCs. A first-item identity conflict required two, with a state read between them. All 2,160 timed requests returned HTTP 200 with no automatic retries, timeouts or deadlocks. The intentional fault tests ran separately.

The online controls were variable even though both stacks used the same online engine. For example, ten-item p95 rose 32.6 ms in the first comparison and fell 3.5 ms in the repeat. Online 100-item p95 rose 6.8 ms and 55.4 ms respectively, with medians within 1.2 ms in both runs. The online 500-item p95 rose 18.3 ms and 134.5 ms. Single-item p95 remained within the proposed tolerance. These local results justify further staging checks on online tail latency before enabling offline batching.

## Behavior and rollout

- The [sync handler](../../../supabase/functions/offline-checkout/index.ts) validates the pack once per request. For each operation it checks the timestamp and existing conflict before submitting items. If reading a conflict fails, both engines stop before that operation writes. Previously the handler treated an unsuccessful read like an absent row.
- The [service-only RPC](../../../supabase/migrations/20261227040000_offline_checkout_batch_v1.sql) accepts one operation of up to 100 items. It reads pack membership and preflight reasons together, locks eligible inventory in item ID order and calls the checked offline transition in input order. The wrapper enforces current access, session, pack, expiry after waiting, snapshot and replay checks. Sync has no force option. Multiple operations remain separate even when sent in one HTTP request.
- The [decoder](../../../supabase/functions/offline-checkout/batch.ts) validates positions, item identity, result status, reason and continuation boundaries. A review or idempotent refresh pauses before the unattempted suffix. Deno reads the visible state, persists sanitized conflicts and handles manual resolution. A failed or ambiguous RPC never triggers automatic per-item fallback. UUID aliases within an operation stay on the existing path from the outset.
- Pack creation, activation, cancellation, resolution, browser storage and the public request and response formats are unchanged. To roll back, disable `ITX_OFFLINE_CHECKOUT_BATCH_ENABLED` for new requests and leave the additive migration installed. Retain the downloaded pack and pending operations.
- An ordinary item error commits the completed prefix and fails the request. A statement cancellation rolls back the current RPC. Previous operations and earlier RPCs within the same operation remain committed. Timestamps generated with PostgreSQL `now()` can tie within one RPC. Concurrent clients can see a group of writes together. These differences need acceptance before rollout. Keep both flags off pending staging verification on the exact candidate revision, including timeout headroom and lock behavior.

## Local regression evidence

The four full runs passed 310 checks in total. Each loaded the same baseline and 40 migrations, ran six SQL assertion files, verified both RPCs through PostgREST, observed two concurrent database waiters and exercised the UI journeys through a real local proxy, Deno and SGW. The new RPC returned HTTP 401 to the anonymous role and 200 with the expected missing-membership result to the service role. The disconnected-function control returned the required HTTP 502. No unexpected browser errors or blocked destinations were recorded.

| Online | Offline | Run | Checks passed | Two-client barriers | Background status 429s |
| --- | --- | --- | ---: | ---: | ---: |
| Per item | Per item | `itx-13405697ca948b27` | 76 | 168–272 ms | 445 |
| Per item | Batch | `itx-8bd55b614a1463f9` | 77 | 177–402 ms | 468 |
| Batch | Per item | `itx-c4ab123717807612` | 78 | 115–442 ms | 451 |
| Batch | Batch | `itx-aef0f38c9cc5a998` | 79 | 115–920 ms | 458 |

The 76 shared cases matched across all four configurations after excluding timing and engine call counts, comparing total winners in races and separately asserting cancellation prefixes. The two online-specific cases covered a truncated reply and an identity change behind a lock. The offline-specific case dropped part of a successful batch acknowledgement, then verified idempotent replay. Two-client barriers measure time to observe both waiting requests, including launch and polling. The longest was the reverse-order offline replay with both engines batched. All races finished. Background status polling hit the local Worker limit. The matrix also injects expected errors deliberately.

- A bad timestamp on a later operation preserved both earlier writes. An ordinary failure on item 51 committed 50 items in both engines. An independent return survived replay. The cancellation test committed the first operation in both modes. In operation two, the per-item engine committed one item before cancellation, while the batch engine committed zero. Replaying the same IDs converged to one history row per item.
- Reviewed membership, identity, restricted encrypted borrowers, grant revocation, expiry while blocked, Quick Return audit ownership, the two resolution choices, redacted conflict snapshots, duplicate requests in reverse order and legacy queues. The tests discarded acknowledgements after transition, conflict persistence and resolution. No duplicate inventory mutation or Quick Return audit was observed.
- Also ran a focused upgrade (`itx-16805f193a3c4e92`) and rollback (`itx-13f9fee68912f8a8`) in a temporary copy. The previous handler was saved from the local Phase D tree before editing. Its SHA-256 was `ad0fd9fd8bb7facd7d617881816b2b49549bc0d5935496d69672cfcf8fc82732`. Browser source was identical. Each direction downloaded a pack, queued a two-item checkout offline, rejected pack replacement with pending work and reconnected to the other handler. The same pack and operation synced with one log per item. This tests local revision compatibility. No deployed release was contacted.
- Focused tests passed across 231 Vitest cases, 35 Playwright cases, 17 Deno tests and 12 Node checks. Frozen type checks, environment parity, edge contract and action checks, empty catches, coverage mapping and whitespace checks passed. Failure and interrupt drills confirmed cleanup. The nightly and manual workflow definition now includes both engine dimensions. Hosted CI remains unverified.

## Paired performance

Online batching stayed on for both stacks. Offline replay was the only engine setting changed. Each stack used fresh synthetic data, a local database, API, Deno handlers, Wrangler dry-run bundles for both Workers and Chromium. One warm-up round was excluded. Thirty measured pairs alternated order, fifteen each way. Pack preparation, sign-in and ledger seeding were outside the timed window. Online cases are controls. Local loopback timings do not predict hosted latency.

### First comparison

Times are milliseconds in **median / p95 / maximum** order. The p95 uses the 29th ordered sample of 30. Total calls are median Data API requests during measurement, including session and background traffic. The final column counts pairs where the batch stack finished sooner.

| Workload | Off | On | p95 change | Calls off / on | Faster pairs |
| --- | ---: | ---: | ---: | ---: | ---: |
| Online 1 | 51.45 / 109.90 / 115.30 | 53.75 / 117.90 / 257.70 | +7.3% | 15 / 15 | 13/30 |
| Online 10 | 49.55 / 70.30 / 87.40 | 48.90 / 102.90 / 135.10 | +46.4% | 16.5 / 16.5 | 14/30 |
| Online 50 | 54.65 / 89.90 / 94.90 | 56.70 / 100.50 / 129.00 | +11.8% | 15 / 16.5 | 12/30 |
| Online 100 | 61.80 / 91.70 / 121.40 | 62.75 / 98.50 / 217.00 | +7.4% | 15 / 15 | 12/30 |
| Online 500 | 310.15 / 406.10 / 1147.20 | 326.05 / 424.40 / 490.00 | +4.5% | 82.5 / 79.5 | 12/30 |
| 50 checkouts and 50 returns | 61.40 / 79.20 / 137.30 | 62.65 / 84.70 / 87.40 | +6.9% | 15 / 15 | 13/30 |
| Repeat 100 with same ID | 53.95 / 80.10 / 91.60 | 57.10 / 80.90 / 88.60 | +1% | 15 / 15 | 8/30 |
| Offline 1 × 100 | 822.45 / 1523.20 / 1567.60 | 79.20 / 94.90 / 103.30 | -93.8% | 414 / 15 | 30/30 |
| Offline 50 × 2 | 992.20 / 1344.50 / 1393.70 | 277.85 / 374.90 / 505.90 | -72.1% | 466 / 113 | 30/30 |
| Offline, one conflict in 100 | 847.45 / 1047.10 / 1296.50 | 93.70 / 120.20 / 124.30 | -88.5% | 422 / 24.5 | 30/30 |
| Two devices, disjoint | 61.90 / 124.70 / 126.70 | 56.35 / 89.40 / 105.00 | -28.3% | 33.5 / 33 | 18/30 |
| Two devices, overlapping | 52.10 / 91.60 / 120.00 | 52.70 / 97.40 / 485.20 | +6.3% | 30 / 30 | 9/30 |

### Function and SQL durations

Function duration runs through Deno response headers and sums all calls. In concurrent cases, the browser column above measures the slower device. SQL duration uses top-level Data API role execution time from `pg_stat_statements`. These windows include concurrent background work.

| Workload | Function off | Function on | SQL off | SQL on |
| --- | ---: | ---: | ---: | ---: |
| Online 1 | 30.29 / 48.24 / 59.86 | 30.11 / 94.01 / 178.98 | 2.18 / 4.36 / 5.50 | 2.05 / 6.14 / 45.00 |
| Online 10 | 30.75 / 42.13 / 51.13 | 30.53 / 53.93 / 76.08 | 3.57 / 5.72 / 6.12 | 3.46 / 6.68 / 6.95 |
| Online 50 | 36.60 / 56.95 / 79.01 | 39.36 / 76.54 / 94.14 | 9.70 / 12.81 / 12.81 | 9.72 / 13.54 / 21.56 |
| Online 100 | 44.51 / 66.71 / 105.81 | 45.16 / 73.98 / 95.16 | 17.11 / 19.30 / 23.05 | 17.13 / 21.95 / 25.71 |
| Online 500 | 215.71 / 302.71 / 984.62 | 228.09 / 303.30 / 378.32 | 81.95 / 113.13 / 153.81 | 83.37 / 106.41 / 125.50 |
| 50 checkouts and 50 returns | 42.31 / 51.94 / 56.52 | 43.67 / 62.10 / 67.89 | 16.26 / 18.35 / 20.31 | 16.17 / 18.80 / 25.31 |
| Repeat 100 with same ID | 36.84 / 51.93 / 65.66 | 38.21 / 55.51 / 68.52 | 11.16 / 15.98 / 16.51 | 11.05 / 14.17 / 23.92 |
| Offline 1 × 100 | 783.57 / 1485.79 / 1491.82 | 47.37 / 64.46 / 66.98 | 43.93 / 82.01 / 89.51 | 22.22 / 26.90 / 37.40 |
| Offline 50 × 2 | 953.87 / 1290.41 / 1360.08 | 243.10 / 334.54 / 466.00 | 50.35 / 70.51 / 73.07 | 48.48 / 60.86 / 103.03 |
| Offline, one conflict in 100 | 805.22 / 1001.41 / 1261.53 | 64.92 / 84.32 / 84.37 | 43.03 / 57.58 / 58.67 | 23.05 / 27.06 / 27.63 |
| Two devices, disjoint | 63.43 / 87.02 / 120.58 | 64.79 / 79.87 / 137.30 | 9.25 / 19.43 / 19.79 | 8.79 / 15.16 / 26.27 |
| Two devices, overlapping | 62.16 / 122.98 / 126.50 | 61.84 / 99.80 / 908.44 | 8.34 / 15.85 / 24.23 | 8.09 / 11.83 / 16.56 |

The 500-item request still sends five sequential 100-item chunks. Each row is one function duration.

| Chunk | Off | On |
| --- | ---: | ---: |
| 1 | 43.74 / 62.02 / 68.14 | 46.06 / 62.59 / 63.50 |
| 2 | 42.30 / 57.83 / 116.98 | 44.13 / 55.48 / 64.93 |
| 3 | 42.98 / 72.62 / 682.56 | 44.81 / 72.58 / 72.63 |
| 4 | 43.91 / 62.68 / 63.22 | 44.75 / 58.46 / 71.04 |
| 5 | 42.30 / 52.04 / 60.38 | 45.21 / 61.30 / 135.38 |

All 720 samples matched their log deltas. Both modes produced 32,700 measured transitions each, with zero extra writes on the explicit retry. All 1,080 measured function requests returned HTTP 200. No automatic retries, timeouts or deadlocks were observed. Run `itx-fcfca30ba40b7013` (per-item) recorded 324 background status 429s and 2 optional workspace slug 403s. Run `itx-d19bc519f7756acb` (batch) recorded 330 background status 429s and 2 optional workspace slug 403s.

### Repeat comparison

The first comparison showed a 32.6 ms increase in p95 on the unchanged ten-item online control. One per-item offline sample included two extra inventory reads and a status-history request. This second run used fresh stacks and separately counted equality lookups by item and borrower ID, retaining all background reads in the totals.

Times are milliseconds in **median / p95 / maximum** order. The p95 uses the 29th ordered sample of 30. Total calls are median Data API requests during measurement, including session and background traffic. The final column counts pairs where the batch stack finished sooner.

| Workload | Off | On | p95 change | Calls off / on | Faster pairs |
| --- | ---: | ---: | ---: | ---: | ---: |
| Online 1 | 52.05 / 128.50 / 132.90 | 52.20 / 105.40 / 123.70 | -18% | 15 / 15.5 | 12/30 |
| Online 10 | 51.10 / 77.30 / 133.10 | 50.45 / 73.80 / 107.50 | -4.5% | 16.5 / 18 | 17/30 |
| Online 50 | 55.40 / 82.10 / 85.70 | 56.70 / 81.80 / 83.80 | -0.4% | 16.5 / 15 | 11/30 |
| Online 100 | 62.75 / 86.50 / 123.10 | 63.90 / 141.90 / 256.00 | +64% | 15 / 15 | 13/30 |
| Online 500 | 310.20 / 383.30 / 415.70 | 316.70 / 517.80 / 770.50 | +35.1% | 75 / 79.5 | 10/30 |
| 50 checkouts and 50 returns | 60.50 / 78.70 / 84.60 | 66.50 / 90.10 / 126.10 | +14.5% | 15 / 15 | 7/30 |
| Repeat 100 with same ID | 54.95 / 79.30 / 83.80 | 59.25 / 103.50 / 135.70 | +30.5% | 15 / 15 | 13/30 |
| Offline 1 × 100 | 918.05 / 1190.10 / 1395.60 | 79.15 / 116.80 / 118.60 | -90.2% | 414 / 15 | 30/30 |
| Offline 50 × 2 | 1019.90 / 1220.00 / 1626.30 | 289.35 / 519.00 / 527.00 | -57.5% | 466 / 116 | 30/30 |
| Offline, one conflict in 100 | 902.60 / 1327.70 / 3206.50 | 94.25 / 135.40 / 138.20 | -89.8% | 422 / 23 | 30/30 |
| Two devices, disjoint | 61.20 / 113.40 / 198.50 | 57.35 / 122.10 / 127.20 | +7.7% | 34 / 33 | 14/30 |
| Two devices, overlapping | 53.60 / 76.60 / 82.10 | 52.45 / 78.20 / 90.50 | +2.1% | 31.5 / 30 | 17/30 |

### Repeat function and SQL durations

Function duration runs through Deno response headers and sums all calls. In concurrent cases, the browser column above measures the slower device. SQL duration uses top-level Data API role execution time from `pg_stat_statements`. These windows include concurrent background work.

| Workload | Function off | Function on | SQL off | SQL on |
| --- | ---: | ---: | ---: | ---: |
| Online 1 | 30.81 / 47.64 / 93.63 | 30.58 / 42.94 / 45.87 | 2.06 / 5.92 / 7.80 | 2.14 / 4.54 / 5.80 |
| Online 10 | 30.90 / 46.36 / 75.38 | 31.50 / 48.66 / 84.73 | 3.84 / 6.51 / 8.37 | 3.68 / 5.51 / 17.42 |
| Online 50 | 36.72 / 57.79 / 60.21 | 37.81 / 52.60 / 59.28 | 9.82 / 14.57 / 17.64 | 9.79 / 12.83 / 14.31 |
| Online 100 | 44.23 / 59.55 / 105.81 | 44.86 / 84.72 / 94.89 | 17.20 / 21.54 / 28.33 | 17.16 / 28.98 / 56.51 |
| Online 500 | 221.36 / 274.13 / 283.69 | 226.95 / 364.22 / 583.84 | 83.71 / 100.82 / 111.35 | 82.40 / 133.57 / 192.64 |
| 50 checkouts and 50 returns | 43.00 / 57.70 / 64.28 | 46.80 / 68.57 / 94.09 | 16.47 / 25.79 / 25.86 | 16.67 / 26.32 / 32.69 |
| Repeat 100 with same ID | 37.73 / 52.05 / 54.34 | 40.32 / 62.40 / 103.14 | 10.97 / 16.50 / 24.38 | 11.53 / 19.91 / 22.56 |
| Offline 1 × 100 | 878.13 / 1152.86 / 1323.80 | 47.16 / 75.29 / 82.54 | 45.01 / 70.53 / 77.94 | 21.62 / 33.01 / 35.69 |
| Offline 50 × 2 | 974.87 / 1181.10 / 1582.57 | 252.16 / 473.14 / 476.14 | 51.05 / 65.44 / 100.27 | 51.14 / 79.14 / 86.23 |
| Offline, one conflict in 100 | 856.74 / 1205.55 / 3152.16 | 65.46 / 83.81 / 99.08 | 47.80 / 72.10 / 186.08 | 22.54 / 28.76 / 36.12 |
| Two devices, disjoint | 66.88 / 90.67 / 157.00 | 67.69 / 98.21 / 183.69 | 9.50 / 12.70 / 29.34 | 8.73 / 14.07 / 30.32 |
| Two devices, overlapping | 62.76 / 98.51 / 106.94 | 63.03 / 103.85 / 105.04 | 8.91 / 15.79 / 16.57 | 8.57 / 11.21 / 11.72 |

The 500-item request still sends five sequential 100-item chunks. Each row is one function duration.

| Chunk | Off | On |
| --- | ---: | ---: |
| 1 | 43.04 / 51.13 / 52.84 | 45.51 / 82.45 / 177.72 |
| 2 | 42.16 / 55.81 / 56.75 | 44.39 / 72.30 / 95.73 |
| 3 | 45.25 / 59.89 / 79.45 | 44.33 / 80.03 / 115.87 |
| 4 | 44.80 / 73.38 / 110.32 | 44.93 / 65.26 / 66.44 |
| 5 | 42.52 / 59.70 / 67.52 | 44.92 / 128.08 / 141.45 |

All 720 samples matched their log deltas. Both modes produced 32,700 measured transitions each, with zero extra writes on the explicit retry. All 1,080 measured function requests returned HTTP 200. No automatic retries, timeouts or deadlocks were observed. Run `itx-a0659d4b529dabb7` (per-item) recorded 324 background status 429s and 2 optional workspace slug 403s. Run `itx-0e8d523acf675ad8` (batch) recorded 328 background status 429s and 2 optional workspace slug 403s.

Local raw reports live under `artifacts/integration/<run-id>/report.json`. The batch report directory for each pair also contains `comparison.json`. Reproduce with `npm run test:integration -- --suite compare` and `npm run bench:checkout -- --online batch --offline paired`. Use the same Node pin and cached dependencies documented in the harness README.
