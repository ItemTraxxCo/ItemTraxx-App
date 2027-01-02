# Signing keys after the P-256 migration

ItemTraxx issues five-minute RS256 JWTs and ES384 JIT tickets. Both are classical signatures. ES256 is retired for both uses. Production also retired the legacy Supabase JWT secret and the JWT-based anon and service-role keys. Keep API credentials and unrelated signing keys outside this signing procedure.

## Supabase API credentials

The [Better Auth Worker](../../cloudflare/edge-proxy/BUILD.md#better-auth-database-access) requires its dedicated encrypted `SUPABASE_SECRET_KEY`. Keep the active RSA signing binding and SGW credentials intact. Neither is a rollback credential.

Edge Functions read each override independently. Set `ITX_SECRET_KEY` for server access and `ITX_PUBLISHABLE_KEY` for client-scoped access. If an override is absent, use only the `default` entry in the corresponding Supabase-provided JSON map, `SUPABASE_SECRET_KEYS` or `SUPABASE_PUBLISHABLE_KEYS`. For local tests without platform maps, supply disposable modern keys. Omit unused overrides entirely. A blank override, wrong key type or malformed map leaves the corresponding client unavailable. See [Supabase’s migration guide](https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys).

Before deploying Functions, confirm the expected overrides or named defaults in each project. Test trusted ingress, a protected data read and an authenticated Function. Send opaque keys only in `apikey`. Reserve bearer authorization for user JWTs. If checks fail, restore the previous working modern configuration. Never re-enable the old API keys or log credential values.

### Redirect checks

Use the shared `supabase/functions/_shared/supabaseClient.ts` factory for Edge Function SDK clients. It preserves the caller’s headers and requires `redirect: "error"` for SDK requests. Apply the same policy to direct Deno and Node requests carrying credentials, including credentials in payloads and webhook URLs. The [Worker outbound policy](../../cloudflare/edge-proxy/BUILD.md#outbound-redirects) uses manual handling. The separate SGW checks for successful responses before trusting coordinator results.

Test with disposable credentials and loopback destinations. Confirm that a redirected replay claim returns 503 and that a second origin receives no request. Adversarial test processes receive only runtime paths and their own test settings. Keep real application credentials out of the test environment.

## Required configuration

| Component | Required bindings | Checks |
| --- | --- | --- |
| Auth Worker | `BETTER_AUTH_JWT_PRIVATE_JWK`, `BETTER_AUTH_JWT_PUBLIC_JWK` | Match the RSA signer to a public key by unique `kid` and RSA parameters. Production uses RSA-3072. |
| Supabase Functions | `BETTER_AUTH_JWKS_URL`, `BETTER_AUTH_JWT_ISSUER`, `BETTER_AUTH_JWT_AUDIENCE` | Verify RS256, unique matching `kid`, algorithm, signature, expiry, issuer and audience before profile lookup. |
| JIT issuer in Supabase Functions | `ITX_JIT_TICKET_ES384_PRIVATE_JWK`, `ITX_JIT_TICKET_ES384_PUBLIC_JWK` | Require matching EC P-384 JWKs with `alg=ES384` and the same nonempty `kid`. Prove the pair works before alerting or creating a ticket. |
| SGW and JIT verification in Functions | `ITX_JIT_TICKET_ES384_PUBLIC_JWK` | Verify ES384 with SHA-384. Never give SGW the private key. |

Use independent pairs for each environment and purpose. Keep key material in encrypted provider bindings. Never put private keys, raw settings or tokens in files, logs, tickets or command arguments. Record only key IDs, algorithms, timestamps, status codes and counts.

The Worker accepts an RSA public JWK or a JWKS containing only RSA signing keys. It publishes only public parameters at `/api/auth/.well-known/jwks.json`. Preserve the inherited encrypted RSA private binding on deploy. Its retired runner envelope is read only by the private key parser. Keep this compatibility until a separate RSA rotation replaces it with a standalone private JWK. Never restore the runner or extract its contents.

The JIT signer reads only the two dedicated bindings. The former selector and previous-key settings have no effect. Unlabelled tickets fail closed. Keep issuer, audience, type, actor, workspace, scope, expiry, maximum lifetime, clock lead and database revocation checks enabled. A symmetric signing secret would let a verifier mint tickets.

## Deployment and verification

1. Verify the active key IDs, deployed versions and binding names in each target. Confirm that all issuers have switched and that the retired public keys are absent. Stop if an environment still needs a legacy slot. Provision its own dedicated pair before deploying. Staging has no Better Auth proxy, so a staging JIT check cannot prove production JWT behavior.
2. Test with disposable keys. Include an otherwise valid unexpired ES256 signature with its matching public key available to the test. Require rejection even with cached discovery or old environment settings. Check wrong algorithms, missing and mismatched IDs, tampering, expiry, scope, tenant isolation and revocation.
3. Promote the reviewed change through staging, preview and main. Verify the Supabase Functions deployment, the edge proxy and the separate SGW build. Confirm that unchanged provider bindings are preserved. Check the deployed code and traffic allocation independently of CI.
4. Compare normal and fresh Worker discovery with the imported RSA key in [Supabase signing keys](https://supabase.com/docs/guides/auth/signing-keys). Check the ItemTraxx key specifically. Supabase may publish unrelated keys. Verify an authenticated own-row RLS read, denial of foreign rows, trusted Edge Function access, refresh and the super-admin session path. The application checks the JWT before calling Supabase `getClaims()`.
5. In an approved test workspace, use a freshly verified operator and synthetic data. Verify read-only and separately authorized break-glass issuance, alert delivery, access through both verifiers and rejection after immediate revocation. Confirm that read-only tickets cannot perform break-glass operations. Check that no test tickets or failed alert deliveries remain.

## Rotation and recovery

For another RS256 rotation, import the new standby key and publish both RSA public keys under distinct IDs. Allow at least 25 minutes for discovery caches, longer for custom caches. Test both keys through RLS and trusted ingress before changing the signer. Keep the previous key available for rollback until at least 30 minutes after the last old issuance, extending for longer token lifetimes or caches. Revoke only the identified superseded asymmetric key, remove its public entry and recheck after cache expiry.

JIT currently trusts one P-384 key per environment. A future live rotation needs a reviewed overlap mechanism for two distinct ES384 key IDs before switching. Rehearse switch and rollback in isolation. Keep both keys verifiable for at least 70 minutes after the later of the last old issuance and confirmation that all issuers switched. Extend for longer propagation delays. Restart the wait if old issuance resumes. Remove the superseded public key from both verifiers first and prove rejection before retiring its private binding.

After retirement, roll forward with a verified same-algorithm pair. Never reactivate P-256 or deploy a build that depends on a removed key. If a code rollback is necessary, check compatibility with the active encrypted bindings first. Never roll back to a temporary test runner.

The [historical migration procedure](https://github.com/ItemTraxxCo/ItemTraxx-App/blob/1a2195f3c8dc46562b91d5ef9ecb6646fbfb0e19/docs/devops/signing-key-rollover.md) records the original isolated Data API and Edge Function results and the completed transition. Its dual-algorithm instructions are obsolete.
