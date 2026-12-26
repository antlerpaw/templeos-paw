import test from "node:test";
import assert from "node:assert/strict";
import { run11Smoke, run11Modules } from "../src/run11e2e/index.mjs";
test("run11 all eight modules import with exports", () => {
  const s = run11Smoke();
  assert.equal(s.modules, 8);
  assert.ok(s.totalExports > 100, String(s.totalExports));
  for (const inv of s.inventory) assert.ok(inv.exports > 3, inv.name);
});
test("run11 modules are distinct namespaces", () => {
  assert.equal(new Set(Object.values(run11Modules)).size, 8);
});
