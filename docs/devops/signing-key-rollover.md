# Signing key rollover

This is a plan for two independent classical key changes. Neither provides post-quantum protection. Rehearse each in isolation before production. Record only timestamps, key IDs, algorithms, status codes and counts. Keep key material in the approved secret manager. Never put private JWKs, bearer tokens or raw environment values in logs, tickets or shell arguments.

## Better Auth and Supabase

[Supabase signing keys](https://supabase.com/docs/guides/auth/signing-keys) documents RS256 with RSA-2048 and ES256 with P-256. It does not list ES384 or ES512. The local CLI offers ES256 and RS256. Use RSA-3072 if the target import accepts it. Local GoTrue accepted 3072, which does not establish hosted Dashboard limits. If the target rejects that size, generate a fresh RSA-2048 pair and repeat all checks before proceeding.

1. Inventory Supabase signing key states, other issuers, maximum token lifetimes and cache settings. Identify the exact old ItemTraxx ES256 `kid`. Preserve the legacy JWT secret, API keys and unrelated keys throughout. Stop if rotation would inadvertently switch a different issuer without a tested plan. Ensure the existing Worker uses a single public JWK with a matching private key and nonempty `kid`.
2. Generate a separate RS256 key with a new UUID `kid`. In Supabase **JWT Signing Keys**, import the RSA private JWK as **standby**. Confirm the public parameters and `kid` at `/auth/v1/.well-known/jwks.json`. Leave the Worker signing with ES256.
3. Deploy all Edge Functions consuming `_shared/externalAuth.ts` (including indirect imports) and the edge proxy with the current single public JWK first. Confirm the old token still works. Once all Worker versions understand JWKS, set `BETTER_AUTH_JWT_PUBLIC_JWK` to a JSON object with a `keys` array containing the old EC and new RSA **public** JWKs. Each must have a distinct `kid` and matching `alg`. Keep the private binding unchanged. Verify `/api/auth/.well-known/jwks.json` contains both public keys and no private fields.
4. Allow at least 25 minutes after publication, longer than any custom cache. Confirm both discovery endpoints and warm clients see both keys. Use **Rotate keys** to activate RSA in Supabase when the current key is the intended old ES256 key. Confirm ES256 remains trusted as **previously used**. Publication alone is insufficient evidence of acceptance. Respect the Dashboard cooldown between state changes.
5. Before switching the Worker, use controlled short-lived tokens for a reference account with the configured issuer, audience, subject, role and session. Verify each algorithm through the Data API with a separate publishable API key, own-row access and foreign-row denial. Check authenticated Edge Function access, `super-ops` session handling via `auth.getClaims()` and invalid-signature rejection. Keep existing trusted ingress checks enabled. Stop on any failure.
6. Change only `BETTER_AUTH_JWT_PRIVATE_JWK` on the Worker to the matching RSA private JWK. If the only available copy is in an encrypted test binding, follow the recovery procedure below for this step. Verify a fresh login and session refresh produce RS256, the new `kid` and a five-minute lifetime. Exercise both proxy paths, check 401 rates, and confirm unexpired ES256 tokens still work. Check header size and signing latency under normal load.
7. From the **last** ES256 issuance by any issuer, wait at least 30 minutes for five-minute JWTs and roughly 20 minutes of caches plus margin. If other issuers or caches last longer, wait their longest token lifetime plus the longest cache lifetime and margin. Restart the clock if any old signer reappears.
8. Revoke **only the identified old ES256 signing key** in Supabase. Never revoke the legacy JWT secret. Remove that EC key from the Worker public set, keeping RSA. Confirm both discovery endpoints show the expected change, wait out caching again, and check rejection of an old-key probe and success of RSA. In an isolated rehearsal use an otherwise valid old-key token so expiry cannot mask key retention. Retire the old private material after the rollback window.

**Rollback.** Before revocation, keep both public keys available. Restore the old Worker private binding, verify ES256 and leave RSA trusted for its full drain window. To reverse Supabase Auth issuance, move the old key to standby and rotate it back to current. If already revoked, first restore the ES256 key to standby, republish both public keys, wait for propagation, rotate back and prove acceptance before restoring the Worker signer. Never restore a compromised key. Roll forward with a fresh key instead. Avoid reverting to single-key code while either token type is live.

### Recover a tested RSA key within Cloudflare

Use this procedure only after steps 1–5 have passed for the same key pair. Keep both discovery sets unchanged. Never retrieve the binding value, expose a recovery endpoint, or give the Worker a Cloudflare management credential.

1. Record the active dual-key ES256 version and the exact inactive version that passed both authenticated probes. Retain both for rollback. Confirm the probe is off traffic and its authorization window has expired. The expiry limits the test endpoint. It does not expire the RSA key.
2. Promote the compatible signer through main with ES256 still signing. Wait for all production builds to finish. Verify the active version, public keys, ES256 traffic and absence of probe code. If a build retained the unused test binding, drop it from the clean ES256 version first. Pin this clean version for rollback.
3. Use the [Workers version API](https://developers.cloudflare.com/workers/configuration/multipart-upload-metadata/#inherit-bindings) with `deploy=false`. Pin the clean version for the modules, runtime settings and all unchanged bindings. Replace the private binding entry with `type=inherit`, `old_name=ITX_ROLLOVER_PROBE`, `name=BETTER_AUTH_JWT_PRIVATE_JWK` and `version_id` set to the tested runner UUID. Never rely on latest or inherit the runner's code. Do not include a second copy under the probe name.
4. Check the staged version against the clean version. Require matching modules, settings and binding inventory, including exactly one private signer secret. The signer accepts the retired envelope only in the private setting, requires an explicit RS256 RSA-3072 key and checks it against the public set. No other envelope field supplies claims or signing parameters. Stop on any mismatch.
5. Recheck the live deployment and Supabase states for drift, promote the staged version and complete step 6. On failure restore the pinned clean ES256 version with both public keys and stop. Keep compatible code in every subsequent deployment until the next rotation replaces the inherited envelope with a standalone JWK. Preserve the RSA private binding unchanged when updating the public set in step 8.

## JIT support tickets

Use an independent EC P-384 key pair for ES384 with SHA-384. HS256 would let every verifier, including SGW, mint tickets. Keep signing authority with the issuer. The existing database authorization and revocation checks remain mandatory.

1. Generate a fresh pair and assign the same new `kid` to its public and private JWKs. Keep the old P-256 pair available for rollback. Only public keys go to SGW.
2. Deploy the compatible verifier and issuer code with existing bindings unchanged. Include SGW, `super-borrower-mutate`, `super-item-mutate`, `super-logs-query` and `super-ops`. Confirm an existing ticket still works.
3. In both the Functions and SGW environments, copy the old public JWK to `ITX_JIT_TICKET_PREVIOUS_PUBLIC_JWK` **before** setting `ITX_JIT_TICKET_PUBLIC_JWK` to P-384. Confirm propagation on both sides. Verify old tickets, including those without a `kid`, and controlled ES384 tickets backed by active test records. Check actor, workspace, scope, expiry and revocation. A read-only ticket must fail a break-glass operation.
4. Change only `ITX_JIT_TICKET_PRIVATE_JWK` on the issuer to the new private key. Verify new read-only and approved break-glass flows, audit delivery and revocation through both verifiers. Confirm no more ES256 issuance.
5. Wait at least 70 minutes after the last old issuance, covering the 60-minute maximum lifetime and clock lead. Extend this for any longer propagation or cache interval. Remove `ITX_JIT_TICKET_PREVIOUS_PUBLIC_JWK` from both environments. Verify ES384 still succeeds and ES256 fails on each verifier. Retire the old private key after the rollback window.

**Rollback.** Keep both public bindings. If necessary, restore the old public key to the previous slot in both environments first and confirm old-ticket acceptance. Restore the old issuer private binding. Keep P-384 verification available for at least 70 minutes after the last ES384 issuance. For a complete revert, restore the old primary public key on both sides only after that window, then clear the previous slot.

## Local evidence and cleanup

The isolated check used Supabase Postgres 17.11.0.004, GoTrue v2.197.0, PostgREST v13.0.7 and Edge Runtime v1.83.0. GoTrue loaded throwaway private JWKs. Its public JWKS configured PostgREST and the test function. Two different authenticated subjects queried a two-row table with an `auth.uid() = id` policy. The function verified the signature, issuer and audience and forwarded the bearer to the same RLS query. The 3072-bit check ran before edits and again using the Worker signer and shared verifier. A separate run with the new code confirmed the 2048-bit fallback.

| Probe | Both trusted, Data API / Function | RSA only, Data API / Function |
| --- | --- | --- |
| Old ES256 | 200 / 200, own row only | 401 / 401 |
| New RS256, 3072 or 2048 bits | 200 / 200, own row only | 200 / 200, own row only |
| Tampered signature | 401 / 401 | 401 / 401 |

This exercised fresh local processes. Hosted import validation, cache propagation and the hosted gateway were outside the test. ItemTraxx config sets `verify_jwt = false` for the relevant handlers. In-function JWT verification and the RLS query are essential. The separate integration suite runs the Worker and Deno functions with the Worker JWKS. Supabase JS 2.121.0 supports both algorithms in `getClaims()`, tested against a synthetic JWKS. The Better Auth custom signer and its `keyPairConfig` use the same algorithm. Neither proxy needs a signing algorithm setting.

After both rollback windows close, remove the ES256 branches in `cloudflare/edge-proxy/src/auth/jwtKeys.ts`, `supabase/functions/_shared/externalAuth.ts`, `supabase/functions/_shared/jitTicket.ts` and `cloudflare/sgw/worker.mjs`. Remove the previous JIT binding and legacy header exception, and convert rollover success tests to permanent rejection tests.
