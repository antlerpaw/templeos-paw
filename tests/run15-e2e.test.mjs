import test from "node:test";
import assert from "node:assert/strict";
import * as gba from "../src/gba/index.mjs";
import * as daw6 from "../src/daw6/index.mjs";
import * as cad6 from "../src/cad6/index.mjs";
import * as compiler8 from "../src/compiler8/index.mjs";
import * as net8 from "../src/net8/index.mjs";
import * as ml7 from "../src/ml7/index.mjs";
import * as db7 from "../src/db7/index.mjs";
import * as racing from "../src/racing/index.mjs";
test("run15 e2e all modules import with exports", () => {
  for (const [name, mod] of Object.entries({ gba, daw6, cad6, compiler8, net8, ml7, db7, racing })) {
    assert.ok(Object.keys(mod).length > 3, name);
  }
});
test("run15 e2e pawgo goroutine channel smoke", () => {
  const out = compiler8.evaluateWithOutput("package main\nimport \"fmt\"\nfunc main(){ ch:=make(chan int,1); go func(){ ch<-42 }(); fmt.Println(<-ch) }");
  assert.match(String(out.output ?? out), /42/);
});
