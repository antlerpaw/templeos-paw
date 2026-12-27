import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as pocket from "../src/pocket/index.mjs";
import * as daw14 from "../src/daw14/index.mjs";
import * as cad14 from "../src/cad14/index.mjs";
import * as compiler16 from "../src/compiler16/index.mjs";
import * as net16 from "../src/net16/index.mjs";
import * as ml15 from "../src/ml15/index.mjs";
import * as db15 from "../src/db15/index.mjs";
import * as bakery from "../src/bakery/index.mjs";

test("run23 e2e: all modules import with real exports", () => {
  for (const [name, mod] of Object.entries({ pocket, daw14, cad14, compiler16, net16, ml15, db15, bakery })) {
    assert.ok(Object.keys(mod).length >= 10, name + " exports");
  }
});

test("run23 e2e: pocket demo boots and runs frames", () => {
  const demo = pocket.createDemoPocket();
  demo.runFrames(10);
  assert.ok(demo);
});

test("run23 e2e: PawAPL computes mean right-to-left", () => {
  const apl = compiler16.createPawAPL();
  assert.equal(apl.format(apl.eval("(+/⍳10)÷10")), "5.5");
});

test("run23 e2e: cad14 demo scenario and net16 demo scenario run", () => {
  assert.ok(cad14.demoScenario());
  assert.ok(net16.demoScenario());
});

test("run23 e2e: db15 finds sata andagi, bakery catalog validates", () => {
  const engine = db15.createSearchEngine();
  engine.index({ id: "a", title: "sata andagi chmura" });
  engine.index({ id: "b", title: "deszcz nad szkołą" });
  assert.equal(engine.search("sata").total, 1);
  assert.ok(bakery.validateCatalog());
  const shop = bakery.createBakery({ seed: 7 });
  assert.ok(shop);
});

test("run23 e2e: games are visible on the site (bakery + cafe)", () => {
  const index = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const games = readFileSync(new URL("../play/games.html", import.meta.url), "utf8");
  for (const hash of ["snake", "platformer", "rhythm", "fishing", "cooking", "pet", "school", "train", "bakery", "cafe"]) {
    assert.ok(index.includes("play/games.html#" + hash), "index links #" + hash);
    assert.ok(games.includes(hash + ":"), "games tab " + hash);
  }
  assert.ok(index.includes("src/bakery"), "index links bakery engine");
  assert.ok(index.includes("src/cafe"), "index links cafe engine");
});
