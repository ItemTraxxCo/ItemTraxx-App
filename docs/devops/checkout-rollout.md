# Checkout release and rollback

See the [release record](../superpowers/reports/2026-12-27-checkout-release.md) for prior versions and verification. Deployment and activation are separate decisions. The [replay guards](../../supabase/migrations/20261227020000_checkout_replay_guards.sql) change the original per-item functions immediately, including replay detection and the expiry check after lock waits. The two batch RPCs are additive. Neither engine is selected by default.

## Before deploying

1. Confirm the authorized project reference and its live status. Check the kill switch, pending migration names, existing function definitions, service-only grants and active function and Worker versions. Record the previous release revision and versions in the release log. Never assume the machine's linked project matches the target.
2. Use the repository Node pin and run `npm run test:integration -- --suite compare`. Require all four combinations, the SQL checks and the disconnected-function controls. See [the harness](../../tests/integration/README.md) and [offline results](../superpowers/reports/2026-12-27-checkout-offline-batching.md).
3. Match migration history by name or version. Apply only missing reviewed files in order, one transaction each. Check `20261227020000_checkout_replay_guards`, `20261227030000_checkout_return_batch_v1` and `20261227040000_offline_checkout_batch_v1`. Keep both original transition RPCs. Verify function definitions and grants after each file. Only service_role calls the public transition RPCs. Neither service_role nor clients can call the history helper or unchecked transition directly.
4. Deploy `checkoutReturn` and `offline-checkout` from the same source with their existing JWT settings and the new shared module. Use an explicit project target. Check active versions and the absent or disabled flags. Verify the public status endpoint. If deploying Workers, confirm the ItemTraxx account, preserve variables and verify each active traffic split. A branch preview is separate from the production frontend.
5. Before activating either engine, require green hosted staging checks on the candidate with synthetic records, including the original path, the named cohort, an excluded workspace and rollback with pending work. Check RPC availability through the Data API in staging. Never run the disposable fixtures or fault injections on production.

## Server settings

| Handler | Exact flag value | Required cohort |
| --- | --- | --- |
| `checkoutReturn` | `ITX_CHECKOUT_BATCH_ENABLED=true` | `ITX_CHECKOUT_BATCH_WORKSPACES` |
| `offline-checkout` sync | `ITX_OFFLINE_CHECKOUT_BATCH_ENABLED=true` | `ITX_OFFLINE_CHECKOUT_BATCH_WORKSPACES` |

Each list accepts comma-separated workspace UUIDs. The server checks the workspace on the authenticated profile. Any invalid entry, wildcard, empty value or missing setting selects per-item processing for the whole list. There is no browser override. Configuration is read once per request. In-flight operations can finish on their selected path. Never retry an ambiguous commit by switching engines inside a request.

## Activation and observation

For an approved global online rollout, set `ITX_CHECKOUT_BATCH_WORKSPACES=all` with `ITX_CHECKOUT_BATCH_ENABLED=true`. Only this exact lowercase scope enables all current and future authenticated workspaces with valid IDs. Offline sync rejects `all` even with its flag enabled. Restore the prior online UUID list to narrow the rollout, or set the online flag to `false` to revert to per-item processing.

- Obtain approval for the project and specific cohort. Set the list first with the corresponding flag off. Enable online first, then verify propagation on fresh requests in included and excluded workspaces. Check the handler version and aggregate RPC call deltas. Do not infer propagation from elapsed time. Hold expansion if the two paths cannot be distinguished.
- Compare equivalent workloads and sizes. Record request counts, errors, timeouts, retries, processed and skipped counts, pending work, reviews, duplicates, deadlocks and latency. Use approved aggregate telemetry and request correlation only. Exclude borrower data, barcodes, packs, operation IDs and credentials. A sampled dashboard alone cannot establish error rates.
- Expand only with approval after stable observation. Repeat independently for offline, allowing at least one 24-hour pack lifecycle with actual replay and conflict activity. Retain existing queues and older clients. Verify ordinary item failures preserve completed prefixes. A cancelled statement rolls back the current RPC. Earlier operations remain committed. Database timestamps can tie within a batch.

## Stop and recover

1. Stop on lost or duplicated work, wrong ownership, stale overwrites, access or audit differences, new deadlocks or sustained increases in errors, timeouts, retries, reviews or latency. Set the affected flag to `false`, or both when uncertain. Remove the cohort after disabling it. Record the time to confirmed per-item traffic and let in-flight requests finish.
2. If necessary, redeploy the recorded known-good handler source or restore the previous Worker version and verify active traffic. Keep the additive schema, indexes and conflicts. Flag changes cannot undo replay guard changes or committed writes. Treat a database correction as a separate reviewed forward migration.
3. Preserve pending devices and original IDs. Do not clear storage, replace packs over queued work, manually resend uncertain transactions or force a resolution. Reconcile item ownership, history, pending conflicts and audit totals read-only. Obtain separate approval for corrections. Add a local regression and repeat staging before resuming.
