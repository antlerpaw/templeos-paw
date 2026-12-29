// pawlang-host.mjs — strona przeglądarkowa uruchamiająca przepisany
// TempleOS z modułów .paw (pawlang/templeos/*.paw) przez interpreter
// PawLang (../src/pawlang/index.mjs). Zero nowych funkcji TempleOS,
// zero WASM, nic headless: wszystko widać i działa na canvasie,
// także na telefonie. ES modules — wymaga http, nie file://.
//
// Kontrakt (kanoniczna jest implementacja src/pawlang/stdlib.mjs
// + interpreter.mjs, nie docs):
//   import { createInterpreter } from "../src/pawlang/index.mjs"
//   interpreter = createInterpreter(host)
//   host.loadModule(name) -> string   (synchronicznie, z mapy po fetchu;
//                                      nazwy jak importy: "templeos/main")
//   interpreter.eval('import * as m from "templeos/main"') -> namespace
//   interpreter.callValue(fn, args)   (wywoływanie funkcji PawLang)
//   host.handlers = { key: [], tick: [] }  (on_key/on_tick ze stdlib)
//   host.gfx.text(x, y, str, color, size?)  (stdlib deleguje w tej kolejności)
//   host.gfx.width / height = 640 / 480     (liczby, nie funkcje)
//   host.keys = { pressed(name) -> bool, last() -> string | null }
//   host.timer.now() -> epoch ms (Date.now; oracle liczy z tego datę)
//   host.globals.paw_eval(code) -> { value, output, error }, nigdy nie rzuca
//   main.paw eksportuje create_templeos() ->
//     { start, tick, key, submit, pointer, draw, mode }
// tick/draw main.paw przyjmują ms od startu (albo timestamp epoch);
// handlery on_tick dostają dt klatki liczone z timestampów rAF.

import { createInterpreter } from "../src/pawlang/index.mjs";

// ------------------------------------------------------------ paleta
// Dokładnie 16 kolorów TempleOS/CGA, hex z templeos-full/play/templeos.mjs.
export const WIDTH = 640;
export const HEIGHT = 480;
export const PALETTE = [
  "#000000", // 0  black
  "#0000AA", // 1  blue
  "#00AA00", // 2  green
  "#00AAAA", // 3  cyan
  "#AA0000", // 4  red
  "#AA00AA", // 5  magenta
  "#AA5500", // 6  brown
  "#AAAAAA", // 7  light gray
  "#555555", // 8  dark gray
  "#5555FF", // 9  bright blue
  "#55FF55", // 10 bright green
  "#55FFFF", // 11 bright cyan
  "#FF5555", // 12 bright red
  "#FF55FF", // 13 bright magenta
  "#FFFF55", // 14 yellow
  "#FFFFFF", // 15 white
];
const PALETTE_NAMES = [
  "black", "blue", "green", "cyan", "red", "magenta", "brown", "lightgray",
  "darkgray", "brightblue", "brightgreen", "brightcyan", "brightred",
  "brightmagenta", "yellow", "white",
];

// kolor 0-15 (też nazwa albo hex z palety) -> hex do canvasa
function colorHex(color, fallback = 15) {
  if (typeof color === "number" && Number.isFinite(color)) {
    return PALETTE[((Math.round(color) % 16) + 16) % 16];
  }
  if (typeof color === "string") {
    const key = color.toLowerCase().replace(/[\s_-]/g, "");
    const byName = PALETTE_NAMES.indexOf(key);
    if (byName >= 0) return PALETTE[byName];
    const byHex = PALETTE.indexOf(color.toUpperCase());
    if (byHex >= 0) return PALETTE[byHex];
    if (/^#[0-9a-f]{6}$/i.test(color)) return color; // awaryjnie, poza paletą
  }
  return PALETTE[fallback];
}

// ------------------------------------------------------------ DOM
const canvas = document.getElementById("screen");
const ctx = canvas.getContext("2d");
canvas.width = WIDTH;
canvas.height = HEIGHT;
ctx.imageSmoothingEnabled = false;
const statusEl = document.getElementById("status");
const kbdInput = document.getElementById("kbd-input");

function setStatus(text) {
  if (statusEl) statusEl.textContent = text;
}

// czytelny ekran błędu po polsku: nazwa modułu + treść błędu
function showError(moduleName, err) {
  window.__pawlangBootFailed = true;
  const message = err && err.message ? err.message : String(err ?? "nieznany błąd");
  const what = document.getElementById("error-what");
  const detail = document.getElementById("error-detail");
  const box = document.getElementById("error-screen");
  if (what) {
    what.textContent = moduleName
      ? `nie udało się wczytać albo uruchomić modułu „${moduleName}”.`
      : "coś poszło nie tak przy uruchamianiu templeos z pawlang.";
  }
  if (detail) detail.textContent = (moduleName ? `moduł: ${moduleName}\n` : "") + message;
  if (box) box.classList.add("show");
  setStatus("templeos śpi dalej… zobacz błąd poniżej ☁️");
  // ten sam komunikat na canvasie, gdyby overlay był poza ekranem
  ctx.fillStyle = PALETTE[1];
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = PALETTE[14];
  ctx.font = "bold 20px 'Courier New', monospace";
  ctx.textBaseline = "top";
  ctx.fillText("ojej… templeos się nie obudził", 24, 24);
  ctx.fillStyle = PALETTE[15];
  ctx.font = "16px 'Courier New', monospace";
  const lines = wrapText((moduleName ? moduleName + ": " : "") + message, 72);
  lines.slice(0, 18).forEach((line, i) => ctx.fillText(line, 24, 64 + i * 20));
  console.error("[pawlang-host]", moduleName || "", err);
}

function wrapText(text, width) {
  const out = [];
  for (const paragraph of String(text).split("\n")) {
    let rest = paragraph;
    while (rest.length > width) {
      let cut = rest.lastIndexOf(" ", width);
      if (cut <= 0) cut = width;
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut).trimStart();
    }
    out.push(rest);
  }
  return out;
}

// Poprawki terminala stosowane tylko w przeglądarkowym hoście.
export function patchTerminalSource(source) {
  const replace = (before, after) => {
    if (!source.includes(before)) throw new Error("niezgodna wersja terminala pawlang");
    source = source.replace(before, after);
  };
  const helpStart = source.indexOf("const HELP_LINES = [");
  const helpEnd = source.indexOf("\n]", helpStart);
  if (helpStart < 0 || helpEnd < 0) throw new Error("brak pomocy terminala");
  source = source.slice(0, helpStart) + `const HELP_LINES = [
  "komendy TempleOS-paw:",
  "help: pomoc; clear: wyczyść terminal; colors: paleta",
  "echo <tekst>: wypisz tekst; oracle i godword: wyrocznia",
  "holyc: informacje; ver: wersja; dir: pliki",
  "snake: gra; doldoc: dokumentacja; sleep: drzemka; sata: przekąska",
  "run <kod>: wykonaj kod; paw: uruchom REPL PawLang",
  "strzałki: historia; Ctrl+L: wyczyść; Esc: wyjdź z trybu",
  "pex i senis",
` + source.slice(helpEnd);
  replace('  let history = []\n  let hist_idx = -1\n  let input = ""',
    '  let saved = terminal_load()\n  let history = saved.history\n  let hist_idx = -1\n  let input = saved.input\n  let draft = input');
  replace('    // terminal (shell / paw)\n    if name == "Enter" {',
    '    // terminal (shell / paw)\n    if name == "Escape" and mode == "paw" {\n      mode = "shell"\n      input = ""\n      draft = ""\n      hist_idx = -1\n      terminal_save(input, history)\n      push_line("Powrót do terminala.", 13)\n      return\n    }\n    if name == "Enter" {');
  replace('  push_line("TempleOS-paw gotowy. wpisz help.", 14)',
    '  push_line("TempleOS-paw gotowy. wpisz help.", 14)\n  if history.len > 0 { push_line("Historia została przywrócona. Zmienne PawLang nie są zachowywane po odświeżeniu.", 11) }');
  replace('PawLang REPL: pisz kod, exit wraca. print/beep/oracle/draw dzialaja.',
    'PawLang REPL: wpisz kod. Esc lub exit wraca do terminala. pex i senis');
  replace('PawLang REPL. exit wraca do shella. pisz powoli...',
    'PawLang REPL. Esc lub exit wraca do terminala.');
  replace('    hist_idx = -1\n    let echo_color', '    hist_idx = -1\n    draft = ""\n    terminal_save(input, history)\n    let echo_color');
  replace('        if hist_idx < 0 { hist_idx = history.len - 1 }',
    '        if hist_idx < 0 { draft = input; hist_idx = history.len - 1 }');
  replace('          input = ""\n        } else {\n          input = history[hist_idx]',
    '          input = draft\n        } else {\n          input = history[hist_idx]');
  replace('      input = input + name\n    }\n  }',
    '      input = input + name\n    }\n    terminal_save(input, history)\n  }');
  replace('    gfx.text(14, 8, "TempleOS-paw", 14)',
    '    gfx.rect(8, 5, 125, 21, 1)\n    gfx.text(14, 8, "TempleOS-paw", 14)');
  replace('    gfx.text(w - 14 - right.len * 9, 14, right, 11)',
    '    gfx.rect(w - 20 - right.len * 9, 11, right.len * 9 + 12, 21, 1)\n    gfx.text(w - 14 - right.len * 9, 14, right, 11)');
  const start = source.indexOf('    let line_h = 19\n    let top = 58');
  const end = source.indexOf('\n  let draw_colors = fn', start);
  if (start < 0 || end < 0) throw new Error("niezgodny rysunek terminala pawlang");
  source = source.slice(0, start) + `    let line_h = 19
    let top = 58
    let prompt = prompt_text() + " "
    let full = prompt + input
    let cols = 67
    let rows = []
    while full.len >= cols {
      rows.push(full.slice(0, cols))
      full = full.slice(cols)
    }
    rows.push(full)
    let max_input_rows = int((h - top - 12) / line_h)
    let input_rows = rows.slice(-max_input_rows)
    let y = h - 12 - input_rows.len * line_h
    let max_rows = int((y - top - 8) / line_h)
    let visible = []
    if max_rows > 0 { visible = buf.slice(-max_rows) }
    let i = 0
    while i < visible.len {
      gfx.text(14, top + i * line_h, visible[i].text, visible[i].color)
      i = i + 1
    }
    gfx.rect(0, y - 5, w, 2, 8)
    i = 0
    while i < input_rows.len {
      gfx.text(14, y + i * line_h, input_rows[i], 15)
      i = i + 1
    }
    if int(now / 550) % 2 == 0 {
      gfx.rect(14 + full.len * 9, y + (input_rows.len - 1) * line_h + 2, 9, 16, 14)
    }
    if input == "" and mode == "shell" {
      gfx.text(14 + prompt.len * 9 + 16, y, "...help? snake? sata?", 7)
    }
  }
` + source.slice(end);
  return source;
}

// ------------------------------------------------- moduły .paw (fetch)
// Wszystkie .paw pobieramy PRZED startem (BFS po importach od
// templeos/main), potem host.loadModule(name) działa synchronicznie
// z mapy — interpreter PawLang nie czeka na sieć. Klucze mapy to
// dokładnie nazwy z importów w .paw: "templeos/main", "templeos/shell"…
const MODULES_BASE = new URL("../pawlang/templeos/", import.meta.url);
const moduleSources = new Map(); // "templeos/main" -> źródło .paw

// nazwa modułu -> kanoniczna nazwa importu ("main.paw" -> "templeos/main")
function canonicalModuleName(name) {
  let n = String(name ?? "").trim().replace(/\\/g, "/");
  n = n.replace(/^\.?\//, "").replace(/^(\.\.\/)+/, "");
  n = n.replace(/^pawlang\//, "").replace(/\.paw$/i, "");
  if (n && !n.includes("/")) n = "templeos/" + n;
  return n;
}

// kanoniczna nazwa -> plik do fetcha ("templeos/main" -> "main.paw")
function moduleFileName(name) {
  return canonicalModuleName(name).split("/").pop() + ".paw";
}

async function fetchModule(name) {
  const canonical = canonicalModuleName(name);
  if (moduleSources.has(canonical)) return moduleSources.get(canonical);
  const file = moduleFileName(canonical);
  const url = new URL(file, MODULES_BASE);
  let res;
  try {
    res = await fetch(url, { cache: "no-cache" });
  } catch (err) {
    throw new Error(`nie udało się pobrać modułu „${canonical}” (${file}): ${err.message || err}`);
  }
  if (!res.ok) {
    throw new Error(`nie udało się pobrać modułu „${canonical}” (${file}): http ${res.status}`);
  }
  let source = await res.text();
  if (canonical === "templeos/shell") source = patchTerminalSource(source);
  moduleSources.set(canonical, source);
  return source;
}

// importy z początku linii: import { x } from "templeos/y" / import "…"
// oraz re-eksporty export { x } from "…". Komentarze z przykładowym
// importem i export const z tablicą stringów nie łapią się w ten wzorzec.
function importsOf(source) {
  const names = [];
  const patterns = [
    // [^"';] przechodzi przez newline: import w main.paw jest
    // wieloliniowy (lista nazw, from "templeos/screen" w drugiej linii)
    /^[ \t]*import\b[^"';]*?["']([^"']+)["']/gm,
    /^[ \t]*export\b[^"';]*?\bfrom[ \t]*["']([^"']+)["']/gm,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(source)) !== null) names.push(m[1]);
  }
  return names;
}

// pobierz templeos/main + wszystko osiągalne importami (BFS)
async function fetchAllModules() {
  const queue = ["templeos/main"];
  const seen = new Set();
  while (queue.length) {
    const name = canonicalModuleName(queue.shift());
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const source = await fetchModule(name); // brak modułu = czytelny błąd bootu
    for (const dep of importsOf(source)) {
      const depName = canonicalModuleName(dep);
      if (!seen.has(depName)) queue.push(depName);
    }
  }
  return seen;
}

// synchroniczny loadModule dla interpretera: tylko mapa, zero sieci.
// interpreter opakuje rzucony błąd w PawError z nazwą modułu.
function loadModuleSync(name) {
  const canonical = canonicalModuleName(name);
  if (moduleSources.has(canonical)) return moduleSources.get(canonical);
  throw new Error(
    `moduł „${canonical}” nie został wczytany przed startem ` +
    `(wczytane: ${[...moduleSources.keys()].join(", ") || "żadne"}). ` +
    `sprawdź, czy plik ${moduleFileName(canonical)} leży w pawlang/templeos/ ` +
    `i czy jest osiągalny importami od templeos/main.`);
}

// ------------------------------------------------------------ host
// terminal tekstowy: linie z term.print / print, rysowane po draw()
// jako overlay na dole ekranu. Linie wygasają po chwili, żeby np.
// powitanie z main.start() nie zasłaniało promptu shella na zawsze
// (shell i tak pokazuje te linie u siebie).
const termLines = []; // {text, color, at}
const TERM_MAX_LINES = 12;
const TERM_LINE_TTL_MS = 10_000;
let printCapture = null; // tablica linii podczas paw_eval, albo null

function termPrint(text, color = 15) {
  const str = String(text ?? "");
  if (printCapture) {
    // paw_eval: linie wracają do shella w {output}, overlay milczy,
    // inaczej każda linia pokazałaby się dwa razy
    for (const line of str.split("\n")) printCapture.push(line);
    return;
  }
  for (const line of str.split("\n")) {
    for (const wrapped of wrapText(line, 80)) {
      termLines.push({ text: wrapped, color, at: performance.now() });
    }
  }
  while (termLines.length > TERM_MAX_LINES) termLines.shift();
}

function drawTerm() {
  const now = performance.now();
  while (termLines.length && now - termLines[0].at > TERM_LINE_TTL_MS) {
    termLines.shift();
  }
  if (!termLines.length) return;
  const lineH = 16;
  const h = Math.min(HEIGHT, termLines.length * lineH + 8);
  ctx.fillStyle = "rgba(0, 0, 170, 0.88)"; // templeos blue, lekko przezroczysty
  ctx.fillRect(0, HEIGHT - h, WIDTH, h);
  ctx.font = "14px 'Courier New', ui-monospace, monospace";
  ctx.textBaseline = "top";
  termLines.forEach((line, i) => {
    ctx.fillStyle = colorHex(line.color);
    ctx.fillText(line.text, 8, HEIGHT - h + 4 + i * lineH);
  });
}

// dźwięk: webaudio dopiero po geście użytkownika (polityka przeglądarek)
let audioCtx = null;
let audioUnlocked = false;
function unlockAudio() {
  audioUnlocked = true;
  try {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
  } catch { /* cisza też jest ok */ }
}
function beep(freq = 880, durationMs = 120) {
  if (!audioUnlocked) return; // przed gestem przeglądarka i tak nie zagra
  unlockAudio();
  if (!audioCtx) return;
  try {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "square";
    osc.frequency.value = Math.max(30, Math.min(8000, Number(freq) || 880));
    gain.gain.value = 0.04;
    osc.connect(gain).connect(audioCtx.destination);
    const t = audioCtx.currentTime;
    osc.start(t);
    osc.stop(t + Math.max(0.02, (Number(durationMs) || 120) / 1000));
  } catch { /* ok */ }
}

// storage na localStorage, z prefiksem, żeby nie mieszać się z innymi stronami
const STORAGE_PREFIX = "templeos-pawlang:";
const storage = {
  get(key) {
    try { return window.localStorage.getItem(STORAGE_PREFIX + String(key)); }
    catch { return null; }
  },
  set(key, value) {
    try {
      // kontrakt storage: wartości są stringami (stdlib stringifikuje)
      window.localStorage.setItem(
        STORAGE_PREFIX + String(key), String(value ?? ""));
    } catch { /* pełny albo zablokowany storage — trudno */ }
  },
  remove(key) {
    try {
      const full = STORAGE_PREFIX + String(key);
      const existed = window.localStorage.getItem(full) !== null;
      window.localStorage.removeItem(full);
      return existed;
    } catch { return false; }
  },
};

function terminalLoad() {
  try {
    const saved = JSON.parse(storage.get("terminal") || "{}");
    return { input: typeof saved.input === "string" ? saved.input : "",
      history: Array.isArray(saved.history) ? saved.history.filter(x => typeof x === "string").slice(-200) : [] };
  } catch { return { input: "", history: [] }; }
}
function terminalSave(input, history) {
  storage.set("terminal", JSON.stringify({ input, history: history.slice(-200) }));
}

// klawiatura widziana przez pawlang: host.keys to FUNKCJE
// { pressed(name) -> bool, last() -> string | null } (stdlib woła je
// tak: host.keys.pressed(name), host.keys.last()). Stan trzymamy obok.
const pressedKeys = new Set();
let lastKey = null;
// pawlang może pytać aliasem ("left"), host wysyła nazwy DOM ("ArrowLeft")
const KEY_ALIASES = {
  left: "ArrowLeft", right: "ArrowRight", up: "ArrowUp", down: "ArrowDown",
  enter: "Enter", esc: "Escape", escape: "Escape", space: " ",
  backspace: "Backspace", tab: "Tab",
};
function setPressed(key, down) {
  if (down) {
    pressedKeys.add(key);
    lastKey = key;
  } else {
    pressedKeys.delete(key);
  }
}
const hostKeys = {
  pressed(name) {
    const key = String(name ?? "");
    return pressedKeys.has(key) || pressedKeys.has(KEY_ALIASES[key.toLowerCase()]);
  },
  last() { return lastKey; },
};

function makeHost() {
  return {
    // moduły: synchronicznie z mapy po wcześniejszym fetchu
    loadModule: loadModuleSync,
    handlers: { key: [], tick: [] },
    // global dla shella run/paw: paw_eval(code) -> {value, output, error},
    // nigdy nie rzuca (shell.paw nie ma jak złapać wyjątku hosta).
    // interpreter opakuje tę funkcję w natywną funkcję PawLang.
    globals: { paw_eval: pawEval, terminal_load: terminalLoad, terminal_save: terminalSave },
    gfx: {
      // liczby, nie funkcje: stdlib czyta host.gfx.width/height raz
      // i wystawia je w PawLang jako gfx.width / gfx.height (liczby)
      width: WIDTH,
      height: HEIGHT,
      clear(color = 0) {
        ctx.fillStyle = colorHex(color, 0);
        ctx.fillRect(0, 0, WIDTH, HEIGHT);
      },
      rect(x, y, w, h, color = 15) {
        ctx.fillStyle = colorHex(color);
        ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
      },
      pixel(x, y, color = 15) {
        ctx.fillStyle = colorHex(color);
        ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
      },
      line(x1, y1, x2, y2, color = 15) {
        ctx.strokeStyle = colorHex(color);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(x1) + 0.5, Math.round(y1) + 0.5);
        ctx.lineTo(Math.round(x2) + 0.5, Math.round(y2) + 0.5);
        ctx.stroke();
      },
      // kolejność stdlib: gfx.text(x, y, str, color, size?)
      // domyślny rozmiar 15px Courier = CHAR_W 9px/znak ze screen.paw
      text(x, y, str, color = 15, size = 15) {
        ctx.fillStyle = colorHex(color);
        ctx.font = `${Math.max(8, Number(size) || 15)}px 'Courier New', ui-monospace, monospace`;
        ctx.textBaseline = "top";
        ctx.fillText(String(str ?? ""), Math.round(x), Math.round(y));
      },
    },
    term: {
      print: termPrint,
      clear() { termLines.length = 0; },
    },
    keys: hostKeys,
    // epoch ms, NIE performance.now: oracle.paw liczy z timer.now()
    // datę warszawską. dt klatki liczymy osobno z timestampów rAF.
    timer: { now: () => Date.now() },
    clock: () => Date.now(),
    storage,
    beep,
    print: termPrint,
  };
}

const host = makeHost();

// ------------------------------------------------- interpreter / templeos
let interpreter = null;
let templeos = null;
let booted = false;
// handlery zarejestrowane przez samo templeos przy bootcie: main.paw
// w start() rejestruje on_key/on_tick, które forwardują do jego
// własnych key()/tick()+draw(). Host woła metody templeos bezpośrednio
// przez callValue, więc te handlery pomijamy przy dispatchu — inaczej
// każdy klawisz trafiałby do shella dwa razy. Handlery dopisane później
// (po bootcie) dispatchujemy normalnie: key(name), tick(dt_ms).
const selfHandlers = new Set();

// wywołanie funkcji PawLang z hosta: wyłącznie interpreter.callValue
// (działa też dla natywnych funkcji stdlib i zwykłych funkcji JS)
function callPaw(fn, args = []) {
  return interpreter.callValue(fn, args);
}

function templeosMode() {
  if (!booted || !templeos) return "";
  try {
    const mode = templeos.mode;
    const value = typeof mode === "string" ? mode : callPaw(mode, []);
    return value === undefined || value === null ? "" : String(value);
  } catch {
    return "";
  }
}

// ------------------------------------------------------------ wejście
// momentary: klawisz syntetyczny (klawiatura mobilna, szybka komenda,
// swipe) bez zdarzenia keyup — pressed ma być true tylko podczas
// dispatchu, inaczej keys.pressed("a") zostałoby na zawsze.
function sendKey(key, momentary = false) {
  if (!key) return;
  setPressed(key, true);
  try {
    if (!booted) return;
    try {
      const wasBoot = templeosMode() === "boot";
      callPaw(templeos.key, [key]);
      syncKbdInput();
      if (wasBoot && templeosMode() === "shell") {
        termLines.length = 0;
        callPaw(templeos.draw, []);
      }
    } catch (err) {
      console.error("[pawlang-host] błąd w obsłudze klawisza", key, err);
      termPrint(`błąd klawisza ${key}: ${err.message || err}`, 12);
    }
    for (const handler of [...host.handlers.key]) {
      if (selfHandlers.has(handler)) continue;
      try { callPaw(handler, [key]); }
      catch (err) { console.error("[pawlang-host] błąd handlera on_key", err); }
    }
  } finally {
    if (momentary) setPressed(key, false);
  }
}

function releaseKey(key) {
  if (key) setPressed(key, false);
}

function submitLine(line) {
  if (!booted) return;
  try { callPaw(templeos.submit, [String(line ?? "")]); }
  catch (err) { termPrint(`błąd submit: ${err.message || err}`, 12); }
}

function sendPointer(x, y, down) {
  if (!booted) return;
  try { callPaw(templeos.pointer, [Math.round(x), Math.round(y), down]); }
  catch (err) { console.error("[pawlang-host] błąd pointer", err); }
}

// ---- klawiatura mobilna (wzorzec templeos-mobile-fix) ----
// sam keydown na canvasie NIE otwiera klawiatury ekranowej; potrzebny
// prawdziwy, fokusowalny #kbd-input zsynchronizowany z buforem terminala.
// Zdarzenia beforeinput obsługują klawiaturę mobilną i wklejanie.
const KBD_SENTINEL = "";
let composing = false;
let keyboardWanted = false;
// Enter/Backspace potrafią przyjść dwa razy (keydown + beforeinput)
// w odstępie paru ms; prawdziwe powtórzenie jest wolniejsze,
// więc ten sam klawisz specjalny w oknie 25 ms liczymy raz (dedup).
let lastSpecial = { key: "", at: 0 };
function sendSpecial(key, momentary = false) {
  const now = performance.now();
  if (lastSpecial.key === key && now - lastSpecial.at < 25) return;
  lastSpecial = { key, at: now };
  sendKey(key, momentary);
}
function feedMobileKeys(keys) {
  // klawiatura ekranowa nie wysyła keyup: klawisze są momentary
  for (const key of keys || []) {
    if (key === "Enter" || key === "Backspace") sendSpecial(key, true);
    else sendKey(key, true);
  }
}
function mobileTextToKeys(text) {
  const keys = [];
  for (const ch of String(text ?? "")) {
    if (ch === "\n" || ch === "\r") keys.push("Enter");
    else if (ch === "\t") keys.push("Tab");
    else keys.push(ch);
  }
  return keys;
}
function mobileBeforeInputKeys(event) {
  const type = event.inputType || "";
  if (type === "insertText" || type === "insertFromPaste"
    || type === "insertFromDrop" || type === "insertReplacementText") {
    let text = event.data;
    if ((text === null || text === undefined) && event.dataTransfer) {
      try { text = event.dataTransfer.getData("text/plain"); } catch { text = ""; }
    }
    return mobileTextToKeys(text ?? "");
  }
  if (type === "insertParagraph" || type === "insertLineBreak") return ["Enter"];
  if (type === "deleteContentBackward" || type === "deleteWordBackward"
    || type === "deleteSoftLineBackward" || type === "deleteHardLineBackward") {
    return ["Backspace"];
  }
  return null; // insertCompositionText oddaje dopiero compositionend
}
function mobileInputFallbackKeys(value) {
  const previous = terminalInput();
  const next = String(value ?? "");
  let common = 0;
  while (common < previous.length && common < next.length && previous[common] === next[common]) common++;
  return [...Array.from(previous.slice(common), () => "Backspace"), ...mobileTextToKeys(next.slice(common))];
}
function terminalInput() {
  try { return booted && templeos?.shell ? String(callPaw(templeos.shell.input, [])) : ""; }
  catch { return ""; }
}
function syncKbdInput() {
  if (kbdInput && !composing) kbdInput.value = terminalInput();
}
function resetKbdInput() {
  syncKbdInput();
  try { kbdInput.setSelectionRange(kbdInput.value.length, kbdInput.value.length); } catch { /* ok */ }
}
const kbdButton = document.querySelector("[data-kbd]");
function focusKeyboard() {
  if (!kbdInput) return;
  keyboardWanted = true;
  try { kbdInput.focus({ preventScroll: true }); } catch { kbdInput.focus(); }
  resetKbdInput();
  setTimeout(() => {
    try { canvas.scrollIntoView({ block: "center", behavior: "smooth" }); } catch { /* ok */ }
  }, 60);
}
function blurKeyboard() {
  keyboardWanted = false;
  if (kbdInput) kbdInput.blur();
}
if (kbdInput) {
  if (!kbdInput.value) kbdInput.value = KBD_SENTINEL;
  kbdInput.addEventListener("focus", () => {
    keyboardWanted = true;
      if (kbdButton) kbdButton.setAttribute("aria-pressed", "true");
    resetKbdInput();
  });
  kbdInput.addEventListener("blur", () => {
    keyboardWanted = false;
      if (kbdButton) kbdButton.setAttribute("aria-pressed", "false");
  });
  kbdInput.addEventListener("beforeinput", (event) => {
    if (composing || event.isComposing) return;
    const keys = mobileBeforeInputKeys(event);
    if (keys === null) return;
    event.preventDefault();
    if (keys.length && !keys.includes("Enter") && !keys.includes("Tab")) {
      const old = terminalInput();
      let start = kbdInput.selectionStart ?? old.length;
      const end = kbdInput.selectionEnd ?? start;
      let inserted = keys.join("");
      if (keys[0] === "Backspace") {
        inserted = "";
        if (start === end) start = Math.max(0, start - 1);
      }
      feedMobileKeys(mobileInputFallbackKeys(old.slice(0, start) + inserted + old.slice(end)));
    } else feedMobileKeys(keys);
    resetKbdInput();
  });
  kbdInput.addEventListener("input", (event) => {
    // fallback bez beforeinput; po beforeinput z preventDefault
    // wartość wraca do wartownika i tu nic nie ma
    if (composing || event.isComposing) return;
    const keys = mobileInputFallbackKeys(kbdInput.value);
    if (keys.length) feedMobileKeys(keys);
    resetKbdInput();
  });
  kbdInput.addEventListener("compositionstart", () => { composing = true; });
  kbdInput.addEventListener("compositionend", (event) => {
    composing = false;
    feedMobileKeys(mobileTextToKeys(event.data ?? ""));
    resetKbdInput();
  });
}
if (kbdButton) {
  // pointerdown + preventDefault: fokus w tym samym geście,
  // inaczej iOS nie otworzy klawiatury
  kbdButton.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    unlockAudio();
    if (document.activeElement === kbdInput) blurKeyboard();
    else focusKeyboard();
  });
}

// ---- klawiatura fizyczna ----
window.addEventListener("keydown", (event) => {
  unlockAudio();
  if (event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === "l") {
    event.preventDefault();
    sendKey("ctrl+l", true);
    return;
  }
  if (event.metaKey || event.altKey || event.ctrlKey) return;
  if (event.target === kbdInput) {
    // znaki drukowalne oddaje beforeinput/input (android wysyła tu
    // "Unidentified"); z keydown bierzemy tylko klawisze specjalne
    if (["Enter", "Backspace", "Escape", "ArrowUp", "ArrowDown",
      "ArrowLeft", "ArrowRight", "Tab"].includes(event.key)) {
      if (event.key === "Backspace") return;
      event.preventDefault();
      if (event.key === "Enter") sendSpecial(event.key);
      else sendKey(event.key);
    }
    return;
  }
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " ", "Backspace", "Tab"]
    .includes(event.key)) {
    event.preventDefault();
  }
  if (event.key === "Enter" || event.key === "Backspace") sendSpecial(event.key);
  else sendKey(event.key);
});
window.addEventListener("keyup", (event) => releaseKey(event.key));

// ---- pointer na canvasie + swipe + tap otwiera klawiaturę ----
let pointerStart = null;
function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * WIDTH,
    y: ((event.clientY - rect.top) / rect.height) * HEIGHT,
  };
}
canvas.addEventListener("pointerdown", (event) => {
  unlockAudio();
  const p = canvasPoint(event);
  pointerStart = { x: event.clientX, y: event.clientY, at: performance.now() };
  sendPointer(p.x, p.y, true);
});
canvas.addEventListener("pointermove", (event) => {
  if (!pointerStart) return;
  const p = canvasPoint(event);
  sendPointer(p.x, p.y, true);
});
canvas.addEventListener("pointerup", (event) => {
  const p = canvasPoint(event);
  sendPointer(p.x, p.y, false);
  if (!pointerStart) return;
  const dx = event.clientX - pointerStart.x;
  const dy = event.clientY - pointerStart.y;
  pointerStart = null;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) {
    // tap: w shellu otwiera klawiaturę (nie wysyła pustej linii)
    const mode = templeosMode().toLowerCase();
    if (!mode || mode.includes("shell") || mode.includes("term") || mode.includes("paw")) {
      focusKeyboard();
    }
    return;
  }
  // swipe: strzałka w stronę ruchu
  const key = Math.abs(dx) > Math.abs(dy)
    ? (dx > 0 ? "ArrowRight" : "ArrowLeft")
    : (dy > 0 ? "ArrowDown" : "ArrowUp");
  sendKey(key, true); // swipe nie ma keyup
});
canvas.addEventListener("pointercancel", () => { pointerStart = null; });

// ---- przyciski dotykowe: strzałki, enter, backspace, spacja, esc ----
// pointerdown preventDefault: przycisk nie zabiera fokusu inputowi,
// bo klawiatura ekranowa by się zamknęła.
document.querySelectorAll("[data-key]").forEach((btn) => {
  btn.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    unlockAudio();
    sendKey(btn.dataset.key);
  });
  const release = () => releaseKey(btn.dataset.key);
  btn.addEventListener("pointerup", release);
  btn.addEventListener("pointerleave", release);
  btn.addEventListener("pointercancel", release);
});
// szybkie komendy: wpisane klawisz po klawiszu + enter, jak ręcznie
document.querySelectorAll("[data-cmd]").forEach((btn) => {
  btn.addEventListener("pointerdown", (event) => event.preventDefault());
  btn.addEventListener("click", () => {
    unlockAudio();
    for (const ch of btn.dataset.cmd) sendKey(ch, true);
    sendSpecial("Enter", true);
    if (btn.dataset.cmd === "snake") blurKeyboard();
    else if (keyboardWanted) focusKeyboard();
  });
});

// ------------------------------------------------------------ paw_eval
// global dla shella run/paw (host.globals.paw_eval w makeHost):
// osobny interpreter REPL z tym samym hostem (te same gfx/term/
// storage/beep/keys/timer/loadModule; osobne handlery, żeby REPL nie
// dokładał się do ticka templeos i zmienne REPL przeżywały linie).
// Kontrakt shell.paw: paw_eval(code) -> { value, output, error },
// error = null albo tekst, i NIGDY nie rzuca — PawLang nie ma jak
// złapać wyjątku hosta, a bez globala run/paw rzucają
// "undefined variable 'paw_eval'".
let replInterpreter = null;
let replHost = null;
function pawEval(code) {
  const captured = []; // linie print/term.print, też te sprzed błędu
  const prevCapture = printCapture;
  try {
    if (!replInterpreter) {
      replHost = makeHost(); // osobne handlers, reszta hooków wspólna
      replInterpreter = createInterpreter(replHost);
    }
    printCapture = captured;
    let result;
    try {
      result = replInterpreter.eval(String(code ?? ""));
    } finally {
      printCapture = prevCapture;
    }
    const value = result.value === undefined ? null
      : typeof result.value === "function"
        ? `<fn ${result.value.name || "anonymous"}>`
        : result.value;
    return {
      value,
      // output z interpretera jest kanoniczny (print + term.print);
      // captured tylko tłumił overlay, żeby linie nie dublowały się
      output: (result.output || []).map((line) => String(line)),
      error: null,
    };
  } catch (err) {
    printCapture = prevCapture;
    const message = String((err && err.message) || err || "");
    const line = message.match(/line (\d+):/);
    const undefinedName = message.match(/undefined variable '([^']+)'/);
    const detail = undefinedName ? `niezdefiniowana zmienna „${undefinedName[1]}”`
      : message.includes("division by zero") ? "dzielenie przez zero"
      : "błąd składni lub wykonania; szczegóły w konsoli przeglądarki";
    if (!undefinedName) console.error("[pawlang]", err);
    return { value: null, output: captured,
      error: `${detail}${line ? ` (wiersz ${line[1]})` : ""}` };

  }
}
// alias dla konsoli przeglądarki: same linie, jak dawniej
function pawEvalLines(code) {
  const result = pawEval(code);
  const lines = [...result.output];
  if (result.error !== null) lines.push(`błąd pawlang: ${result.error}`);
  else if (result.value !== null && result.value !== ""
    && typeof result.value !== "object") {
    lines.push(String(result.value));
  }
  return lines;
}
window.paw_eval = pawEvalLines;

// ------------------------------------------------------------ pętla
// dt liczymy z timestampów rAF (performance timeline), NIE z
// timer.now() — timer.now() to epoch ms dla oracle/dat. templeos
// tick/draw dostają ms od startu (main.paw przyjmuje też timestamp
// epoch; elapsed jest odporny na skoki zegara i pauzę karty, bo dt
// jest przycięte), handlery on_tick dostają dt klatki.
let lastFrameAt = 0;
let elapsedMs = 0;
let lastStatusAt = 0;
let lastFrameError = "";
function reportFrameError(err) {
  const message = String((err && err.message) || err);
  if (message === lastFrameError) return; // nie spamuj co klatkę
  lastFrameError = message;
  console.error("[pawlang-host] błąd tick/draw", err);
  termPrint(`błąd templeos: ${message}`, 12);
}
function frame(now) {
  requestAnimationFrame(frame);
  const dt = lastFrameAt ? Math.max(0, Math.min(100, now - lastFrameAt)) : 16;
  lastFrameAt = now;
  elapsedMs += dt;
  let frameOk = true;
  try { callPaw(templeos.tick, [elapsedMs]); }
  catch (err) { frameOk = false; reportFrameError(err); }
  for (const handler of [...host.handlers.tick]) {
    if (selfHandlers.has(handler)) continue; // forward main.paw, patrz wyżej
    try { callPaw(handler, [dt]); }
    catch (err) { frameOk = false; reportFrameError(err); }
  }
  try { callPaw(templeos.draw, [elapsedMs]); }
  catch (err) { frameOk = false; reportFrameError(err); }
  if (frameOk) lastFrameError = "";
  if (templeosMode() === "boot") drawTerm();
  if (now - lastStatusAt > 500) {
    lastStatusAt = now;
    const mode = templeosMode();
    const shellMode = mode === "shell" ? String(callPaw(templeos.shell.mode, [])) : mode;
    const labels = { boot: "uruchamianie", shell: "terminal", paw: "PawLang REPL", snake: "gra snake", doldoc: "dokumentacja", desktop: "pulpit" };
    setStatus(shellMode ? `templeos działa · tryb: ${labels[shellMode] || shellMode} ☁️🍩` : "templeos działa ☁️🍩");
    syncKbdInput();
  }
}

// ------------------------------------------------------------ start
async function boot() {
  // ekran ładowania, widoczny od razu (nic headless)
  ctx.fillStyle = PALETTE[1];
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = PALETTE[14];
  ctx.font = "bold 20px 'Courier New', monospace";
  ctx.textBaseline = "top";
  ctx.fillText("templeos-paw z pawlang…", 24, 24);
  ctx.fillStyle = PALETTE[15];
  ctx.font = "16px 'Courier New', monospace";
  ctx.fillText("pobieram moduły .paw, chwileczkę ☁️", 24, 56);
  setStatus("pobieram moduły pawlang… ☁️");

  let moduleNames;
  try {
    moduleNames = await fetchAllModules();
  } catch (err) {
    // błąd fetcha niesie nazwę modułu w treści; pokaż ją jako moduł
    const named = /„(templeos\/[\w-]+)”/.exec(String(err.message || err));
    showError(named ? named[1] : "templeos/main", err);
    return;
  }
  setStatus(`moduły wczytane (${[...moduleNames].join(", ")}), budzę templeos…`);

  try {
    interpreter = createInterpreter(host);
  } catch (err) {
    showError(null, new Error(`interpreter pawlang nie wystartował: ${err.message || err}`));
    return;
  }

  // kontrakt interpretera: import modułu przez eval (loadModule
  // synchronicznie z mapy), create_templeos z namespace importu,
  // wywołania metod templeos przez interpreter.callValue.
  let createTempleos;
  try {
    const mainModule = interpreter.eval(
      'import * as templeos_main from "templeos/main"\ntempleos_main').value;
    createTempleos = mainModule && mainModule.create_templeos;
    if (createTempleos === undefined || createTempleos === null) {
      throw new Error(
        "templeos/main nie eksportuje create_templeos(). eksporty: " +
        Object.keys(mainModule || {}).join(", "));
    }
  } catch (err) {
    // błąd parsowania/wykonania modułu: nazwij moduł, jeśli błąd go niesie
    const named = /(templeos\/[\w-]+)/.exec(String(err.message || err));
    showError(named ? named[1] : "templeos/main", err);
    return;
  }

  try {
    // handlery zarejestrowane podczas tworzenia/startu templeos to
    // jego własne forwardy on_key/on_tick (patrz selfHandlers wyżej)
    const handlersBefore = new Set([...host.handlers.key, ...host.handlers.tick]);
    templeos = callPaw(createTempleos, []);
    if (!templeos || typeof templeos !== "object") {
      throw new Error("create_templeos() nie zwróciło obiektu templeos");
    }
    callPaw(templeos.start, []);
    for (const handler of [...host.handlers.key, ...host.handlers.tick]) {
      if (!handlersBefore.has(handler)) selfHandlers.add(handler);
    }
  } catch (err) {
    showError("templeos/main", err);
    return;
  }

  booted = true;
  window.__pawlangBooted = true;
  window.__pawlangBootFailed = false;
  const errorBox = document.getElementById("error-screen");
  if (errorBox) errorBox.classList.remove("show"); // np. po wolnym fetchu
  window.templeosPaw = {
    templeos, host, interpreter,
    modules: [...moduleNames],
    key: sendKey, submit: submitLine, pointer: sendPointer,
    paw_eval: pawEvalLines, mode: templeosMode,
    focusKeyboard, blurKeyboard,
  };
  setStatus("templeos działa ☁️🍩 wpisz help");
  requestAnimationFrame(frame);
}

boot().catch((err) => showError(null, err));
