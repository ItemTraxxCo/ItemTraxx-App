import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { proxyPublishableKey } from "./publishableKey.ts";

Deno.test("proxy accepts only a modern publishable key, preferring the new binding", () => {
  const old = { SUPABASE_ANON_KEY: "sb_publishable_previous" };
  assertEquals(proxyPublishableKey(old), old.SUPABASE_ANON_KEY);
  assertEquals(proxyPublishableKey({ ...old, SUPABASE_PUBLISHABLE_KEY: "sb_publishable_next" }), "sb_publishable_next");
  assertEquals(proxyPublishableKey({}), "");
  for (const invalid of ["", " ", "header.payload.signature", "sb_secret_fixture", "sb_publishable_"]) {
    assertEquals(proxyPublishableKey({ ...old, SUPABASE_PUBLISHABLE_KEY: invalid }), "");
    assertEquals(proxyPublishableKey({ SUPABASE_ANON_KEY: invalid }), "");
  }
});
