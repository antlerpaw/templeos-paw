import test from "node:test";
import assert from "node:assert/strict";
const mods = ["genesis","daw5","cad5","compiler7","net7","ml6","db6","farmsim"];
for (const m of mods) {
  test(`run14 e2e import ${m}`, async () => {
    const mod = await import(`../src/${m}/index.mjs`);
    assert.ok(Object.keys(mod).length > 0, m);
  });
}
test("run14 e2e cross smoke", async () => {
  const compiler = await import("../src/compiler7/index.mjs");
  const farmsim = await import("../src/farmsim/index.mjs");
  assert.ok(compiler);
  assert.ok(farmsim);
});
