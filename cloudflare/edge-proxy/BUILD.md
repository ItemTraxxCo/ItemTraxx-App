# Cloudflare Workers Builds

The `itemtraxx-edge-proxy` Worker uses Cloudflare Workers Builds with the
repository root as its root directory. Keep these build settings aligned with
the package layout:

- Build: `cd cloudflare/edge-proxy && npm ci --ignore-scripts && npm run typecheck`
- Production deploy: `cd cloudflare/edge-proxy && npm run deploy`
- Non-production version: `cd cloudflare/edge-proxy && npm run versions:upload`
- `SKIP_DEPENDENCY_INSTALL=1`

The repository's `.nvmrc`, `.node-version`, and GitHub Actions workflows use
Node `24.24.0`. The Cloudflare Workers Builds `NODE_VERSION` setting was last
read back as `24.22.3` on 2026-12-09 and needs a separate dashboard update to
match the repository runtime.

The connected Worker uses `main` as its production branch and has
non-production branch builds enabled. Its non-production Version command runs
`wrangler versions upload`, which uploads a Worker version without promoting it
to the active deployment. The dashboard still offers the one-time Worker
Previews setup; until that switch is made, Cloudflare's legacy preview model
uses production settings for non-production versions.

## Better Auth database access

Provision a separate Supabase secret key named `itemtraxx_edge_auth` for the
production Worker. Store it as an encrypted `SUPABASE_SECRET_KEY` binding only.
It grants service-role access across the project. Never put it in a frontend
environment, a preview-specific test configuration, or a build log.

The Worker requires this dedicated secret. Missing, blank, malformed and
JWT credentials fail closed, including after a successful request has cached
a client. A rejected request never retries with another credential. The proxy uses `SUPABASE_PUBLISHABLE_KEY` and the frontend uses
`VITE_SUPABASE_PUBLISHABLE_KEY`. Only publishable credentials belong in those slots.

Before a release, check the binding names on the target Worker and record its
active version. Verify a fresh sign-in, session lookup and a protected read.
In Supabase Data API logs, check successful `itemtraxx-better-auth-server`
requests using a secret API key with no API-key bearer. Record only statuses
and counts. For rollback, use a known-good build with the working dedicated
secret. Never restore the retired service-role JWT or legacy signing secret.

[SGW](../sgw/README.md) has its own `SGW_SUPABASE_SECRET_KEY` in each environment.
Never copy the Better Auth secret to SGW. Check the active version, traffic
and binding names after a change. A Worker version upload can be newer than
the version receiving traffic.

During the rename, deploy compatibility code first. Rehearse on staging SGW,
then inherit each encrypted binding from its active version under the new name.
Rename the Vercel variable for Preview and Production together. Until the
second release, the previous names are accepted only if the new names are
absent. Roll back to the compatible version before reversing a rename.

## Outbound redirects

Keep `installFetchGuard.ts` first in the Worker entry point. It installs the
outbound policy once per isolate, before Better Auth plugins can capture
`fetch`. Worker subrequests use manual redirect handling. The guard rejects
301, 302, 303, 307 and 308 responses before a request can be replayed or a
proxy can return an upstream redirect to a browser. A 304 remains valid.
Intentional browser navigation, including SSO callbacks, is separate.

Set final HTTPS destinations for email, telemetry, webhooks and database
requests. If an upstream moves, verify its new origin before updating the
configured destination. Never forward a credential to a Location header.
Run `npm run test:security:adversarial` for loopback redirect checks and
`npm run test:integration -- --suite smoke` for the bundled Worker check.
