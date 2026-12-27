# Phase C2 checkout integration pilot and post-fix baseline

27 December 2026 UTC · local working tree based on `2604ee516463`

**The local pilot passed.** The [full suite](../../../tests/integration/README.md) passed all 61 matrix cases across the 17 scenario families, plus SQL, multi-connection, UI and gateway checks. Five fresh smoke runs passed consecutively without job retries. The deliberate mismatch failed at the intended assertion. This phase changes CI, test tooling and documentation only. It leaves the [four replay fixes](2026-12-27-checkout-replay-fixes.md) in place with the existing per-item engines.

## How CI will use the suite

- [CI Validation](../../../.github/workflows/ci-validation.yml) runs under the existing preflight. The migration database step is blocking. Smoke is advisory during the hosted pilot and emits its own result. Missing diff history selects both. The existing validation jobs remain in place.
- [Nightly and manual integration](../../../.github/workflows/checkout-integration.yml) runs the full suite and the benchmark on separate runners at the same event revision. The [composite action](../../../.github/actions/checkout-integration/action.yml) prepares dependencies, runs the isolated stack and uploads only `ci.json` for five days. No application secrets are provided. Only the preflight has OIDC permission.
- Hosted runs remain unverified. Before making smoke blocking, confirm five consecutive clean hosted runs without retries and retain evidence of the negative control. A skip, cancellation or green parent job without a passing smoke outcome does not count. Require full comparison evidence for the exact proposed D or E revision before promotion. No candidate engine exists yet.

## Local evidence

Each run used Node 24.24.0, the checked-in baseline and 38 pending migrations. The combined schema input digest was `1d2cfe5a60dd4e1a672d39812cd530fc8f6e167d90d3d7fbbd8e424de3492068`. Reports are in `artifacts/integration/<run-id>/`. The recorded revision is the base of the uncommitted working tree.

| Run | Evidence |
| --- | --- |
| Full `itx-3b1fb9f6941a4176` | 160.76 s. Passed SQL, database race, login, scan, offline replay after reopening, admin Quick Return, all 61 cases and the disconnected Deno control. |
| Database `itx-b6eb9117b747458e` | 5.77 s. All four SQL assertion files passed. Two simultaneous requests waited for the same lock. One processed and one returned idempotently, leaving one item log. No browser or Worker startup. |
| Negative control `itx-5d5084dc03fea885` | Exit 1. Only the mixed result failed, with 100 expected and 99 processed. Both recovery cases passed. The filtered report retained the numeric mismatch. |
| Lifecycle `itx-cb9862e596316c7e` and `itx-bef71a61bc9a28ab` | A broken migration and a termination signal each stopped startup before assertions. Both removed owned Docker resources. |

Smoke timings are milliseconds. The first and repeat navigations measure time to the visible sign-in field on the same route with browser HTTP caching disabled. The second uses a warm Vite server. These timings exclude dependency downloads. Some smoke trials overlapped the full suite and should only be used to estimate local run cost.

| Smoke run | Whole run | Database startup | App and Workers | First navigation | Repeat navigation |
| --- | ---: | ---: | ---: | ---: | ---: |
| `itx-e6be9a0333cbaeea` | 28,234 | 5,112 | 2,568 | 677 | 150 |
| `itx-9b8722ce2b216059` | 34,466 | 5,578 | 4,571 | 895 | 232 |
| `itx-ad2ec380daca8286` | 27,796 | 6,300 | 3,199 | 613 | 168 |
| `itx-1bccad3b90c447dd` | 28,383 | 5,736 | 2,667 | 566 | 142 |
| `itx-f6ef243b0d72f9a2` | 28,349 | 6,065 | 3,476 | 534 | 137 |
| Median | 28,349 | 5,736 | 3,199 | 613 | 150 |

After teardown, none of the 12 run IDs had remaining labeled containers, networks or runtime directories. The ten retained run reports recorded no Docker volume mounts.

The local run also passed 231 focused Vitest tests, 11 Deno contract tests, and 12 Node tests covering workflow permissions, suite selection, reporting, migrations and cleanup. The workflow checks parsed YAML and syntax-checked shell steps locally. Hosted dependency installation, cancellation and artifact delivery still need a real Actions run.

## Performance after C.1

Both post-fix runs used fresh stacks with no concurrent integration tests during measurement. Each ran one excluded warm-up round and 30 measured rounds of all 12 workloads on Apple Silicon. Run A used `npm run bench:checkout` before the C2 reporting additions. Run B used the same baseline workload through the CI entry point, including a repeat sign-in page load before measurement. The [Phase C reference](2026-12-27-checkout-baseline.md) predates the four fixes. Comparisons across runs are unpaired. They show local variability and cannot attribute a speedup or slowdown to the fixes.

**Offline p95 rose in both runs.** One 100-item operation rose from 1,018 ms to 1,222–1,361 ms. Fifty two-item operations rose from 1,118 ms to 1,342–1,400 ms. Median SQL execution for a single offline operation rose from 33 ms to 47–54 ms. Its median Data API request count remained at 417, including 100 each for membership, inventory, borrower and transition calls. These observations warrant a paired comparison when evaluating the offline candidate.

**Online 100 had a lower p95 and a higher median.** Its p95 fell from 877 ms to 713–786 ms while its median rose from 430 ms to 456–507 ms. Both runs still did 100 item reads and 100 transition calls. Mixed checkout and return p95 varied widely at 611 and 873 ms, versus 575 ms before the fixes. Run B had a higher median than A for every workload. Keep timing gates disabled and interleave a fresh per-item reference with each candidate on the same machine.

### Browser service time

All times are milliseconds. Each post-fix cell gives the median, p95 and maximum. The p95 is the 29th ordered observation out of 30. The final column compares the second post-fix p95 with Phase C.

| Workload | Phase C p95 | Run A | Run B | B vs Phase C |
| --- | ---: | ---: | ---: | ---: |
| Online 1 | 63.60 | 48.75 / 71.70 / 161.70 | 54.15 / 86.00 / 113.30 | +35.2% |
| Online 10 | 119.90 | 77.80 / 112.00 / 163.80 | 82.95 / 142.40 / 153.70 | +18.8% |
| Online 50 | 330.40 | 229.20 / 396.00 / 410.70 | 247.10 / 367.30 / 736.00 | +11.2% |
| Online 100 | 876.60 | 455.85 / 712.60 / 736.60 | 506.85 / 785.50 / 821.20 | -10.4% |
| Online 500 | 2933.20 | 2411.85 / 2880.00 / 3017.60 | 2803.60 / 3400.10 / 3636.20 | +15.9% |
| 50 checkouts and 50 returns | 574.50 | 453.80 / 611.10 / 758.50 | 537.75 / 873.20 / 1111.20 | +52.0% |
| Retry 100 with same ID | 641.30 | 448.05 / 630.90 / 726.40 | 496.75 / 702.60 / 720.60 | +9.6% |
| Offline 1 × 100 | 1017.60 | 881.55 / 1222.30 / 1452.50 | 999.50 / 1361.30 / 1378.30 | +33.8% |
| Offline 50 × 2 | 1117.90 | 1003.30 / 1341.90 / 1355.00 | 1065.50 / 1399.50 / 1567.70 | +25.2% |
| Offline 99 valid and one renamed | 1005.90 | 857.00 / 1004.50 / 1172.40 | 925.15 / 1300.70 / 1758.30 | +29.3% |
| Two devices, disjoint | 146.00 | 88.85 / 139.30 / 270.20 | 108.85 / 168.20 / 238.60 | +15.2% |
| Two devices, overlapping | 111.70 | 80.65 / 101.30 / 170.60 | 87.80 / 125.50 / 202.60 | +12.4% |

### Function time, SQL time and Data API requests

Each timing cell gives median / p95 / maximum in milliseconds. The final column gives median Data API calls for A and B. Function time ends at Deno response headers. For two devices the browser metric uses the slower client, while function time sums both concurrent calls. SQL covers top-level Data API role execution time from `pg_stat_statements`. These windows include background activity.

| Workload | Function A | Function B | SQL A | SQL B | Calls A / B |
| --- | ---: | ---: | ---: | ---: | ---: |
| Online 1 | 29.13 / 53.54 / 103.75 | 31.13 / 44.33 / 46.03 | 1.80 / 4.04 / 4.36 | 2.04 / 3.64 / 4.28 | 19 / 19 |
| Online 10 | 59.07 / 85.75 / 145.49 | 64.11 / 101.82 / 123.75 | 5.24 / 7.17 / 15.73 | 5.76 / 9.72 / 10.37 | 35.5 / 37 |
| Online 50 | 210.78 / 376.85 / 385.64 | 226.69 / 343.80 / 615.10 | 21.01 / 40.56 / 48.38 | 22.00 / 30.53 / 48.79 | 117 / 117 |
| Online 100 | 434.96 / 654.65 / 688.57 | 486.39 / 749.95 / 794.46 | 32.75 / 55.92 / 60.31 | 39.08 / 67.22 / 75.13 | 215.5 / 217 |
| Online 500 | 2283.42 / 2764.46 / 2792.12 | 2680.15 / 3231.31 / 3476.21 | 172.68 / 218.00 / 230.91 | 211.15 / 270.38 / 277.91 | 1085 / 1085 |
| 50 checkouts and 50 returns | 426.70 / 557.59 / 728.57 | 506.43 / 836.63 / 1075.59 | 32.47 / 58.07 / 69.65 | 40.77 / 79.82 / 100.10 | 217 / 217 |
| Retry 100 with same ID | 427.66 / 595.47 / 700.31 | 474.33 / 680.37 / 697.63 | 24.23 / 45.91 / 70.01 | 26.53 / 42.83 / 46.05 | 217 / 217 |
| Offline 1 × 100 | 842.53 / 1173.15 / 1399.98 | 955.77 / 1325.29 / 1327.27 | 46.61 / 74.47 / 75.49 | 53.65 / 83.56 / 108.29 | 417 / 417 |
| Offline 50 × 2 | 963.20 / 1289.29 / 1294.97 | 1018.45 / 1357.45 / 1525.23 | 48.84 / 70.84 / 73.64 | 53.51 / 80.16 / 85.15 | 466 / 466 |
| Offline 99 valid and one renamed | 814.75 / 957.97 / 1115.85 | 880.02 / 1246.87 / 1706.25 | 41.37 / 62.66 / 66.72 | 46.97 / 81.01 / 99.99 | 422 / 422 |
| Two devices, disjoint | 124.34 / 169.13 / 437.30 | 144.51 / 202.78 / 230.89 | 13.27 / 18.32 / 21.32 | 15.45 / 20.02 / 26.83 | 71 / 71 |
| Two devices, overlapping | 119.62 / 168.01 / 203.63 | 128.98 / 205.28 / 326.62 | 12.31 / 15.09 / 20.87 | 13.61 / 24.14 / 38.63 | 71 / 71 |

The 500-item online submission uses five sequential 100-item function requests. Durations below are median / p95 / maximum in milliseconds.

| Chunk | Run A | Run B |
| --- | ---: | ---: |
| 1 | 421.71 / 539.83 / 607.18 | 496.49 / 672.57 / 715.25 |
| 2 | 465.57 / 525.44 / 702.56 | 534.00 / 777.69 / 915.66 |
| 3 | 464.75 / 689.24 / 757.37 | 525.99 / 742.86 / 771.70 |
| 4 | 472.32 / 640.77 / 766.23 | 500.96 / 653.45 / 845.43 |
| 5 | 453.46 / 553.51 / 615.39 | 524.41 / 806.73 / 952.80 |

### Setup and measurement boundaries

- Run A `itx-a0af268a9383a654` took 309.16 s. Database startup took 4963 ms, fixture expansion and login took 3857 ms, and initial pack download took 579.12 ms. Background status polling received 306 HTTP 429 responses. The optional workspace slug lookup received 2 HTTP 403 responses.
- Run B `itx-4860e40053348f5e` took 341.02 s. Database startup took 3680 ms, fixture expansion and login took 3901 ms, and initial pack download took 490.62 ms. Background status polling received 271 HTTP 429 responses. The optional workspace slug lookup received 2 HTTP 403 responses.
- Run B recorded 2004 ms to start the browser-facing stack, 583 ms for the first sign-in page load and 134 ms for the repeat visit. Its excluded warm-up round took 10.42 s.
- Browser timing runs from service invocation through the response and local persistence. Scanning, rendering, inventory setup, rate-window reset and encrypted ledger seeding are outside the timed interval. Application timeouts and retry policies remain in effect.
- Across 720 samples, all 1,080 timed checkout and sync requests returned HTTP 200. Each run produced the expected 32,700 measured transitions. Explicit retries added no logs. There were no automatic retries or observed deadlocks in either measurement.
