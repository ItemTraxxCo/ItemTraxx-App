import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import app from "../package.json" with { type: "json" };

const sdk = "@supabase/supabase-js";
const version = app.dependencies[sdk];
const specifier = `npm:${sdk}@${version}`;
const readJson = path => JSON.parse(readFileSync(path, "utf8"));

test("the app, edge proxy and Deno lock pin the same Supabase SDK", () => {
  assert.match(version, /^\d+\.\d+\.\d+$/, "Pin an exact Supabase SDK version in package.json");
  assert.equal(readJson("cloudflare/edge-proxy/package.json").dependencies[sdk], version, "edge proxy manifest");
  for (const path of ["package-lock.json", "cloudflare/edge-proxy/package-lock.json"]) {
    const { packages } = readJson(path);
    assert.equal(packages[""].dependencies[sdk], version, `${path} dependency`);
    assert.equal(packages[`node_modules/${sdk}`].version, version, `${path} resolution`);
  }
  const deno = readJson("deno.lock");
  assert.ok(deno.workspace.packageJson.dependencies.includes(specifier), `deno.lock needs ${specifier}`);
  assert.equal(deno.specifiers[specifier], version, "deno.lock resolution");
});

test("all Supabase function imports match the app SDK pin", () => {
  const mismatches = [];
  let count = 0;
  for (const path of globSync("supabase/functions/**/*.{ts,tsx,mts,js,mjs}")) {
    const source = readFileSync(path, "utf8");
    if (!source.includes(sdk)) continue;
    // Include type-only imports, re-exports and dynamic imports without matching comments.
    for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
      if (!fileName.startsWith(`npm:${sdk}@`) && fileName !== `npm:${sdk}`) continue;
      count++;
      if (fileName !== specifier) mismatches.push(`${path}: ${fileName}`);
    }
  }
  assert.ok(count > 0, "No Supabase SDK imports found in supabase/functions");
  assert.deepEqual(mismatches, [], `Expected ${specifier} in:\n${mismatches.join("\n")}`);
});
