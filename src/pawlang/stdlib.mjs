// PawLang standard library + host API — templeos-paw (rewrite)
//
// PawLang globals provided here (the contract .paw code is written against):
//   print(...)                       capture to output + host.print(line)
//   beep(freq = 880, ms = 100)       host.beep(freq, ms)
//   oracle(seed?) / oracle.next() / oracle.show() / oracle.seed_today()
//   draw(...) / draw.paw_stamp(x, y, color) / draw.swatches(...)   (legacy)
//   gfx.clear(color = 0)             \
//   gfx.rect(x, y, w, h, color = 15)  |
//   gfx.pixel(x, y, color = 15)       | delegate to host.gfx.* when present,
//   gfx.line(x0, y0, x1, y1, color)   | quiet no-op otherwise
//   gfx.text(x, y, str, color = 15)   |
//   gfx.width = 640, gfx.height = 480   (numbers, not functions;
//     host.gfx.width/height win: a number is used as-is, a function is
//     called once when the stdlib is created)
//     Colors pass through untouched: palette index 0-15 (TempleOS palette
//     lives host-side) or a "#rrggbb" string.
//   term.print(line, color?)         capture + host.term.print, else host.print
//   term.clear()                     host.term.clear, else no-op
//   term.read_line(prompt?)          host.readLine, else ""
//   keys(obj) -> [names]             (legacy object-keys, kept)
//   keys.pressed(name) -> bool       host.keys.pressed, else false
//   keys.last() -> string | none     host.keys.last, else none
//   timer.now() -> epoch ms          host.timer.now, else host.clock, else Date.now
//                                    (never performance.now: .paw derives dates from it)
//   timer.sleep_ms(ms) -> 0          NEVER blocks the interpreter: no-op, see below
//   storage.get(k) -> string | none  \
//   storage.set(k, v)                 | host.storage.*, else an in-memory map
//   storage.remove(k)                /  scoped to this stdlib instance
//   on_key(fn) -> count              register PawLang callback in
//   on_tick(fn) -> count             host.handlers = { key: [], tick: [] };
//                                    host JS dispatches via interpreter.callValue
//   clock() / now_ms()               host.clock, else Date.now (legacy)
//   clear(color) / present() / stamp(...) / wait_key() / poll_key() /
//   screen.mode(w, h, colors) / wait.ms(ms) / settings / muted   (legacy temple)
//   len/str/num/int/bool/type, push/pop, upper/lower/trim/split/join,
//   contains/starts_with/ends_with/slice/repeat/pad/pad_start/pad_end,
//   map/filter/reduce/sort/reverse/index_of/includes,
//   abs/floor/ceil/round/sqrt/pow/min/max/sin/cos/tan/clamp/sign, pi, tau,
//   random/seed_random/rng_seed/rng_int (seeded, deterministic),
//   keys/values/has (objects), range, assert, chr/ord
//
// Host shape (every hook optional; missing hooks are quiet no-ops so .paw
// code also runs with no host at all):
//   host = { print(line), beep(freq, ms), oracle(seed?), draw(...args),
//            clock(), readLine(prompt), key(), maxSteps,
//            gfx:     { clear, rect, pixel, line, text, width, height },
//            term:    { print(line, color?), clear() },
//            keys:    { pressed(name), last() },
//            timer:   { now() },
//            storage: { get(k), set(k, v), remove(k) },
//            handlers: { key: [], tick: [] } }  // created by on_key/on_tick
//
// timer.sleep_ms deliberately does not sleep: PawLang runs on the host's
// frame loop, so blocking here would freeze the whole temple. It returns 0
// immediately; .paw code that wants pacing should register on_tick(fn) and
// compare timer.now() values instead. (Legacy wait.ms is the same idea.)
import { PawError } from "./lexer.mjs";

export function isNative(v) { return !!v && typeof v === "object" && v.__pawNative === true; }
export function isPawFn(v) { return !!v && typeof v === "object" && v.__pawFn === true; }

export function native(name, params, fn, props = {}) {
  return { __pawNative: true, name, params, fn, ...props };
}

export function truthy(v) {
  return !(v === false || v === null || v === undefined || v === 0 || v === ""
    || (typeof v === "number" && Number.isNaN(v)));
}

export function deepEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  }
  if (a && b && typeof a === "object" && typeof b === "object"
      && !isNative(a) && !isPawFn(a) && !isNative(b) && !isPawFn(b)) {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => deepEqual(a[k], b[k]));
  }
  return false;
}

export function typeName(v) {
  if (v === null || v === undefined) return "none";
  if (Array.isArray(v)) return "array";
  if (isNative(v) || isPawFn(v)) return "fn";
  return typeof v; // number | string | boolean | object
}

export function formatValue(v) {
  if (v === null || v === undefined) return "none";
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return Object.is(v, -0) ? "0" : String(v);
  if (Array.isArray(v)) return "[" + v.map(formatValue).join(", ") + "]";
  if (isNative(v) || isPawFn(v)) return `<fn ${v.name || "anonymous"}>`;
  const entries = Object.entries(v).map(([k, x]) => `${k}: ${formatValue(x)}`);
  return "{" + entries.join(", ") + "}";
}

// Call a PawLang value (native or Paw fn) from stdlib code, e.g. the
// callback of map/filter/reduce/sort. Prefers interpreter.callValue when
// the interpreter provides it; the fallback drives a Paw fn through the
// interpreter instance natives already receive as their third argument,
// so callbacks work with an interpreter that has no callValue yet.
// Extra args are trimmed to the fn's declared params: map passes
// (value, index, array), but fn(x) { ... } must still be callable.
export function callPawValue(interp, fn, args = []) {
  if (isNative(fn)) return fn.fn(args, {}, interp) ?? null;
  if (!isPawFn(fn)) {
    throw new PawError(`expected a function, got ${typeName(fn)}`);
  }
  const trimmed = args.slice(0, fn.params.length);
  if (interp && typeof interp.callValue === "function") {
    return interp.callValue(fn, trimmed) ?? null;
  }
  if (!interp || typeof interp.execBlock !== "function" || !fn.env) {
    throw new PawError("cannot call a PawLang function without an interpreter");
  }
  if (++interp.depth > (interp.maxDepth ?? 250)) {
    interp.depth--;
    throw new PawError(`call depth limit exceeded (${interp.maxDepth ?? 250}) — infinite recursion?`);
  }
  try {
    // child scope of the closure env, without importing the Env class
    const scope = Object.create(Object.getPrototypeOf(fn.env));
    scope.vars = new Map();
    scope.parent = fn.env;
    fn.params.forEach((param, i) => {
      let value;
      if (i < trimmed.length) value = trimmed[i];
      else if (param.def) value = interp.evaluate(param.def, scope);
      else throw new PawError(`missing argument '${param.name}' for '${fn.name || "anonymous"}'`);
      scope.define(param.name, value);
    });
    try {
      interp.execBlock(fn.body.body, scope);
      return null; // no implicit return, same as a normal call
    } catch (e) {
      if (e && e.constructor && e.constructor.name === "ReturnSignal") return e.value ?? null;
      if (e && e.constructor
          && (e.constructor.name === "BreakSignal" || e.constructor.name === "ContinueSignal")) {
        throw new PawError(`'${e.constructor.name === "BreakSignal" ? "break" : "continue"}' outside a loop`);
      }
      throw e;
    }
  } finally {
    interp.depth--;
  }
}

// deterministic rng (mulberry32) so seeded temples match everywhere
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ORACLE_WORDS = [
  "poczekaj powoli, chmura też się budzi",
  "sata andagi bezpieczne, reszta się znajdzie",
  "mała świątynia, wielki sen",
  "ogonek na miejscu, dusza na miejscu",
  "wąż śpi, nie budź go bez potrzeby",
  "księżyc liczy do szesnastu kolorów",
];

export function createStdlib(host = {}, output = []) {
  host = host ?? {};
  let rng = mulberry32(0x9e3779b9);
  let oracleCounter = 0;
  const seedRng = (seed) => { rng = mulberry32(Math.floor(Number(seed) || 0)); };
  const memoryStorage = new Map(); // fallback when host.storage is absent

  const oraclePick = (seed) => {
    if (typeof host.oracle === "function") return host.oracle(seed);
    const s = seed === undefined || seed === null
      ? Math.floor(Date.now() / 86400000) + oracleCounter++
      : Math.floor(Number(seed) || 0);
    const r = mulberry32((s ^ 0x9e3779b9) >>> 0)();
    return ORACLE_WORDS[Math.floor(r * ORACLE_WORDS.length) % ORACLE_WORDS.length];
  };

  const need = (cond, msg) => { if (!cond) throw new PawError(msg); };
  const numArg = (v, name) => {
    need(typeof v === "number", `${name} expects a number, got ${typeName(v)}`);
    return v;
  };
  const strArg = (v) => (v === null || v === undefined ? "" : formatValue(v));
  // positional-or-named argument, like beep(freq = 330) already allowed
  const pick = (args, named, i, name, fallback) => named[name] ?? args[i] ?? fallback;
  const hostFn = (obj, name) =>
    (obj && typeof obj[name] === "function" ? obj[name].bind(obj) : null);

  const print = native("print", [], (args) => {
    const line = args.map(formatValue).join(" ");
    output.push(line);
    if (typeof host.print === "function") host.print(line);
    return null;
  });

  const beep = native("beep", ["freq", "ms"], (args, named) => {
    const freq = named.freq ?? args[0] ?? 880;
    const ms = named.ms ?? args[1] ?? 100;
    if (typeof host.beep === "function") host.beep(freq, ms);
    return null;
  });

  const draw = native("draw", [], (args, named) => {
    if (typeof host.draw === "function") {
      return host.draw(...args, ...(Object.keys(named).length ? [named] : [])) ?? null;
    }
    return null;
  }, {
    paw_stamp: native("draw.paw_stamp", ["x", "y", "color"], (args, named) => {
      if (typeof host.draw === "function") host.draw("paw_stamp", { ...named, args });
      return null;
    }),
    swatches: native("draw.swatches", [], (args) => {
      if (typeof host.draw === "function") host.draw("swatches", ...args);
      return null;
    }),
  });

  const oracle = native("oracle", ["seed"], (args, named) => oraclePick(named.seed ?? args[0]), {
    next: native("oracle.next", [], () => oraclePick(undefined)),
    show: native("oracle.show", [], () => {
      const sentence = oraclePick(undefined);
      output.push(sentence);
      if (typeof host.print === "function") host.print(sentence);
      return sentence;
    }),
    seed_today: native("oracle.seed_today", [], () => {
      const d = new Date();
      return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
    }),
  });

  // --- host API: gfx / term / keys / timer / storage / handlers ---
  // Colors are passed through exactly as .paw gave them: a palette index
  // 0-15 or a "#rrggbb" string. Palette resolution is the host's job.
  const gfx = {
    clear: native("gfx.clear", ["color"], (args, named) => {
      hostFn(host.gfx, "clear")?.(pick(args, named, 0, "color", 0));
      return null;
    }),
    rect: native("gfx.rect", ["x", "y", "w", "h", "color"], (args, named) => {
      hostFn(host.gfx, "rect")?.(
        pick(args, named, 0, "x", 0), pick(args, named, 1, "y", 0),
        pick(args, named, 2, "w", 0), pick(args, named, 3, "h", 0),
        pick(args, named, 4, "color", 15));
      return null;
    }),
    pixel: native("gfx.pixel", ["x", "y", "color"], (args, named) => {
      hostFn(host.gfx, "pixel")?.(
        pick(args, named, 0, "x", 0), pick(args, named, 1, "y", 0),
        pick(args, named, 2, "color", 15));
      return null;
    }),
    line: native("gfx.line", ["x0", "y0", "x1", "y1", "color"], (args, named) => {
      hostFn(host.gfx, "line")?.(
        pick(args, named, 0, "x0", 0), pick(args, named, 1, "y0", 0),
        pick(args, named, 2, "x1", 0), pick(args, named, 3, "y1", 0),
        pick(args, named, 4, "color", 15));
      return null;
    }),
    text: native("gfx.text", ["x", "y", "str", "color"], (args, named) => {
      hostFn(host.gfx, "text")?.(
        pick(args, named, 0, "x", 0), pick(args, named, 1, "y", 0),
        strArg(pick(args, named, 2, "str", "")),
        pick(args, named, 3, "color", 15));
      return null;
    }),
    // width/height are plain numbers in PawLang (boot.paw/shell.paw read
    // them as values), resolved once here: host number as-is, host
    // function called once, else the 640x480 temple default.
    width: (() => {
      const w = typeof host.gfx?.width === "function"
        ? host.gfx.width() : host.gfx?.width;
      return typeof w === "number" && Number.isFinite(w) ? w : 640;
    })(),
    height: (() => {
      const h = typeof host.gfx?.height === "function"
        ? host.gfx.height() : host.gfx?.height;
      return typeof h === "number" && Number.isFinite(h) ? h : 480;
    })(),
  };

  const term = {
    print: native("term.print", ["text", "color"], (args, named) => {
      const line = formatValue(named.text ?? args[0] ?? "");
      const color = named.color ?? args[1];
      output.push(line);
      const hostPrint = hostFn(host.term, "print");
      if (hostPrint) hostPrint(line, color);
      else if (typeof host.print === "function") host.print(line);
      return null;
    }),
    clear: native("term.clear", [], () => {
      hostFn(host.term, "clear")?.();
      return null;
    }),
    read_line: native("term.read_line", ["prompt"], (args, named) =>
      (typeof host.readLine === "function"
        ? String(host.readLine(named.prompt ?? args[0] ?? "") ?? "")
        : "")),
  };

  // `keys` was already the object-keys global, so the keyboard API rides
  // on it as props (same trick as draw.paw_stamp): keys(obj) still works,
  // and keys.pressed(name) / keys.last() are the keyboard.
  const keys = native("keys", ["obj"], ([o]) => {
    need(o && typeof o === "object" && !Array.isArray(o), `keys expects an object, got ${typeName(o)}`);
    return Object.keys(o);
  }, {
    pressed: native("keys.pressed", ["name"], (args, named) => {
      const pressed = hostFn(host.keys, "pressed");
      return pressed ? !!pressed(String(pick(args, named, 0, "name", ""))) : false;
    }),
    last: native("keys.last", [], () => {
      const last = hostFn(host.keys, "last")?.();
      return last === null || last === undefined ? null : String(last);
    }),
  });

  const timer = {
    // Epoch ms (oracle.paw derives the Europe/Warsaw date from this):
    // host.timer.now -> host.clock -> Date.now. Never performance.now.
    now: native("timer.now", [], () => {
      const fromTimer = hostFn(host.timer, "now")?.();
      if (typeof fromTimer === "number" && Number.isFinite(fromTimer)) return fromTimer;
      const fromClock = typeof host.clock === "function" ? host.clock() : null;
      if (typeof fromClock === "number" && Number.isFinite(fromClock)) return fromClock;
      return Date.now();
    }),
    // Non-blocking by design: returns 0 at once, never sleeps. Pace with
    // on_tick + timer.now() instead (see header).
    sleep_ms: native("timer.sleep_ms", ["ms"], () => 0),
  };

  const storage = {
    get: native("storage.get", ["key"], (args, named) => {
      const k = String(pick(args, named, 0, "key", ""));
      const get = hostFn(host.storage, "get");
      const v = get ? get(k) : memoryStorage.get(k);
      return v === null || v === undefined ? null : String(v);
    }),
    set: native("storage.set", ["key", "value"], (args, named) => {
      const k = String(pick(args, named, 0, "key", ""));
      const v = strArg(pick(args, named, 1, "value", ""));
      const set = hostFn(host.storage, "set");
      if (set) set(k, v); else memoryStorage.set(k, v);
      return null;
    }),
    remove: native("storage.remove", ["key"], (args, named) => {
      const k = String(pick(args, named, 0, "key", ""));
      const remove = hostFn(host.storage, "remove");
      if (remove) {
        const r = remove(k);
        return typeof r === "boolean" ? r : true;
      }
      return memoryStorage.delete(k);
    }),
  };

  const registerHandler = (kind) => native(`on_${kind}`, ["fn"], (args, named) => {
    const fn = named.fn ?? args[0];
    need(isPawFn(fn) || isNative(fn),
      `on_${kind} expects a function, got ${typeName(fn)}`);
    if (!host.handlers || typeof host.handlers !== "object") {
      try {
        host.handlers = { key: [], tick: [] };
      } catch {
        throw new PawError(`on_${kind}: host.handlers is not writable`);
      }
    }
    if (!Array.isArray(host.handlers[kind])) host.handlers[kind] = [];
    if (!Array.isArray(host.handlers.key)) host.handlers.key = [];
    if (!Array.isArray(host.handlers.tick)) host.handlers.tick = [];
    host.handlers[kind].push(fn);
    return host.handlers[kind].length;
  });

  const lib = {
    print, beep, draw, oracle, gfx, term, keys, timer, storage,
    on_key: registerHandler("key"),
    on_tick: registerHandler("tick"),
    len: native("len", ["x"], ([x]) => {
      if (typeof x === "string" || Array.isArray(x)) return x.length;
      if (x && typeof x === "object") return Object.keys(x).length;
      throw new PawError(`len expects a string, array or object, got ${typeName(x)}`);
    }),
    push: native("push", ["arr", "value"], (args) => {
      const [arr, ...vals] = args;
      need(Array.isArray(arr), `push expects an array, got ${typeName(arr)}`);
      return arr.push(...vals);
    }),
    pop: native("pop", ["arr"], ([arr]) => {
      need(Array.isArray(arr), `pop expects an array, got ${typeName(arr)}`);
      return arr.length ? arr.pop() : null;
    }),
    str: native("str", ["x"], ([x]) => formatValue(x)),
    num: native("num", ["x"], ([x]) => {
      if (typeof x === "number") return x;
      if (typeof x === "boolean") return x ? 1 : 0;
      const n = Number(x);
      return Number.isNaN(n) ? null : n;
    }),
    int: native("int", ["x"], ([x]) => {
      const n = typeof x === "number" ? x : Number(x);
      return Number.isNaN(n) ? null : Math.trunc(n);
    }),
    bool: native("bool", ["x"], ([x]) => truthy(x)),
    chr: native("chr", ["n"], ([n]) => String.fromCodePoint(numArg(n, "chr"))),
    ord: native("ord", ["s"], ([s]) => {
      const str = strArg(s);
      return str.length ? str.codePointAt(0) : null;
    }),
    abs: native("abs", ["x"], ([x]) => Math.abs(numArg(x, "abs"))),
    floor: native("floor", ["x"], ([x]) => Math.floor(numArg(x, "floor"))),
    ceil: native("ceil", ["x"], ([x]) => Math.ceil(numArg(x, "ceil"))),
    round: native("round", ["x"], ([x]) => Math.round(numArg(x, "round"))),
    sqrt: native("sqrt", ["x"], ([x]) => Math.sqrt(numArg(x, "sqrt"))),
    pow: native("pow", ["a", "b"], ([a, b]) => Math.pow(numArg(a, "pow"), numArg(b, "pow"))),
    sin: native("sin", ["x"], ([x]) => Math.sin(numArg(x, "sin"))),
    cos: native("cos", ["x"], ([x]) => Math.cos(numArg(x, "cos"))),
    tan: native("tan", ["x"], ([x]) => Math.tan(numArg(x, "tan"))),
    sign: native("sign", ["x"], ([x]) => Math.sign(numArg(x, "sign"))),
    clamp: native("clamp", ["x", "lo", "hi"], ([x, lo, hi]) =>
      Math.min(numArg(hi, "clamp"), Math.max(numArg(lo, "clamp"), numArg(x, "clamp")))),
    pi: Math.PI,
    tau: Math.PI * 2,
    min: native("min", [], (args) => Math.min(...args.map((a) => numArg(a, "min")))),
    max: native("max", [], (args) => Math.max(...args.map((a) => numArg(a, "max")))),
    random: native("random", ["a", "b"], (args, named) => {
      // random() -> [0,1) float; random(n) -> int in [0,n);
      // random(lo, hi) -> int in [lo,hi]. Seed first with seed_random(n)
      // or random(seed = n) for a deterministic sequence.
      if (named.seed !== undefined) seedRng(named.seed);
      if (args.length === 0) return rng();
      if (args.length === 1) return Math.floor(rng() * numArg(args[0], "random"));
      const lo = Math.ceil(numArg(args[0], "random"));
      const hi = Math.floor(numArg(args[1], "random"));
      return lo + Math.floor(rng() * (hi - lo + 1));
    }),
    seed_random: native("seed_random", ["seed"], ([s]) => { seedRng(s); return null; }),
    rng_seed: native("rng_seed", ["seed"], ([s]) => { seedRng(s); return null; }),
    rng_int: native("rng_int", ["lo", "hi"], ([lo, hi]) =>
      Math.ceil(lo) + Math.floor(rng() * (Math.floor(hi) - Math.ceil(lo) + 1))),
    clock: native("clock", [], () =>
      (typeof host.clock === "function" ? host.clock() : Date.now())),
    now_ms: native("now_ms", [], () =>
      (typeof host.clock === "function" ? host.clock() : Date.now())),
    upper: native("upper", ["s"], ([s]) => String(s ?? "").toUpperCase()),
    lower: native("lower", ["s"], ([s]) => String(s ?? "").toLowerCase()),
    trim: native("trim", ["s"], ([s]) => String(s ?? "").trim()),
    split: native("split", ["s", "sep"], ([s, sep]) =>
      sep === undefined ? String(s ?? "").split(/\s+/).filter(Boolean)
        : String(s ?? "").split(String(sep))),
    join: native("join", ["arr", "sep"], ([arr, sep]) => {
      need(Array.isArray(arr), `join expects an array, got ${typeName(arr)}`);
      return arr.map(formatValue).join(sep === undefined ? "" : String(sep));
    }),
    contains: native("contains", ["x", "item"], ([x, item]) => {
      if (typeof x === "string") return x.includes(strArg(item));
      if (Array.isArray(x)) return x.some((v) => deepEqual(v, item));
      throw new PawError(`contains expects a string or array, got ${typeName(x)}`);
    }),
    includes: native("includes", ["x", "item"], ([x, item]) => {
      if (typeof x === "string") return x.includes(strArg(item));
      if (Array.isArray(x)) return x.some((v) => deepEqual(v, item));
      throw new PawError(`includes expects a string or array, got ${typeName(x)}`);
    }),
    starts_with: native("starts_with", ["s", "prefix"], ([s, prefix]) =>
      String(s ?? "").startsWith(strArg(prefix))),
    ends_with: native("ends_with", ["s", "suffix"], ([s, suffix]) =>
      String(s ?? "").endsWith(strArg(suffix))),
    slice: native("slice", ["x", "a", "b"], ([x, a, b]) => {
      need(typeof x === "string" || Array.isArray(x),
        `slice expects a string or array, got ${typeName(x)}`);
      return x.slice(a ?? undefined, b ?? undefined);
    }),
    repeat: native("repeat", ["s", "n"], ([s, n]) =>
      String(s ?? "").repeat(Math.max(0, Math.floor(numArg(n ?? 0, "repeat"))))),
    pad: native("pad", ["s", "width", "fill"], ([s, width, fill]) =>
      String(s ?? "").padStart(Math.max(0, Math.floor(numArg(width ?? 0, "pad"))),
        fill === undefined ? " " : strArg(fill))),
    pad_start: native("pad_start", ["s", "width", "fill"], ([s, width, fill]) =>
      String(s ?? "").padStart(Math.max(0, Math.floor(numArg(width ?? 0, "pad_start"))),
        fill === undefined ? " " : strArg(fill))),
    pad_end: native("pad_end", ["s", "width", "fill"], ([s, width, fill]) =>
      String(s ?? "").padEnd(Math.max(0, Math.floor(numArg(width ?? 0, "pad_end"))),
        fill === undefined ? " " : strArg(fill))),
    map: native("map", ["arr", "fn"], ([arr, fn], _named, interp) => {
      need(Array.isArray(arr), `map expects an array, got ${typeName(arr)}`);
      return arr.map((v, i) => callPawValue(interp, fn, [v, i, arr]));
    }),
    filter: native("filter", ["arr", "fn"], ([arr, fn], _named, interp) => {
      need(Array.isArray(arr), `filter expects an array, got ${typeName(arr)}`);
      return arr.filter((v, i) => truthy(callPawValue(interp, fn, [v, i, arr])));
    }),
    reduce: native("reduce", ["arr", "fn", "init"], (args, named, interp) => {
      const [arr, fn] = args;
      need(Array.isArray(arr), `reduce expects an array, got ${typeName(arr)}`);
      const hasInit = args.length >= 3 || named.init !== undefined;
      let acc = hasInit ? (named.init ?? args[2]) : (arr.length ? arr[0] : null);
      for (let i = hasInit ? 0 : 1; i < arr.length; i++) {
        acc = callPawValue(interp, fn, [acc, arr[i], i, arr]);
      }
      return acc;
    }),
    sort: native("sort", ["arr", "cmp"], ([arr, cmp], _named, interp) => {
      need(Array.isArray(arr), `sort expects an array, got ${typeName(arr)}`);
      // in place, like the .sort() method; returns the same array
      if (cmp === undefined || cmp === null) {
        return arr.sort((a, b) => (typeof a === "number" && typeof b === "number" ? a - b
          : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
      }
      return arr.sort((a, b) => numArg(callPawValue(interp, cmp, [a, b]), "sort comparator"));
    }),
    reverse: native("reverse", ["arr"], ([arr]) => {
      need(Array.isArray(arr) || typeof arr === "string",
        `reverse expects an array or string, got ${typeName(arr)}`);
      // arrays reverse in place (like .reverse()); strings return a copy
      return Array.isArray(arr) ? arr.reverse() : [...arr].reverse().join("");
    }),
    index_of: native("index_of", ["x", "item"], ([x, item]) => {
      if (typeof x === "string") return x.indexOf(strArg(item));
      if (Array.isArray(x)) return x.findIndex((v) => deepEqual(v, item));
      throw new PawError(`index_of expects a string or array, got ${typeName(x)}`);
    }),
    type: native("type", ["x"], ([x]) => typeName(x)),
    values: native("values", ["obj"], ([o]) => {
      need(o && typeof o === "object" && !Array.isArray(o), `values expects an object, got ${typeName(o)}`);
      return Object.values(o);
    }),
    has: native("has", ["obj", "key"], ([o, k]) =>
      !!o && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, String(k))),
    range: native("range", ["a", "b"], (args) => {
      // half-open like python: range(3) = [0,1,2], range(1,3) = [1,2]
      const [lo, hi] = args.length === 1 ? [0, args[0]] : args;
      const out = [];
      for (let i = Math.ceil(lo); i < hi; i++) out.push(i);
      return out;
    }),
    assert: native("assert", ["cond", "msg"], ([cond, msg]) => {
      if (!truthy(cond)) throw new PawError(msg ? String(msg) : "assertion failed");
      return true;
    }),
    // temple furniture used by pawlang/*.paw — quiet without a host
    clear: native("clear", ["color"], (args, named) => {
      if (typeof host.draw === "function") host.draw("clear", named.color ?? args[0] ?? 0);
      return null;
    }),
    present: native("present", [], () => {
      if (typeof host.draw === "function") host.draw("present");
      return null;
    }),
    stamp: native("stamp", ["text"], (args) => {
      const line = args.map(formatValue).join(" ");
      output.push(line);
      if (typeof host.print === "function") host.print(line);
      return null;
    }),
    wait_key: native("wait_key", [], () =>
      (typeof host.key === "function" ? host.key() ?? null : null)),
    poll_key: native("poll_key", [], () =>
      (typeof host.key === "function" ? host.key() ?? null : null)),
    settings: { reduced_motion: false, muted: false },
    muted: false,
    screen: {
      mode: native("screen.mode", ["w", "h", "colors"], (args, named) => {
        if (typeof host.draw === "function") host.draw("screen.mode", { ...named, args });
        return null;
      }),
    },
    wait: {
      ms: native("wait.ms", ["ms"], () => false), // never blocks the interpreter
    },
  };
  return lib;
}
