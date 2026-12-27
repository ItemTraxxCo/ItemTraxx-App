# Local checkout integration

Run from the repository root on macOS or Linux with a local Docker daemon, Node from `.nvmrc` (24.24.0 here), npm and Deno 2 (tested with 2.9.10). No Supabase project, local dotenv file, Wrangler login or provider keys are required. Start Docker first.

## Prepare once

On a fresh checkout, install the pinned tools and populate their caches. These preparation commands download public dependencies. The test runner itself requires cached dependencies.

```sh
npm ci --ignore-scripts
npm --prefix cloudflare/edge-proxy ci --ignore-scripts
npx playwright install chromium --only-shell
deno install --node-modules-dir=none --frozen
deno cache --node-modules-dir=none --frozen --lock=deno.lock --import-map=scripts/integration/import-map.json \
  scripts/integration/functions.ts \
  supabase/functions/{admin-ops,system-status,checkoutReturn,checkout-borrower-lookup,offline-checkout,login-notify,legal-acceptance,consent-record,security-audit,crypto-broker,privileged-step-up}/index.ts
docker pull public.ecr.aws/supabase/postgres:17.11.0.004
docker pull public.ecr.aws/supabase/gotrue:v2.197.0
docker pull postgrest/postgrest:v13.0.7
```

The brace expansion requires Bash or Zsh. Rerun the relevant preparation after changing locks or images. Chromium on Linux may also need Playwright system libraries.

## Run

```sh
npm run test:integration
npm run test:integration -- --suite smoke
npm run test:integration -- --suite database
npm run test:integration -- --online batch
npm run test:integration -- --suite compare
npm run bench:checkout
npm run bench:checkout -- --online paired
npm run bench:checkout -- --online batch --offline paired
npm run test:integration -- --suite compare --online batch --offline paired
node --test tests/integration/*.test.mjs
node tests/integration/lifecycle.mjs
```

The default `full` run starts one stack and runs SQL assertions, a multi-connection database check, the UI journeys, the complete comparison matrix and the disconnected-function control. `database` stops after SQL and the multi-connection check. That check holds an item lock, observes two clients waiting to submit the same auto operation, then requires one transition, one idempotent response and one log.

The shorter `smoke` run includes the SQL assertions. It signs in a tenant account in Chromium, prepares a pack, checks out an item, disconnects, queues a return and closes the page while offline. A fresh page in the same browser context reconnects. The test checks the ledger, borrower, item history and final inventory. A second browser context signs in a workspace admin and exercises Quick Return and its audit. Fresh browser contexts run three matrix cases covering mixed checkout results, a lost conflict response with review and resolution, and a dropped checkout response followed by a newer independent return. Finally the runner stops Deno and requires a real gateway failure. The test uses Playwright directly with no shared dev server or session setters. The fault cases discard real responses and inject temporary errors through local test hooks.

The migration unit tests need no Docker. The lifecycle drill injects a failing migration into a temporary copy and separately interrupts startup. It never edits the real migration directory.

Reports live at `artifacts/integration/<run-id>/report.json`. They include tool versions, schema and Worker checksums, route counts, status exceptions and cleanup results. The top-level `calls` counts cover the entire run, including startup and background reads.

## Phase C

Run `--suite matrix` for the baseline correctness checks on a single engine. Keep the smoke run and the checkout Vitest and Playwright tests alongside it. The [local baseline report](../../docs/superpowers/reports/2026-12-27-checkout-baseline.md) maps the evidence to the 17 scenarios. The [Phase C.1 report](../../docs/superpowers/reports/2026-12-27-checkout-replay-fixes.md) records the fixes and rerun. Use `--suite compare` for all four combinations of the online and offline engines on independent stacks. The suite continues after failed checks and returns nonzero if any integrity assertion fails. It never rewrites expected behavior.

- `compare.mjs` signs in through the UI and calls the same Vite-loaded services the app uses. Each run generates new accounts, operation IDs and pack versions. Fixed barcodes, account roles and ordered intents identify the fixtures. Checks compare generated IDs and owners in memory. Reports store counts, states and timing without logging identity or request bodies.
- `matrix.mjs` covers online submissions, retries, scanner input and receipts. `offline.mjs` covers packs, encrypted storage, queue compatibility and conflict resolution. `races.mjs` uses a separate transaction for row locks and a disposable database trigger for the item 51 failure. Gateway hooks can fail calls before dispatch, withhold a response after commit or return intentionally incomplete data. Only tests that explicitly install a hook use it.
- `npm run bench:checkout` runs one warm-up round and 30 measured rounds. Use a quiet machine. The run usually takes several minutes. Each sample restores synthetic inventory and rate windows outside timing. Existing item history remains, so every fresh operation must produce exactly its expected log delta. The explicit retry must add zero logs. Throttling is exercised separately in the matrix.
- In the benchmark report, `samples` contains each browser duration, per-request handler duration and status, Data API counts by path, SQL execution time and log delta. `summary` contains median, nearest-rank p95 and maximum. Browser timing starts at service invocation and includes retries and local persistence. SQL is the change in top-level Data API role execution time from `pg_stat_statements`. SQL and API windows include concurrent background work. A failed run retains the last completed round.

The smoke and database suites have four-minute deadlines. The matrix allows 15 minutes, the full suite allows 20 and the benchmark allows 55. The app's normal HTTP deadlines and retry logic apply throughout.

## Phase C2 pilot

See the [local pilot and post-fix timings](../../docs/superpowers/reports/2026-12-27-checkout-ci-pilot.md) for the two measured runs and regression evidence.

[CI Validation](../../.github/workflows/ci-validation.yml) runs under the caller's kill-switch preflight. [Scope selection](../../scripts/integration/scope.mjs) uses the exact checkout and diff endpoints. Missing history, a fallback SHA or an unreadable diff selects both suites. A renamed file counts under its old and new names. Schema changes require the database step to succeed. Browser, auth, Worker, gateway, function, dependency, harness and schema changes select the advisory smoke step. Check the actual smoke outcome in the summary and the report. A successful parent job alone is insufficient.

[Checkout integration](../../.github/workflows/checkout-integration.yml) runs nightly at 05:37 UTC and on manual dispatch. It checks the kill switch separately and uses independent Ubuntu runners for `full` and `baseline` with all four combinations of online and offline engines. Each checks out the event SHA without persisted credentials. Setup downloads public dependencies. Only the status preflight receives OIDC permission. The test processes use the local bindings described below. The composite action retries cleanup by exact run ID on failure or cancellation. Hard runner termination relies on disposal of the hosted VM.

Only `ci.json` is uploaded, for five days. It contains the checked-out revision, a digest of the baseline and ordered migration hashes, engine modes, test IDs, durations, aggregate call counts, benchmark distributions and sanitized failures. Numeric and boolean differences are retained. Requests, identity fields, traces and local diagnostics stay out of the upload. The revision in a dirty local checkout identifies the base commit only. `databaseMs` and `runtimeMs` measure fresh stack setup. `loginPageMs` measures the first navigation and a repeat load to the same visible sign-in field with the browser HTTP cache disabled. `warmupMs` covers the excluded benchmark round.

For the negative control, run `npm run test:integration -- --suite smoke --negative-control` locally. Require exit 1, a single O2 assertion showing 100 expected and 99 actual, and successful cleanup. A startup error or unrelated failure does not count. Before removing the smoke step's `continue-on-error`, verify that control and five consecutive clean hosted smoke runs with no job retries. Skips, cancellations and reruns do not count. The scenarios themselves deliberately exercise application retries. For D and E, require a successful full comparison on the exact candidate SHA before promotion. Use the local paired benchmark for timing comparisons because separate hosted runners can have different performance.

## Phase D online batching

The [handler](../../supabase/functions/checkoutReturn/index.ts) uses the original engine by default. The server-only setting `ITX_CHECKOUT_BATCH_ENABLED=true` plus membership in `ITX_CHECKOUT_BATCH_WORKSPACES` or its exact online-only scope `all` selects the [batch RPC](../../supabase/migrations/20261227030000_checkout_return_batch_v1.sql) after the existing guards. The local runner strips inherited flags and sets this one only when online batching is selected.

- `--online per-item` (default) and `--online batch` work with full, smoke, matrix and baseline runs. Online batch runs use the global scope. Retry tests that switch from per-item to online batching use the named fixture workspaces. The SQL and API checks exercise the new migration even with the flag off.
- `--suite compare --online paired` runs the full suite twice on separate disposable stacks with the same fixture definition. Each suite checks the expected API, UI, history, ownership and recovery behavior independently. Additional cases cover a grant revoked behind a lock, a missing RPC, transaction cancellation and retries across an engine switch. Candidate-only cases cover a truncated response after commit and a barcode change while waiting. The comparison checks case names, outcomes, revision, fixture and schema hashes, and records the cancellation difference.
- `npm run bench:checkout -- --online paired` starts two independent stacks and alternates whole rounds, with each measured engine going first 15 times. Both exclude a warm-up round. The controller requires the same number of committed transitions for every paired workload. Each stack writes its own report. The batch directory also contains `comparison.json`. Each child has its own teardown and deadline.
- An ordinary transition exception stops at the failed ordinal, preserves the completed prefix and returns a 500. A transaction-wide cancellation rolls back the current batch, while previously committed chunks remain. Never retry on the other engine as a fallback. The mode-switch tests explicitly change the server between distinct client attempts.

See the [local Phase D report](../../docs/superpowers/reports/2026-12-27-checkout-online-batching.md) for the comparison and rollout limitations.

## Phase E offline batching

The [offline sync handler](../../supabase/functions/offline-checkout/index.ts) defaults to per-item replay. Set the server-only `ITX_OFFLINE_CHECKOUT_BATCH_ENABLED=true` with `ITX_OFFLINE_CHECKOUT_BATCH_WORKSPACES` only after installing the [offline operation RPC](../../supabase/migrations/20261227040000_offline_checkout_batch_v1.sql). It is independent of the online setting. Pack lifecycle, browser storage and manual resolution have no flag.

- Select `--offline per-item` or `--offline batch` for one run. `--suite compare` runs both offline engines first with online batching off and then on. Select `--offline paired` and one fixed `--online` setting to compare just that pair. The online pair option works symmetrically. Both flags default to per-item for a single stack.
- `npm run bench:checkout -- --online batch --offline paired` alternates two isolated stacks. The runner requires one transition RPC per clean operation and no per-item network reads in batch mode. It also checks the extra RPC for the suffix after a first-item identity conflict. Measurements exclude pack creation and ledger seeding.
- [Offline engine tests](offline-engine.mjs) switch the Deno process between enqueue and reconnect, verify the original operation and pack, and test missing membership, grant changes, dropped acknowledgements, interrupted replay and overlapping requests. A failed or ambiguous batch stops the handler. Only a validated state-read boundary allows sending a suffix. A later client retry reuses the original IDs.
- A database cancellation rolls back the current RPC. Earlier operations and prefixes already committed at review or refresh boundaries remain. Disabling the flag selects per-item replay on the next request, including for existing encrypted queues. Leave the additive migration installed.

See the [local Phase E report](../../docs/superpowers/reports/2026-12-27-checkout-offline-batching.md) for the measurements and rollout limitations.

## Phase F rollout

The [activation and rollback runbook](../../docs/devops/checkout-rollout.md) describes the two workspace lists and the deployment sequence. The harness generates two disposable workspace UUIDs for each run. Only selected batch processes receive those IDs in their respective server-side lists. No provider settings are inherited.

## Isolation and cleanup

- The runner rejects non-local Docker contexts, uses an internal database network and publishes only PostgREST on a random loopback port through a second bridge. Each run has a unique label, fresh database, temporary signing keys and synthetic identities. GoTrue creates the platform auth schema. Better Auth handles sign-in and uses PostgREST's isolated `better_auth` schema.
- The runner loads [the schema-only baseline](../security/postgres/baseline/schema.sql) and applies files selected by [the shared migration selector](../../scripts/integration/migrations.mjs) in order. The historical migration set alone cannot bootstrap this database. The Python baseline launcher now also requires Node.
- [Wrangler bundling](../../scripts/integration/bundles.mjs) uses the pinned root CLI with `deploy --dry-run --outdir` in a temporary directory per Worker. Each directory has a copy of its own config and links to source. No linked project state, deployment credentials or local dotenv files are supplied. The runner uses the emitted JavaScript and compatibility settings. Miniflare gets only local bindings, in-memory KV and R2, local rate limits and an outbound allowlist for the test API. No hosted Worker is updated.
- Deno runs the checked-in handlers with the standard HTTP listener replaced by a loopback dispatcher. This keeps the gateway available on loopback. The browser can contact only the local app and edge proxy. The test supplies cookie and onboarding preferences. External identification returns an empty local response. Email, Turnstile, external analytics and hosted redirects are outside this run.
- The local Worker rejects the optional `resolve_public_workspace_by_id` slug lookup with HTTP 403. The client stays on localhost when that lookup returns no slug. The report records this exception. The smoke checks reject other HTTP errors from the edge, page errors and unexpected destinations.
- Normal completion, failures and handled interrupts dispose of the stack. Use `npm run test:integration -- --keep-on-failure` to retain only Docker resources for a failed run. Use `npm run test:integration -- --cleanup itx-0123456789abcdef` with the actual run ID for leftover Docker resources. Cleanup matches the full label and never prunes unrelated resources. A hard kill may also leave a temporary directory named after that run in the system temp directory.

## SQL suite inventory

Each name below refers to `supabase/tests/<name>_assertions.sql`. Only the first group runs here. Historical fixtures need their original schema stage. The remaining groups are separate domain tests and have not been certified against this runner.

| Group | Suites |
| --- | --- |
| Current checkout schema, including rollback-only encrypted borrower writes | checkout_return_atomicity, checkout_batch, offline_checkout_batch, offline_checkout_mvp, server_owned_admin_audit, borrower_plaintext_columns_removed |
| Historical borrower columns, format or cutover fixtures | borrower_audit_scrub, borrower_encrypted_cutover, borrower_freeze_epoch, borrower_id_format_migration, borrower_schema_compatibility, borrower_write_freeze, empty_workspace_encryption, individual_encrypted_restore, sgw_provision_existing_ciphertext, super_encrypted_create, workspace_model, workspace_quota_cascade |
| Session, legal, consent and support fixtures | account_session_revocation, anonymous_consent_bounds, better_auth_workspace_lifecycle, jit_support_access, legal_acceptance, turnstile_token_replay |
| Directory, audit, history, naming, provisioning and purge checks | borrower_directory_rate, borrower_mutation_audit, borrower_purge_history, item_borrower_naming, sgw_key_lifecycle, sgw_suspended_workspace_setup, workspace_purge |
