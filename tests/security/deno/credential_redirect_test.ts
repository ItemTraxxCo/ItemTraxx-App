import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createClient } from "../../../supabase/functions/_shared/supabaseClient.ts";
import { withoutRedirects } from "../../../cloudflare/edge-proxy/src/credentialFetch.ts";

// Two loopback origins exercise real HTTP behavior, including 307/308 POST
// replay. Never collect headers, bodies or URLs at the redirect destination.
Deno.test("credentialed SDK and Worker requests never reach a redirect destination", async () => {
  const listen = { hostname: "127.0.0.1", port: 0, onListen() {} };
  let forwarded = 0;
  let authenticated = 0;
  let status = 200;
  const key = "sb_secret_" + crypto.randomUUID();
  const destination = Deno.serve(listen, () => {
    forwarded++;
    return Response.json(true);
  });
  const origin = Deno.serve(listen, async (request) => {
    await request.arrayBuffer();
    if (request.headers.get("apikey") === key) authenticated++;
    if (status === 200) return Response.json(true);
    return Response.redirect(`http://127.0.0.1:${destination.addr.port}/`, status);
  });
  try {
    const url = `http://127.0.0.1:${origin.addr.port}`;
    const client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const guarded = withoutRedirects(fetch);
    const post = () => guarded(url, {
      method: "POST", headers: { apikey: key }, body: "fixture", redirect: "follow",
    });
    assertEquals((await client.rpc("probe", {})).data, true);
    assertEquals(await (await post()).json(), true);
    for (status of [301, 302, 303, 307, 308]) {
      const result = await client.rpc("probe", {});
      assertEquals(!!result.error, true);
      await assertRejects(post, Error, "Unexpected upstream redirect");
    }
    assertEquals(authenticated, 12);
    assertEquals(forwarded, 0);
  } finally {
    await Promise.all([origin.shutdown(), destination.shutdown()]);
  }
});
