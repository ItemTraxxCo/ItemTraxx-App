# Security gateway

The Worker is deployed. Production completed the borrower encryption cutover on November 26, 2026. The [retirement migration](../../supabase/migrations/20261126225205_retire_plaintext_borrower_columns.sql) dropped `public.borrowers.username` and `public.borrowers.borrower_id` (the external ID). PostgreSQL requires encrypted-only workspace mode and a complete encryption envelope for borrower inserts and updates.

The gateway encrypts borrower names, external IDs and optional email addresses with a separate AES-256-GCM key for each workspace. The database stores the encrypted payload, nonce, authentication tag, key version and workspace-specific blind indexes for the external ID and any email address. The internal borrower UUID remains available for relationships and access checks. Authorized server operations can decrypt the payload.

Database restore reconciliation remains manual. The [staging diagnostic](#staging-restore-reconciliation-rehearsal) cannot authorize clearing a restore hold.

JIT tickets require ES384 with P-384 and SHA-384. Set `ITX_JIT_TICKET_ES384_PUBLIC_JWK` to the public JWK with `alg=ES384` and the issuer’s exact nonempty `kid`. Keep the private key in Supabase Functions only. Both verifiers reject ES256, missing key IDs and mismatched keys before the database check. An issuer may be up to 30 seconds ahead. Tickets expire at `exp` without a grace period and cannot last longer than 3,600 seconds. See the [signing key runbook](../../docs/devops/signing-key-rollover.md).

## Cloudflare Workers Builds

For the `itemtraxx-sgw` Worker, configure **Settings > Build** with:

- Root directory: repository root (`/`).
- Build command: leave empty; this Worker does not need the frontend Vite build.
- Deploy command: `npm run deploy:cloudflare:sgw`.

The deploy script selects this Worker's Wrangler configuration explicitly and preserves dashboard-managed variables. An unqualified `wrangler deploy` can conflict with the frontend's generated `.wrangler/deploy/config.json` after a Vite build. Updating this repository alone does not change existing Workers Builds settings; save the settings in Cloudflare before retrying the build. Do not enable preview deployments against production keys or KV without isolated preview bindings.

## Workspace key lifecycle

The Worker expects the `KEYS` KV binding and four secrets: `MASTER_KEK` (base64-encoded 32-byte key), `KMS_INTERNAL_SECRET` (crypto bearer), `KMS_LIFECYCLE_SECRET` (separate, privileged provisioning/revocation bearer), and `SUPABASE_SERVICE_ROLE_KEY` (a Supabase secret API key, `sb_secret_…`). For isolated KMS backup and key revocation (`ITX-103`), bind a dedicated R2 bucket `KMS_BACKUPS` (`itemtraxx-kms-backups` for prod, `itemtraxx-kms-backups-staging` for staging — separate from DB backups and without an immutable retention lock) and set `SGW_REQUIRE_KMS_BACKUP=true`: provisioning mirrors wrapped keys to `kms/v1/<workspace_id>.json`, and revocation deletes both KV and `kms/v1/<workspace_id>.json` while writing a revocation tombstone at `kms/revoked/<workspace_id>.json` that blocks reprovisioning even after a stale DB restore. For Super Admin JIT delegated support (`/v1/crypto/jit/decrypt` and `/v1/crypto/jit/encrypt`), also configure `KMS_JIT_SECRET` (dedicated >=32-char bearer secret isolated from `KMS_INTERNAL_SECRET`) and the JIT public binding described above (used to verify `X-ITX-JIT-Ticket` tokens before consulting `verify_jit_support_ticket` and unwrapping workspace keys). Despite its binding name, `SUPABASE_SERVICE_ROLE_KEY` should contain the dedicated new API secret key, not the legacy service-role JWT. `SUPABASE_URL` is an HTTPS configuration value. The API secret grants broad database access; store it only as a Worker secret and assess a narrower coordinator credential before deployment. Do not expose any bearer, public/private JWK, or database credentials to browsers or log them.

`POST /v1/kms/generate-tenant-keys` and `/v1/kms/revoke-tenant-keys` accept `{ "workspace_id": "<uuid>" }`. Neither returns key material. The service-role-only lifecycle RPC maintains a durable workspace claim with states `provisioning`, `active`, `revoking`, and `revoked`. An atomic unique insert provides one provisioning claimant. Cryptographic requests check for the active state. Revocation claims the state before deleting KV. The lifecycle row survives workspace deletion. The [scheduled purge](../../supabase/functions/job-worker/workspacePurge.ts) verifies revocation before deleting workspace data.

The claim is a durable database lock, not a Postgres transaction held across a network call. Any uncertain KV write, failed delete, or uncertain completion leaves an intermediate state requiring manual investigation; retrying provisioning will not generate a replacement. Do not manually reset lifecycle states, reuse workspace IDs, restore an old lifecycle database, or overwrite a KV key without an audited recovery procedure. In particular, restoring a database snapshot from before key provisioning removes the claim; provisioning must remain disabled after a restore until the KV namespace and revocation history have been independently reconciled. The restore hold is manual, and the staging-only diagnostic below cannot establish revocation history.

Provisioning now defaults to disabled unless the Worker environment explicitly sets `SGW_PROVISIONING_ENABLED` to `true`. Before any database restore, close this gate at the Worker and verify the deployed configuration; keep it closed through reconciliation. This is an operational switch, not automatic restore detection: restoring without closing it is unsafe. The switch does not affect decryption or revocation. The scheduled workspace purge requests revocation for active and revoking keys and requires confirmation before deletion. Revoked keys are terminal, and an interrupted KV deletion can be retried. A provisioning state or missing lifecycle row blocks purge, including for legacy workspaces, until reconciled. Automated restore recovery remains unimplemented.

For a scoped provisioning rehearsal, also set `SGW_PROVISIONING_WORKSPACE` to the one permitted workspace UUID. An empty or malformed value denies provisioning; if the variable is unset, the existing global gate behavior applies. This restriction supplements lifecycle authentication and database coordination, and does not affect revocation or crypto requests. Close the gate after the rehearsal and verify the deployed configuration. With `--keep-vars`, explicitly set `SGW_PROVISIONING_ENABLED` to `false` because omitting it does not remove a previously deployed value.

For a database restore, set the independent Worker variable `SGW_RESTORE_HOLD=true` and verify it has propagated **before** the restore begins. It blocks provisioning, revocation, encryption, decryption, and blind-index operations without consulting the restored database or KV. Keep the hold in place until the restored lifecycle records have been reconciled against independently retained key and revocation history; clearing a hold is a manual operator action. The Worker cannot detect a database restore automatically, and this switch does not invalidate responses already in flight or erase cached key material.

### Staging restore reconciliation rehearsal

`scripts/borrower-encryption/run-reconciliation.mjs --staging` is a read-only staging diagnostic. It reads the staging KV namespace and a separately restored Postgres database, unwraps keys using the staging KEK, and authenticates every restored encrypted borrower envelope against its workspace and row UUID. It emits only JSON lines with `workspace_id`, `state`, and `mismatch`; it never generates, writes, deletes, or replaces keys or ciphertext. A missing key or cryptographic mismatch is reported as `orphan`. KV is eventually consistent, so verify a missing key again after the consistency window before drawing conclusions. A KV or database failure is `unavailable`, never an orphan or a safe result.

Before restore, stop all writers and jobs independently of the gateway, enable `SGW_RESTORE_HOLD=true` on the **staging** Worker, verify propagation, and retain the hold through all reconciliation and investigation. The gateway hold does not block direct Postgres writes or drain in-flight requests. After restore, establish and verify a database-enforced borrower writer freeze for every workspace; restored freeze flags alone do not prove writers were stopped. The tool checks that the freeze epoch remains unchanged and that the staging hold responds before and during each workspace check. It does not protect other tables from concurrent changes, establish a consistent snapshot, or detect a hold toggled between checks.

From `cloudflare/sgw`, enable the staging-only hold with `npx wrangler deploy --config wrangler.staging.jsonc --var SGW_RESTORE_HOLD:true`. For a disposable rehearsal only, after confirming no restore or reconciliation is active, redeploy `npx wrangler deploy --config wrangler.staging.jsonc` to return to the configuration's provisioning-disabled default. For an actual restore, do not clear the hold until independent reconciliation and recovery review are complete. Production uses a different configuration and must not be targeted by these staging commands.

Supply `ITX_RESTORE_DATABASE_URL`, `ITX_STAGING_MASTER_KEK` and `ITX_STAGING_SGW_INTERNAL_SECRET` via a secure operator environment; use staging credentials only. The database must be an isolated local restore or the explicitly allowlisted staging database, and the database principal needs read access to the restored workspace, lifecycle, borrower, and private freeze tables. Do not pass credentials as CLI arguments. The tool limits each workspace to 10,000 encrypted records and stops safely above that limit. It exits nonzero on every result because a decryptable key is **not** proof that it was not revoked after the database snapshot. Reconcile against independently retained key and revocation history before any decision to clear the hold. Never restore revoked keys or overwrite existing KV values. There is no automated recovery or production-ready reconciliation workflow yet.

### Workspace creation and activation

The Edge Function flag `ITX_SGW_PROVISION_NEW_WORKSPACES=true` enables key provisioning during workspace and individual account creation. Configure `ITX_SGW_LIFECYCLE_SECRET` to match the Worker's lifecycle bearer. The job worker also needs this secret for revocation during purge. Never expose it to clients.

With the flag enabled, creation starts with a suspended workspace. The service provisions the key, initializes encrypted-only borrower writes on the empty workspace, then activates it. Reactivation requires an active key and encrypted-only mode. If provisioning has an uncertain outcome, leave the workspace suspended for operator reconciliation. Do not create a replacement workspace or reset its lifecycle state. KV writes may take time to propagate.

Existing production workspaces have completed cutover. The [legacy backfill and cutover tools](../../scripts/borrower-encryption/README.md) target the pre-retirement schema. The coordinator refuses new provisioning when ciphertext or an encrypted-only marker exists. A snapshot can predate both, so keep the independent restore hold in place through reconciliation.

For environments upgrading from the original schema, deploy the backward-compatible Better Auth membership synchronization before the suspended-workspace setup migration. The older proxy expects the intermediate `workspace_admin` role and rejects the atomic `admin` role. Keep provisioning disabled until the coordinator, proxy and migration have been verified.

A KV deletion does not prove physical destruction of provider-retained copies. Already-running requests may complete after revocation starts, and KV caching can delay propagation. These tests model KV operations, not real Cloudflare replication or the provider's retention behavior.

Run focused tests from the repository root:

```sh
fnm exec --using 24.24.0 -- node --test cloudflare/sgw/*.test.mjs
```

The SQL assertions in `supabase/tests/sgw_key_lifecycle_assertions.sql` require an isolated database with the migration and a workspace fixture. No tests in this directory establish production readiness.

## Workspace key revocation and recovery checks (ITX-103)

1. **Request key revocation** (deletes wrapped DEK + pepper from Cloudflare KV `KEYS`, deletes `kms/v1/<workspace_id>.json` from isolated R2 bucket `itemtraxx-kms-backups`, writes terminal tombstone `kms/revoked/<workspace_id>.json`, and marks `public.sgw_workspace_key_lifecycle.state = 'revoked'`):
   ```sh
   curl -fsS -X POST https://sgw.itemtraxx.com/v1/kms/revoke-tenant-keys \
     -H "Authorization: Bearer ${KMS_LIFECYCLE_SECRET}" \
     -H "Content-Type: application/json" \
     -d '{"workspace_id":"<workspace-uuid>"}'
   ```
   Expected response is `{"status":"revoked"}`. On HTTP `503`, check the restore hold and lifecycle state before retrying. A workspace in `revoking` cannot start new cryptographic operations. Once the blocker is resolved, retry the same request and confirm revocation.
2. **Verify revocation across KV, the isolated KMS backup and the database**
   - Confirm `<workspace-uuid>` is absent from Cloudflare KV namespace `KEYS` (re-check after Cloudflare KV's 60s eventual-consistency window).
   - Confirm `kms/v1/<workspace-uuid>.json` is absent from `itemtraxx-kms-backups` and `kms/revoked/<workspace-uuid>.json` exists with `"status":"revoked"`.
   - Confirm `public.sgw_workspace_key_lifecycle` shows `state = 'revoked'`.
   - With the gateway serving requests, verify that an otherwise valid, authorized decrypt request for the revoked workspace returns HTTP `404`. A restore hold returns `503` and cannot establish revocation. Never lift the hold to run this check.
   - Revocation blocks gateway decryption of borrower ciphertext that depends on that key. It cannot establish permanent erasure of historical database backups, retained key copies, exports or previously decrypted data. Review pre-cutover snapshots separately because they may contain plaintext borrower fields.
3. **DR restore reconciliation**:
   - Before restoring any DB backup, set `SGW_RESTORE_HOLD=true` and `SGW_PROVISIONING_ENABLED=false` on the SGW Worker.
   - Restore only active (non-tombstoned) wrapped keys from `itemtraxx-kms-backups/kms/v1/` into KV; **never** restore or reprovision any workspace listed under `kms/revoked/`.
   - Automated drill coverage: `node --test cloudflare/sgw/shredding-drill.test.mjs`.

## Item status discussions

Before releasing, provision private R2 buckets `itemtraxx-item-updates-staging` and
`itemtraxx-item-updates` in their respective environments. Bind each as
`ITEM_UPDATES` on SGW only. Keep public access disabled. Apply the admin_layouts
migration for account preferences. Release SGW before the updated crypto-broker
and client. The existing crypto-broker allowlist and SGW internal secret are reused.

The broker authorizes an active manager and item in the session workspace.
The authenticated SGW operation `/v1/crypto/item-updates` seals the comment, author,
timestamp and JPEG payloads together under the active workspace key. The object
path contains workspace and item IDs, an ordering timestamp and a random ID.
These are visible to storage and authenticated as additional data. Never log
request or response bodies. Missing keys, restore hold or unavailable storage
fail the request. There is no offline queue or unencrypted persistence fallback
for discussions. Existing status notes retain their existing storage behavior.

Revocation removes the workspace prefix in bounded batches before completing.
Retry incomplete revocations as described above. Confirm the workspace prefix
is empty following revocation. Archiving an item retains its discussion for restore.
