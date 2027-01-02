import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";

const envExample = readFileSync(new URL("../.env.example", import.meta.url), "utf8");

test("does not advertise unused Vite function overrides", () => {
  assert.doesNotMatch(envExample, /^\s*#?\s*VITE_TENANT_LOGIN_FUNCTION=/m);
  assert.doesNotMatch(envExample, /^\s*#?\s*VITE_LOGIN_NOTIFY_FUNCTION=/m);
});

test("Better Auth examples require the dedicated secret and omit the retired binding", () => {
  const worker = readFileSync(new URL("../cloudflare/edge-proxy/.dev.vars.example", import.meta.url), "utf8");
  for (const example of [envExample, worker]) {
    assert.match(example, /^SUPABASE_SECRET_KEY=(?:"")?$/m);
    assert.doesNotMatch(example, /^\s*#?\s*SUPABASE_SERVICE_ROLE_KEY=/m);
  }
});

test("runtime code cannot reintroduce retired Supabase credential bindings", () => {
  const root = new URL("../", import.meta.url);
  for (const [directory, retired] of [
    ["supabase/functions", /\bSUPABASE_(?:SERVICE_ROLE_KEY|ANON_KEY)\b/],
    ["cloudflare/edge-proxy/src", /\bSUPABASE_(?:SERVICE_ROLE_KEY|ANON_KEY)\b/],
    ["src", /\bVITE_SUPABASE_ANON_KEY\b/],
    ["cloudflare/sgw", /\bSUPABASE_SERVICE_ROLE_KEY\b/],
  ]) {
    const files = globSync(`${directory}/**/*.{ts,mjs,vue}`, {
      cwd: root, exclude: ["**/*_test.ts", "**/*.spec.ts", "**/*.test.mjs", "**/node_modules/**"],
    });
    assert.ok(files.length > 0, `No runtime sources found in ${directory}`);
    for (const file of files) {
      const source = readFileSync(new URL(file, root), "utf8");
      assert.ok(!retired.test(source), `Retired credential binding in ${file}`);
    }
  }
});
