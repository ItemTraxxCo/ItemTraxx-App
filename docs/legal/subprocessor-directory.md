# ItemTraxx Subprocessor Directory

**Last updated:** January 1, 2027\
**Provider:** [[ENTITY_DESCRIPTION]] ("ItemTraxx," "we," "us")  
**Contact:** privacy@itemtraxx.com

ItemTraxx uses the service providers below to deliver the Service. This directory lists every provider that may process personal information on behalf of ItemTraxx and its customers, what it does, and what information it can receive. It covers Customer Data across customer workspaces (such as asset records, borrower and checkout history, and account data for administrators and users). It supports the commitments in our [Privacy Policy](privacy-policy.md), [Student Privacy Notice and FERPA / SOPIPA Compliance Addendum](student-privacy-notice.md), and customer [Data Processing Addendum](dpa.md).

For educational customers subject to FERPA, SOPIPA, or related student privacy standards, our [Student Privacy Notice and FERPA / SOPIPA Compliance Addendum](student-privacy-notice.md) also applies. In those workspaces, Supabase, Cloudflare, and Google Cloud are the only subprocessors authorized to store or process Student Data. We design alerts, telemetry, and error logs to exclude borrower and student records. Please do not include borrower or student personal information in support messages or voluntary survey responses.

## 1. Subprocessors

| Vendor | Purpose | Data transferred | Location |
|---|---|---|---|
| **Supabase** | Database, server functions, and file storage | All workspace data, including Student Data, staff and account data, support attachments, and error reports | [[DATABASE_REGION]] |
| **Cloudflare** | Network delivery, DNS, security, workspace encryption key management, and private storage of encrypted database backups for disaster recovery | Request traffic in transit (including Student Data when staff use the app), request metadata such as IP address, URL, and headers, wrapped workspace encryption keys, and encrypted copies of the production database | Global edge network (encrypted backups stored in [[BACKUP_LOCATION]]) |
| **Google Cloud** | Runs the scheduled database backup and restore-verification jobs for disaster recovery | Copies of the data held in Supabase, including Student Data, while a backup is created, encrypted, verified, and briefly retained in encrypted form | [[BACKUP_LOCATION]] |
| **Vercel** | Web application hosting and, with consent, web analytics | Request metadata; page-view and page-speed data | Global edge network |
| **Better Auth, Inc.** | Sign-in security services | Sign-in event data such as email, IP address, and device signals | United States |
| **PostHog** | Security monitoring, product analytics, diagnostics, and optional surveys | Server-side security telemetry, voluntary survey responses, and, with the relevant consent, product usage, browser exceptions, diagnostic logs, and masked session replays | United States |
| **Intercom** | Customer support messaging | IP address, device metadata, cookies; for signed-in users, name, email address, and support messages | United States |
| **Resend** | Transactional and support email | Staff and administrator email addresses and names, the content of sign-in, invitation, password-reset, verification, and notification emails, and delivery status; no borrower data | United States |
| **Slack** | Internal notifications and team coordination | System status and deployment updates, technical error summaries, request and workspace IDs, support and sales notifications, and voluntary survey feedback | United States |
| **incident.io** | Security and availability alerts and incident response | Technical issue summaries, system events, request IDs, pseudonymous identifiers, infrastructure monitoring alerts, and incident records | European Union |

## 2. Tools that do not receive customer data

Our source control, build, operational-health, and security tools (such as GitHub's code repositories and build/monitoring service, and Aikido Security for code analysis, cloud configuration scanning, and penetration testing) receive source code, dependency information, and non-customer operational metadata, not Customer Data or Student Data. A customer's own identity provider, if it uses single sign-on, is the customer's vendor, not ours

## 3. Changes to this directory

1. **Notice.** At least **30 days before** we add or replace a provider that will process Student Data or other customer personal information, we email the customer's workspace administrators and update this directory. Notices go to the administrator email addresses on file; to have notices also sent to another address, email privacy@itemtraxx.com.
2. **Objection.** A customer may object in writing to privacy@itemtraxx.com within the notice period on reasonable data-protection grounds. We will work with the customer in good faith. If we cannot resolve the objection, the customer may terminate the affected service and receive a refund of prepaid fees for the remaining term.
3. **Emergency replacement.** If we must replace a provider immediately to protect security or continuity, we will notify customers as soon as practicable and the same objection right applies.
4. **Removals.** We update this directory when a provider is removed.

## 4. Change log

| Date | Change |
|---|---|
| November 4, 2026 | Initial publication of this directory. |
| November 27, 2026 | Moved encrypted database backup storage from GitHub to Cloudflare (US-West); moved automated restore verification to the dedicated Google Cloud backup host; removed GitHub from the subprocessor list (GitHub no longer receives or stores Customer Data or Student Data). |
| January 1, 2027 | Clarified how PostHog, Slack, and incident.io handle diagnostics, notifications, and voluntary survey feedback. No providers were added or replaced. |
