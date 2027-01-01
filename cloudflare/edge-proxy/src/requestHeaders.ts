import type { SessionCookies } from "./cookies.ts";

// This private marker is set by withTraceHeaders. It is allowlisted here so
// the marker survives the Worker -> Supabase hop without forwarding arbitrary
// client-controlled headers.
export const TRACE_PARENT_EXPORTED_HEADER = "x-itx-trace-parent-exported";
export const TRACE_PARENT_EXPORTED_VALUE = "false";

export const hasRpcCallerAuth = (request: Request, cookies: SessionCookies) => {
  const authHeader = request.headers.get("Authorization");
  if (authHeader && authHeader.trim()) {
    return true;
  }
  if (cookies.accessToken || cookies.refreshToken) {
    return true;
  }
  return false;
};

type RequestWithCf = Request & {
  cf?: {
    city?: string;
    region?: string;
    regionCode?: string;
    country?: string;
  };
};

const sanitizeGeoHeaderValue = (
  value: string | null | undefined,
  maxLen: number,
) => {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
};

// Bind proxied requests to the Better Auth session resolved by the Worker.
const resolveAuthorization = (
  request: Request,
  sessionAccessToken?: string | null,
) =>
  sessionAccessToken
    ? `Bearer ${sessionAccessToken}`
    : request.headers.get("Authorization");

const applyApproxLocationHeaders = (headers: Headers, request: Request) => {
  const cf = (request as RequestWithCf).cf;
  const city = sanitizeGeoHeaderValue(cf?.city, 80);
  const region = sanitizeGeoHeaderValue(cf?.region ?? cf?.regionCode, 80);
  const country = sanitizeGeoHeaderValue(cf?.country, 80);

  if (city) headers.set("x-itx-geo-city", city);
  if (region) headers.set("x-itx-geo-region", region);
  if (country) headers.set("x-itx-geo-country", country);
};

export const sanitizeRequestHeaders = (
  request: Request,
  publishableKey: string,
  requestId: string,
  functionName: string,
  sessionAccessToken?: string | null,
) => {
  const headers = new Headers();
  headers.set("x-request-id", requestId);
  headers.set("apikey", publishableKey);
  headers.set(
    "Content-Type",
    request.headers.get("Content-Type") ?? "application/json",
  );
  const resolvedAuth = resolveAuthorization(request, sessionAccessToken);
  if (functionName === "super-ops" && resolvedAuth) {
    headers.set("x-itx-user-jwt", resolvedAuth);
    headers.set("Authorization", resolvedAuth);
  } else if (resolvedAuth) {
    headers.set("Authorization", resolvedAuth);
  }
  if (functionName.startsWith("super-")) {
    const jitTicket = request.headers.get("x-itx-jit-ticket")?.trim();
    if (jitTicket && jitTicket.length <= 4096) {
      headers.set("x-itx-jit-ticket", jitTicket);
    }
  }
  const clientInfo = request.headers.get("x-client-info");
  if (clientInfo) headers.set("x-client-info", clientInfo);
  const userAgent = request.headers.get("user-agent");
  if (userAgent) headers.set("user-agent", userAgent);
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) headers.set("x-forwarded-for", forwardedFor);
  const connectingIp = request.headers.get("cf-connecting-ip");
  if (connectingIp) headers.set("cf-connecting-ip", connectingIp);
  const traceparent = request.headers.get("traceparent");
  if (traceparent) headers.set("traceparent", traceparent);
  const tracestate = request.headers.get("tracestate");
  if (tracestate) headers.set("tracestate", tracestate);
  if (
    request.headers.get(TRACE_PARENT_EXPORTED_HEADER) ===
      TRACE_PARENT_EXPORTED_VALUE
  ) {
    headers.set(TRACE_PARENT_EXPORTED_HEADER, TRACE_PARENT_EXPORTED_VALUE);
  }
  applyApproxLocationHeaders(headers, request);
  return headers;
};

export const sanitizeUpstreamHeaders = (
  request: Request,
  publishableKey: string,
  requestId: string,
  sessionAccessToken?: string | null,
) => {
  const headers = new Headers();
  headers.set("x-request-id", requestId);
  headers.set("apikey", publishableKey);
  const contentType = request.headers.get("Content-Type");
  if (contentType) headers.set("Content-Type", contentType);
  const resolvedAuth = resolveAuthorization(request, sessionAccessToken);
  if (resolvedAuth) headers.set("Authorization", resolvedAuth);
  const accept = request.headers.get("accept");
  if (accept) headers.set("accept", accept);
  const prefer = request.headers.get("prefer");
  if (prefer) headers.set("prefer", prefer);
  const range = request.headers.get("range");
  if (range) headers.set("range", range);
  const traceparent = request.headers.get("traceparent");
  if (traceparent) headers.set("traceparent", traceparent);
  const tracestate = request.headers.get("tracestate");
  if (tracestate) headers.set("tracestate", tracestate);
  if (
    request.headers.get(TRACE_PARENT_EXPORTED_HEADER) ===
      TRACE_PARENT_EXPORTED_VALUE
  ) {
    headers.set(TRACE_PARENT_EXPORTED_HEADER, TRACE_PARENT_EXPORTED_VALUE);
  }
  return headers;
};
