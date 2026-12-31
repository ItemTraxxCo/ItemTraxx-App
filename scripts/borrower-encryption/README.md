# Borrower backfill and cutover (historical)

**Retired on November 26, 2026.** Do not run `run-backfill.mjs` or its `--cutover` option against staging, production or any database with the [retirement migration](../../supabase/migrations/20261126225205_retire_plaintext_borrower_columns.sql). The runner requires columns that no longer exist. The legacy backfill and cutover RPCs now raise an error. Releasing a writer freeze cannot re-enable plaintext writes.

## What the migration did

The legacy borrower table stored the display name in `username` and the external ID in `borrower_id`. It had no separate email column. Under a workspace writer freeze, the runner checked for duplicate ID indexes, encrypted the name and ID, and verified the stored records by decrypting them, including archived borrowers. The cutover RPC checked the same freeze generation, scrubbed known audit metadata keys, replaced each username with an opaque placeholder, cleared the external ID column and enabled encrypted-only writes. The later retirement migration dropped both columns.

The current application encrypts borrower names, external IDs and optional email addresses before storage. It keeps workspace-specific blind indexes for the external ID and any email address. Internal borrower UUIDs still link records. New workspaces use [workspace initialization](../../cloudflare/sgw/README.md#workspace-creation-and-activation).

## Verification and recovery

- [Current schema assertions](../../supabase/tests/borrower_plaintext_columns_removed_assertions.sql) cover column retirement, rejected legacy operations and encrypted writes. Run them only on an isolated test database. Older freeze and backfill fixtures require their historical schema.
- The separate [staging restore diagnostic](../../cloudflare/sgw/README.md#staging-restore-reconciliation-rehearsal) remains available for reconciliation. It does not authorize clearing a restore hold.
- Column removal and targeted audit cleanup do not establish that historical backups, logs, exports or offline copies are free of plaintext.
