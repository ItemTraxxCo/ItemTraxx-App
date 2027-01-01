import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createClient } from "./supabaseClient.ts";

Deno.test("SDK calls reject redirects without losing trace or user authentication", async () => {
  const original = globalThis.fetch;
  const requests: Request[] = [];
  globalThis.fetch = (input, init) => {
    requests.push(new Request(input, init));
    return Promise.resolve(Response.json([]));
  };
  try {
    for (const role of ["secret", "publishable"]) {
      const key = "sb_" + role + "_" + crypto.randomUUID();
      const headers: Record<string, string> = { traceparent: "test-trace" };
      if (role === "publishable") headers.Authorization = "Bearer test.user.jwt";
      const client = createClient("https://sdk.example.test", key, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { headers },
      });
      const result = await client.from("profiles").select("id");
      assertEquals(result.error, null);
      const request = requests.at(-1)!;
      assertEquals(request.redirect, "error");
      assertEquals(request.headers.get("apikey") === key, true);
      assertEquals(request.headers.get("traceparent"), "test-trace");
      if (role === "publishable") {
        assertEquals(request.headers.get("authorization") === headers.Authorization, true);
      }
      await client.functions.invoke("sample", { body: { example: true } });
      assertEquals(requests.at(-1)?.redirect, "error");
    }
    assertEquals(requests.length, 4);
  } finally {
    globalThis.fetch = original;
  }
});
