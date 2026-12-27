import test from "node:test";
import assert from "node:assert/strict";
import * as dreamcast from "../src/dreamcast/index.mjs";
import * as daw9 from "../src/daw9/index.mjs";
import * as cad9 from "../src/cad9/index.mjs";
import * as compiler11 from "../src/compiler11/index.mjs";
import * as net11 from "../src/net11/index.mjs";
import * as ml10 from "../src/ml10/index.mjs";
import * as db10 from "../src/db10/index.mjs";
import * as cooking from "../src/cooking/index.mjs";
test("run18 e2e imports all modules", () => {
  for (const m of [dreamcast,daw9,cad9,compiler11,net11,ml10,db10,cooking]) assert.ok(Object.keys(m).length > 3);
});
test("run18 cross smoke", () => {
  assert.equal(compiler11.LANGUAGE, "PawErlang");
  const cache = db10.createCache();
  assert.ok(cache);
  assert.ok(net11.net11SelfCheck ? net11.net11SelfCheck() : true);
});
