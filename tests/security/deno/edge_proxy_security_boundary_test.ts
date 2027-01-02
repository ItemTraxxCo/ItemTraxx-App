import { assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import worker from "../../../cloudflare/edge-proxy/src/index.ts";
import { getBetterAuth } from "../../../cloudflare/edge-proxy/src/auth.ts";

const executionContext = { waitUntil: (_promise: Promise<unknown>) => {} };

const assertJsonError = async (
  response: Response,
  status: number,
  error: string,
) => {
  if (response.status !== status) {
    throw new Error(`Expected HTTP ${status}, received ${response.status}`);
  }
  const payload = await response.json();
  if (JSON.stringify(payload) !== JSON.stringify({ error })) {
    throw new Error(
      `Expected { error: ${JSON.stringify(error)} }, received ${
        JSON.stringify(payload)
      }`,
    );
  }
};

Deno.test("Security: unauthenticated privileged RPC requests return HTTP 401", async () => {
  const response = await worker.fetch(
    new Request("https://edge.itemtraxx.com/rest/v1/rpc/consume_rate_limit", {
      headers: { origin: "https://itemtraxx.com" },
    }),
    {
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture",
    },
    executionContext,
  );

  await assertJsonError(response, 401, "Unauthorized");
});

// A fully configured Better Auth instance, so a 401 below comes from session
// resolution rejecting the credential rather than from missing configuration
// (getBetterAuth throws without these values and the proxy maps that to 401).
const configuredBetterAuthEnv = async () => {
  const { privateKey, publicKey } = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 3072, hash: "SHA-256", publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ["sign", "verify"],
  );
  const privateJwk = {
    ...await crypto.subtle.exportKey("jwk", privateKey),
    kid: "itx-security-boundary-test",
    alg: "RS256",
  };
  return {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-test-key",
    SUPABASE_SECRET_KEY: "sb_secret_test-only",
    BETTER_AUTH_URL: "https://edge.itemtraxx.com",
    BETTER_AUTH_SECRET: "security-boundary-test-secret-0123456789abcdef",
    BETTER_AUTH_TRUSTED_ORIGINS: "https://itemtraxx.com",
    BETTER_AUTH_JWT_ISSUER: "https://edge.itemtraxx.com",
    BETTER_AUTH_JWT_AUDIENCE: "authenticated",
    BETTER_AUTH_JWT_PRIVATE_JWK: JSON.stringify(privateJwk),
    BETTER_AUTH_JWT_PUBLIC_JWK: JSON.stringify({
      ...await crypto.subtle.exportKey("jwk", publicKey),
      kid: privateJwk.kid,
    }),
    BETTER_AUTH_PASSKEY_RP_ID: "itemtraxx.com",
    BETTER_AUTH_PASSKEY_ORIGIN: "https://itemtraxx.com",
  };
};

Deno.test("Security: Better Auth refreshes cached clients on rotation and rejects missing credentials", async () => {
  const env = await configuredBetterAuthEnv();
  const auth = (key?: string) => getBetterAuth({
    ...env, SUPABASE_SECRET_KEY: key,
  } as Parameters<typeof getBetterAuth>[0]);
  const first = auth("sb_secret_first_same-end");
  if (first !== auth("sb_secret_first_same-end")) throw new Error("Client cache miss");
  const second = auth("sb_secret_second_same-end");
  if (first === second) throw new Error("Stale Better Auth client");
  assertThrows(() => auth(), Error, "configuration is missing");
  assertThrows(() => auth("test.legacy.jwt"), Error, "Invalid Better Auth");
  if (second !== auth("sb_secret_second_same-end")) throw new Error("Valid cache entry was lost");
  if (second === auth("sb_secret_first_same-end")) throw new Error("Stale Better Auth client after rotation");
});

Deno.test("Security: forged bearer tokens and session cookies cannot reach protected Data API routes", async () => {
  const env = await configuredBetterAuthEnv();
  // Positive control: configuration is complete, so the auth layer is live.
  getBetterAuth(env as Parameters<typeof getBetterAuth>[0]);

  const forgedToken = "forged-service-role-token";
  const originalFetch = globalThis.fetch;
  const outbound: Array<{ url: string; authorization: string | null }> = [];
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    outbound.push({
      url: request.url,
      authorization: request.headers.get("authorization"),
    });
    // Any session/user lookup the auth layer performs finds nothing.
    return Promise.resolve(
      Response.json([], { headers: { "content-type": "application/json" } }),
    );
  }) as typeof fetch;

  const send = (headers: Record<string, string>) =>
    worker.fetch(
      new Request("https://edge.itemtraxx.com/rest/v1/profiles?select=id", {
        headers: { origin: "https://itemtraxx.com", ...headers },
      }),
      env,
      executionContext,
    );

  try {
    // Baseline: an anonymous caller is rejected.
    await assertJsonError(await send({}), 401, "Unauthorized");
    // A forged bearer must be indistinguishable from no credential at all.
    await assertJsonError(
      await send({ authorization: `Bearer ${forgedToken}` }),
      401,
      "Unauthorized",
    );
    // A forged (unsigned/mis-signed) Better Auth session cookie is rejected.
    for (
      const cookieName of [
        "__Secure-better-auth.session_token",
        "better-auth.session_token",
      ]
    ) {
      await assertJsonError(
        await send({ cookie: `${cookieName}=${forgedToken}.forged-signature` }),
        401,
        "Unauthorized",
      );
    }

    const protectedUpstream = outbound.filter(({ url }) =>
      new URL(url).pathname === "/rest/v1/profiles"
    );
    if (protectedUpstream.length !== 0) {
      throw new Error(
        `Forged credential reached the protected upstream: ${
          protectedUpstream.map(({ url }) => url).join(", ")
        }`,
      );
    }
    const forwardedForgery = outbound.filter(({ authorization }) =>
      authorization?.includes(forgedToken)
    );
    if (forwardedForgery.length !== 0) {
      throw new Error(
        `Forged credential was forwarded upstream: ${
          forwardedForgery.map(({ url }) => url).join(", ")
        }`,
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test("Security: removed legacy session endpoints return indistinguishable HTTP 404 errors", async () => {
  for (const action of ["exchange", "refresh", "me", "logout"]) {
    const response = await worker.fetch(
      new Request(`https://edge.itemtraxx.com/auth/session/${action}`, {
        method: action === "me" ? "GET" : "POST",
        headers: { origin: "https://itemtraxx.com" },
      }),
      {
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture",
      },
      executionContext,
    );

    await assertJsonError(response, 404, "Not found");
  }
});

Deno.test("Better Auth signs with the configured key and publishes only public RSA fields", async () => {
  const env = await configuredBetterAuthEnv();
  const rsa = JSON.parse(env.BETTER_AUTH_JWT_PUBLIC_JWK);
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"],
  );
  const ec = { ...await crypto.subtle.exportKey("jwk", pair.publicKey), kid: "old" };
  const oldPrivate = { ...await crypto.subtle.exportKey("jwk", pair.privateKey), kid: ec.kid };
  const configured = {
    ...env,
    BETTER_AUTH_JWT_PUBLIC_JWK: JSON.stringify({
      keys: [{ ...rsa, d: "excluded", p: "excluded", extra: "excluded" }],
    }),
  };
  const response = await worker.fetch(
    new Request(env.BETTER_AUTH_URL + "/api/auth/.well-known/jwks.json"),
    configured, executionContext,
  );
  if (!response.ok) throw new Error("JWKS route unavailable");
  const { keys } = await response.json();
  if (keys.length !== 1 || keys[0].alg !== "RS256" || keys[0].kid !== rsa.kid ||
    Object.keys(keys[0]).sort().join() !== "alg,e,kid,kty,n,use") {
    throw new Error("Invalid public projection");
  }

  const getAuth = (config: typeof env) => getBetterAuth(config as Parameters<typeof getBetterAuth>[0]);
  // Match the Node crypto export used by the retired runner.
  const { kty, n, e, d, p, q, dp, dq, qi, alg, kid } = JSON.parse(env.BETTER_AUTH_JWT_PRIVATE_JWK);
  const inherited = {
    expiry: Date.now() - 1000, admin: "excluded", api: "excluded", device: "excluded", reference: "excluded",
    key: { kty, n, e, d, p, q, dp, dq, qi, alg, kid, use: "sig" },
  };
  const [key] = keys;
  for (const privateRaw of [env.BETTER_AUTH_JWT_PRIVATE_JWK, JSON.stringify(inherited)]) {
    const auth = getAuth({ ...configured, BETTER_AUTH_JWT_PRIVATE_JWK: privateRaw });
    const { token } = await auth.api.signJWT({ body: { payload: { sub: "rsa-user" } } });
    const [header, body, signature] = token.split(".");
    const bytes = (part: string) => Uint8Array.from(
      atob(part.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0),
    );
    const parsed = JSON.parse(new TextDecoder().decode(bytes(header)));
    if ([header, body].some(part => new TextDecoder().decode(bytes(part)).includes("excluded"))) {
      throw new Error("Unexpected runner metadata in token");
    }
    if (parsed.alg !== key.alg || parsed.kid !== key.kid || parsed.typ !== "JWT") {
      throw new Error("Signer does not match published key");
    }
    const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    const pub = await crypto.subtle.importKey("jwk", key, algorithm, false, ["verify"]);
    if (!await crypto.subtle.verify(algorithm, pub, bytes(signature), new TextEncoder().encode(header + "." + body))) {
      throw new Error("Invalid Better Auth signature");
    }
  }
  for (const invalid of [
    ...[
      { ...inherited, expiry: Date.now() + 60000 },
      { ...inherited, expiry: "invalid" },
      { ...inherited, key: oldPrivate },
      { ...inherited, ...oldPrivate },
      { key: inherited.key },
      { ...inherited, key: { ...inherited.key, kid: "old" } },
      { ...inherited, key: { ...inherited.key, n: "g" + n.slice(1, -1) } },
      { ...inherited, key: { ...inherited.key, alg: "HS256" } },
      { ...inherited, key: { ...inherited.key, d: undefined } },
      { ...inherited, key: { ...inherited.key, key: inherited.key } },
    ].map(value => ({ ...configured, BETTER_AUTH_JWT_PRIVATE_JWK: JSON.stringify(value) })),
    { ...env, BETTER_AUTH_JWT_PUBLIC_JWK: JSON.stringify({ keys: [rsa, rsa] }) },
    { ...env, BETTER_AUTH_JWT_PUBLIC_JWK: JSON.stringify({ keys: [rsa, ec] }) },
    ...[undefined, "ES256"].map(alg => ({
      ...env,
      BETTER_AUTH_JWT_PRIVATE_JWK: JSON.stringify({ ...oldPrivate, alg }),
      BETTER_AUTH_JWT_PUBLIC_JWK: JSON.stringify({ ...ec, alg }),
    })),
    ...["none", "HS256", "ES256", "RS384"].map(alg => ({
      ...env,
      BETTER_AUTH_JWT_PRIVATE_JWK: JSON.stringify({ ...JSON.parse(env.BETTER_AUTH_JWT_PRIVATE_JWK), alg }),
    })),
  ]) {
    let rejected = false;
    try { getAuth(invalid); } catch { rejected = true; }
    if (!rejected) throw new Error("Invalid signer configuration accepted");
  }
  const rsaOnly = getAuth({ ...env, BETTER_AUTH_JWT_PRIVATE_JWK: JSON.stringify(inherited) });
  const signed = await rsaOnly.api.signJWT({ body: { payload: { sub: "after-retirement" } } });
  if (!signed.token) throw new Error("Inherited signer unavailable after ES256 removal");
});
