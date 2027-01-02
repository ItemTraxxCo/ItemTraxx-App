type EdgeFunctionOptions<TBody> = {
  method?: "GET" | "POST";
  body?: TBody;
  accessToken?: string;
  headers?: Record<string, string>;
  preserveErrorData?: boolean;
  /**
   * Use a CORS-simple request for cookie-authenticated endpoints. This avoids
   * an OPTIONS preflight being challenged by an upstream WAF. The Worker still
   * generates and signs its own request id and enforces the origin, session,
   * and authorization checks. This is enabled by default for cookie requests;
   * set it to false only for an endpoint that explicitly requires a custom
   * request header or JSON content type.
   */
  avoidCorsPreflight?: boolean;
};

type EdgeFunctionResult<TData> = {
  ok: boolean;
  status: number;
  data: TData | null;
  error: string;
  requestId?: string;
};
import { clearAdminVerification, clearAuthState, getAuthState, setSecondaryAuth } from "../store/authState";
import { observeEdgeDowntimePayload } from "../store/edgeDowntime";
import { getEdgeFunctionsBaseUrl } from "./edgeUrls";
import { captureHandledRequestFailure, capturePostHogLog } from "./posthogDiagnostics";
import { createRequestId } from "./requestId";

const EDGE_FUNCTION_TIMEOUT_MS = 10000;
const isTenantDisabledError = (payload: unknown) => {
  const parsed = payload as { error?: string; message?: string } | null;
  const message = (parsed?.error ?? parsed?.message ?? "").toLowerCase();
  return message.includes("workspace disabled") || message.includes("tenant disabled");
};

const requestEdgeFunction = async <TData = unknown, TBody = unknown>(
  functionName: string,
  options: EdgeFunctionOptions<TBody>,
  retryCount = 0,
) => {
  const baseUrl = getEdgeFunctionsBaseUrl();
  if (!baseUrl) {
    return {
      ok: false,
      status: 500,
      data: null,
      error: "Missing configuration. Please contact support.",
    };
  }

  const method = options.method ?? "POST";
  const accessToken = options.accessToken;
  const extraHeaders = options.headers ?? {};
  const hasExtraHeaders = Object.keys(extraHeaders).length > 0;
  const useSimpleCorsRequest = Boolean(
    !accessToken && !hasExtraHeaders && options.avoidCorsPreflight !== false,
  );
  const headers: Record<string, string> = {
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    ...extraHeaders,
  };
  const requestId = createRequestId();
  const startedAt = performance.now();
  if (!useSimpleCorsRequest) headers["x-request-id"] = requestId;
  const requestUrl = new URL(`${baseUrl}/${functionName}`, window.location.origin);
  if (useSimpleCorsRequest) {
    // Query parameters preserve CORS-simple requests while correlating the
    // browser failure with the edge proxy's request logs.
    requestUrl.searchParams.set("itx_request_id", requestId);
  }
  const fetchUrl = baseUrl.startsWith("/")
    ? `${requestUrl.pathname}${requestUrl.search}`
    : requestUrl.toString();
  let body: string | undefined;

  if (options.body !== undefined && method !== "GET") {
    // `text/plain` is a CORS-safelisted content type. The Worker and the
    // function both parse the body as JSON bytes, so this changes only the
    // browser preflight behavior, not the request contract.
    headers["Content-Type"] = useSimpleCorsRequest
      ? "text/plain;charset=UTF-8"
      : "application/json";
    body = JSON.stringify(options.body);
  }

  try {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), EDGE_FUNCTION_TIMEOUT_MS);
    let response: Response;
    let parsed: unknown = null;
    try {
      response = await fetch(fetchUrl, {
        method, headers, body,
        redirect: "error",
        credentials: "include",
        signal: controller.signal,
      });
      // Headers can arrive before the body. Keep the deadline until both arrive.
      try {
        parsed = await response.json();
      } catch (error) {
        if (controller.signal.aborted) throw error;
      }
    } finally {
      window.clearTimeout(timeoutId);
    }

    const payload = parsed as { error?: string; message?: string } | null;
    observeEdgeDowntimePayload(response.status, parsed);
    const responseRequestId = response.headers.get("x-request-id") ??
      headers["x-request-id"] ?? requestId;
    const latencyMs = Math.round(performance.now() - startedAt);

    if (!response.ok) {
      if (isTenantDisabledError(payload)) {
        await import("../auth/client")
          .then(({ authClient }) => authClient.signOut())
          .catch(() => undefined);
        clearAdminVerification();
        clearAuthState(true);
      }
      const errorMessage = payload?.error || payload?.message || "Request failed. Please try again.";
      if (response.status === 403 && functionName.startsWith("super-") &&
          errorMessage === "Super admin verification required." && getAuthState().role === "super_admin") {
        setSecondaryAuth(false);
      }
      void captureHandledRequestFailure({
        area: "edge_function",
        name: functionName,
        path: `/functions/${functionName}`,
        method,
        status: response.status,
        message: errorMessage,
        requestId: responseRequestId,
      });
      capturePostHogLog({
        body: "edge function request completed",
        level: response.status >= 500 ? "error" : "warn",
        attributes: {
          route: `/functions/${functionName}`,
          operation: `${method} ${functionName}`,
          status: response.status,
          latency_ms: latencyMs,
          request_id: responseRequestId,
          retry_count: retryCount,
          attempt: retryCount + 1,
          error_code: response.status >= 500 ? "server_error" : "request_failed",
        },
      });
      return {
        ok: false,
        status: response.status,
        data: options.preserveErrorData ? (parsed as TData) : null,
        error: errorMessage,
        requestId: responseRequestId,
      };
    }

    if (latencyMs >= 1500 || Math.random() < 0.01) {
      capturePostHogLog({
        body: "edge function request completed",
        level: latencyMs >= 1500 ? "warn" : "info",
        attributes: {
          route: `/functions/${functionName}`,
          operation: `${method} ${functionName}`,
          status: response.status,
          latency_ms: latencyMs,
          request_id: responseRequestId,
          retry_count: retryCount,
          attempt: retryCount + 1,
        },
      });
    }

    return {
      ok: true,
      status: response.status,
      data: (parsed as TData) ?? null,
      error: "",
      requestId: responseRequestId,
    };
  } catch (error) {
    const isAbortError = typeof DOMException !== "undefined" &&
      error instanceof DOMException &&
      error.name === "AbortError";
    const errorCode = isAbortError ? "timeout" : "network";
    void captureHandledRequestFailure({
      area: "edge_function",
      name: functionName,
      path: `/functions/${functionName}`,
      method,
      status: 0,
      message: isAbortError ? "Request timed out before response." : "Network request failed before response.",
      errorCode,
      requestId,
    });
    capturePostHogLog({
      body: "edge function request failed before response",
      level: "error",
      attributes: {
        route: `/functions/${functionName}`,
        operation: `${method} ${functionName}`,
        status: 0,
        latency_ms: Math.round(performance.now() - startedAt),
        request_id: requestId,
        retry_count: retryCount,
        attempt: retryCount + 1,
        error_code: errorCode,
      },
    });
    return {
      ok: false,
      status: 0,
      data: null,
      error: isAbortError ? "Request timed out. Please try again." : "Network request failed.",
      requestId,
    };
  }
};

export const invokeEdgeFunction = async <TData = unknown, TBody = unknown>(
  functionName: string,
  options: EdgeFunctionOptions<TBody> = {}
): Promise<EdgeFunctionResult<TData>> => {
  const current = await requestEdgeFunction<TData, TBody>(functionName, options);
  const method = options.method ?? "POST";

  if (
    method === "GET" &&
    current.status === 0 &&
    current.error.toLowerCase().includes("timed out")
  ) {
    return requestEdgeFunction<TData, TBody>(functionName, options, 1);
  }

  return current;
};
