import assert from "node:assert/strict";
import test from "node:test";
import manifest from "../package.json" with { type: "json" };
import lock from "../package-lock.json" with { type: "json" };

test("every locked install script has an explicit decision for its exact version", () => {
  for (const [path, pkg] of Object.entries(lock.packages)) {
    if (!pkg.hasInstallScript) continue;
    const name = path.split("node_modules/").at(-1);
    const key = `${name}@${pkg.version}`;
    assert.equal(typeof manifest.allowScripts[key], "boolean", `Review ${key} and update allowScripts`);
  }
});
