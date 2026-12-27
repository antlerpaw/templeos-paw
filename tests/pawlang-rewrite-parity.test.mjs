// pawlang-rewrite-parity.test.mjs — parytet rewrite .paw ze starym JS.
// Stare zachowanie: play/templeos.mjs (ORACLE, godWordPick, DOLDOC_PAGES,
// komendy shella) i wasm/README.md (snake 32x24, jabłko +10, sata +50).
// Stary templeos.mjs importuje się w node bez DOM (sprawdzone), więc jeśli
// jest w drzewie (../play/ albo ../../templeos-full/play/), porównujemy
// wprost z nim; inaczej z zamrożoną kopią zdań poniżej.
//
//   node --test tests/pawlang-rewrite-parity.test.mjs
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

// Zamrożone 18 zdań pedala ze starego ORACLE (play/templeos.mjs).
const FROZEN_ORACLE = [
  "poczekaj powoli, świątynia też się budzi",
  "podejść czasem znaczy po prostu zostać",
  "ogonek na miejscu, dusza na miejscu",
  "jeleń stoi, bo ktoś musi pilnować snu",
  "pieczątka «poczekać» jest też modlitwą",
  "nie zgub sata andagi, reszta się znajdzie",
  "szesnaście kolorów, najpiękniejszy ten, co czeka",
  "terminal mruga, więc świątynia oddycha",
  "kto liczy linie, ten nie słyszy beepa",
  "poroże w górę, wątpliwości w dół",
  "menu jest krótkie, bo droga jest prosta",
  "wąż nie śpieszy się do raju, wąż go okrąża",
  "pieczątka na dziś: zrobiłeś dość, idź spać",
  "god word nie krzyczy, god word mruga kursorem",
  "sata andagi w kieszeni, strach zostaje za drzwiami",
  "boot to tylko świątynia otwierająca oczy",
  "jeśli zgubisz drogę, wpisz help i poczekaj",
  "cisza po beepie też jest odpowiedzią",
];

async function loadOldTemple() {
  for (const rel of ["../play/templeos.mjs", "../../templeos-full/play/templeos.mjs"]) {
    const url = new URL(rel, import.meta.url);
    if (existsSync(url)) {
      try { return await import(url.href); } catch { /* spróbuj następny */ }
    }
  }
  return null;
}

function fakeHost(nowMs = 1766790000000) { // 2025-12-27 00:00 Europe/Warsaw
  const calls = [];
  const rec = (name) => (...args) => { calls.push([name, ...args]); };
  const host = {
    calls,
    handlers: { key: [], tick: [] },
    print: rec("print"), beep: rec("beep"),
    gfx: { width: 640, height: 480, clear: rec("gfx.clear"), rect: rec("gfx.rect"),
           pixel: rec("gfx.pixel"), line: rec("gfx.line"), text: rec("gfx.text") },
    term: { print: rec("term.print"), clear: rec("term.clear") },
    keys: { pressed: () => false, last: () => null },
    timer: { now: () => nowMs },
    storage: { get: () => null, set() {}, remove() {} },
    loadModule: loadModuleFromDisk,
  };
  return host;
}

function makeInterp(host = fakeHost()) {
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
  return interp;
}

const importModule = (interp, name) =>
  interp.eval(`import * as m from "${name}"\nm`).value;
const cv = (interp, fn, ...args) => interp.callValue(fn, args);
// lines/prompt/mode bywają funkcjami PawLang albo gołymi wartościami
const valueOf = (interp, v) =>
  (v && typeof v === "object" && v.__pawFn) || typeof v === "function"
    ? cv(interp, v) : v;
const texts = (lines) => (lines ?? []).map((l) => (typeof l === "string" ? l : l.text));

test("parity oracle: SENTENCES are the old 18, byte for byte, in order", async () => {
  const interp = makeInterp();
  const oracle = importModule(interp, "templeos/oracle");
  assert.equal(oracle.SENTENCES.length, 18);
  assert.deepEqual(oracle.SENTENCES, FROZEN_ORACLE);
  const old = await loadOldTemple();
  if (old) assert.deepEqual(oracle.SENTENCES, old.ORACLE);
});

test("parity godword: determinism and same picks as old godWordPick", async () => {
  const interp = makeInterp();
  const oracle = importModule(interp, "templeos/oracle");
  const pick = (seed, counter) => cv(interp, oracle.godword_pick, seed, counter);
  // zamrożone wyniki starego godWordPick(20261227, 0..4)
  assert.deepEqual([0, 1, 2, 3, 4].map((c) => pick(20261227, c)), [
    "pieczątka na dziś: zrobiłeś dość, idź spać",
    "poroże w górę, wątpliwości w dół",
    "szesnaście kolorów, najpiękniejszy ten, co czeka",
    "god word nie krzyczy, god word mruga kursorem",
    "menu jest krótkie, bo droga jest prosta",
  ]);
  const old = await loadOldTemple();
  if (old) {
    for (const seed of [1, 42, 20251227, 20261227, 19990101]) {
      for (let counter = 0; counter < 20; counter++) {
        assert.equal(pick(seed, counter), old.godWordPick(seed, counter),
          `seed=${seed} counter=${counter}`);
      }
    }
  }
  // create_godword: ten sam seed = ta sama sekwencja, licznik rośnie o 1
  const a = cv(interp, oracle.create_godword, 20261227);
  const b = cv(interp, oracle.create_godword, 20261227);
  const seqA = Array.from({ length: 10 }, () => cv(interp, a.next));
  const seqB = Array.from({ length: 10 }, () => cv(interp, b.next));
  assert.deepEqual(seqA, seqB);
  assert.deepEqual(seqA, Array.from({ length: 10 }, (_, i) => pick(20261227, i)));
  assert.ok(seqA.every((s) => FROZEN_ORACLE.includes(s)));
  assert.equal(cv(interp, a.counter), 10);
});

test("parity oracle: seed_today is the Europe/Warsaw date (CET and CEST)", () => {
  // 2025-12-26T23:00Z = 2025-12-27 00:00 w Warszawie (CET, UTC+1)
  let interp = makeInterp(fakeHost(Date.UTC(2025, 11, 26, 23, 0)));
  let oracle = importModule(interp, "templeos/oracle");
  assert.equal(cv(interp, oracle.seed_today), 20251227);
  // 2026-07-01T22:30Z = 2026-07-02 00:30 w Warszawie (CEST, UTC+2)
  interp = makeInterp(fakeHost(Date.UTC(2026, 6, 1, 22, 30)));
  oracle = importModule(interp, "templeos/oracle");
  assert.equal(cv(interp, oracle.seed_today), 20260702);
  // create_godword() bez seeda używa seed_today z host timer.now()
  const gw = cv(interp, oracle.create_godword);
  assert.equal(cv(interp, gw.next),
    cv(interp, oracle.godword_pick, 20260702, 0));
});

test("parity doldoc: PAGES are the old four pages", async () => {
  const interp = makeInterp();
  const doldoc = importModule(interp, "templeos/doldoc");
  assert.equal(doldoc.PAGES.length, 4);
  assert.equal(cv(interp, doldoc.page_count), 4);
  assert.equal(cv(interp, doldoc.first_line), "doldoc: o świątyni");
  assert.deepEqual(doldoc.PAGES.map((p) => p[0]),
    ["doldoc: o świątyni", "PawLang", "Snake i sata andagi", "Oracle i sen"]);
  const old = await loadOldTemple();
  if (old) assert.deepEqual(doldoc.PAGES, old.DOLDOC_PAGES);
});

test("parity boot: boot_lines are the old BOOT_LINES", async () => {
  const interp = makeInterp();
  const boot = importModule(interp, "templeos/boot");
  const lines = cv(interp, boot.boot_lines);
  assert.equal(lines.length, 10);
  assert.deepEqual(lines[0], ["TempleOS-paw  (640x480, 16 kolorow, 1 drzemka)", 14]);
  assert.deepEqual(lines.at(-1), ["wpisz help. albo sata. obie decyzje sa dobre.", 11]);
  assert.ok(lines.every(([, color]) => Number.isInteger(color) && color >= 0 && color <= 15));
  const old = await loadOldTemple();
  if (old?.BOOT_LINES) assert.deepEqual(lines, old.BOOT_LINES);
});

function makeShell() {
  const host = fakeHost();
  const interp = makeInterp(host);
  const shell = cv(interp, importModule(interp, "templeos/shell").create_shell);
  const submit = (line) => texts(cv(interp, shell.submit, line));
  return { host, interp, shell, submit };
}

test("parity shell: shape {lines,prompt,submit,mode,draw}, prompt paw>", () => {
  const { interp, shell } = makeShell();
  for (const key of ["lines", "prompt", "submit", "mode", "draw"]) {
    assert.ok(key in shell, `shell.${key} missing, has: ${Object.keys(shell)}`);
  }
  assert.equal(valueOf(interp, shell.mode), "shell");
  assert.match(String(valueOf(interp, shell.prompt)), /^paw> ?$/);
  assert.ok(Array.isArray(valueOf(interp, shell.lines)));
});

test("parity shell: help/echo/ver/oracle/godword/unknown like the old shell", () => {
  const { host, interp, shell, submit } = makeShell();
  const help = submit("help").join("\n");
  for (const cmd of ["help", "echo", "oracle", "godword", "snake", "doldoc", "ver"]) {
    assert.ok(help.includes(cmd), `help should list ${cmd}`);
  }
  assert.deepEqual(submit("echo miau powoli"), ["miau powoli"]);
  assert.deepEqual(submit("ECHO Miau"), ["Miau"]); // komenda małymi, args bez zmian
  const ver = submit("ver").join("\n");
  assert.match(ver, /TempleOS-paw/);
  assert.match(ver, /640x480/);
  assert.match(ver, /18 zdan/);
  // oracle/godword: seed z daty (fake timer) + licznik, jak create_godword
  const oracle = importModule(interp, "templeos/oracle");
  const expected = cv(interp, oracle.create_godword, cv(interp, oracle.seed_today));
  assert.deepEqual(submit("oracle"), [`oracle: ${cv(interp, expected.next)}`]);
  assert.deepEqual(submit("godword"), [`godword: ${cv(interp, expected.next)}`]);
  const unknown = submit("xyzzy");
  assert.ok(unknown.join("\n").includes("xyzzy"), unknown.join("|"));
  assert.match(unknown.join("\n"), /nie znam|help/);
  assert.ok(host.calls.some(([n, f]) => n === "beep" && f === 220),
    "unknown command beeps at 220 Hz like the old shell");
  assert.deepEqual(submit(""), []); // pusta linia: cisza, bez błędu
  assert.equal(valueOf(interp, shell.mode), "shell");
  // linie terminala trzymają też echo promptu
  const all = texts(valueOf(interp, shell.lines));
  assert.ok(all.some((l) => l.includes("echo miau powoli")), all.join("|"));
});

test("parity shell: dir/holyc/sata/clear and paw REPL mode", () => {
  const { interp, shell, submit } = makeShell();
  assert.ok(submit("dir").length >= 4);
  assert.ok(submit("dir templeos/").every((l) => l.includes("templeos/")));
  assert.match(submit("holyc").join("\n"), /PawLang/);
  assert.match(submit("sata").join("\n"), /sata andagi/);
  submit("clear");
  assert.deepEqual(texts(valueOf(interp, shell.lines)), []);
  submit("paw");
  assert.equal(valueOf(interp, shell.mode), "paw");
  assert.match(String(valueOf(interp, shell.prompt)), /^paw~> ?$/);
  assert.ok(submit('print("miau z repl")').join("\n").includes("miau z repl"));
  submit("exit");
  assert.equal(valueOf(interp, shell.mode), "shell");
});

test("parity shell: draw paints the terminal through gfx (nothing headless)", () => {
  const { host, interp, shell, submit } = makeShell();
  submit("help");
  host.calls.length = 0;
  cv(interp, shell.draw);
  const gfx = host.calls.filter(([n]) => n.startsWith("gfx."));
  assert.ok(gfx.length > 0, "shell.draw should call gfx");
  const drawn = gfx.filter(([n]) => n === "gfx.text").flatMap((c) => c.slice(1)).map(String);
  assert.ok(drawn.some((t) => t.includes("paw>") || t.includes("help")),
    drawn.join("|"));
});

test("parity shell: snake/doldoc modes enter, draw and leave with esc/q", () => {
  const { host, interp, shell, submit } = makeShell();
  submit("snake");
  assert.equal(valueOf(interp, shell.mode), "snake");
  host.calls.length = 0;
  cv(interp, shell.draw);
  assert.ok(host.calls.some(([n]) => n.startsWith("gfx.")), "snake draws via gfx");
  cv(interp, shell.key, "Escape");
  assert.equal(valueOf(interp, shell.mode), "shell");
  submit("doldoc");
  assert.equal(valueOf(interp, shell.mode), "doldoc");
  host.calls.length = 0;
  cv(interp, shell.draw);
  assert.ok(host.calls.some(([n]) => n.startsWith("gfx.")), "doldoc draws via gfx");
  cv(interp, shell.key, "q");
  assert.equal(valueOf(interp, shell.mode), "shell");
});

// --- snake: reguły z wasm/README.md, API z snake.paw -----------------------
function makeSnake(seed = 42) {
  const host = fakeHost();
  const interp = makeInterp(host);
  const mod = importModule(interp, "templeos/snake");
  const snake = cv(interp, mod.create_snake, seed);
  const call = (name, ...args) => cv(interp, snake[name], ...args);
  return { host, interp, mod, snake, call };
}

test("parity snake: 32x24 board, length 4 centre heading right, score 0", () => {
  const { mod, call } = makeSnake(42);
  assert.equal(mod.WIDTH, 32);
  assert.equal(mod.HEIGHT, 24);
  assert.equal(mod.APPLE_SCORE, 10);
  assert.equal(mod.SATA_SCORE, 50);
  assert.deepEqual(call("head"), [16, 12]);
  assert.deepEqual(call("body"), [[16, 12], [15, 12], [14, 12], [13, 12]]);
  assert.equal(call("length"), 4);
  assert.equal(call("score"), 0);
  assert.equal(call("alive"), true);
  assert.deepEqual(call("dir"), [1, 0]);
  const apple = call("apple");
  assert.ok(apple[0] >= 0 && apple[0] < 32 && apple[1] >= 0 && apple[1] < 24);
  assert.ok(!call("body").some(([x, y]) => x === apple[0] && y === apple[1]));
  assert.equal(call("sata"), null);
});

test("parity snake: same seed = same game, seed 0 remaps like wasm", () => {
  const script = (seed) => {
    const { call } = makeSnake(seed);
    const events = [];
    for (const [dx, dy] of [[0, -1], [-1, 0], [0, 1], [1, 0], [0, -1]]) {
      call("set_dir", dx, dy);
      events.push(call("step"), call("step"));
    }
    return { events, state: call("state_string") };
  };
  assert.deepEqual(script(1234), script(1234));
  assert.notEqual(script(1).state, script(2).state); // inne jabłko z seeda
  assert.equal(makeSnake(0).call("state_string"),
    makeSnake(0x9e3779b9).call("state_string"));
});

test("parity snake: movement, no reversing, queued turns, invalid vectors", () => {
  const { call } = makeSnake(42);
  assert.equal(call("set_dir", -1, 0), false); // zawrócenie o 180 odrzucone
  assert.equal(call("set_dir", 1, 1), false);  // nie-jednostkowy wektor
  assert.equal(call("step"), "move");
  assert.deepEqual(call("head"), [17, 12]); // dalej w prawo
  assert.equal(call("set_dir", 0, -1), true);
  assert.equal(call("set_dir", -1, 0), true); // kolejka: góra, potem lewo
  call("step");
  assert.deepEqual(call("head"), [17, 11]);
  call("step");
  assert.deepEqual(call("head"), [16, 11]);
  assert.equal(call("alive"), true);
});

test("parity snake: wall collision ends the game, snake does not move", () => {
  const { call } = makeSnake(42);
  call("debug_set_apple", 0, 0); // jabłko z drogi
  let event = "";
  for (let i = 0; i < 40 && event !== "die"; i++) event = call("step");
  assert.equal(event, "die");
  assert.equal(call("alive"), false);
  assert.deepEqual(call("head"), [31, 12]); // przy ścianie, nie za nią
  assert.equal(call("step"), "die"); // sticky game over
  assert.deepEqual(call("head"), [31, 12]);
});

test("parity snake: self collision ends the game", () => {
  const { call } = makeSnake(42);
  call("debug_set_apple", 17, 12);
  assert.equal(call("step"), "apple"); // długość 5
  call("set_dir", 0, -1); call("step");
  call("set_dir", -1, 0); call("step");
  call("set_dir", 0, 1);
  assert.equal(call("step"), "die"); // wprost we własne ciało
  assert.equal(call("alive"), false);
});

test("parity snake: apple +10 grows by 1, sata +50 grows by 2", () => {
  const { call } = makeSnake(42);
  assert.equal(call("debug_set_apple", 16, 12), false); // na wężu: odrzucone
  assert.equal(call("debug_set_apple", 32, 12), false); // poza planszą
  assert.equal(call("debug_set_apple", 18, 12), true);
  assert.equal(call("step"), "move");
  assert.equal(call("step"), "apple");
  assert.equal(call("score"), 10);
  assert.equal(call("length"), 5);
  assert.equal(call("debug_set_sata", 21, 12), true);
  call("step"); call("step");
  assert.equal(call("step"), "sata");
  assert.equal(call("score"), 60); // 10 + 50
  assert.equal(call("length"), 6); // +1 od razu, drugi segment w kolejnym ticku
  call("debug_set_apple", 0, 0);
  call("step");
  assert.equal(call("length"), 7);
});

test("parity snake: sata spawns every 120 ticks and expires after its ttl", () => {
  const a = makeSnake(7);
  a.call("debug_set_apple", 0, 0);
  a.call("debug_set_tick", 119);
  a.call("step"); // tick 120: sata się pojawia
  assert.notEqual(a.call("sata"), null);
  const b = makeSnake(7);
  b.call("debug_set_apple", 0, 0);
  b.call("debug_set_tick", 10);
  assert.equal(b.call("debug_set_sata", 0, 23, 2), true);
  b.call("step");
  assert.notEqual(b.call("sata"), null);
  b.call("step"); // ttl minął
  assert.equal(b.call("sata"), null);
});

test("parity snake: pause freezes the game", () => {
  const { call } = makeSnake(42);
  assert.equal(call("set_paused", true), true);
  assert.equal(call("step"), "paused");
  assert.deepEqual(call("head"), [16, 12]);
  assert.equal(call("toggle_pause"), false);
  assert.equal(call("step"), "move");
  assert.deepEqual(call("head"), [17, 12]);
});

test("parity snake: BFS steering eats a natural apple for +10", () => {
  const { call } = makeSnake(20261227);
  const dirs = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  let event = "";
  for (let tick = 0; tick < 300 && event !== "apple"; tick++) {
    const body = call("body");
    const [hx, hy] = body[0];
    const [ax, ay] = call("apple");
    const [cdx, cdy] = call("dir");
    const blocked = new Set(body.slice(0, -1).map(([x, y]) => `${x},${y}`));
    // BFS od głowy do jabłka; pierwszy krok nie może zawracać
    const queue = [[hx, hy, null]];
    const seen = new Set([`${hx},${hy}`]);
    let firstStep = null;
    while (queue.length && !firstStep) {
      const [x, y, first] = queue.shift();
      for (const [dx, dy] of dirs) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= 32 || ny < 0 || ny >= 24) continue;
        if (blocked.has(`${nx},${ny}`) || seen.has(`${nx},${ny}`)) continue;
        if (first === null && dx === -cdx && dy === -cdy) continue;
        const step0 = first ?? [dx, dy];
        if (nx === ax && ny === ay) { firstStep = step0; break; }
        seen.add(`${nx},${ny}`);
        queue.push([nx, ny, step0]);
      }
    }
    assert.ok(firstStep, `no path to apple at tick ${tick}, body=${JSON.stringify(body)}`);
    call("set_dir", firstStep[0], firstStep[1]);
    event = call("step");
    assert.notEqual(event, "die", `died steering to apple at tick ${tick}`);
  }
  assert.equal(event, "apple");
  assert.equal(call("score"), 10);
  assert.equal(call("length"), 5);
});

test("parity snake: draw paints board, food and score through gfx", () => {
  const { host, interp, snake, call } = makeSnake(42);
  call("debug_set_sata", 20, 12);
  host.calls.length = 0;
  cv(interp, snake.draw, 16, 0, 0);
  const gfx = host.calls.filter(([n]) => n.startsWith("gfx."));
  assert.ok(gfx.length > 100, `board draw should paint many cells, got ${gfx.length}`);
  const drawn = gfx.filter(([n]) => n === "gfx.text").flatMap((c) => c.slice(1)).map(String);
  assert.ok(drawn.some((t) => t.includes("score 0")), drawn.join("|"));
});
