// pawlang-rewrite-host.test.mjs — host API PawLang z fake hostem.
// Kontrakt PawLang-facing (stdlib.mjs + moduły templeos/*.paw):
//   gfx.clear(color) gfx.rect(x,y,w,h,color) gfx.pixel(x,y,color)
//   gfx.line(x0,y0,x1,y1,color) gfx.text(x,y,str,color)
//   gfx.width / gfx.height = 640 / 480 (liczby, jak w docs i .paw)
//   term.print(text,color) term.clear() term.read_line(prompt)
//   keys.pressed(name) -> bool, keys.last() -> string|none
//   timer.now() -> ms, timer.sleep_ms(ms) -> 0 (nigdy nie blokuje)
//   storage.get(k) -> string|none, storage.set(k,v), storage.remove(k)
//   on_key(fn) / on_tick(fn) -> dopisują do host.handlers {key:[],tick:[]},
//   host woła je przez interpreter.callValue.
// Brak hosta = ciche no-opy, .paw działa też headless w node.
//
//   node --test tests/pawlang-rewrite-host.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createInterpreter } from "../src/pawlang/index.mjs";

const TEMPLE_DIR = new URL("../pawlang/templeos/", import.meta.url);
function loadModuleFromDisk(name) {
  const base = String(name).split("/").pop().replace(/\.paw$/, "");
  const path = new URL(`${base}.paw`, TEMPLE_DIR);
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

// Fake host nagrywający każde wywołanie: calls = [[nazwa, ...args], ...]
function fakeHost() {
  const calls = [];
  const store = new Map();
  const rec = (name, ret) => (...args) => { calls.push([name, ...args]); return ret; };
  const host = {
    calls, store,
    handlers: { key: [], tick: [] },
    print: rec("print"),
    beep: rec("beep"),
    gfx: {
      width: 640, height: 480,
      clear: rec("gfx.clear"), rect: rec("gfx.rect"), pixel: rec("gfx.pixel"),
      line: rec("gfx.line"), text: rec("gfx.text"),
    },
    term: { print: rec("term.print"), clear: rec("term.clear") },
    readLine: rec("readLine", "wpisana linia"),
    keys: {
      pressed: (name) => { calls.push(["keys.pressed", name]); return name === "left"; },
      last: () => { calls.push(["keys.last"]); return "left"; },
    },
    timer: { now: () => { calls.push(["timer.now"]); return 424242; } },
    storage: {
      get: (k) => { calls.push(["storage.get", k]); return store.get(k) ?? null; },
      set: (k, v) => { calls.push(["storage.set", k, v]); store.set(k, v); },
      remove: (k) => { calls.push(["storage.remove", k]); store.delete(k); },
    },
    loadModule: loadModuleFromDisk,
  };
  return host;
}

const importModule = (interp, name) =>
  interp.eval(`import * as m from "${name}"\nm`).value;
const gfxCalls = (host) => host.calls.filter(([n]) => n.startsWith("gfx."));

test("host gfx: clear/rect/pixel/line/text delegate with PawLang arg order", () => {
  const host = fakeHost();
  const interp = createInterpreter(host);
  interp.eval(`
    gfx.clear(1)
    gfx.rect(10, 20, 30, 40, 14)
    gfx.pixel(5, 6, 12)
    gfx.line(0, 0, 639, 479, 11)
    gfx.text(16, 12, "templeos-paw", 14)
    gfx.clear()
    gfx.rect(0, 0, 8, 8)`);
  assert.deepEqual(gfxCalls(host), [
    ["gfx.clear", 1],
    ["gfx.rect", 10, 20, 30, 40, 14],
    ["gfx.pixel", 5, 6, 12],
    ["gfx.line", 0, 0, 639, 479, 11],
    ["gfx.text", 16, 12, "templeos-paw", 14],
    ["gfx.clear", 0],          // domyślny kolor clear = 0
    ["gfx.rect", 0, 0, 8, 8, 15], // domyślny kolor rysowania = 15
  ]);
});

test("host gfx: width/height are the numbers 640/480 for .paw code", () => {
  // docs/pawlang-host-api.md: "gfx.width // 640, a number, not a function";
  // boot.paw/shell.paw/desktop.paw czytają je jako liczby.
  const interp = createInterpreter(fakeHost());
  assert.equal(interp.eval(`gfx.width`).value, 640);
  assert.equal(interp.eval(`gfx.height`).value, 480);
  assert.equal(interp.eval(`type(gfx.width)`).value, "number");
});

test("host term: print with colour, clear, read_line", () => {
  const host = fakeHost();
  const interp = createInterpreter(host);
  const r = interp.eval(`
    term.print("paw> help is on the way", 11)
    term.clear()
    term.read_line("paw> ")`);
  assert.equal(r.value, "wpisana linia");
  assert.deepEqual(r.output, ["paw> help is on the way"]); // capture jak print
  assert.deepEqual(host.calls, [
    ["term.print", "paw> help is on the way", 11],
    ["term.clear"],
    ["readLine", "paw> "],
  ]);
});

test("host keys: pressed/last, and legacy keys(obj) still lists object keys", () => {
  const host = fakeHost();
  const interp = createInterpreter(host);
  assert.equal(interp.eval(`keys.pressed("left")`).value, true);
  assert.equal(interp.eval(`keys.pressed("right")`).value, false);
  assert.equal(interp.eval(`keys.last()`).value, "left");
  assert.deepEqual(interp.eval(`keys({a: 1, b: 2})`).value, ["a", "b"]);
  assert.deepEqual(host.calls.filter(([n]) => n.startsWith("keys.")),
    [["keys.pressed", "left"], ["keys.pressed", "right"], ["keys.last"]]);
});

test("host timer: now() from host clock, sleep_ms never blocks", () => {
  const host = fakeHost();
  const interp = createInterpreter(host);
  assert.equal(interp.eval(`timer.now()`).value, 424242);
  const t0 = Date.now();
  assert.equal(interp.eval(`timer.sleep_ms(60000)`).value, 0);
  assert.ok(Date.now() - t0 < 1000, "sleep_ms must return at once");
});

test("host storage: set/get/remove round-trip through the fake host", () => {
  const host = fakeHost();
  const interp = createInterpreter(host);
  assert.equal(interp.eval(`storage.get("snake.best")`).value, null);
  interp.eval(`storage.set("snake.best", "123")`);
  assert.equal(host.store.get("snake.best"), "123");
  assert.equal(interp.eval(`storage.get("snake.best")`).value, "123");
  // wartości są stringami (jak localStorage); liczby się stringifikują
  interp.eval(`storage.set("clouds", 7)`);
  assert.equal(interp.eval(`storage.get("clouds")`).value, "7");
  interp.eval(`storage.remove("snake.best")`);
  assert.equal(interp.eval(`storage.get("snake.best")`).value, null);
});

test("host storage: without host storage, in-memory fallback per interpreter", () => {
  const interp = createInterpreter({ handlers: { key: [], tick: [] } });
  interp.eval(`storage.set("k", "v")`);
  assert.equal(interp.eval(`storage.get("k")`).value, "v");
  interp.eval(`storage.remove("k")`);
  assert.equal(interp.eval(`storage.get("k")`).value, null);
});

test("host on_key/on_tick: register into host.handlers, dispatch via callValue", () => {
  const host = fakeHost();
  const interp = createInterpreter(host);
  const r = interp.eval(`
    let seen = []
    let ticks = 0
    on_key(fn(key) { seen.push(key) })
    on_tick(fn(dt) { ticks += dt })
    on_key(fn(key) { print("key " + key) })`);
  assert.equal(r.value, 2); // on_key zwraca liczbę handlerów
  assert.equal(host.handlers.key.length, 2);
  assert.equal(host.handlers.tick.length, 1);
  for (const h of host.handlers.key) interp.callValue(h, ["left"]);
  interp.callValue(host.handlers.tick[0], [16]);
  interp.callValue(host.handlers.tick[0], [16]);
  assert.equal(interp.eval(`seen`).value.join(","), "left");
  assert.equal(interp.eval(`ticks`).value, 32);
  assert.ok(interp.output.includes("key left"));
});

test("host on_key/on_tick: handlers object is created when host has none", () => {
  const host = {};
  const interp = createInterpreter(host);
  interp.eval(`on_key(fn(k) { print(k) })\non_tick(fn(dt) { })`);
  assert.equal(host.handlers.key.length, 1);
  assert.equal(host.handlers.tick.length, 1);
  interp.callValue(host.handlers.key[0], ["q"]);
  assert.deepEqual(interp.output, ["q"]);
  assert.throws(() => interp.eval(`on_key(42)`), /on_key expects a function/);
});

test("host: print/beep delegate, missing hooks are quiet no-ops", () => {
  const host = fakeHost();
  const interp = createInterpreter(host);
  const r = interp.eval(`print("miau", 42)\nbeep(880, 60)\nbeep()`);
  assert.deepEqual(r.output, ["miau 42"]);
  assert.deepEqual(host.calls, [["print", "miau 42"], ["beep", 880, 60], ["beep", 880, 100]]);

  const bare = createInterpreter(); // zero hosta: nic nie może rzucić
  const r2 = bare.eval(`
    print("headless")
    beep(440, 50)
    gfx.clear(0)
    gfx.rect(0, 0, 10, 10, 14)
    gfx.text(0, 0, "sen", 15)
    term.print("term", 7)
    term.clear()
    on_key(fn(k) { })
    on_tick(fn(dt) { })
    storage.set("a", "b")
    keys.pressed("left")`);
  assert.equal(r2.value, false);
  assert.deepEqual(r2.output, ["headless", "term"]);
  assert.equal(bare.eval(`storage.get("a")`).value, "b");
  assert.equal(bare.eval(`keys.last()`).value, null);
  assert.equal(typeof bare.eval(`timer.now()`).value, "number");
});

test("host: doldoc draw_page and desktop draw reach fake gfx", () => {
  const host = fakeHost();
  const interp = createInterpreter(host);
  const doldoc = importModule(interp, "templeos/doldoc");
  interp.callValue(doldoc.draw_page, [0]);
  const texts = gfxCalls(host).filter(([n]) => n === "gfx.text").map((c) => c[3]);
  assert.ok(texts.some((t) => String(t).includes("DolDoc")), texts.join("|"));
  assert.ok(texts.includes("doldoc: o świątyni"), texts.join("|"));

  host.calls.length = 0;
  const desktop = importModule(interp, "templeos/desktop");
  const desk = interp.callValue(desktop.create_desktop, []);
  interp.callValue(desk.draw, []);
  assert.ok(gfxCalls(host).length > 20, "desktop draw should paint via gfx");
});

test("host: boot draw_boot paints boot lines via gfx", () => {
  const host = fakeHost();
  const interp = createInterpreter(host);
  const boot = importModule(interp, "templeos/boot");
  const lines = interp.callValue(boot.boot_lines, []);
  assert.equal(lines.length, 10);
  assert.match(lines[0][0], /TempleOS-paw.*640x480/);
  interp.callValue(boot.draw_boot, [2600]);
  assert.ok(gfxCalls(host).length > 20, "draw_boot should paint via gfx");
  const texts = gfxCalls(host).filter(([n]) => n === "gfx.text")
    .flatMap((c) => c.slice(1)).map(String);
  assert.ok(texts.some((t) => t.includes("TempleOS-paw")), texts.join("|"));
});

test("host: main boot -> shell with fake host (start, key skip, submit, draw)", () => {
  const host = fakeHost();
  // shell run/paw potrzebuje paw_eval jako globala hosta (host.globals)
  let interp;
  host.globals = {
    paw_eval: (code) => {
      try {
        const r = interp.eval(String(code));
        return { value: r.value, output: r.output, error: null };
      } catch (e) {
        return { value: null, output: [], error: e.message };
      }
    },
  };
  interp = createInterpreter(host);
  const main = importModule(interp, "templeos/main");
  const os = interp.callValue(main.create_templeos, []);
  const mode = () => interp.callValue(os.mode, []);
  assert.equal(mode(), "boot");
  interp.callValue(os.start, []);
  assert.equal(host.handlers.key.length, 1, "start registers on_key");
  assert.equal(host.handlers.tick.length, 1, "start registers on_tick");
  interp.callValue(os.draw, []); // ekran boot rysuje się przez gfx
  assert.ok(gfxCalls(host).length > 0, "boot draw via gfx");

  interp.callValue(os.key, ["Enter"]); // dowolny klawisz pomija boot
  assert.equal(mode(), "shell");
  interp.callValue(os.submit, ["echo miau z main"]);
  const shellLines = interp.callValue(os.shell.lines, []).map((l) => l.text ?? l);
  assert.ok(shellLines.includes("miau z main"), shellLines.join("|"));
  interp.callValue(os.submit, ["run print(\"miau z paw\")"]);
  const after = interp.callValue(os.shell.lines, []).map((l) => l.text ?? l);
  assert.ok(after.includes("miau z paw"), after.join("|"));

  host.calls.length = 0;
  interp.callValue(os.draw, []); // shell rysuje się przez gfx, nic headless
  assert.ok(gfxCalls(host).length > 0, "shell draw via gfx");
  // handlerzy hosta też działają przez callValue (tick + key)
  interp.callValue(host.handlers.tick[0], [16]);
  interp.callValue(host.handlers.key[0], ["x"]);
  assert.equal(mode(), "shell");
});

test("host: main boot finishes on tick alone (no key needed)", () => {
  const host = fakeHost();
  const interp = createInterpreter(host);
  const main = importModule(interp, "templeos/main");
  const os = interp.callValue(main.create_templeos, []);
  interp.callValue(os.start, []);
  assert.equal(interp.callValue(os.mode, []), "boot");
  interp.callValue(os.tick, [60_000]); // dużo po (linie+1)*260 ms
  assert.equal(interp.callValue(os.mode, []), "shell");
});

test("host desktop clock: tick elapsed does not poison epoch wall time", () => {
  const host = fakeHost();
  // timer.now() = epoch ms (kontrakt hosta); 01:38:12 UTC = 02:38:12
  // Europe/Warsaw (CET) w niedziele 2026-12-27.
  host.timer.now = () => Date.UTC(2026, 11, 27, 1, 38, 12);
  const interp = createInterpreter(host);
  const desktop = importModule(interp, "templeos/desktop");
  const desk = interp.callValue(desktop.create_desktop, []);
  interp.callValue(desk.open_app, ["clock"]);
  // main/host podaja tickowi elapsed (ms od startu), nie epoch:
  // zegar/taskbar nie moga przez to pokazac 1970-01-01 01:00:05.
  interp.callValue(desk.tick, [5000]);
  host.calls.length = 0;
  interp.callValue(desk.draw, []);
  const texts = gfxCalls(host).filter(([n]) => n === "gfx.text").map((c) => c[3]);
  assert.ok(texts.includes("02:38:12"), texts.join("|"));
  assert.ok(texts.includes("Sun 27 Dec 2026"), texts.join("|"));
  assert.ok(!texts.some((t) => String(t).includes("1970")), texts.join("|"));
});

test("host: desktop Escape exits to shell like the original overlays", () => {
  const host = fakeHost();
  let interp;
  host.globals = {
    paw_eval: (code) => {
      try {
        const r = interp.eval(String(code));
        return { value: r.value, output: r.output, error: null };
      } catch (e) {
        return { value: null, output: [], error: e.message };
      }
    },
  };
  interp = createInterpreter(host);
  const main = importModule(interp, "templeos/main");
  const os = interp.callValue(main.create_templeos, []);
  const mode = () => interp.callValue(os.mode, []);
  interp.callValue(os.start, []);
  interp.callValue(os.key, ["Enter"]); // pomija boot
  assert.equal(mode(), "shell");

  // pusty desktop: esc wraca do shella (wczesniej zostawal w desktopie)
  interp.callValue(os.submit, ["desktop"]);
  assert.equal(mode(), "desktop");
  interp.callValue(os.key, ["Escape"]);
  assert.equal(mode(), "shell");

  // otwarte, sfokusowane okno: esc wychodzi, nie minimalizuje okna
  interp.callValue(os.submit, ["desktop"]);
  assert.equal(mode(), "desktop");
  const desk = interp.callValue(os.desktop, []);
  interp.callValue(desk.open_app, ["terminal"]);
  interp.callValue(os.key, ["Escape"]);
  assert.equal(mode(), "shell");
  const wins = interp.callValue(desk.windows, []);
  assert.equal(wins.length, 1);
  assert.equal(wins[0].focused, true, "Escape must not minimize the window");

  // otwarte menu start: esc tez wychodzi do shella, a po powrocie
  // menu nie wisi otwarte (brak naglowka menu w rysunku)
  interp.callValue(os.submit, ["desktop"]);
  assert.equal(mode(), "desktop");
  interp.callValue(os.pointer, [50, 464, true]); // przycisk Temple
  interp.callValue(os.pointer, [50, 464, false]);
  interp.callValue(os.key, ["Escape"]);
  assert.equal(mode(), "shell");
  interp.callValue(os.submit, ["desktop"]);
  host.calls.length = 0;
  interp.callValue(os.draw, []);
  const texts = gfxCalls(host).filter(([n]) => n === "gfx.text").map((c) => c[3]);
  assert.ok(!texts.includes("TempleOS-paw"), texts.join("|"));

  // sam desktop sygnalizuje wyjscie wartoscia "shell" dla main.paw
  const desktop = importModule(interp, "templeos/desktop");
  const lone = interp.callValue(desktop.create_desktop, []);
  interp.callValue(lone.open_app, ["clock"]);
  assert.equal(interp.callValue(lone.key, ["Escape"]), "shell");
  assert.equal(interp.callValue(lone.key, ["esc"]), "shell");
});
