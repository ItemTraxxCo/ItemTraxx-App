import { sha256Hex } from "./sha256.ts";
import { parseAllowedOrigins } from "./cors.ts";

type RateLimitResult = {
  allowed: boolean;
  retry_after_seconds: number | null;
};

type RateLimitError = {
  message?: string;
} | null;

type TurnstileVerifyResult = {
  success: boolean;
  "error-codes"?: string[];
  action?: string;
  hostname?: string;
};

export const hashString = sha256Hex;

type JsonResponse = (status: number, body: Record<string, unknown>) => Response;

const normalizeScopePart = (value: string, fallback: string, maxLen = 32) => {
  const normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  if (!normalized) {
    return fallback;
  }
  return normalized.slice(0, maxLen);
};

export const resolveClientIp = (req: Request) => {
  const connectingIp = req.headers.get("cf-connecting-ip")?.trim() ?? "";
  if (connectingIp) return connectingIp;

  // Do not trust x-real-ip or x-forwarded-for on public/prelogin handlers unless
  // the upstream proxy chain is explicitly validated. For requests that do not
  // arrive through Cloudflare, fall back to non-IP client fingerprinting instead.
  return "";
};

export type PublicStatusClient = {
  key: string;
};

/**
 * Trusted Worker requests use the edge-provided client IP. Direct unauthenticated
 * requests share one fixed key so they cannot create durable limiter rows by
 * omitting or rotating a client-controlled cookie.
 */
export const resolvePublicStatusClient = (
  request: Request,
  trustedEdgeIngress: boolean,
): PublicStatusClient => {
  if (trustedEdgeIngress) {
    const ip = resolveClientIp(request);
    if (ip) {
      return {
        key: `ip-${normalizeScopePart(ip, "unknown-ip", 24)}`,
      };
    }
  }

  return { key: "global" };
};

export const resolveClientFingerprint = (
  req: Request,
  _origin: string | null,
  options: { trustProxyHeader?: boolean } = { trustProxyHeader: false },
) => {
  const ipCandidate = options.trustProxyHeader === false
    ? ""
    : resolveClientIp(req);

  if (ipCandidate) {
    return `ip-${normalizeScopePart(ipCandidate, "unknown-ip", 24)}`;
  }

  return "unknown-client";
};

export const enforcePreloginRateLimit = async (
  client: any,
  key: string,
  scope: string,
  limit: number,
  windowSeconds: number,
) => {
  const { data, error } = await client.rpc("consume_rate_limit_prelogin", {
    p_key: key,
    p_scope: scope,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });

  if (error) {
    return {
      ok: false as const,
      error: error as RateLimitError,
      retryAfterSeconds: null,
    };
  }

  const result = Array.isArray(data)
    ? ((data[0] as RateLimitResult | undefined) ?? null)
    : ((data as RateLimitResult | null) ?? null);
  if (!result) {
    return {
      ok: false as const,
      error: { message: "Rate limit RPC returned no rows." } as RateLimitError,
      retryAfterSeconds: null,
    };
  }
  if (!result.allowed) {
    return {
      ok: false as const,
      error: null as RateLimitError,
      retryAfterSeconds: result.retry_after_seconds,
    };
  }

  return {
    ok: true as const,
    error: null as RateLimitError,
    retryAfterSeconds: null,
  };
};

/**
 * Apply a stable per-client limit and an independent fixed global budget.
 * Public callers must not be able to mint new buckets by changing a browser
 * supplied header such as User-Agent. The global bucket also caps aggregate
 * work when requests arrive from many addresses.
 */
export const enforcePublicRateLimits = async (
  client: any,
  clientKey: string,
  scope: string,
  perClientLimit: number,
  windowSeconds: number,
  globalLimit: number,
) => {
  const perClient = await enforcePreloginRateLimit(
    client,
    clientKey,
    scope,
    perClientLimit,
    windowSeconds,
  );
  if (!perClient.ok) return perClient;

  return enforcePreloginRateLimit(
    client,
    "global",
    `${scope}:global`,
    globalLimit,
    windowSeconds,
  );
};

export const resolveRateLimitResult = ({
  data,
  error,
  jsonResponse,
  failureStatus = 500,
  failureMessage = "Rate limit check failed",
}: {
  data: unknown;
  error: RateLimitError;
  jsonResponse: JsonResponse;
  failureStatus?: number;
  failureMessage?: string;
}) => {
  if (error) {
    return {
      result: null as RateLimitResult | null,
      response: jsonResponse(failureStatus, { error: failureMessage }),
    };
  }

  const result = Array.isArray(data)
    ? ((data[0] as RateLimitResult | undefined) ?? null)
    : ((data as RateLimitResult | null) ?? null);

  if (!result) {
    return {
      result: null as RateLimitResult | null,
      response: jsonResponse(failureStatus, { error: failureMessage }),
    };
  }

  return {
    result,
    response: null as Response | null,
  };
};

export const verifyTurnstileToken = async (
  token: string,
  remoteIp: string,
  logContext: string,
  expectedAction: string,
) => {
  const normalizedToken = token.trim();
  if (!normalizedToken || normalizedToken.length > 2048) {
    console.error(`${logContext} turnstile token has an invalid length`);
    return false;
  }

  const secret = Deno.env.get("ITX_TURNSTILE_SECRET") ??
    Deno.env.get("ITX_TURNSTILE_SECRET_KEY") ?? "";
  if (!secret) {
    console.error(`${logContext} turnstile secret is not configured`);
    return false;
  }
  const allowedHostnames = new Set(
    parseAllowedOrigins(Deno.env.get("ITX_ALLOWED_ORIGINS"))
      .flatMap((origin) => {
        try {
          const url = new URL(origin);
          return url.protocol === "https:" || url.protocol === "http:"
            ? [url.hostname]
            : [];
        } catch {
          return [];
        }
      }),
  );
  if (!expectedAction.trim() || allowedHostnames.size === 0) {
    console.error(`${logContext} turnstile hostname or action allowlist is not configured`);
    return false;
  }

  const isExpectedVerification = (result: TurnstileVerifyResult) => {
    if (!result.success) return false;
    const actionMatches = result.action === expectedAction;
    const hostnameMatches = Boolean(
      result.hostname && allowedHostnames.has(result.hostname.toLowerCase()),
    );
    if (!actionMatches || !hostnameMatches) {
      console.error(`${logContext} turnstile verification context mismatch`, {
        expectedAction,
        actualAction: result.action ?? null,
        actualHostname: result.hostname ?? null,
      });
      return false;
    }
    return true;
  };
  const submitVerification = async (ip?: string) => {
    const params = new URLSearchParams();
    params.set("secret", secret);
    params.set("response", normalizedToken);
    if (ip) {
      params.set("remoteip", ip);
    }

    const response = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        redirect: "error",
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params.toString(),
      },
    );

    if (!response.ok) {
      console.error(`${logContext} turnstile verification request failed`, {
        status: response.status,
        usedRemoteIp: Boolean(ip),
      });
      return null;
    }

    return (await response.json()) as TurnstileVerifyResult;
  };

  const initialResult = await submitVerification(remoteIp || undefined);
  if (initialResult?.success) return isExpectedVerification(initialResult);

  if (remoteIp) {
    const fallbackResult = await submitVerification();
    if (fallbackResult?.success && isExpectedVerification(fallbackResult)) {
      console.warn(
        `${logContext} turnstile verification succeeded after retry without remote IP`,
      );
      return true;
    }
    if (fallbackResult?.success) return false;
    if (fallbackResult) {
      console.error(`${logContext} turnstile verification failed`, {
        errorCodes: fallbackResult["error-codes"] ?? [],
        retriedWithoutRemoteIp: true,
      });
      return false;
    }
  }

  if (initialResult) {
    console.error(`${logContext} turnstile verification failed`, {
      errorCodes: initialResult["error-codes"] ?? [],
      retriedWithoutRemoteIp: false,
    });
  }
  return false;
};

/**
 * Verify with Cloudflare, then atomically redeem a server-side token
 * fingerprint. The shared database claim protects both public forms even if
 * upstream verification accepts a repeated token.
 */
export const verifyAndConsumeTurnstileToken = async (
  client: any,
  token: string,
  remoteIp: string,
  logContext: string,
  expectedAction: string,
) => {
  const verified = await verifyTurnstileToken(
    token,
    remoteIp,
    logContext,
    expectedAction,
  );
  if (!verified) return false;

  const tokenHash = await sha256Hex(token.trim());
  try {
    const { data, error } = await client.rpc("consume_turnstile_token", {
      p_token_hash: tokenHash,
    });
    if (error) {
      console.error(`${logContext} turnstile replay check failed`);
      return false;
    }
    if (data !== true) {
      console.warn(`${logContext} turnstile token replay rejected`);
      return false;
    }
    return true;
  } catch {
    console.error(`${logContext} turnstile replay check failed`);
    return false;
  }
};
