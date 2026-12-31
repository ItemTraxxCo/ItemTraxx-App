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

Keep the encrypted `SUPABASE_SERVICE_ROLE_KEY` available during migration.
Record the active Worker version before adding the new binding. Verify a
read on the `better_auth` schema with the dedicated key, then check session
access and the `itemtraxx-better-auth-server` Data API logs after deployment.
Expect successful secret-key requests with no legacy bearer. A malformed
binding or rejected request fails closed. To roll back, restore the recorded
Worker version without the new binding and verify session access again.
An empty value does not select rollback. Leave the legacy API keys and JWT
secret enabled until a separate retirement review.
