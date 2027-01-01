import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { edgeTestEnvNames, securityTestEnvironment } from "./security-exec.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("security test processes receive runtime paths only and no provider credentials", () => {
  const denied = [
    "ITX_SECRET_KEY", "ITX_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEYS", "SUPABASE_PUBLISHABLE_KEYS",
    "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ANON_KEY", "SUPABASE_ACCESS_TOKEN",
    "SUPABASE_URL", "ITX_SUPABASE_URL", "BETTER_AUTH_SECRET", "ITEMTRAXX_TEST_DATABASE_URL",
  ];
  const env = Object.fromEntries([...denied, ...edgeTestEnvNames].map((name) => [name, "fixture"]));
  assert.deepEqual(securityTestEnvironment({ ...env, PATH: "/bin" }), { PATH: "/bin" });
  assert.equal(edgeTestEnvNames.some((name) => denied.includes(name)), false);
});

test("Edge Functions and credentialed maintenance scripts enforce redirect policy at the final fetch", () => {
  const sources = [
    ...globSync("supabase/functions/**/*.ts", { cwd: root, exclude: ["**/*_test.ts"] }),
    ...globSync("scripts/borrower-encryption/run-*.mjs", { cwd: root }),
    "scripts/generate-security-baseline.mjs", "scripts/supabase-migration-drift.mjs",
    "scripts/vercel-analytics-agent.mjs", "src/services/supabaseClient.ts", "cloudflare/sgw/worker.mjs",
  ];
  for (const path of sources) {
    const file = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true);
    function check(node) {
      if (ts.isImportDeclaration(node) && node.moduleSpecifier.text?.startsWith("npm:@supabase/supabase-js")
          && !node.importClause?.isTypeOnly) {
        assert.equal(path, "supabase/functions/_shared/supabaseClient.ts", "Use the guarded SDK factory in " + path);
      }
      if (ts.isCallExpression(node) && ["fetch", "fetcher", "globalThis.fetch"].includes(node.expression.getText(file))) {
        const options = node.arguments[1];
        const location = path + ":" + (file.getLineAndCharacterOfPosition(node.getStart()).line + 1);
        assert.ok(options && ts.isObjectLiteralExpression(options), location);
        // A later spread could silently restore redirect following.
        const policy = options.properties.findLast((entry) =>
          ts.isSpreadAssignment(entry) || entry.name?.getText(file) === "redirect");
        const expected = path === "cloudflare/sgw/worker.mjs" ? "manual" : "error";
        assert.equal(policy?.initializer?.text, expected, location);
      }
      ts.forEachChild(node, check);
    }
    check(file);
  }
});
