// PawLang standard library + host hooks — templeos-paw
// host = { print(line), beep(freq, ms), oracle(seed?), draw(...args),
//          clock(), readLine(prompt), key(), maxSteps }
// Every hook is optional; missing hooks become quiet no-ops (print is
// still captured into the interpreter output), so .paw code runs headless.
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
  let rng = mulberry32(0x9e3779b9);
  let oracleCounter = 0;
  const seedRng = (seed) => { rng = mulberry32(Math.floor(Number(seed) || 0)); };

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

  const lib = {
    print, beep, draw, oracle,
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
    abs: native("abs", ["x"], ([x]) => Math.abs(numArg(x, "abs"))),
    floor: native("floor", ["x"], ([x]) => Math.floor(numArg(x, "floor"))),
    ceil: native("ceil", ["x"], ([x]) => Math.ceil(numArg(x, "ceil"))),
    round: native("round", ["x"], ([x]) => Math.round(numArg(x, "round"))),
    sqrt: native("sqrt", ["x"], ([x]) => Math.sqrt(numArg(x, "sqrt"))),
    pow: native("pow", ["a", "b"], ([a, b]) => Math.pow(numArg(a, "pow"), numArg(b, "pow"))),
    min: native("min", [], (args) => Math.min(...args.map((a) => numArg(a, "min")))),
    max: native("max", [], (args) => Math.max(...args.map((a) => numArg(a, "max")))),
    random: native("random", ["a", "b"], (args, named) => {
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
    type: native("type", ["x"], ([x]) => typeName(x)),
    keys: native("keys", ["obj"], ([o]) => {
      need(o && typeof o === "object" && !Array.isArray(o), `keys expects an object, got ${typeName(o)}`);
      return Object.keys(o);
    }),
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
    term: {
      print: native("term.print", ["text", "color"], (args, named) => {
        const line = formatValue(named.text ?? args[0] ?? "");
        output.push(line);
        if (typeof host.print === "function") host.print(line);
        return null;
      }),
      clear: native("term.clear", [], () => null),
      read_line: native("term.read_line", ["prompt"], (args, named) =>
        (typeof host.readLine === "function"
          ? String(host.readLine(named.prompt ?? args[0] ?? "") ?? "")
          : "")),
    },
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
