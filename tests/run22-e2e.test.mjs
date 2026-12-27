import test from "node:test";
import assert from "node:assert/strict";
import * as retro2 from "../src/retro2/index.mjs";
import * as daw13 from "../src/daw13/index.mjs";
import * as cad13 from "../src/cad13/index.mjs";
import * as compiler15 from "../src/compiler15/index.mjs";
import * as net15 from "../src/net15/index.mjs";
import * as ml14 from "../src/ml14/index.mjs";
import * as db14 from "../src/db14/index.mjs";
import * as cafe from "../src/cafe/index.mjs";

const modules = { retro2, daw13, cad13, compiler15, net15, ml14, db14, cafe };

test("run22 e2e: all eight modules import with exports", () => {
  for (const [name, mod] of Object.entries(modules)) {
    const keys = Object.keys(mod);
    assert.ok(keys.length >= 3, `${name} exports=${keys.length}`);
  }
});

test("run22 e2e: cafe cute sim runs inside the swarm", () => {
  const sim = cafe.quickSim("run22-e2e", 5, "cute");
  assert.equal(sim.results.length, 5);
  assert.ok(sim.snapshot.servedTotal > 0);
  assert.match(sim.ascii, /Kawiarnia Chmurka/);
  assert.ok(sim.replayHead.length >= 16);
});

test("run22 e2e: cafe save/replay survive a roundtrip", () => {
  const instance = cafe.createCafe({ seed: "run22-e2e-save", bot: "balanced" });
  instance.runDays(3);
  const save = instance.save();
  assert.equal(cafe.verifySave(save).ok, true);
  assert.equal(cafe.verifyReplay(instance.replay).ok, true);
  const loaded = cafe.loadCafe(save, { bot: "balanced" });
  assert.equal(loaded.state.counters.served, instance.state.counters.served);
});

test("run22 e2e: modules do not share mutable cafe state", () => {
  const a = cafe.createCafe({ seed: "iso-a" });
  const b = cafe.createCafe({ seed: "iso-b" });
  a.runDay({ arrivals: 30 });
  assert.equal(b.state.day, 1);
  assert.equal(b.state.counters.served, 0);
  assert.ok(Object.keys(retro2).length > 0 && Object.keys(db14).length > 0);
});
