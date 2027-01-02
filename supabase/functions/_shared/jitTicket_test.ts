import {
  JIT_TICKET_HEADER,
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
  const exportJwk = async (key: CryptoKey) => JSON.stringify({
    ...await crypto.subtle.exportKey("jwk", key),
    alg: namedCurve === "P-384" ? "ES384" : "ES256",
    kid: "current",
    use: "sig",
  });
  return {
    privateJwk: await exportJwk(pair.privateKey),
    publicJwk: await exportJwk(pair.publicKey),
    privateKey: pair.privateKey,
  };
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
    ws: WORKSPACE_A, scope: "read_only", rsn: "SUP-102", iat, exp }, { privateJwk, publicJwk });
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
    { privateJwk, publicJwk },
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
    { privateJwk, publicJwk },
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
    { privateJwk, publicJwk },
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

const iat = 1_700_000_000;
const claims = {
  jti: TOKEN_JTI, tid: TICKET_ID, sub: ADMIN_ID, ws: WORKSPACE_A,
  scope: "read_only" as const, rsn: "SUP-102", iat, exp: iat + 900,
};

// Sign independently so a disabled issuer cannot mask a verifier regression.
const signedFixture = async (key: CryptoKey, header: Record<string, unknown>) => {
  const encode = (data: string) =>
    btoa(data).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  const head = encode(JSON.stringify({ typ: "itx-jit+jwt", ...header }));
  const payload = encode(JSON.stringify({ iss: "itemtraxx-jit", aud: "itemtraxx-sgw", ...claims }));
  const input = `${head}.${payload}`;
  const hash = (key.algorithm as EcKeyAlgorithm).namedCurve === "P-384" ? "SHA-384" : "SHA-256";
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash }, key, new TextEncoder().encode(input),
  );
  return input + "." + encode(String.fromCharCode(...new Uint8Array(signature)));
};

Deno.test("JIT rejects signed ES256 tickets even with matching or stale public keys", async () => {
  const old = await generateTicketKeyPair("P-256");
  const current = await generateTicketKeyPair();
  const env: Record<string, string> = {
    ITX_JIT_TICKET_PRIVATE_JWK: old.privateJwk,
    ITX_JIT_TICKET_PUBLIC_JWK: old.publicJwk,
    ITX_JIT_TICKET_PREVIOUS_PUBLIC_JWK: old.publicJwk,
    ITX_JIT_TICKET_SIGNER: "ES256",
    ITX_JIT_TICKET_ES384_PRIVATE_JWK: current.privateJwk,
    ITX_JIT_TICKET_ES384_PUBLIC_JWK: current.publicJwk,
  };
  const get = (name: string) => env[name];
  const config = resolveJitVerificationConfig(get);
  const issued = await signJitTicket(claims, resolveJitSigningConfig(get));
  assert((await verifyJitTicketSignature(issued, config, iat * 1000)).ok, "dedicated pair failed");
  for (const kid of [undefined, "current"]) {
    const token = await signedFixture(old.privateKey, { alg: "ES256", kid });
    for (const candidate of [config, old]) {
      const result = await verifyJitTicketSignature(token, candidate, iat * 1000);
      assert(!result.ok && result.reason === "unsupported_algorithm", "ES256 accepted");
    }
  }
  delete env.ITX_JIT_TICKET_ES384_PUBLIC_JWK;
  assert(!resolveJitVerificationConfig(get).publicJwk, "fell back to a retired binding");
});

Deno.test("ES384 tickets require a matching kid, type, algorithm and bounded TTL", async () => {
  const pair = await generateTicketKeyPair();
  const valid = async (token: string) =>
    (await verifyJitTicketSignature(token, pair, iat * 1000)).ok;
  const header = { kid: "current", alg: "ES384" };
  assert(await valid(await signedFixture(pair.privateKey, header)), "fixture must verify");
  for (const change of [
    { kid: undefined }, { kid: "" }, { kid: "wrong" }, { typ: "JWT" },
    ...["none", "HS256", "ES256", "ES512"].map(alg => ({ alg })),
  ]) {
    assert(!await valid(await signedFixture(pair.privateKey, { ...header, ...change })), "bad header");
  }
  assert(!await valid(await signJitTicket({ ...claims, exp: iat + 3601 }, pair)), "excess TTL");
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

Deno.test("JIT refuses missing, mismatched or retired signing and verification keys", async () => {
  const old = await generateTicketKeyPair("P-256");
  const pair = await generateTicketKeyPair();
  const other = await generateTicketKeyPair();
  const token = await signJitTicket(claims, pair);
  const change = (jwk: string, fields: Record<string, unknown>) =>
    JSON.stringify({ ...JSON.parse(jwk), ...fields });
  for (const publicJwk of [
    null, "", old.publicJwk, pair.privateJwk, other.publicJwk,
    ...[{ kid: undefined }, { kid: "wrong" }, { kid: " " }, { alg: "ES256" },
      { alg: undefined }, { use: "enc" }].map(fields => change(pair.publicJwk, fields)),
  ]) {
    const result = await verifyJitTicketSignature(token, { publicJwk }, iat * 1000);
    assert(!result.ok, "invalid verifier accepted");
    let rejected = false;
    try { await prepareJitSigner({ publicJwk, privateJwk: pair.privateJwk }); } catch { rejected = true; }
    assert(rejected, "invalid public key accepted for issuance");
  }
  for (const config of [
    old, { ...pair, privateJwk: null }, { ...pair, privateJwk: pair.publicJwk },
    { ...pair, privateJwk: change(pair.privateJwk, { alg: "ES256" }) },
    { ...pair, privateJwk: change(pair.privateJwk, { kid: "wrong" }) },
    { ...pair, privateJwk: change(pair.privateJwk, { kid: undefined }) },
  ]) {
    let rejected = false;
    try { await prepareJitSigner(config); } catch { rejected = true; }
    assert(rejected, "invalid private key accepted");
  }
});
