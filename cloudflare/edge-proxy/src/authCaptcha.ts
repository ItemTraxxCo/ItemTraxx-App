import {
  MAX_PROXY_REQUEST_BODY_BYTES,
  readBoundedRequestBody,
  RequestBodyLimitError,
} from "./requestBody.ts";

const BETTER_AUTH_CAPTCHA_PATHS = new Set([
  "/api/auth/sign-in/email",
  "/api/auth/request-password-reset",
]);
const CAPTCHA_FORM_FIELD = "captchaResponse";

export const normalizeBetterAuthPathname = (pathname: string) => {
  const collapsed = pathname.replace(/\/{2,}/g, "/");
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, "") : collapsed;
};

// Sentinel retries can label the original URL encoded sign-in body as JSON.
// Restore its media type so Better Auth and the captcha helper parse it alike.
const isSentinelSignInFormRetry = (request: Request, body: Uint8Array) => {
  if (
    request.method !== "POST" ||
    normalizeBetterAuthPathname(new URL(request.url).pathname) !== "/api/auth/sign-in/email" ||
    request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json" ||
    !(request.headers.has("x-pow-solution") || request.headers.has("x-sentinel-pow-solution"))
  ) return false;

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(body);
  } catch {
    return false;
  }
  if (!text || /%(?![0-9a-f]{2})/i.test(text)) return false;
  const fields = new URLSearchParams(text);
  const allowed = new Set(["email", "password", "rememberMe", "callbackURL", CAPTCHA_FORM_FIELD]);
  const seen = new Set<string>();
  for (const [key] of fields) {
    if (!allowed.has(key) || seen.has(key)) return false;
    seen.add(key);
  }
  return Boolean(fields.get("email") && fields.get("password"));
};

/**
 * Keep password sign-in and reset requests CORS-simple even when Turnstile is
 * enabled. The browser sends the token as a form field (rather than the
 * non-safelisted x-captcha-response header); promote it back to the header only
 * inside the Worker, immediately before Better Auth's captcha middleware runs.
 */
export const normalizeBetterAuthCaptchaRequest = async (
  request: Request,
): Promise<Request | Response> => {
  // This helper runs immediately before Better Auth's handler. Bound every
  // auth request here, before either this function or Better Auth parses it.
  if (request.body) {
    try {
      const body = await readBoundedRequestBody(
        request,
        MAX_PROXY_REQUEST_BODY_BYTES,
      );
      const headers = new Headers(request.headers);
      headers.delete("content-length");
      if (isSentinelSignInFormRetry(request, body)) {
        headers.set("content-type", "application/x-www-form-urlencoded;charset=UTF-8");
      }
      const bodyBuffer = new ArrayBuffer(body.byteLength);
      new Uint8Array(bodyBuffer).set(body);
      request = new Request(request, { headers, body: bodyBuffer });
    } catch (error) {
      if (error instanceof RequestBodyLimitError) {
        return Response.json(
          { message: error.message },
          { status: error.status },
        );
      }
      throw error;
    }
  }

  const url = new URL(request.url);
  if (
    request.method !== "POST" ||
    !BETTER_AUTH_CAPTCHA_PATHS.has(normalizeBetterAuthPathname(url.pathname)) ||
    request.headers.has("x-captcha-response")
  ) {
    return request;
  }

  const rawContentType = request.headers.get("content-type");
  const contentType = rawContentType?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "application/x-www-form-urlencoded") return request;

  let form: FormData;
  try {
    form = await request.clone().formData();
  } catch {
    return request;
  }

  const rawToken = form.get(CAPTCHA_FORM_FIELD);
  if (typeof rawToken !== "string" || !rawToken.trim()) return request;

  const body = new URLSearchParams();
  form.forEach((value, key) => {
    if (key !== CAPTCHA_FORM_FIELD && typeof value === "string") {
      body.append(key, value);
    }
  });
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  headers.set("x-captcha-response", rawToken.trim());
  headers.set("content-type", "application/x-www-form-urlencoded;charset=UTF-8");
  return new Request(request, { headers, body: body.toString() });
};
