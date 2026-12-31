import { passkey } from "@better-auth/passkey";
import { passkeyUsagePlugin, recordPasskeyUsage } from "./passkeyUsage.ts";
import { assertEquals, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createBetterAuthDataClient, resolveBetterAuthDataKey, supabaseBetterAuthAdapter } from "./supabaseBetterAuthAdapter.ts";

Deno.test("Better Auth requires a server key and never falls back from a broken modern binding", () => {
  const rollback = { SUPABASE_SERVICE_ROLE_KEY: "test.legacy.jwt" };
  const modern = { SUPABASE_SECRET_KEY: "sb_secret_test-only" };
  assertEquals(resolveBetterAuthDataKey(rollback), rollback.SUPABASE_SERVICE_ROLE_KEY);
  assertEquals(resolveBetterAuthDataKey(modern), modern.SUPABASE_SECRET_KEY);
  assertEquals(resolveBetterAuthDataKey({ ...rollback, ...modern }), modern.SUPABASE_SECRET_KEY);
  assertThrows(() => resolveBetterAuthDataKey({}), Error, "configuration is missing");
  for (const invalid of ["", " ", "sb_secret_", "sb_publishable_test", "test.legacy.jwt", "sb_secret_a b"]) {
    assertThrows(() => resolveBetterAuthDataKey({ ...rollback, SUPABASE_SECRET_KEY: invalid }),
      Error, "Invalid Better Auth Data API secret configuration");
  }
});

Deno.test("Better Auth Data API uses apikey only for modern credentials and retains legacy JWT rollback", async () => {
  const original = globalThis.fetch;
  const requests: Request[] = [];
  globalThis.fetch = ((input, init) => {
    requests.push(new Request(input, init));
    return Promise.resolve(Response.json([]));
  }) as typeof fetch;
  try {
    const url = "https://example.supabase.co";
    const modern = "sb_secret_test-only";
    const legacy = "test.legacy.jwt";
    const client = createBetterAuthDataClient(url, modern);
    await client.from("session").select("id");
    await client.schema("public").rpc("test_rpc", { test: true });
    await client.from("user").select("id").setHeader("Authorization", "Bearer test.user.jwt");
    await createBetterAuthDataClient(url, legacy).from("session").select("id");
    assertEquals(requests.length, 4);
    for (const [i, request] of requests.entries()) {
      assertEquals(request.redirect, "manual");
      assertEquals(request.headers.get("apikey"), i === 3 ? legacy : modern);
      assertEquals(request.headers.get("x-client-info"), "itemtraxx-better-auth-server");
    }
    assertEquals(requests.map(r => r.headers.get("authorization")),
      [null, null, "Bearer test.user.jwt", "Bearer " + legacy]);
    assertEquals(requests[0].headers.get("accept-profile"), "better_auth");
    assertEquals(requests[1].headers.get("content-profile"), "public");
    assertEquals(await requests[1].json(), { test: true });
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test("A rejected modern key does not retry with the rollback key", async () => {
  const original = globalThis.fetch;
  const seen: string[] = [];
  globalThis.fetch = ((input, init) => {
    seen.push(new Request(input, init).headers.get("apikey") ?? "");
    return Promise.resolve(Response.json({ message: "Unauthorized" }, { status: 401 }));
  }) as typeof fetch;
  try {
    const key = resolveBetterAuthDataKey({
      SUPABASE_SECRET_KEY: "sb_secret_invalid",
      SUPABASE_SERVICE_ROLE_KEY: "test.legacy.jwt",
    });
    const result = await createBetterAuthDataClient("https://example.supabase.co", key).from("user").select("id");
    assertEquals(result.status, 401);
    assertEquals(seen, ["sb_secret_invalid"]);
  } finally {
    globalThis.fetch = original;
  }
});

type RecordedCall = { method: string; args: unknown[] };

const createMockSupabaseClient = () => {
  const calls: RecordedCall[] = [];
  const query: Record<string, unknown> = {
    update: (...args: unknown[]) => {
      calls.push({ method: "update", args });
      return query;
    },
    select: (...args: unknown[]) => {
      calls.push({ method: "select", args });
      return query;
    },
    eq: (...args: unknown[]) => {
      calls.push({ method: "eq", args });
      return query;
    },
    neq: (...args: unknown[]) => {
      calls.push({ method: "neq", args });
      return query;
    },
    ilike: (...args: unknown[]) => {
      calls.push({ method: "ilike", args });
      return query;
    },
    like: (...args: unknown[]) => {
      calls.push({ method: "like", args });
      return query;
    },
    not: (...args: unknown[]) => {
      calls.push({ method: "not", args });
      return query;
    },
    or: (...args: unknown[]) => {
      calls.push({ method: "or", args });
      return query;
    },
    order: (...args: unknown[]) => {
      calls.push({ method: "order", args });
      return query;
    },
    limit: (...args: unknown[]) => {
      calls.push({ method: "limit", args });
      return query;
    },
    range: (...args: unknown[]) => {
      calls.push({ method: "range", args });
      return query;
    },
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
    then: (resolve: (value: { data: unknown[]; error: null }) => void) =>
      resolve({ data: [], error: null }),
  };

  const client = {
    schema: () => ({
      from: () => query,
    }),
  };

  return { client: client as any, calls };
};

Deno.test("Better Auth adapter escapes LIKE wildcards on case-insensitive equality and pattern filters", async () => {
  const { client, calls } = createMockSupabaseClient();
  const adapter = supabaseBetterAuthAdapter(client)({} as any);

  await adapter.findOne({
    model: "user",
    where: [
      {
        field: "email",
        operator: "eq",
        value: "admin_%\\test@example.com",
        mode: "insensitive",
      },
    ],
  });

  const ilikeCall = calls.find((entry) => entry.method === "ilike");
  assertEquals(ilikeCall?.args, ["email", "admin\\_\\%\\\\test@example.com"]);
});

Deno.test("Better Auth adapter escapes LIKE wildcards in contains/starts_with/ends_with and OR clauses", async () => {
  const { client, calls } = createMockSupabaseClient();
  const adapter = supabaseBetterAuthAdapter(client)({} as any);

  await adapter.findMany({
    model: "user",
    where: [
      {
        field: "email",
        operator: "contains",
        value: "100%_a\\b",
        mode: "insensitive",
      },
      {
        field: "name",
        operator: "eq",
        value: "foo_bar%",
        mode: "insensitive",
        connector: "OR",
      },
    ],
  });

  const ilikeCall = calls.find((entry) => entry.method === "ilike");
  assertEquals(ilikeCall?.args, ["email", "%100\\%\\_a\\\\b%"]);

  const orCall = calls.find((entry) => entry.method === "or");
  assertEquals(orCall?.args, ['"name".ilike."foo\\\\_bar\\\\%"']);

  assertEquals(calls.some((entry) => entry.method === "range"), false);
});

Deno.test("Better Auth adapter applies offset with default page size when limit is omitted", async () => {
  const { client, calls } = createMockSupabaseClient();
  const adapter = supabaseBetterAuthAdapter(client)({} as any);

  await adapter.findMany({
    model: "user",
    offset: 25,
  });

  const rangeCall = calls.find((entry) => entry.method === "range");
  assertEquals(rangeCall?.args, [25, 124]);
});

Deno.test("passkey usage survives Better Auth field filtering on the way to PostgREST", async () => {
  const { client, calls } = createMockSupabaseClient();
  const adapter = supabaseBetterAuthAdapter(client)({ plugins: [passkey(), passkeyUsagePlugin] });
  const now = new Date("2026-12-23T22:15:00Z");
  await recordPasskeyUsage({ adapter, logger: console, credentialId: "credential-a", now });
  assertEquals(calls.find(call => call.method === "update")?.args, [{ lastUsedAt: now }]);
  assertEquals(calls.find(call => call.method === "eq")?.args, ["credentialID", "credential-a"]);
});
