import { importJWK, SignJWT, type JWK, type JWTPayload } from "jose";

const parse = (raw: string) => {
  try {
    return JSON.parse(raw) as JWK & { keys?: JWK[] };
  } catch {
    throw new Error("Invalid Better Auth JWT key configuration");
  }
};

const field = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value === value.trim();

// Older Supabase exports omit alg. Infer only these two key shapes, and
// construct a fresh public JWK so even accidental private fields stay private.
const publicKey = (jwk: JWK) => {
  if (!field(jwk?.kid) || (jwk.use !== undefined && jwk.use !== "sig")) {
    throw new Error("Expected a JWT signing key with a kid");
  }
  const base = { kid: jwk.kid, use: "sig" };
  if (jwk.kty === "RSA" && field(jwk.n) && field(jwk.e) &&
    (jwk.alg === undefined || jwk.alg === "RS256")) {
    return { ...base, kty: "RSA", alg: "RS256", n: jwk.n, e: jwk.e } as const;
  }
  // Rollover and rollback only.
  if (jwk.kty === "EC" && jwk.crv === "P-256" && field(jwk.x) && field(jwk.y) &&
    (jwk.alg === undefined || jwk.alg === "ES256")) {
    return { ...base, kty: "EC", alg: "ES256", crv: jwk.crv, x: jwk.x, y: jwk.y } as const;
  }
  throw new Error("Unsupported or inconsistent Better Auth JWT key");
};

export const publicJwks = (raw: string) => {
  const config = parse(raw);
  const entries = config?.keys === undefined ? [config] : config.keys;
  if (!Array.isArray(entries) || !entries.length) throw new Error("Invalid Better Auth JWKS");
  const keys = entries.map(publicKey);
  if (new Set(keys.map(key => key.kid)).size !== keys.length) {
    throw new Error("Duplicate Better Auth JWT kid");
  }
  return { keys };
};

// Cloudflare can inherit an encrypted binding intact. Accept the retired
// runner's envelope only here, never in discovery or from a request.
const privateKey = (raw: string): JWK => {
  const config = parse(raw);
  if (!config || !Object.hasOwn(config, "key")) return config;
  const { key, expiry } = config as { key?: JWK; expiry?: number };
  if (
    Object.keys(config).sort().join() !== "admin,api,device,expiry,key,reference" ||
    typeof expiry !== "number" || !Number.isSafeInteger(expiry) || expiry <= 0 || expiry > Date.now() ||
    key?.kty !== "RSA" || key.alg !== "RS256" || key.use !== "sig" ||
    !field(key.n) || !/^[g-z0-9_-][A-Za-z0-9_-]{511}$/.test(key.n) || key.e !== "AQAB" ||
    ![key.d, key.p, key.q, key.dp, key.dq, key.qi].every(field) ||
    Object.keys(key).sort().join() !== "alg,d,dp,dq,e,kid,kty,n,p,q,qi,use"
  ) {
    throw new Error("Invalid inherited RSA signing configuration");
  }
  return key;
};

export const supabaseJwtSigner = (privateRaw: string, publicRaw: string) => {
  const jwk = privateKey(privateRaw);
  const expected = publicKey(jwk);
  const published = publicJwks(publicRaw).keys.find(key => key.kid === expected.kid);
  if (!field(jwk.d) || JSON.stringify(published) !== JSON.stringify(expected)) {
    throw new Error("Better Auth JWT signer must match a published public key");
  }
  const { alg, kid } = expected;
  return {
    alg,
    async sign(payload: JWTPayload, header: { typ?: string; cty?: string } = {}) {
      const key = await importJWK(jwk, alg);
      return new SignJWT(payload)
        .setProtectedHeader({ alg, kid, typ: header.typ ?? "JWT", cty: header.cty })
        .sign(key);
    },
  };
};
