import {
  JIT_TICKET_HEADER,
  type JitVerificationConfig,
  prepareJitSigner,
  requireValidJitTicket,
  resolveJitSigningConfig,
  resolveJitVerificationConfig,
  signJitTicket,
  verifyJitTicketSignature,
} from "./jitTicket.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const generateTicketKeyPair = async (namedCurve = "P-384") => {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve },
    true,
    ["sign", "verify"],
  );
  const privateJwk = JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey));
  const publicJwk = JSON.stringify(await crypto.subtle.exportKey("jwk", pair.publicKey));
  return { privateJwk, publicJwk };
};

const ADMIN_ID = "10000000-0000-4000-8000-000000000001";
const WORKSPACE_A = "20000000-0000-4000-8000-000000000001";
const WORKSPACE_B = "20000000-0000-4000-8000-000000000002";
const TICKET_ID = "30000000-0000-4000-8000-000000000001";
const TOKEN_JTI = "40000000-0000-4000-8000-000000000001";

Deno.test("JIT verifier enforces the 30 second issuer lead and strict expiry", async () => {
  const { privateJwk, publicJwk } = await generateTicketKeyPair();
  const iat = 1_700_000_000;
  const exp = iat + 900;
  const token = await signJitTicket({ jti: TOKEN_JTI, tid: TICKET_ID, sub: ADMIN_ID,
    ws: WORKSPACE_A, scope: "read_only", rsn: "SUP-102", iat, exp }, { privateJwk });
  for (const secondsBefore of [0, 29, 30]) {
    assert((await verifyJitTicketSignature(token, { publicJwk }, (iat - secondsBefore) * 1000)).ok,
      `issuer lead of ${secondsBefore}s should be accepted`);
  }
  const future = await verifyJitTicketSignature(token, { publicJwk }, (iat - 30) * 1000 - 1);
  assert(!future.ok && future.reason === "issued_in_future", "lead above 30s must be rejected");
  assert((await verifyJitTicketSignature(token, { publicJwk }, exp * 1000 - 1)).ok, "before expiry");
  const expired = await verifyJitTicketSignature(token, { publicJwk }, exp * 1000);
  assert(!expired.ok && expired.reason === "expired", "expiry must be strict");
});

Deno.test("ES384 signed JIT ticket verifies before expiry and rejects at T and T+1s", async () => {
  const { privateJwk, publicJwk } = await generateTicketKeyPair();
  const iat = 1_700_000_000;
  const exp = iat + 900;
  const token = await signJitTicket(
    {
      jti: TOKEN_JTI,
      tid: TICKET_ID,
      sub: ADMIN_ID,
      ws: WORKSPACE_A,
      scope: "read_only",
      rsn: "SUP-102",
      iat,
      exp,
    },
    { privateJwk },
  );

  const atBefore = await verifyJitTicketSignature(token, { publicJwk }, (exp - 1) * 1000);
  assert(atBefore.ok === true, "expected ticket valid at T-1s");
  assert(atBefore.claims.ws === WORKSPACE_A, "workspace claim mismatch");

  const atExact = await verifyJitTicketSignature(token, { publicJwk }, exp * 1000);
  assert(atExact.ok === false && atExact.reason === "expired", "expected rejection at T");

  const atAfter = await verifyJitTicketSignature(token, { publicJwk }, (exp + 1) * 1000);
  assert(atAfter.ok === false && atAfter.reason === "expired", "expected rejection at T+1s");
});

Deno.test("tampered JIT ticket signature is rejected", async () => {
  const { privateJwk, publicJwk } = await generateTicketKeyPair();
  const iat = 1_700_000_000;
  const exp = iat + 900;
  const token = await signJitTicket(
    {
      jti: TOKEN_JTI,
      tid: TICKET_ID,
      sub: ADMIN_ID,
      ws: WORKSPACE_A,
      scope: "read_only",
      rsn: "SUP-102",
      iat,
      exp,
    },
    { privateJwk },
  );

  const [header, , sig] = token.split(".");
  const tamperedPayload = btoa(
    JSON.stringify({
      iss: "itemtraxx-jit",
      aud: "itemtraxx-sgw",
      jti: TOKEN_JTI,
      tid: TICKET_ID,
      sub: ADMIN_ID,
      ws: WORKSPACE_A,
      scope: "break_glass",
      rsn: "SUP-102",
      iat,
      exp,
    }),
  ).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

  const result = await verifyJitTicketSignature(
    `${header}.${tamperedPayload}.${sig}`,
    { publicJwk },
    (iat + 10) * 1000,
  );
  assert(result.ok === false && result.reason === "invalid_signature", "tampered scope should fail");
});

Deno.test("requireValidJitTicket enforces scope, workspace isolation, and DB revocation", async () => {
  const { privateJwk, publicJwk } = await generateTicketKeyPair();
  const iat = 1_700_000_000;
  const exp = iat + 900;
  const token = await signJitTicket(
    {
      jti: TOKEN_JTI,
      tid: TICKET_ID,
      sub: ADMIN_ID,
      ws: WORKSPACE_A,
      scope: "read_only",
      rsn: "SUP-200",
      iat,
      exp,
    },
    { privateJwk },
  );

  const deniedEvents: Array<Record<string, unknown>> = [];
  let dbActive = true;
  const adminClient = {
    rpc: (name: string, args: Record<string, unknown>) => {
      if (name === "append_jit_audit_log") {
        deniedEvents.push(args);
        return Promise.resolve({ data: crypto.randomUUID(), error: null });
      }
      if (name === "verify_jit_support_ticket") {
        return Promise.resolve({ data: dbActive, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
  };

  const makeReq = (withToken = true) =>
    new Request("https://example.test/functions/v1/super-borrower-mutate", {
      method: "POST",
      headers: withToken ? { [JIT_TICKET_HEADER]: token } : {},
    });

  // Missing ticket -> 403
  const missing = await requireValidJitTicket({
    req: makeReq(false),
    adminClient,
    actorId: ADMIN_ID,
    workspaceId: WORKSPACE_A,
    requiredScope: "read_only",
    action: "list",
    verificationConfig: { publicJwk },
    nowMs: (iat + 5) * 1000,
  });
  assert(missing.ok === false && missing.status === 403, "missing ticket must fail closed with 403");

  // Read-only ticket cannot trigger break_glass mutation -> 403
  const insufficientScope = await requireValidJitTicket({
    req: makeReq(true),
    adminClient,
    actorId: ADMIN_ID,
    workspaceId: WORKSPACE_A,
    requiredScope: "break_glass",
    action: "create",
    verificationConfig: { publicJwk },
    nowMs: (iat + 5) * 1000,
  });
  assert(
    insufficientScope.ok === false &&
      insufficientScope.status === 403 &&
      insufficientScope.reason === "insufficient_scope",
    "read_only ticket must be blocked for break_glass mutations",
  );

  const wrongActor = await requireValidJitTicket({
    req: makeReq(), adminClient, actorId: crypto.randomUUID(), workspaceId: WORKSPACE_A,
    requiredScope: "read_only", action: "list", verificationConfig: { publicJwk },
    nowMs: (iat + 5) * 1000,
  });
  assert(!wrongActor.ok && wrongActor.reason === "actor_mismatch", "wrong actor must fail");

  // Wrong workspace -> 403
  const wrongWorkspace = await requireValidJitTicket({
    req: makeReq(true),
    adminClient,
    actorId: ADMIN_ID,
    workspaceId: WORKSPACE_B,
    requiredScope: "read_only",
    action: "list",
    verificationConfig: { publicJwk },
    nowMs: (iat + 5) * 1000,
  });
  assert(
    wrongWorkspace.ok === false && wrongWorkspace.reason === "workspace_mismatch",
    "cross-workspace ticket reuse must fail",
  );

  // Valid read_only ticket succeeds while active in DB
  const valid = await requireValidJitTicket({
    req: makeReq(true),
    adminClient,
    actorId: ADMIN_ID,
    workspaceId: WORKSPACE_A,
    requiredScope: "read_only",
    action: "list",
    verificationConfig: { publicJwk },
    nowMs: (iat + 5) * 1000,
  });
  assert(valid.ok === true && valid.claims.tid === TICKET_ID, "valid ticket should pass");

  // Revoked in DB -> immediate 403 before TTL expiry
  dbActive = false;
  const revoked = await requireValidJitTicket({
    req: makeReq(true),
    adminClient,
    actorId: ADMIN_ID,
    workspaceId: WORKSPACE_A,
    requiredScope: "read_only",
    action: "list",
    verificationConfig: { publicJwk },
    nowMs: (iat + 10) * 1000,
  });
  assert(
    revoked.ok === false &&
      revoked.status === 403 &&
      revoked.reason === "revoked_or_expired",
    "revoked ticket must fail immediately before TTL",
  );
  assert(deniedEvents.length === 5, `expected 5 denied audit entries, got ${deniedEvents.length}`);
});

Deno.test("JIT rollover binds each algorithm to its own curve and retires legacy tickets", async () => {
  const old = await generateTicketKeyPair("P-256");
  const next = await generateTicketKeyPair();
  const tagged = (raw: string, kid: string) => JSON.stringify({ ...JSON.parse(raw), kid });
  const current = { publicJwk: tagged(next.publicJwk, "current") };
  const both = { ...current, previousPublicJwk: tagged(old.publicJwk, "previous") };
  const iat = 1_700_000_000;
  const claims = {
    jti: TOKEN_JTI, tid: TICKET_ID, sub: ADMIN_ID, ws: WORKSPACE_A,
    scope: "read_only" as const, rsn: "SUP-102", iat, exp: iat + 900,
  };
  const first = await signJitTicket(claims, old);
  const second = await signJitTicket(claims, { privateJwk: tagged(next.privateJwk, "current") });
  const valid = async (token: string, config: JitVerificationConfig = both) =>
    (await verifyJitTicketSignature(token, config, iat * 1000)).ok;
  assert(await valid(first) && await valid(second), "overlap must accept both");
  assert(!await valid(first, current) && await valid(second, current), "old key must retire");
  assert(!await valid(second, old), "wrong curve");
  assert(!await valid(await signJitTicket(claims, { privateJwk: tagged(next.privateJwk, "wrong") })),
    "wrong kid");
  assert(!await valid(await signJitTicket({ ...claims, exp: iat + 3601 }, next), next), "excess TTL");
  const [, payload, signature] = second.split(".");
  for (const alg of ["none", "HS256", "ES256", "ES512"]) {
    const header = toBase64UrlForTest({ alg, typ: "itx-jit+jwt", kid: "current" });
    assert(!await valid(`${header}.${payload}.${signature}`), "wrong algorithm");
  }
  const bad = JSON.stringify({ ...JSON.parse(next.privateJwk), alg: "ES256" });
  let rejected = false;
  try { await signJitTicket(claims, { privateJwk: bad }); } catch { rejected = true; }
  assert(rejected, "signer must reject conflicting alg and curve");
});

function toBase64UrlForTest(value: unknown) {
  return btoa(JSON.stringify(value)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

Deno.test("encrypted JIT bindings survive publish, flip, rollback, re-flip and retirement", async () => {
  const old = await generateTicketKeyPair("P-256");
  const next = await generateTicketKeyPair();
  const tagged = (raw: string) => JSON.stringify({ ...JSON.parse(raw), kid: "next", alg: "ES384" });
  const env: Record<string, string> = {
    ITX_JIT_TICKET_PRIVATE_JWK: old.privateJwk,
    ITX_JIT_TICKET_PUBLIC_JWK: old.publicJwk,
  };
  const get = (name: string) => env[name];
  const iat = 1_700_000_000;
  const issue = () => signJitTicket({
    jti: TOKEN_JTI, tid: TICKET_ID, sub: ADMIN_ID, ws: WORKSPACE_A,
    scope: "read_only", rsn: "SUP-102", iat, exp: iat + 900,
  }, resolveJitSigningConfig(get));
  const accepts = async (token: string) =>
    (await verifyJitTicketSignature(token, resolveJitVerificationConfig(get), iat * 1000)).ok;
  const first = await issue();
  env.ITX_JIT_TICKET_SIGNER = "ES256";
  env.ITX_JIT_TICKET_ES384_PUBLIC_JWK = tagged(next.publicJwk);
  env.ITX_JIT_TICKET_ES384_PRIVATE_JWK = tagged(next.privateJwk);
  assert(await accepts(first) && await accepts(await issue()), "publish preserves old tickets");
  env.ITX_JIT_TICKET_SIGNER = "ES384";
  const current = await issue();
  const header = (token: string) =>
    JSON.parse(atob(token.split(".")[0].replaceAll("-", "+").replaceAll("_", "/")));
  assert(header(current).alg === "ES384" && header(current).kid === "next", "selected P-384");
  assert(await accepts(current) && await accepts(first), "both verify after switching");
  env.ITX_JIT_TICKET_SIGNER = "ES256";
  const rollback = await issue();
  assert(header(rollback).alg === "ES256" && !("kid" in header(rollback)), "legacy header");
  assert(await accepts(rollback) && await accepts(current), "both verify on rollback");
  env.ITX_JIT_TICKET_SIGNER = "ES384";
  delete env.ITX_JIT_TICKET_PUBLIC_JWK;
  env.ITX_JIT_TICKET_PREVIOUS_PUBLIC_JWK = old.publicJwk;
  assert(!await accepts(first) && !await accepts(rollback), "no fallback to stale previous key");
  delete env.ITX_JIT_TICKET_PRIVATE_JWK;
  assert(await accepts(current) && await accepts(await issue()), "new slot works alone");
});

Deno.test("signer rejects an unrelated private scalar before issuing a ticket", async () => {
  const pair = await generateTicketKeyPair();
  const other = await generateTicketKeyPair();
  let rejected = false;
  try {
    await prepareJitSigner({
      privateJwk: JSON.stringify({
        ...JSON.parse(pair.privateJwk), d: JSON.parse(other.privateJwk).d,
      }),
      publicJwk: pair.publicJwk,
    });
  } catch {
    rejected = true;
  }
  assert(rejected, "matching metadata alone cannot prove a signing pair");
});

Deno.test("split JIT signing fails closed on configuration drift", async () => {
  const old = await generateTicketKeyPair("P-256");
  const next = await generateTicketKeyPair();
  const tagged = (raw: string, kid = "next") => JSON.stringify({ ...JSON.parse(raw), kid });
  const base: Record<string, string> = {
    ITX_JIT_TICKET_SIGNER: "ES384",
    ITX_JIT_TICKET_PRIVATE_JWK: old.privateJwk,
    ITX_JIT_TICKET_PUBLIC_JWK: old.publicJwk,
    ITX_JIT_TICKET_ES384_PUBLIC_JWK: tagged(next.publicJwk),
    ITX_JIT_TICKET_ES384_PRIVATE_JWK: tagged(next.privateJwk),
  };
  for (const override of [
    { ITX_JIT_TICKET_SIGNER: undefined }, { ITX_JIT_TICKET_SIGNER: "" },
    { ITX_JIT_TICKET_SIGNER: "HS256" }, { ITX_JIT_TICKET_ES384_PRIVATE_JWK: undefined },
    { ITX_JIT_TICKET_ES384_PUBLIC_JWK: undefined },
    { ITX_JIT_TICKET_ES384_PRIVATE_JWK: old.privateJwk },
    { ITX_JIT_TICKET_ES384_PUBLIC_JWK: tagged(next.privateJwk) },
    { ITX_JIT_TICKET_ES384_PUBLIC_JWK: tagged(next.publicJwk, "wrong") },
    { ITX_JIT_TICKET_ES384_PUBLIC_JWK: tagged((await generateTicketKeyPair()).publicJwk) },
    { ITX_JIT_TICKET_ES384_PRIVATE_JWK: next.privateJwk, ITX_JIT_TICKET_ES384_PUBLIC_JWK: next.publicJwk },
    { ITX_JIT_TICKET_SIGNER: "ES256", ITX_JIT_TICKET_PRIVATE_JWK: next.privateJwk },
  ]) {
    const env: Record<string, string | undefined> = { ...base, ...override };
    let invalid = false;
    try { resolveJitSigningConfig((key) => env[key]); } catch { invalid = true; }
    assert(invalid, "never silently select another key");
  }
});
