import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { withoutRedirects } from "./credentialFetch.ts";

Deno.test("Worker subrequests override follow and never relay an upstream redirect", async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    let calls = 0;
    const send = withoutRedirects(async (input, init) => {
      calls++;
      const request = new Request(input, init);
      assertEquals(request.redirect, "manual");
      assertEquals(request.headers.has("apikey"), true);
      assertEquals(await request.text(), "fixture");
      return Response.redirect("https://other.example.test/", status);
    });
    const request = new Request("https://api.example.test/", {
      method: "POST", headers: { apikey: crypto.randomUUID() }, body: "fixture",
    });
    await assertRejects(() => send(request, { redirect: "follow" }), Error, "Unexpected upstream redirect");
    assertEquals(calls, 1);
  }
});

Deno.test("Worker subrequests keep ordinary successes, denials and cache validation", async () => {
  for (const status of [200, 304, 401, 503]) {
    const response = new Response(null, { status });
    const send = withoutRedirects((_url, init) => {
      assertEquals(init?.redirect, "manual");
      return Promise.resolve(response);
    });
    assertEquals(await send("https://api.example.test/") === response, true);
  }
});
