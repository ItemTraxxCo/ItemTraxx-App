const ALLOWED_RPC_FUNCTIONS = new Set(["consume_rate_limit"]);
// Four passes cover deliberately nested encodings while keeping request work linear and bounded.
const MAX_RPC_PATH_DECODE_PASSES = 4;

const readExactSegment = (pathname: string, prefix: string) => {
  if (!pathname.startsWith(prefix)) return "";
  const segment = pathname.slice(prefix.length);
  if (!segment || segment.includes("/") || segment.includes("%")) return "";
  return segment;
};

export const getFunctionName = (pathname: string) =>
  readExactSegment(pathname, "/functions/");

// Edge Functions the Worker invokes itself and that must never be reachable
// through the browser-facing function proxy. This is enforced in code as well
// as by leaving them out of ALLOWED_FUNCTIONS, because that variable can also
// be set from the Cloudflare dashboard and drift from the checked-in value.
const INTERNAL_ONLY_FUNCTIONS = new Set(["security-audit"]);

export const isInternalOnlyFunction = (functionName: string) =>
  INTERNAL_ONLY_FUNCTIONS.has(functionName.trim().toLowerCase());

export const isRestProxyPath = (pathname: string) =>
  pathname.startsWith("/rest/v1/");

// The SPA reaches PostgREST through exactly one client
// (src/services/authenticatedDataClient.ts) and touches a small, fixed set of
// relations. Enumerating them here keeps the proxy from being a generic
// database gateway: a future over-broad GRANT or policy is no longer reachable
// from a browser just because it exists in the schema.
const READABLE_REST_TABLES = new Set([
  "items",
  "borrowers",
  "item_logs",
  "item_access_grants",
  "borrower_access_grants",
  "profiles",
  "workspaces",
  "admin_audit_logs",
]);

// PostgREST relationship embedding is expressed inside `select` and can read
// a related table without changing the route's first table segment. Keep only
// the exact projections used by borrower history and the workspace Item Logs
// page so callers cannot traverse arbitrary related tables.
const ALLOWED_REST_EMBEDS = new Map([
  ["item_logs", new Set([
    "action_time,item:item_id(name)",
    "id,workspace_id,item_id,checked_out_by,action_type,action_time,performed_by,item:item_id(name,barcode)",
    "id,workspace_id,item_id,checked_out_by,action_type,action_time,performed_by,item:item_id(name,barcode),borrower:checked_out_by(username,borrower_id)",
  ])],
]);

// The browser uses only these scalar fields for its directory and checkout
// views. Require an explicit projection so PostgREST cannot default to all
// columns as the underlying tables evolve.
const REST_SCALAR_FIELDS = new Map([
  ["borrowers", new Set(["id", "workspace_id", "username", "borrower_id", "access_mode"])],
  ["items", new Set(["id", "workspace_id", "name", "barcode", "serial_number", "status", "notes", "access_mode", "checked_out_by"])],
]);

const hasParenthesesAfterDecoding = (value: string) => {
  let candidate = value;
  for (let pass = 0; pass <= MAX_RPC_PATH_DECODE_PASSES; pass += 1) {
    if (/[()]/.test(candidate)) return true;
    if (!/%[0-9a-f]{2}/i.test(candidate)) return false;
    try {
      const decoded = decodeURIComponent(candidate);
      if (decoded === candidate) return false;
      candidate = decoded;
    } catch {
      return true;
    }
  }
  // A still-encoded delimiter after the bounded passes fails closed.
  return /%[0-9a-f]{2}/i.test(candidate);
};

const hasDottedKeyAfterDecoding = (value: string) => {
  let candidate = value;
  for (let pass = 0; pass <= MAX_RPC_PATH_DECODE_PASSES; pass += 1) {
    if (candidate.includes(".")) return true;
    if (!/%[0-9a-f]{2}/i.test(candidate)) return false;
    try {
      const decoded = decodeURIComponent(candidate);
      if (decoded === candidate) return false;
      candidate = decoded;
    } catch {
      return true;
    }
  }
  return /%[0-9a-f]{2}/i.test(candidate);
};

const isAllowedRestQuery = (table: string, search: string) => {
  let select: string | undefined;
  const params = new URLSearchParams(search);
  for (const [key, value] of params) {
    const normalizedKey = key.toLowerCase();
    if (normalizedKey === "select") {
      // Duplicate projections can be interpreted differently by intermediaries.
      if (key !== "select" || select !== undefined) return false;
      select = value;
      continue;
    }

    // PostgREST uses dotted parameter names for embedded-resource filters and
    // ordering. Relationship ordering also uses parentheses in `order`.
    if (hasDottedKeyAfterDecoding(key)) return false;
    if (normalizedKey === "order" && hasParenthesesAfterDecoding(value)) {
      return false;
    }
  }

  const fields = REST_SCALAR_FIELDS.get(table);
  if (fields) {
    if (!select) return false;
    const requested = select.split(",");
    return new Set(requested).size === requested.length && requested.every((field) => fields.has(field));
  }
  if (select === undefined || !hasParenthesesAfterDecoding(select)) return true;
  return ALLOWED_REST_EMBEDS.get(table)?.has(select) === true;
};

export const getRestTableName = (pathname: string) =>
  readExactSegment(pathname, "/rest/v1/");

export const isAllowedRestRequest = (
  pathname: string,
  method: string,
  search = "",
) => {
  const table = getRestTableName(pathname);
  if (!table) return false;
  const normalizedMethod = method.toUpperCase();
  if (normalizedMethod === "GET" || normalizedMethod === "HEAD") {
    return READABLE_REST_TABLES.has(table) && isAllowedRestQuery(table, search);
  }
  return false;
};

export const isRpcProxyPath = (pathname: string) =>
  pathname === "/rpc" || pathname.startsWith("/rpc/");

export const getRpcFunctionName = (pathname: string) => {
  const direct = readExactSegment(pathname, "/rpc/");
  if (direct) return direct;
  return readExactSegment(pathname, "/rest/v1/rpc/");
};

export const isAllowedRpcProxyPath = (pathname: string) => {
  const functionName = getRpcFunctionName(pathname);
  return Boolean(functionName) &&
    ALLOWED_RPC_FUNCTIONS.has(functionName.toLowerCase());
};

const normalizePathShape = (pathname: string) => {
  const segments: string[] = [];
  for (const segment of pathname.replace(/\\/g, "/").split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return `/${segments.join("/")}`;
};

const canonicalizeForRpcDetection = (pathname: string) => {
  let value = pathname;
  let malformedEncoding = false;

  for (let index = 0; index < MAX_RPC_PATH_DECODE_PASSES; index += 1) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(value);
    } catch {
      malformedEncoding = true;
      decoded = value.replace(
        /%([0-9a-f]{2})/gi,
        (_match, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)),
      );
    }
    if (decoded === value) {
      return {
        pathname: normalizePathShape(value),
        malformedEncoding,
        decodeDepthExhausted: false,
      };
    }
    value = decoded;
  }

  return {
    pathname: normalizePathShape(value),
    malformedEncoding,
    decodeDepthExhausted: /%[0-9a-f]{2}/i.test(value),
  };
};

const isCanonicalRpcPath = (pathname: string) => {
  const normalized = pathname.toLowerCase();
  return normalized === "/rpc" || normalized.startsWith("/rpc/") ||
    normalized === "/rest/v1/rpc" || normalized.startsWith("/rest/v1/rpc/");
};

const hasMalformedRpcSegment = (pathname: string) => {
  const segments = pathname.toLowerCase().split("/").filter(Boolean);
  const candidate = segments[0] === "rest" && segments[1] === "v1"
    ? segments[2]
    : segments[0];
  return candidate === "rpc" || candidate?.startsWith("rpc%") === true;
};

const isAnyRpcPath = (pathname: string) => {
  const canonical = canonicalizeForRpcDetection(pathname);
  if (isCanonicalRpcPath(canonical.pathname)) return true;
  if (canonical.decodeDepthExhausted && isRestProxyPath(pathname)) return true;
  return canonical.malformedEncoding &&
    hasMalformedRpcSegment(canonical.pathname);
};

export const isBlockedRpcProxyPath = (pathname: string) =>
  isAnyRpcPath(pathname) && !isAllowedRpcProxyPath(pathname);

export const isUnauthorizedRpcProxyPath = (
  pathname: string,
  hasCallerAuth: boolean,
) => isAnyRpcPath(pathname) && !hasCallerAuth;
