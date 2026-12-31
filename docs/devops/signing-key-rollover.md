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

### Preserve the encrypted original pair

Use the same slot names on Functions and SGW. Only Functions receives private bindings or the signer selector. Leave optional settings absent until their step. An empty selector fails closed. A standalone pair, including an existing P-384 deployment, keeps working with no new settings.

| Setting | Initial state | Overlap | After retirement |
| --- | --- | --- | --- |
| `ITX_JIT_TICKET_PUBLIC_JWK` | Original P-256 | Unchanged | Absent |
| `ITX_JIT_TICKET_PRIVATE_JWK` | Original P-256 | Unchanged | Remove after rollback closes |
| `ITX_JIT_TICKET_ES384_PUBLIC_JWK` | Absent | New P-384 | Keep |
| `ITX_JIT_TICKET_ES384_PRIVATE_JWK` | Absent | New P-384 | Keep |
| `ITX_JIT_TICKET_SIGNER` | Absent | ES256, then ES384 | ES384 |

1. Record the current SGW version and verify the original pair is present on Functions and only the public binding is on SGW. Confirm that `ITX_JIT_TICKET_PREVIOUS_PUBLIC_JWK` and the three new bindings are absent. Stop on a mixed layout. Never extract or overwrite the encrypted originals. Generate an independent P-384 pair with matching unique `kid` and `alg=ES384`. Keep private material exclusively in memory during provisioning and in the issuer's encrypted secret store.
2. Rehearse publication, switch, rollback, re-switch and removal with isolated keys. Deploy the compatible SGW and all Functions consumers, including `super-borrower-mutate`, `super-item-mutate`, `super-logs-query` and `super-ops`, with the original bindings unchanged. Verify the deployed builds and a controlled existing ES256 ticket through both verifiers.
3. Set `ITX_JIT_TICKET_SIGNER=ES256` on Functions first. Confirm old issuance. Add the dedicated ES384 public binding on both sides, confirm propagation, then add the dedicated ES384 private binding on Functions only. Keep the selector at ES256. Confirm the originals are unchanged. Verify kid-less ES256 and controlled ES384 tickets against active test records through both verifiers. Check actor, workspace, scope, expiry, database revocation and denial of break-glass operations to read-only tickets. Use only an approved test workspace and authorized operator. Stop on any discrepancy.
4. Change only `ITX_JIT_TICKET_SIGNER` to `ES384`. Verify new read-only and approved break-glass issuance, matching key ID, audit delivery and revocation through both verifiers. Confirm a still-valid ES256 ticket remains usable. Record the last ES256 issuance and the time all issuers switched. Do not redeploy single-slot code during the overlap.
5. Wait at least **70 minutes** from the later of those timestamps. This covers the 60-minute maximum lifetime and clock lead. Extend for any longer cache or propagation interval. Restart after any further ES256 issuance. Confirm no old issuance or outstanding old tickets before closing rollback. Remove only the original `ITX_JIT_TICKET_PUBLIC_JWK` on both sides. Confirm new ES384 success and ES256 rejection on each verifier, including an unexpired old ticket in isolation. Retire the original private binding only after successful checks and closure of the rollback window. Keep both dedicated ES384 bindings and the selector.

**Rollback before retirement.** Verify the original public binding on both sides and old-ticket acceptance, then change only the selector to `ES256`. Confirm ES256 issuance and both verification paths. Keep the new pair and ES384 verification available for at least 70 minutes after the last ES384 issuance, longer for caches. For a complete revert remove the dedicated public bindings and dedicated private binding only after that interval, then unset the selector last. If the original pair is incomplete, do not select it. After retirement roll forward with a new pair.

## Local evidence and cleanup

The isolated check used Supabase Postgres 17.11.0.004, GoTrue v2.197.0, PostgREST v13.0.7 and Edge Runtime v1.83.0. GoTrue loaded throwaway private JWKs. Its public JWKS configured PostgREST and the test function. Two different authenticated subjects queried a two-row table with an `auth.uid() = id` policy. The function verified the signature, issuer and audience and forwarded the bearer to the same RLS query. The 3072-bit check ran before edits and again using the Worker signer and shared verifier. A separate run with the new code confirmed the 2048-bit fallback.

| Probe | Both trusted, Data API / Function | RSA only, Data API / Function |
| --- | --- | --- |
| Old ES256 | 200 / 200, own row only | 401 / 401 |
| New RS256, 3072 or 2048 bits | 200 / 200, own row only | 200 / 200, own row only |
| Tampered signature | 401 / 401 | 401 / 401 |

This exercised fresh local processes. Hosted import validation, cache propagation and the hosted gateway were outside the test. ItemTraxx config sets `verify_jwt = false` for the relevant handlers. In-function JWT verification and the RLS query are essential. The separate integration suite runs the Worker and Deno functions with the Worker JWKS. Supabase JS 2.121.0 supports both algorithms in `getClaims()`, tested against a synthetic JWKS. The Better Auth custom signer and its `keyPairConfig` use the same algorithm. Neither proxy needs a signing algorithm setting.

After both rollback windows close, remove the ES256 branches in `cloudflare/edge-proxy/src/auth/jwtKeys.ts`, `supabase/functions/_shared/externalAuth.ts`, `supabase/functions/_shared/jitTicket.ts` and `cloudflare/sgw/worker.mjs`. Remove the old JIT slots, selector and legacy header exception while preserving the active dedicated P-384 bindings, and convert rollover success tests to permanent rejection tests.
