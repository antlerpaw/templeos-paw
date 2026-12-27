import test from "node:test";
import assert from "node:assert/strict";
import * as saturn from "../src/saturn/index.mjs";
import * as daw10 from "../src/daw10/index.mjs";
import * as cad10 from "../src/cad10/index.mjs";
import * as compiler12 from "../src/compiler12/index.mjs";
import * as net12 from "../src/net12/index.mjs";
import * as ml11 from "../src/ml11/index.mjs";
import * as db11 from "../src/db11/index.mjs";
import * as pet from "../src/pet/index.mjs";
test("run19 all modules import with exports", () => {
  for (const mod of [saturn, daw10, cad10, compiler12, net12, ml11, db11, pet]) {
    assert.ok(Object.keys(mod).length > 5);
  }
});
test("run19 cross-module smoke", async () => {
  const sys = saturn.createSaturn();
  assert.ok(sys);
  const organ = daw10.createOrganFromPreset ? daw10.createOrganFromPreset("cathedral-full") : daw10.createOrgan();
  assert.ok(organ);
  const validation = cad10.runAnalyticalValidation();
  assert.ok(validation);
  const sum = compiler12.evalLispToJS("(+ 1 2 3)");
  assert.equal(sum, 6);
  const pair = await net12.createFtpPair();
  assert.ok(pair.client && pair.server);
  const series = Array.from({ length: 60 }, (_, i) => 10 + i * 0.1 + Math.sin(i / 3));
  const fc = ml11.forecast(series, 5, { method: "auto" });
  assert.ok(fc);
  const mq = db11.createMessageSystem();
  assert.ok(mq);
  const game = pet.createPetGame({ seed: "mofu", speciesId: "sata-pup", name: "Mofuko" });
  game.feed("sata-andagi");
  assert.equal(game.verifyReplay().ok, true);
});
