# Signing keys after the P-256 migration

ItemTraxx issues five-minute RS256 JWTs and ES384 JIT tickets. Both are classical signatures. ES256 is retired for both uses. Never revoke or change the legacy Supabase JWT secret, API keys or unrelated signing keys during this procedure.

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
