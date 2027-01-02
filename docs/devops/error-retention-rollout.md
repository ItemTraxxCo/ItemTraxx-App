# Error retention rollout and Safari checklist

**Operational scope.** This checklist includes the original cutover plan. The live hourly process below supersedes the one-time instructions. Use the existing local Cloudflare CLI session. Never display credentials, webhook URLs, message bodies, borrower fields, raw logs, opaque request identifiers or private exports. Keep recovery bytes out of Git, Actions, Slack and browser downloads.

## Retention paging

The trusted main workflow compares each reading to the last successfully processed reading. The first live R2 count establishes its baseline. PostHog starts at 17,703 overdue UUIDs. Each database counter starts at zero. A rise in a database or PostHog counter or a new fault pages incident.io. The raw archive counter is informational. Unchanged findings and decreases stay visible in the run log without paging. Recovery re-arms a fault. An unavailable source retains its last good counts and faults.

R2 counts batches with an expired partition or earliest timestamp. It does not read their contents or distinguish errors from other telemetry. The previously reconciled 1,648 GitHub records age out naturally. The separate 102 missing objects remain unresolved. A batch uploaded more than 92 days ago triggers one alert until the condition clears. The extra 48 hours apply only to paging. Keep the 90-day lifecycle and the separate 24-hour recovery check unchanged. This detects stalled expiry through surviving objects. Verify the policy itself in Cloudflare after configuration changes.

Runs are serialized. Only aggregate counters and approved health flags go into the 90-day retention-counts artifact. A failed notification, failed upload or skipped check cannot replace the last good state. A missing or malformed expected snapshot fails the job. A green run means the comparison and any required notification succeeded. Inspect the log for outstanding findings. The broader schedule watchdog remains manual-only.

## Production readback on 2027-01-02 UTC

- The recovery timer is active. The first manual service run under the timer's identity succeeded with zero due rows. A synthetic encrypted object passed independent decryption. Verify the first scheduled receipt and check the first nonempty batch separately.
- The production Supabase collector archived two PostgreSQL failures, including the authorized probe matched to the millisecond. Both records contained only a hashed ID, timestamp, source, fixed severity and body, and empty attributes. The other source types still need live failure samples. Keep full provider polling off.
- The [main monitor run](https://github.com/ItemTraxxCo/ItemTraxx-App/actions/runs/53236225531) verified database health and edge and Supabase delivery. It reported overdue telemetry, an expired archive partition and absent SGW delivery. Incident notification succeeded. Check SGW after a real super-admin sign-in. Reconcile old partitions against individual event times and upload times before proposing any removal. A partition count is not a report count.
- The PostHog project is set to three months. The encrypted recovery copy of the 17,703 approved UUIDs passed verification. A single fixed-scope deletion request was submitted and awaits review. The separate flag-evaluation branch returned zero. Do not submit a duplicate request or advance the cutoff. Recount both stores after processing. The recovery copy may expire before processing.
- Slack exposed workspace-wide retention and no dedicated channel control. The incident.io message policy showed indefinite retention. Neither affected population has a verified export. Keep both unchanged pending scoped reconciliation.

## Scope and reconciliation

Production aggregate snapshot on 2027-01-02 at 00:10:42 UTC. Recount at execution using database time in UTC. Exactly 90 days stays. A value must be strictly older. These are the only application records targeted by the new job.

| Relation | Due | Cutoff and operation | Preserved |
| --- | ---: | --- | --- |
| public.client_error_reports | 0 | Delete whole rows by created_at, including NULL workspace and anonymous reports | All 25 at snapshot, all unassociated. First reaches 90 days Jan 7 UTC. |
| public.email_delivery_logs | 37 | Delete whole rows with status failed by updated_at | Other statuses, recent updates and boundary rows. No nonfailed error residue found at snapshot. |
| public.async_jobs | 0 | Null only last_error where status is completed or failed, error is present and coalesce(completed_at, updated_at) is past cutoff | Job, payload, queue, in-flight retries, current and boundary diagnostics |

Existing workspace purge can independently delete linked records sooner under §6. Existing borrower, item and audit policies stay independent. Never invoke the general retention RPC as a production test. Its preexisting steps can delete unrelated data. The new hourly job calls only retention_internal.cleanup(). Expired control receipts and 90-day aggregate run history are housekeeping, with no report contents. Regular encrypted backups retain their existing independent windows.

## Gate 1 — code and isolated rehearsal

1. Recheck both working trees and approval scope. After authorization, create local SSH-signed commits only for the reviewed files. Keep bridge delivery, app CI/DB changes, Worker enablement and scheduled monitoring separable. Check automatic deployments on main before promoting any commit. Do not expose SGW to an unfiltered account job.
2. Apply only 20270102010000_error_retention.sql to an isolated staging database first. Compare the 21 report columns, six indexes including the primary key, workspace FK, RLS, two policies and stepped-up super-admin read. Deny anonymous and authenticated writes and TRUNCATE. The narrower grants are intentional. Staging lacks mail and jobs, so repeat the production-shape fixture in disposable PostgreSQL. Confirm the existing public retention function, workspaces, profiles, step-up helper and pg_cron are available. Do not reset staging or run unrelated pending migrations.
3. Run bash scripts/retention/test-db.sh --docker, node --test scripts/retention/*.test.mjs cloudflare/sgw/*.test.mjs, node scripts/retention/test-recovery.mjs and bridge build/tests. Test an isolated real pg_cron run, authenticated provider responses, R2 lifecycle, private GET/readback and an offline decrypt with the production-format tooling before rollout. Local SQL tests stub the cron catalog. Miniflare does not validate Cloudflare API permissions or lifecycle timing.
4. Verify the six selected upload overrides and repository/organization artifact cap. Inspect the first newly generated artifacts and expiry times. Strix may retain only its review markdown and allowlisted numeric/boolean diagnostics. Keep raw scan directories, headers, provider bodies and console logs ephemeral. SBOM retention stays at 30 days. Existing artifacts keep their original expiration.

## Gate 2 — recovery before deletion

1. Expired reports go only to the separate encrypted one-day recovery prefix. Stop on a change to approved cutover counts. In the existing private R2 archive, preserve the 90-day logs/ rule and the retention-recovery/v1/ rule with Age 86400 seconds. Check for conflicting rules, locks, replication, public domains and unapproved readers. [R2 lifecycle expiry](https://developers.cloudflare.com/r2/buckets/object-lifecycles/) is asynchronous. Cloudflare typically removes objects within 24 hours after their expiration timestamp and can take longer. A copy may therefore persist roughly 48 hours after upload or longer. Monitor upload age using only object metadata. Page on the first hourly check after 24 hours if the object remains, investigate delays and verify physical disappearance. Do not restart the 90-day clock.
2. The hourly exporter runs under a transient systemd identity at :05 UTC. The database job runs at :10. The VM's encrypted credential holds only a dedicated login, pinned GPG public material, the upload-only bridge credential and its destination. TLS uses verify-full with a pinned CA. No Cloudflare account token or recovery private key is on the runner. The legacy Node script is for manual recovery only and is not used by the timer.
3. Install the attestation migration after the original retention migration. The dedicated login needs USAGE on retention_internal and EXECUTE only on due() and attest_batch(text[],text). Never grant it direct table access, cleanup or other RPCs. Use scripts/retention/export.py with the adjacent systemd unit and timer. Run --probe first and verify a --self-test object by independent offline decryption. Neither issues receipts.
4. Each run selects at most 101 due rows and stops above 100. It keeps the original document text and sends only GPG ciphertext to the authenticated recovery route. The bridge derives a content-addressed object name beneath the one-day prefix, refuses overwrites and independently reads the R2 object back. Only a matching digest and byte count permit attestation. The database checks the exact current fingerprint set again and stores a single successful export heartbeat, including empty runs.
5. Verify the one-day lifecycle at deployment and monitor late objects on each run. The narrow upload credential cannot inspect or change lifecycle policy. Rotate the encrypted systemd credential and Worker secret together if upload access fails. A 75-minute export heartbeat gap, overdue rows, or cleanup errors should page. Stop the timer and freeze outstanding receipts before recovery. Restore only the approved records into an isolated environment first.
6. PostHog event and flag-evaluation ages are monitored together with a 2,160-hour cutoff, counting each UUID once. Never use this changing age query to authorize a deletion. For a one-time purge, verify the recovery manifest, use a fixed cutoff and require the returned UUID set to match the approved encrypted copy. PostHog separately reviews each request. The authenticated itemtraxx_retention_age endpoint runs inline without S3 materialization. Keep the token limited to endpoint:read. Review its access before adding any other endpoint to the project. The monitor requests a fresh count and rejects results over three minutes old.

```sql
SELECT count() AS overdue, toUnixTimestamp(now()) AS checked_at FROM (SELECT uuid FROM events WHERE timestamp < now() - INTERVAL 2160 HOUR UNION DISTINCT SELECT uuid FROM posthog.flag_evaluations WHERE timestamp < now() - INTERVAL 2160 HOUR)
```

## Gate 3 — delivery and monitoring

1. Deploy the reviewed bridge first with FAILURE_ARCHIVE_ENABLED off. Keep PROVIDER_POLLING_ENABLED off and the bridge's own script Logpush off. Check the current [Workers Trace Events job](https://developers.cloudflare.com/workers/observability/logs/logpush/) using local Cloudflare credentials. Narrow or isolate the job for the two scripts. Use only ScriptName, Outcome, EventTimestampMs, Logs, CPUTimeMs and WallTimeMs from the [dataset](https://developers.cloudflare.com/logs/logpush/logpush-job/datasets/account/workers_trace_events/). Omit Event, Exceptions, URL, headers, bodies and request fields. Exclude bridge scripts at the source. Preserve unrelated jobs and avoid overlapping jobs. Verify the authenticated /cloudflare/logpush/workers destination and every other recipient before enabling the scripts.
2. Use staging and synthetic requests to verify edge status and SGW encrypt, decrypt, index, auth denial and exception behavior. SGW may emit only numeric status and a fresh random ID. Never use real borrower data, key material or plaintext. Verify native invocation logs and traces are off on SGW. Inspect the actual delivered field names, redacted queue, PostHog Logs and R2, including an intentional self-trace rejection. Stop on any leak. Enable edge, then SGW with the approved CLI deployment. Confirm no automatic deployment raced this sequence.
3. Set LOG_ARCHIVE, LOG_CURSOR, logs prefix, private health token, the production-only Supabase Logs reader and existing delivery configuration. Verify the four [Supabase sources and fields](https://supabase.com/docs/guides/observability/log-field-reference) on staging. Cap and measure billed scan volume even for filtered results. The isolated five-minute trigger uses one filtered page of at most 250 failures, at most ten minutes per query, one minute lag/overlap. It resumes by timestamp and ID. The Supabase collector excludes raw messages, SQL, headers, borrower fields and paths. Verify successful empty windows, pagination under load, denied access, a failed write and recovery. Enable FAILURE_ARCHIVE_ENABLED only after passing. Roll back by disabling this flag, then script Logpush if necessary. Do not resume broad provider polling.
4. A quiet Worker with a valid archive marker can remain idle. The bridge compares accepted Worker trace times with persisted delivery times. An accepted trace outstanding for more than 20 minutes, a missing marker, or a stale Supabase scheduled poll is actionable. A complete upstream Logpush outage before the bridge sees traffic requires independent provider monitoring. The health endpoint checks three source markers (Supabase, edge proxy and SGW) after R2 persistence or a complete poll, with a 20-minute threshold. Prove the provider failure canaries were actually archived. A successful empty query cannot prove that a filter matches real failures.
5. Configure Actions variables RETENTION_BRIDGE_ORIGIN and POSTHOG_RETENTION_PROJECT_ID, secrets RETENTION_HEALTH_TOKEN and POSTHOG_RETENTION_READ_TOKEN with project-scoped endpoint:read only, and verify existing Supabase and incident.io credentials without displaying values. Enable the scheduled workflow on trusted main at :21 UTC after the data routes are ready. It will report existing overdue PostHog events until resolved. Verify high-severity routing, incident deduplication, acknowledgement and recovery using an authorized test destination. Confirm the separate schedule watchdog sees the first scheduled success. No real test page without permission.
6. Verify the hourly monitor detects overdue database results, missing/failed cron and step errors, stale source deliveries, R2 upload-age breaches, lingering one-day recovery copies and overdue PostHog events. It fails closed on unavailable APIs. It cannot automatically inspect vendor message histories, backups, PostHog person profiles, replay or every vendor's physical deletion lag. R2 age is checked against event time, while native lifecycle starts at upload. For pre-rollout unsorted batches, recheck boundary records because historic firstTimestamp may describe the first serialized record. Reconcile oldest ages after 24 hours and after the next lifecycle cycle.

## Gate 4 — Safari admin checklist after approval

Use the signed-in ItemTraxx organization and correct project. Record only plan, scope, current effective setting, totals, policy choices and readback. Before any shortening, reconcile every record that could disappear, including attachments and linked copies. Export the authorized affected population in encrypted batches to the temporary R2 prefix from the trusted host. Compare source identifiers and counts against a private manifest, verify read-back and restore, then refresh the preview immediately before confirmation. The database runner does not export vendor records. If export, deletion scope, hard cap, access, cost or an unrelated workspace change is uncertain, leave that action pending. Do not send tickets or purchase upgrades without authorization.

### PostHog

- [x] ItemTraxx → Settings → Project → Product analytics → Events retention. The project override is three months. Leave the organization default alone. Check the [project retention scope](https://posthog.com/docs/data/events-retention).
- [x] Reconciled 16,366 pre-October events and 1,337 later overdue events, including 91 exceptions and 121 borrower-lookup failures across the approved population. The projected first monthly pass on January 3 does not cover all 17,703. Recheck the pending request before taking any action.
- [ ] In SQL editor, use the 2,160-hour query above and check the original UUID population separately. Verify removal after processing. Calendar months can exceed 90 days. Any newly overdue records require their own verified encrypted export and approval before requesting deletion. Never delete entire people to clear events.
- [ ] Check [Logs](https://posthog.com/docs/logs/pricing) and [Replay](https://posthog.com/docs/session-replay/recording-retention) separately, currently 30 days each. Review person properties, issue copies, Slack, incident.io and HTTP destinations for propagated error data.

### Slack

- [ ] Open #client-error-reporting and each channel identified by app and vendor alert routing. Click the channel name → Settings → message retention where available. Check workspace inheritance, edits, deletion history, files, threads and shared channels. Use Admin → Workspace settings → Data retention → Expand to read defaults. [Slack retention](https://slack.com/help/articles/203457187-Customize-data-retention-in-Slack) offers 90 days or one year on Free. Paid workspaces can keep history indefinitely.
- [ ] Count and verify the encrypted export of affected messages and files. For dedicated channels only, select delete after 90 days without retaining edits, Save and confirm. Verify the oldest remaining message and files after daily processing. If only workspace-wide settings or mixed-use channels are available, hold for separate authorization. Do not shorten unrelated communications.

### incident.io

- [ ] Open Settings → Security → [incident channel message retention](https://incident.io/changelog/summary-and-update-guidance). Check organization scope, legal holds and affected count. After authorized export, enter 90 days if the scope is approved, save and reopen.
- [ ] Open Alerts → Sources. Inspect ItemTraxx workflow and PostHog alert routes, incident summaries, timelines and payload copies. Channel retention covers only messages. Check separate [contract retention controls](https://incident.io/blog/incident-io-security-whitepaper) for alerts and incidents. Obtain written scope and purge dates if controls are absent. Keep operational incident records containing unrelated information out of a bulk purge.

### Grafana Cloud

- [x] Retired. The workspace owner confirmed the organization was deleted. Exclude Grafana from active delivery checks and vendor configuration. Reassess only if a new integration is introduced.

### Resend

R2 metadata showed 12 webhook batches and zero API log batches for January 1, 2027 UTC. Delivery of individual failure types still needs verification.

- [ ] Select the ItemTraxx team → Settings → Billing, then Emails and Logs. Verify the effective [plan window](https://resend.com/pricing) and any Enterprise override. Check Webhooks → existing bridge destination → event subscriptions and recent delivery status. Confirm failed, bounced, delayed and suppressed events reach R2 as provider metadata without recipients or content.
- [ ] Verify a matching synthetic event in R2 and confirm scope for API request errors. A normal 30-day provider window leaves a 60-day native gap. Keep original email bodies out of the archive. If 90 days at the provider is required, obtain a scoped Enterprise option and price before approving changes. Do not silently enable broad API polling.

### Intercom

- [x] Leave unchanged. The workspace owner confirmed zero customer conversations at cutover. No export, new integration or deletion is needed. Reassess before routing error data to Intercom.

### Vercel Hobby and GitHub

- [x] **Vercel is intentionally excluded.** ItemTraxx hosts a static application on Hobby. GitHub CI covers build failures. Do not provision a runtime log token or drain, expect a Vercel heartbeat, or change deployment retention. Revisit the exclusion if server-side workloads move to Vercel.
- [ ] Open GitHub organization and repository Settings → Actions → General → Artifact and log retention. Verify the effective cap allows 90 days and inspect the first post-release uploads in Actions. Hold any broader organization policy change. Check Strix comments, issues and alert copies separately since an artifact expiry does not remove them.

## Exit evidence

Report each source as verified, pending or blocked, with effective window, oldest event age, changed counts, redacted receipt totals, archive expiry verification and any charge. Do not claim §6 conformance until overdue counts, vendor copies, export exceptions, lag and missing deliveries have been reconciled. An approved configuration change alone does not certify deletion.
