// pawlang-rewrite-modules.test.mjs — moduły PawLang w rewrite TempleOS.
// Kontrakt (src/pawlang/interpreter.mjs): host.loadModule(name) -> string
// źródła .paw albo null; import named/namespace, export fn/let/const,
// moduł wykonuje się raz na interpreter (cache), callValue(fn, argsArray)
// woła funkcję PawLang z JS. Moduły templeos/* czytamy z dysku:
// ../pawlang/templeos/*.paw, tak jak host w przeglądarce po fetchu.
//
//   node --test tests/pawlang-rewrite-modules.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createInterpreter } from "../src/pawlang/index.mjs";

const TEMPLE_DIR = new URL("../pawlang/templeos/", import.meta.url);

// loadModule z dysku: "templeos/oracle" -> ../pawlang/templeos/oracle.paw.
// Brak pliku = null (interpreter ma zgłosić błąd z nazwą modułu).
function loadModuleFromDisk(name) {
  const base = String(name).split("/").pop().replace(/\.paw$/, "");
  const path = new URL(`${base}.paw`, TEMPLE_DIR);
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

function fakeHost(modules = {}) {
  const loaded = [];
  return {
    loaded,
    handlers: { key: [], tick: [] },
    print() {}, beep() {},
    gfx: { width: 640, height: 480, clear() {}, rect() {}, pixel() {}, line() {}, text() {} },
    term: { print() {}, clear() {} },
    keys: { pressed: () => false, last: () => null },
    timer: { now: () => 1766790000000 },
    storage: { get: () => null, set() {}, remove() {} },
    loadModule(name) {
      loaded.push(name);
      if (Object.hasOwn(modules, name)) return modules[name];
      return loadModuleFromDisk(name);
    },
  };
}

const importModule = (interp, name) =>
  interp.eval(`import * as m from "${name}"\nm`).value;

test("modules: named import of export fn/const/let", () => {
  const host = fakeHost({
    alpha: `
      export const ANSWER = 42
      export let mood = "senna"
      export fn double(x) { return x * 2 }
      let secret = "nie eksportuj mnie"
    `,
  });
  const interp = createInterpreter(host);
  const r = interp.eval(`
    import { ANSWER, mood, double } from "alpha"
    print(ANSWER, mood)
    double(ANSWER)`);
  assert.equal(r.value, 84);
  assert.deepEqual(r.output, ["42 senna"]);
  assert.deepEqual(host.loaded, ["alpha"]); // loadModule dostał samą nazwę
});

test("modules: namespace import (import * as / import \"x\" as) is one object", () => {
  const host = fakeHost({
    alpha: `export const X = 7\nexport fn inc(x) { return x + 1 }`,
  });
  const interp = createInterpreter(host);
  assert.equal(interp.eval(`import * as a from "alpha"\na.inc(a.X)`).value, 8);
  const ns1 = importModule(interp, "alpha");
  const ns2 = interp.eval(`import "alpha" as b\nb`).value;
  assert.strictEqual(ns1, ns2); // ten sam obiekt eksportów z cache
  assert.deepEqual(Object.keys(ns1).sort(), ["X", "inc"]);
});

test("modules: named import with alias, export list", () => {
  const host = fakeHost({
    alpha: `
      const hidden_name = 5
      fn triple(x) { return x * 3 }
      export { hidden_name as FIVE, triple }
    `,
  });
  const interp = createInterpreter(host);
  assert.equal(
    interp.eval(`import { FIVE as five, triple as t } from "alpha"\nt(five)`).value,
    15);
});

test("modules: cache - body runs once, diamond imports share the module", () => {
  const host = fakeHost({
    counter: `
      print("counter module body")
      export let n = 0
      export fn bump() { n += 1\nreturn n }
    `,
    left: `import { bump } from "counter"\nexport fn go() { return bump() }`,
    right: `import { bump } from "counter"\nexport fn go() { return bump() }`,
  });
  const interp = createInterpreter(host);
  const r = interp.eval(`
    import { go as go_left } from "left"
    import { go as go_right } from "right"
    import * as counter from "counter"
    go_left()
    go_right()
    counter.n`);
  assert.equal(r.value, 2); // jeden wspólny stan, nie dwie kopie modułu
  assert.deepEqual(r.output, ["counter module body"]); // ciało raz
  assert.equal(host.loaded.filter((n) => n === "counter").length, 1);
  // ponowny import w tym samym interpreterze też nie przeładowuje
  interp.eval(`import { n } from "counter"\nn`);
  assert.equal(host.loaded.filter((n) => n === "counter").length, 1);
});

test("modules: live bindings - named import sees later assignments", () => {
  const host = fakeHost({
    state: `export let n = 1\nexport fn inc() { n += 1\nreturn n }`,
    reader: `import { n, inc } from "state"
             export fn read() { return n }
             export fn bump() { return inc() }`,
  });
  const interp = createInterpreter(host);
  assert.equal(
    interp.eval(`import { bump, read } from "reader"\nbump()\nread()`).value, 2);
});

test("modules: missing module is an error naming the module", () => {
  const interp = createInterpreter(fakeHost());
  assert.throws(
    () => interp.eval(`import { x } from "templeos/no_such_module_xyz"\nx`),
    /no_such_module_xyz/);
  assert.throws(
    () => interp.eval(`import * as m from "nope_missing"\nm`),
    /nope_missing/);
});

test("modules: importing a name the module does not export is an error", () => {
  const host = fakeHost({ alpha: `let secret = 9\nexport const X = 1` });
  const interp = createInterpreter(host);
  assert.throws(() => interp.eval(`import { secret } from "alpha"\nsecret`),
    /secret/);
  // prywatna nazwa nie wycieka też przez namespace
  const ns = importModule(interp, "alpha");
  assert.equal(ns.secret, undefined);
});

test("modules: no host.loadModule - named import errors, bare import is legacy no-op", () => {
  const interp = createInterpreter({ handlers: { key: [], tick: [] } });
  assert.throws(() => interp.eval(`import { x } from "alpha"\nx`), /alpha|loadModule/);
  assert.equal(interp.eval(`import "oracle"\n7`).value, 7);
});

test("modules: circular imports do not hang, partial exports are visible", () => {
  const host = fakeHost({
    ping: `import { pong } from "pong"\nexport fn ping() { return "ping" }
           export fn via() { return pong() }`,
    pong: `import { ping } from "ping"\nexport fn pong() { return "pong" }
           export fn via() { return ping() }`,
  });
  const interp = createInterpreter(host);
  assert.equal(interp.eval(`import { via } from "ping"\nvia()`).value, "pong");
  assert.equal(interp.eval(`import { via } from "pong"\nvia()`).value, "ping");
});

test("callValue: PawLang fn, native fn and JS fn from the host side", () => {
  const interp = createInterpreter(fakeHost({
    alpha: `export fn add(a, b) { return a + b }`,
  }));
  const alpha = importModule(interp, "alpha");
  assert.equal(interp.callValue(alpha.add, [20, 22]), 42);
  const local = interp.eval(`fn greet(who) { return "cześć " + who }\ngreet`).value;
  assert.equal(interp.callValue(local, ["osaka"]), "cześć osaka");
  const len = interp.eval(`len`).value; // natywna funkcja stdlib
  assert.equal(interp.callValue(len, [[1, 2, 3]]), 3);
  assert.equal(interp.callValue((x) => x + 1, [41]), 42); // goła funkcja JS
  assert.throws(() => interp.callValue(alpha.add, 1), /args array/);
  const boom = interp.eval(`fn boom() { return missing_name }\nboom`).value;
  assert.throws(() => interp.callValue(boom, []), /missing_name/);
});

test("modules: interp.exports() exposes the main module exports", () => {
  const interp = createInterpreter(fakeHost());
  const r = interp.eval(`export const Z = 5\nexport fn on_key(k) { return k }`);
  assert.equal(r.exports.Z, 5);
  assert.equal(interp.exports().Z, 5);
  assert.equal(interp.callValue(interp.exports().on_key, ["left"]), "left");
});

test("modules: templeos/*.paw load from disk by name, with contract exports", () => {
  const expected = {
    "templeos/oracle": ["SENTENCES", "create_godword"],
    "templeos/doldoc": ["PAGES", "draw_page"],
    "templeos/boot": ["boot_lines", "draw_boot"],
    "templeos/shell": ["create_shell"],
    "templeos/snake": ["create_snake"],
    "templeos/desktop": ["create_desktop"],
    "templeos/main": ["create_templeos"],
  };
  for (const [name, keys] of Object.entries(expected)) {
    const host = fakeHost();
    const interp = createInterpreter(host);
    const ns = importModule(interp, name);
    for (const key of keys) {
      assert.ok(key in ns, `${name} should export ${key}, has: ${Object.keys(ns)}`);
    }
    assert.ok(host.loaded.includes(name), `loadModule asked for ${name}`);
    // loadModule zwraca string źródła - to kontrakt, nie obiekt eksportów
    assert.equal(typeof loadModuleFromDisk(name), "string");
  }
});

test("modules: main pulls the whole temple through loadModule", () => {
  const host = fakeHost();
  const interp = createInterpreter(host);
  const main = importModule(interp, "templeos/main");
  assert.equal(typeof main.create_templeos, "object"); // funkcja PawLang
  for (const name of ["templeos/boot", "templeos/shell", "templeos/snake",
                      "templeos/doldoc", "templeos/desktop", "templeos/oracle"]) {
    assert.ok(host.loaded.includes(name), `main should load ${name}`);
  }
  // każdy moduł pytany dokładnie raz (cache w grafie importów)
  const counts = {};
  for (const n of host.loaded) counts[n] = (counts[n] ?? 0) + 1;
  assert.deepEqual(Object.values(counts).filter((c) => c > 1), [],
    `modules loaded more than once: ${JSON.stringify(counts)}`);
});
