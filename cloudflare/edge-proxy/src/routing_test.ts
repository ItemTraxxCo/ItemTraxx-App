import {
  getFunctionName,
  getRestTableName,
  getRpcFunctionName,
  isAllowedRestRequest,
  isAllowedRpcProxyPath,
  isBlockedRpcProxyPath,
  isInternalOnlyFunction,
  isRestProxyPath,
  isRpcProxyPath,
  isUnauthorizedRpcProxyPath,
} from "./routing.ts";

const assert = (condition: unknown, message: string) => {
  if (!condition) throw new Error(message);
};

const assertEquals = (actual: unknown, expected: unknown, message: string) => {
  if (actual !== expected) {
    throw new Error(
      `${message}: expected ${String(expected)}, received ${String(actual)}`,
    );
  }
};

Deno.test("Worker-internal functions are never browser-routable", () => {
  assert(
    isInternalOnlyFunction("security-audit"),
    "the audit writer is called only by the Worker",
  );
  assert(
    isInternalOnlyFunction("Security-Audit"),
    "case variants are refused as well",
  );
  for (
    const name of ["admin-ops", "checkoutReturn", "system-status", "security"]
  ) {
    assert(!isInternalOnlyFunction(name), `${name} stays routable`);
  }
});

Deno.test("function parser accepts only exact unencoded route shapes", () => {
  assertEquals(
    getFunctionName("/functions/system-status"),
    "system-status",
    "function route",
  );
  assertEquals(
    getFunctionName("/functions/system-status/"),
    "",
    "function trailing slash",
  );
  assertEquals(
    getFunctionName("/functions/%73ystem-status"),
    "",
    "encoded function name",
  );
  assertEquals(
    getFunctionName("//functions/system-status"),
    "",
    "function leading slash shape",
  );
  assertEquals(
    getFunctionName("/functions//system-status"),
    "",
    "function empty segment",
  );

});

Deno.test("REST and RPC path family detection preserves exact prefixes", () => {
  assert(isRestProxyPath("/rest/v1/profiles"), "REST child path");
  assert(!isRestProxyPath("/rest/v1"), "bare REST prefix");
  assert(!isRestProxyPath("/rest/v10/profiles"), "REST lookalike");
  assert(isRpcProxyPath("/rpc"), "bare RPC path");
  assert(isRpcProxyPath("/rpc/consume_rate_limit"), "RPC child path");
  assert(!isRpcProxyPath("/rpc-lookalike"), "RPC lookalike");
});

Deno.test("RPC allowlist accepts only consume_rate_limit in exact direct or REST shapes", () => {
  for (
    const path of ["/rpc/consume_rate_limit", "/rest/v1/rpc/consume_rate_limit"]
  ) {
    assertEquals(
      getRpcFunctionName(path),
      "consume_rate_limit",
      `RPC function for ${path}`,
    );
    assert(isAllowedRpcProxyPath(path), `allowlisted RPC rejected: ${path}`);
    assert(!isBlockedRpcProxyPath(path), `allowlisted RPC blocked: ${path}`);
  }

  for (
    const path of [
      "/rpc",
      "/rpc/consume_rate_limit/",
      "/rpc/%63onsume_rate_limit",
      "/rest/v1/rpc",
      "/rest/v1/rpc/consume_rate_limit/",
      "/rest/v1/rpc/%63onsume_rate_limit",
    ]
  ) {
    assertEquals(
      getRpcFunctionName(path),
      "",
      `blocked RPC parser result for ${path}`,
    );
    assert(
      !isAllowedRpcProxyPath(path),
      `blocked RPC was allowlisted: ${path}`,
    );
    assert(isBlockedRpcProxyPath(path), `RPC path was not blocked: ${path}`);
  }

  for (
    const [path, functionName] of [
      ["/rpc/consume_rate_limit_prelogin", "consume_rate_limit_prelogin"],
      ["/rest/v1/rpc/run_data_retention", "run_data_retention"],
    ]
  ) {
    assertEquals(
      getRpcFunctionName(path),
      functionName,
      `disallowed RPC parser result for ${path}`,
    );
    assert(
      !isAllowedRpcProxyPath(path),
      `disallowed RPC was allowlisted: ${path}`,
    );
    assert(
      isBlockedRpcProxyPath(path),
      `disallowed RPC path was not blocked: ${path}`,
    );
  }
});

Deno.test("RPC auth requirement applies to direct and REST RPC path families", () => {
  for (
    const path of [
      "/rpc/consume_rate_limit",
      "/rest/v1/rpc/consume_rate_limit",
      "/rpc/run_data_retention",
    ]
  ) {
    assert(
      isUnauthorizedRpcProxyPath(path, false),
      `unauthenticated RPC accepted: ${path}`,
    );
    assert(
      !isUnauthorizedRpcProxyPath(path, true),
      `authenticated RPC rejected: ${path}`,
    );
  }
  assert(
    !isUnauthorizedRpcProxyPath("/rest/v1/profiles", false),
    "non-RPC path required RPC auth",
  );
});

Deno.test("canonicalizable RPC prefixes fail closed before generic REST proxying", () => {
  const canonicalizableRpcPaths = [
    "/rest/v1/%72pc/run_data_retention",
    "/rest/v1/rpc%2Frun_data_retention",
    "/rest/v1//rpc/run_data_retention",
    "/rest/v1/%2572pc/run_data_retention",
    "/rest/v1/r%2570c/run_data_retention",
    "/rest/v1/rpc%5Crun_data_retention",
    "/rest/v1/profiles/%252e%252e/rpc/run_data_retention",
    "/r%70c/run_data_retention",
  ];

  for (const path of canonicalizableRpcPaths) {
    assert(
      isRestProxyPath(path) || path.startsWith("/r"),
      `fixture must enter a proxy family: ${path}`,
    );
    assert(
      !isAllowedRpcProxyPath(path),
      `canonicalized RPC was allowlisted: ${path}`,
    );
    assert(
      isBlockedRpcProxyPath(path),
      `canonicalized RPC was not blocked: ${path}`,
    );
    assert(
      isUnauthorizedRpcProxyPath(path, false),
      `canonicalized RPC skipped caller auth: ${path}`,
    );
  }
});

Deno.test("encoded variants of the allowed RPC remain blocked; only the literal route is allowed", () => {
  const encodedAllowedVariants = [
    "/rest/v1/%72pc/consume_rate_limit",
    "/rest/v1/rpc%2Fconsume_rate_limit",
    "/rest/v1/rpc/%63onsume_rate_limit",
    "/rest/v1/%2572pc/consume_rate_limit",
    "/rpc/%63onsume_rate_limit",
  ];

  for (const path of encodedAllowedVariants) {
    assert(
      !isAllowedRpcProxyPath(path),
      `encoded allowed RPC variant was allowlisted: ${path}`,
    );
    assert(
      isBlockedRpcProxyPath(path),
      `encoded allowed RPC variant was not blocked: ${path}`,
    );
  }
  assert(
    isAllowedRpcProxyPath("/rest/v1/rpc/consume_rate_limit"),
    "literal REST RPC should stay allowed",
  );
});

Deno.test("malformed RPC-like encoding fails closed without blocking normal REST paths", () => {
  for (
    const path of [
      "/rest/v1/%72pc%ZZ/run_data_retention",
      "/rest/v1/rpc/%ZZ",
      "/%72pc%ZZ/run_data_retention",
    ]
  ) {
    assert(
      isBlockedRpcProxyPath(path),
      `malformed RPC-like path was not blocked: ${path}`,
    );
  }

  for (
    const path of [
      "/rest/v1/profiles",
      "/rest/v1/profiles/user%2Fid",
      "/rest/v1/rpc_logs",
      "/rest/v1//profiles",
    ]
  ) {
    assert(
      !isBlockedRpcProxyPath(path),
      `normal REST path was blocked: ${path}`,
    );
  }
});

Deno.test("deep percent nesting fails closed within a bounded routing budget", () => {
  let encodedRpc = "%72pc";
  for (let depth = 0; depth < 10_000; depth += 1) {
    encodedRpc = encodedRpc.replaceAll("%", "%25");
  }
  const path = `/rest/v1/${encodedRpc}/run_data_retention`;

  const startedAt = performance.now();
  const blocked = isBlockedRpcProxyPath(path);
  const elapsedMs = performance.now() - startedAt;

  assert(blocked, "deeply nested RPC encoding must fail closed");
  assert(
    elapsedMs < 100,
    `deeply nested RPC detection exceeded its 100ms budget: ${
      elapsedMs.toFixed(1)
    }ms`,
  );
});

Deno.test("REST allowlist admits only the relations and methods the SPA uses", () => {
  const readable = [
    "items",
    "borrowers",
    "item_logs",
    "item_access_grants",
    "borrower_access_grants",
    "profiles",
    "workspaces",
    "admin_audit_logs",
  ];
  for (const table of readable) {
    const search = table === "items" || table === "borrowers" ? "?select=id" : "";
    assert(
      isAllowedRestRequest(`/rest/v1/${table}`, "GET", search),
      `${table} must stay readable`,
    );
    assert(
      isAllowedRestRequest(`/rest/v1/${table}`, "HEAD", search),
      `${table} must stay countable`,
    );
  }

  assert(
    !isAllowedRestRequest("/rest/v1/admin_audit_logs", "POST"),
    "audit-log inserts must go through server-owned mutation handlers",
  );
  assert(
    !isAllowedRestRequest("/rest/v1/items", "POST"),
    "item writes must go through admin-item-mutate",
  );
  assert(
    !isAllowedRestRequest("/rest/v1/borrowers", "PATCH"),
    "borrower writes must go through admin-borrower-mutate",
  );
  assert(
    !isAllowedRestRequest("/rest/v1/workspace_policies", "PATCH"),
    "entitlement writes must go through admin-ops/super-ops",
  );
  assert(
    !isAllowedRestRequest("/rest/v1/admin_audit_logs", "DELETE"),
    "audit rows must not be deletable from a browser",
  );
});

Deno.test("Borrower and item REST projections match the directory and checkout fields", () => {
  for (const [table, projections] of [
    ["borrowers", ["id,workspace_id,username,borrower_id,access_mode"]],
    ["items", ["id,workspace_id,name,barcode,serial_number,status,notes,access_mode", "id,name,barcode,status,checked_out_by", "id,name,barcode"]],
  ] as const) {
    const path = `/rest/v1/${table}`;
    for (const select of projections) {
      assert(isAllowedRestRequest(path, "GET", `?${new URLSearchParams({ select })}`), `${table} caller projection must remain allowed`);
    }
    for (const search of ["", "?select=*", "?select=id,*", "?select=id,encrypted_data", "?select=id&select=*", "?select=id,id"]) {
      assert(!isAllowedRestRequest(path, "GET", search), `${table} must require listed fields`);
      assert(!isAllowedRestRequest(path, "HEAD", search), `${table} must require listed fields for HEAD`);
    }
  }
});

Deno.test("REST allowlist rejects unlisted, nested, and encoded relation names", () => {
  for (const path of [
    "/rest/v1/super_admin_sessions",
    "/rest/v1/privileged_session_stepups",
    "/rest/v1/account_sessions",
    "/rest/v1/workspace_security_controls",
    "/rest/v1/rpc/run_data_retention",
    "/rest/v1/items/extra",
    "/rest/v1/it%65ms",
    "/rest/v1/",
  ]) {
    assert(
      !isAllowedRestRequest(path, "GET"),
      `unlisted or non-canonical path must be denied: ${path}`,
    );
  }

  assertEquals(getRestTableName("/rest/v1/items"), "items", "table extraction");
  assertEquals(
    getRestTableName("/rest/v1/rpc/consume_rate_limit"),
    "",
    "rpc subpaths are not tables",
  );
});


Deno.test("REST allowlist constrains embedded relations and relationship queries", () => {
  const itemLogsPageSelect =
    "id,workspace_id,item_id,checked_out_by,action_type,action_time,performed_by,item:item_id(name,barcode),borrower:checked_out_by(username,borrower_id)";
  const itemLogsPageQuery = new URLSearchParams({
    select: itemLogsPageSelect,
    workspace_id: "eq.00000000-0000-0000-0000-000000000000",
    order: "action_time.desc",
    limit: "200",
  }).toString();

  assert(
    isAllowedRestRequest(
      "/rest/v1/item_logs",
      "GET",
      `?${itemLogsPageQuery}`,
    ),
    "the workspace Item Logs page projection must remain allowed",
  );

  assert(
    isAllowedRestRequest(
      "/rest/v1/item_logs",
      "GET",
      "?select=action_time%2Citem%3Aitem_id%28name%29&workspace_id=eq.00000000-0000-0000-0000-000000000000&checked_out_by=eq.00000000-0000-0000-0000-000000000000&action_type=eq.checkout&order=action_time.desc&limit=1",
    ),
    "the SPA borrower-history item embed must remain allowed",
  );

  for (
    const [path, search] of [
      ["/rest/v1/items", "?select=id,workspace_policies(*)"],
      ["/rest/v1/workspaces", "?select=id,workspace_usage(*)"],
      ["/rest/v1/items", "?select=id,secret:workspace_policies(*)"],
      ["/rest/v1/items", "?select=id,...workspace_policies(*)"],
      ["/rest/v1/items", "?select=id,workspace_policies%2528*%2529"],
      ["/rest/v1/items", "?select=id&select=workspace_policies(*)"],
      ["/rest/v1/items", "?workspace_policies.max_items=gt.0"],
      ["/rest/v1/items", "?order=workspace_policies(max_items).asc"],
    ]
  ) {
    assert(
      !isAllowedRestRequest(path, "GET", search),
      `relationship access must be denied: ${path}${search}`,
    );
  }

  assert(
    !isAllowedRestRequest(
      "/rest/v1/items",
      "GET",
      "?select=action_time%2Citem%3Aitem_id%28name%29",
    ),
    "the allowed embed must be limited to its current base relation",
  );
});
