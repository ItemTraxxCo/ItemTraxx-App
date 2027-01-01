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
a client. A rejected request never retries with another credential. The
historical `SUPABASE_ANON_KEY` and frontend `VITE_SUPABASE_ANON_KEY` names
carry a modern publishable key. Neither may hold a secret key.

Before a release, check the binding names on the target Worker and record its
active version. Verify a fresh sign-in, session lookup and a protected read.
In Supabase Data API logs, check successful `itemtraxx-better-auth-server`
requests using a secret API key with no API-key bearer. Record only statuses
and counts. For rollback, use a known-good build with the working dedicated
secret. Never restore the retired service-role JWT or legacy signing secret.

Only the **edge proxy** retired its `SUPABASE_SERVICE_ROLE_KEY` binding.
[SGW](../sgw/README.md) still uses that name for a separate modern secret.
Leave it in place. Changing a Cloudflare secret publishes a Worker version.
Check traffic and the remaining bindings after any such change.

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
