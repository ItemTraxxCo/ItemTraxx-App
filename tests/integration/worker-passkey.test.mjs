import assert from "node:assert/strict";
import test from "node:test";

test("the Worker can initialize passkeys with the npm-resolved certificate libraries", async () => {
  // Deno uses its own lock and can pass even if npm splits the ASN.1 schema registry.
  const { passkey } = await import("../../cloudflare/edge-proxy/src/passkey.ts");
  assert.equal(passkey().id, "passkey");
});
