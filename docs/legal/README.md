# ItemTraxx legal documents

Source of truth for ItemTraxx's public legal documents. Each `*.md` file here is rendered on the website as plain Markdown. Editing a file here changes the live page after the next deploy.

These are drafts for counsel review, not legal advice. Open questions and the full change history are in [`../legal-revision-log.md`](../legal-revision-log.md). The audit behind the structure is in [`../legal-architecture-blueprint.md`](../legal-architecture-blueprint.md).

## 1. The seven documents

| File | Page | What it covers |
|---|---|---|
| [`terms-of-service.md`](terms-of-service.md) | `/legal/terms` (`/terms` redirects) | The contract with every Customer: the service, accounts, acceptable use, fees and renewal, warranties, liability, DMCA, governing law. Section 2 sets the order of precedence. |
| [`privacy-policy.md`](privacy-policy.md) | `/legal/privacy`, `/privacy` | What personal information we collect and why, for website visitors, staff users, and borrowers; retention; rights (including the California Notice at Collection and the appeal process). |
| [`dpa.md`](dpa.md) | `/legal/dpa` | The **general** Data Processing Addendum. It applies to every Customer (school or business): roles, security, subprocessors, incidents, deletion, CCPA/CPRA service-provider terms, Annex A (processing description), Annex B (directory link). |
| [`student-privacy-notice.md`](student-privacy-notice.md) | `/legal/student-privacy` | Part A: plain-language notice for schools, parents, and students. Part B: the **Student Data Addendum** (FERPA, COPPA, SOPIPA, Cal. Ed. Code 49073.1), which adds to the DPA when a Customer submits Student Data. |
| [`subprocessor-directory.md`](subprocessor-directory.md) | `/legal/subprocessors` | The single current list of subprocessors (vendor, purpose, data, location) and the 30-day change-notice and objection process. |
| [`cookie-notice.md`](cookie-notice.md) | `/legal/cookies`, `/cookies` | Every cookie and kind of browser storage, essential vs consent-gated, and how consent is recorded. |
| [`vulnerability-disclosure-policy.md`](vulnerability-disclosure-policy.md) | `/legal/vdp` | Rules and safe harbor for security researchers; the `security.txt` fields. |

`/legal` is an index page that links to all seven. Old URLs (`/privacy`, `/cookies`, `/terms`) are kept as aliases.

### How the DPA and the Student Data Addendum fit together

- `dpa.md` is the **general business-to-business DPA**. It is complete for any Customer and does not repeat Student Data rules.
- Part B of `student-privacy-notice.md` is the **Student Data Addendum**. It governs the purposes and limits for Student Data, parent and student access, the 72-hour incident notice, and Student Data deletion. DPA Sections 2, 3, and 5.4 point to it.
- Precedence when documents conflict on a data protection matter (the same six levels appear in Terms Section 2, DPA Section 11, and Part B): (1) the executed agreement or Order Form; (2) any Student Data Privacy Agreement, school-district rider, or state-specific data protection addendum signed with the Customer, and any term that applicable law requires to govern; (3) the Student Data Addendum; (4) the DPA; (5) the Terms of Service; (6) the Privacy Policy and Part A of the Student Privacy Notice.
- The subprocessor list lives only in `subprocessor-directory.md`. Other documents link to it and do not repeat it.
- Root `DPA.md` is a short pointer to `dpa.md`.

## 2. How the files reach the site

- `src/legal/sources.ts` uses `import.meta.glob(["../../docs/legal/*.md", "!../../docs/legal/README.md"], { query: "?raw" })`. Every Markdown file in this folder **except this README** is bundled as a lazy chunk, loaded only when someone opens a legal page. The README is never bundled or routed.
- `src/legal/documents.ts` is the registry (slug, title, path, source file). A new document must be added there and to the route-title map in `src/legal/routeTitles.ts`, or it will not be routable.
- `src/legal/markdown.ts` converts Markdown with `marked`, sanitizes with DOMPurify, rewrites links between documents (`other-doc.md` becomes `/legal/<slug>`), and substitutes tokens. HTML comments are stripped, so `<!-- VERIFY ... -->` notes never appear on the site.
- `src/pages/LegalDocumentPage.vue` renders the result as plain prose and tables. Most `/legal/*` pages are prerendered by `scripts/prerender-public.mjs` and listed in `public/sitemap.xml` (`dpa` is not prerendered yet).
- The bundle budget is tight (`npm run perf:initial`), so keep the markdown libraries inside the lazy page and out of the router.

### `docs/legal-revision-log.md`

[`../legal-revision-log.md`](../legal-revision-log.md) sits **outside** this folder on purpose, so the glob never bundles it and it is never published. It records, per file, what changed and why, the open items, and the cross-document consistency report. Update it whenever a legal document changes.

## 3. Placeholder tokens

Write `[[TOKEN]]` in a document. Values are set in `src/legal/legalTokens.ts`.

- A token with a value renders as that text.
- A token with no value renders as a yellow "pending" mark on the live page, so unfinished text is never mistaken for final text.
- `LEGAL_PENDING_TOKENS` lists the tokens that are deliberately still open (currently none). A unit test allows only those to stay unresolved and fails on any other.

Current tokens: `EFFECTIVE_DATE`, `ENTITY_DESCRIPTION`, `MAILING_ADDRESS`, `GOVERNING_COUNTY`, `DATABASE_REGION`, `BACKUP_LOCATION`, `BACKUP_RETENTION_DAYS`, `ANALYTICS_RETENTION`, `DATA_BREACH_CAP`, `OTHER_DATA_INCIDENT_NOTICE`, and `ERROR_REPORT_RETENTION_DAYS`.

## 4. Editing rules

1. Do not state a fact that is not true of the code or the infrastructure. Check the code first and note the change in the revision log.
2. Use "workspace" (not "tenant"), "Customer Data", and "Student Data".
3. Do not publish internal detail: no storage key names beyond what the cookie notice needs, no endpoint or host names, no thresholds, no vendor configuration.
4. Keep `<!-- VERIFY ... -->` and `<!-- E-DEPENDENCY ... -->` comments for anything unconfirmed. Search for them before publishing: `grep -rn "VERIFY\|E-DEPENDENCY" docs/legal`.
5. After any edit run `npm run build`, `npx vitest run src/legal`, and `npm run perf:initial`.

## 5. Status of unresolved items (checked 2026-11-04)

- **Workspace deletion is not live in production.** The migrations `20261104120000`, `20261104130000`, and `20261104140000` are not applied to the production database, and the deployed `job-worker` predates them. The 30-day recovery and automated purge described in the Terms, DPA, Privacy Policy, and Student Data Addendum depend on both.
- **Backup retention enforced in production (updated 2026-11-27).** Backups run directly on the dedicated Google Cloud VM (`us-west1-b`) with 7-day local encrypted buffer and off-box encrypted storage in Cloudflare R2 (`wnam`) under a 30-day bucket lifecycle expiration rule. Daily restore and RLS verification also runs on the VM. All legacy GitHub Releases and DB/passphrase secrets were purged from `ItemTraxxCo/itemtraxx-backups`; GitHub holds zero Customer Data or backup artifacts.
- **Open tokens:** none. `OTHER_DATA_INCIDENT_NOTICE` is 72 hours and `ERROR_REPORT_RETENTION_DAYS` is 90.
- **Error-report retention is not enforced in production.** No job deletes `client_error_reports` at 90 days; see the revision log.
- **For counsel (wording is now conditional; review before publishing):** the "signed agreement, rider, or addendum" precedence level, the SOPIPA / Ed. Code 49073.1 "to the extent they apply" characterization, the Civil Code 1798.82 "outside limit" framing of the notice periods, DMCA agent registration, and the survival clause in Terms Section 14.
- **Not verified:** subprocessors' own contract terms on model training (ItemTraxx itself uses no AI in production, confirmed 2026-11-04); provider locations for Better Auth, Intercom, Resend, Slack, incident.io, and GitHub (listed as "United States").

## 6. Where the statements come from

| Statement | Evidence |
|---|---|
| Sign-in cookies `__Secure-better-auth.session_token` (up to 7 days), `.two_factor` (10 min), `.better-auth-passkey` (5 min), `__infra-rid` (10 min) | `cloudflare/edge-proxy/src/auth.ts` (`session`, `advanced`, `twoFactor`, `passkey` config) and the installed Better Auth defaults |
| Sessions up to 7 days; passwords of at least 12 characters | `cloudflare/edge-proxy/src/auth.ts` |
| Offline conflicts resolve only on the creating account and device; Quick Return needs a Workspace Admin | `supabase/functions/offline-checkout/index.ts` |
| Emails and incident alerts carry no borrower fields | `cloudflare/edge-proxy/src/{passwordResetDelivery,accountEmailDelivery,observability}.ts`, `supabase/functions/{job-worker,login-notify}/index.ts` |
| Error reports store hashes of a network identifier; always on | `supabase/functions/client-error-report/index.ts`, `src/services/clientErrorReportService.ts` |
| Production database and backup regions | Supabase project `us-west-1`; backup and restore-verification VM zone `us-west1-b`; encrypted backups stored in Cloudflare R2 (`wnam`, 30-day lifecycle expiration); GitHub holds zero Customer Data or backup artifacts |
| No AI or machine-learning provider receives Customer Data | No such integration in `src`, `supabase/functions`, or `cloudflare/edge-proxy/src` |
| Consent cookie names, 1-year duration, cross-tab sync | `src/services/cookieConsentService.ts` |
| Analytics and diagnostics opt-in; replay needs both | `src/services/cookieConsentService.ts`, `src/services/posthogService.ts` |
| Offline pack: 24-hour expiry, encrypted queue, 25 MB cap | `src/services/offlineCheckoutWorkflow.ts`, `supabase/functions/offline-checkout/index.ts` |
| Borrower names, external IDs and optional email addresses are encrypted at rest with a key for each workspace | `src/pages/workspace/admin/Borrowers.vue`, `supabase/functions/crypto-broker/handler.ts`, `cloudflare/sgw/crypto.mjs`, [column retirement migration](../../supabase/migrations/20261126225205_retire_plaintext_borrower_columns.sql) |
| Borrower purge keeps history; 30-day workspace purge and certificate | `supabase/migrations/20261104120000_*.sql`, `20261104130000_*.sql`, `supabase/functions/job-worker/workspacePurge.ts` |
| Acceptance record fields | `supabase/migrations/20261104140000_legal_acceptance_audit_trail.sql` |
| Security headers, HSTS preload | `vercel.json` |

## 7. Sign-in acceptance

The migration snapshots all existing workspace IDs in `private.pre_rollout_legal_workspaces`. Those workspaces, including personal workspaces, stay exempt across new users, primary admin changes and document revisions. The snapshot creates no receipts or paper DPA records.

For workspaces created after the migration, the app checks for pending documents on entry to protected routes. Individuals sign the Terms. The workspace primary admin signs the Terms and DPA together, with a separate receipt per document. A change of primary admin checks the new signer's own receipts.

For rollout, apply the acceptance migrations, mark any signed paper DPAs, deploy the SGW crypto worker and the `legal-acceptance` Edge Function, then release the app. Verify active workspace keys and the existing `ITX_SGW_INTERNAL_SECRET` binding first. If status cannot be checked, the protected page stays closed. If SGW is unavailable, organization signing cannot complete.

### Paper DPA coverage

For rollout, apply `20270102020000_super_workspace_paper_dpa.sql` before deploying `super-workspace-mutate`, then release the Super Admin UI. The function uses the migration for workspace reads, saves and audit logging.

After confirming the signed agreement, open **Super Admin → Workspaces**. Choose **New workspace** or select an existing workspace and choose **Manage → Edit workspace**. Under **Legal**, check **Signed paper DPA on file** and save. Clear the checkbox and save to remove coverage. The checkbox reflects paper agreements only. Workspaces that predate rollout remain exempt either way.

For a manual change with private schema access, set the psql `workspace_id` variable to the workspace UUID and run the following statement.

```sql
insert into private.signed_paper_dpas (workspace_id)
values (:'workspace_id'::uuid) on conflict do nothing;
```

To remove coverage, run `delete from private.signed_paper_dpas where workspace_id = :'workspace_id'::uuid;`. Coverage skips the whole organization prompt, including future versions while coverage is active. Removing it restores normal checks without changing previous receipts.

### Publishing a revision

Register a new row in `public.legal_document_versions` for each changed document. The document type, version and hash cannot be edited in place. Use the canonical route, the date from `src/legal/legalTokens.ts`, a unique version and explicit `required_for_roles` as in `20270101010000_role_aware_legal_acceptance.sql`. Version labels must start with a letter or digit and contain at most 64 ASCII letters, digits, dots, underscores or hyphens.

The newest effective, unretired version per type and role wins. If effective dates match, the latest creation timestamp wins, followed by descending version label. Coordinate activation with the app release. A hash mismatch blocks signing until the browser has the matching content. If a revision goes live during signing, the app checks the pending list again and requires fresh consent to the new version.

Calculate SHA-256 from the UTF-8 Markdown with all tokens resolved, including the final newline. Run from the repository root with Node 24.

```sh
node --input-type=module <<'JS'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { substituteTokens } from './src/legal/legalTokens.ts'
for (const file of ['terms-of-service', 'dpa']) {
  const missing = new Set()
  const source = substituteTokens(readFileSync('docs/legal/' + file + '.md', 'utf8'), missing)
  if (missing.size) throw new Error([...missing].join(', '))
  console.log(file, createHash('sha256').update(source).digest('hex'))
}
JS
```

The `legal-signatory` SGW operation seals the full name and work email together under the workspace key, with the workspace and acceptance UUIDs authenticated. The acceptance table holds ciphertext, nonce, authentication tag and key version. Workspace key revocation makes that evidence unreadable. No signatory decryption route is exposed to the browser.
