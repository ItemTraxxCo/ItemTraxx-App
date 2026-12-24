import { passkey } from "@better-auth/passkey";
import { passkeyUsagePlugin, recordPasskeyUsage } from "./passkeyUsage.ts";
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { supabaseBetterAuthAdapter } from "./supabaseBetterAuthAdapter.ts";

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
