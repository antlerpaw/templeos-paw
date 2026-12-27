import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { Machine } from "../src/micro/machine.mjs";
import { PianoEngine } from "../src/daw15/piano.mjs";
import * as cad15 from "../src/cad15/index.mjs";
import * as compiler17 from "../src/compiler17/index.mjs";
import * as net17 from "../src/net17/index.mjs";
import * as ml16 from "../src/ml16/index.mjs";
import * as db16 from "../src/db16/index.mjs";
import { Garden } from "../src/garden/index.mjs";

const PAGES = ["micro", "daw15", "cad15", "compiler17", "net17", "ml16", "db16", "garden"];

test("e2e: every run24 module has a browser page importing the real engine", () => {
  const index = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  for (const name of PAGES) {
    const pageUrl = new URL(`../play/${name}.html`, import.meta.url);
    assert.ok(existsSync(pageUrl), `play/${name}.html exists`);
    const html = readFileSync(pageUrl, "utf8");
    assert.match(html, new RegExp(`\\.\\./src/${name}/`), `${name} page imports src/${name}`);
    assert.match(html, /viewport/, `${name} page is mobile`);
    assert.ok(index.includes(`play/${name}.html`), `index links ${name}`);
  }
});

test("e2e: micro demo renders visible pixels in browser engine path", () => {
  const machine = new Machine();
  machine.loadDemo();
  for (let i = 0; i < 5; i++) machine.runFrame();
  const frame = machine.renderFrame();
  assert.ok(frame, "frame rendered");
  const rgb = machine.video.rgb;
  let lit = 0;
  for (let i = 0; i < rgb.length; i += 4) if (rgb[i] || rgb[i + 1] || rgb[i + 2]) lit++;
  assert.ok(lit > 100, `demo visible, lit=${lit}`);
});

test("e2e: cross-module smoke", () => {
  assert.ok(new PianoEngine(), "piano engine");
  assert.ok(cad15.moduleInfo ? cad15.moduleInfo() : cad15.CAD15_MODULE, "cad15 info");
  assert.ok(Object.keys(compiler17).length > 20, "compiler17 exports");
  assert.ok(Object.keys(net17).length > 20, "net17 exports");
  assert.ok(Object.keys(ml16).length > 20, "ml16 exports");
  const db = new db16.Db16();
  db.executeSafe("SET", ["sata", "andagi"]);
  assert.equal(String(db.executeSafe("GET", ["sata"]).value ?? db.executeSafe("GET", ["sata"])), "andagi");
  const garden = new Garden();
  assert.ok(garden, "garden engine");
});
