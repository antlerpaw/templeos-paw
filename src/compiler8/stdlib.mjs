import {
  PawBuiltin, PawPackage, PawSlice, PawMap, PawError, PawStruct,
  formatValue, formatValueQuoted, goString, typeNameOf,
} from "./values.mjs";
import { PawChan } from "./channel.mjs";
import {
  PawWaitGroup, PawMutex, PawRWMutex, PawOnce, PawCond, PawContext,
  PawTimer, PawTicker, PawStringBuilder, PawBuffer, PawAtomicInt,
  PawPool, PawMapSync, backgroundContext,
} from "./sync.mjs";
export function tuple(values) {
  return { __tuple: true, values };
}
export function isTuple(v) {
  return Boolean(v) && typeof v === "object" && v.__tuple === true;
}
export function typeValue(name) {
  return { tag: "typeValue", name };
}
function builtin(name, fn) {
  return new PawBuiltin(name, fn);
}
export function sprintf(format, args) {
  let out = "";
  let argIndex = 0;
  const s = String(format);
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== "%") {
      out += s[i];
      continue;
    }
    if (s[i + 1] === "%") {
      out += "%";
      i++;
      continue;
    }
    let j = i + 1;
    let flags = "";
    while (j < s.length && "-+ #0".includes(s[j])) flags += s[j++];
    let width = "";
    while (j < s.length && s[j] >= "0" && s[j] <= "9") width += s[j++];
    let precision = null;
    if (s[j] === ".") {
      j++;
      let p = "";
      while (j < s.length && s[j] >= "0" && s[j] <= "9") p += s[j++];
      precision = p === "" ? 0 : parseInt(p, 10);
    }
    const verb = s[j];
    if (!verb) {
      out += "%!(NOVERB)";
      break;
    }
    i = j;
    let arg;
    if (verb === "w") arg = args[argIndex++];
    else arg = args[argIndex++];
    let piece;
    switch (verb) {
      case "d": case "b": case "o": case "x": case "X": case "c": case "U": {
        const n = typeof arg === "number" ? Math.trunc(arg) : 0;
        if (verb === "d") piece = String(n);
        else if (verb === "b") piece = n.toString(2);
        else if (verb === "o") piece = n.toString(8);
        else if (verb === "x") piece = typeof arg === "string" ? [...arg].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("") : n.toString(16);
        else if (verb === "X") piece = n.toString(16).toUpperCase();
        else if (verb === "c") piece = String.fromCodePoint(n);
        else piece = `U+${n.toString(16).toUpperCase().padStart(4, "0")}`;
        if (precision !== null && verb === "d") piece = piece.padStart(precision, "0");
        break;
      }
      case "f": case "F": {
        const n = typeof arg === "number" ? arg : 0;
        piece = n.toFixed(precision ?? 6);
        break;
      }
      case "e": case "E": {
        const n = typeof arg === "number" ? arg : 0;
        piece = n.toExponential(precision ?? 6);
        if (verb === "E") piece = piece.toUpperCase();
        break;
      }
      case "g": case "G": {
        const n = typeof arg === "number" ? arg : 0;
        piece = precision !== null ? String(Number(n.toPrecision(precision))) : String(n);
        if (verb === "G") piece = piece.toUpperCase();
        break;
      }
      case "s": case "w":
        piece = goString(arg);
        if (precision !== null) piece = piece.slice(0, precision);
        break;
      case "q":
        piece = typeof arg === "string" ? JSON.stringify(arg) : formatValueQuoted(arg);
        break;
      case "t":
        piece = arg === true ? "true" : "false";
        break;
      case "v":
        piece = flags.includes("#") ? formatValueQuoted(arg) : formatValue(arg);
        break;
      case "T":
        piece = typeNameOf(arg);
        break;
      case "p":
        piece = arg && typeof arg === "object" && arg.id ? `0x${arg.id.toString(16)}` : "<nil>";
        break;
      default:
        piece = `%!${verb}(${typeNameOf(arg)}=${formatValue(arg)})`;
    }
    if (flags.includes("+") && typeof arg === "number" && arg >= 0 && "dfge".includes(verb)) piece = `+${piece}`;
    if (width) {
      const w = parseInt(width, 10);
      if (piece.length < w) {
        if (flags.includes("-")) piece = piece.padEnd(w, " ");
        else if (flags.includes("0") && "dfge".includes(verb)) {
          const sign = piece.startsWith("-") || piece.startsWith("+") ? piece[0] : "";
          piece = sign + piece.slice(sign.length).padStart(w - sign.length, "0");
        } else piece = piece.padStart(w, " ");
      }
    }
    out += piece;
  }
  if (argIndex < args.length) {
    const extra = args.slice(argIndex).map((a) => `${typeNameOf(a)}=${formatValue(a)}`).join(", ");
    out += `%!(EXTRA ${extra})`;
  }
  return out;
}
export function sprintArgs(args, spaces) {
  return args.map((a) => goString(a)).join(spaces ? " " : "");
}
function makeFmtPackage() {
  return new PawPackage("fmt", {
    Print: builtin("fmt.Print", function* (ctx, args) {
      const text = sprintArgs(args, false);
      ctx.runtime.print(text);
      return tuple([text.length, null]);
    }),
    Println: builtin("fmt.Println", function* (ctx, args) {
      const text = `${sprintArgs(args, true)}\n`;
      ctx.runtime.print(text);
      return tuple([text.length, null]);
    }),
    Printf: builtin("fmt.Printf", function* (ctx, args) {
      const text = sprintf(args[0] ?? "", args.slice(1));
      ctx.runtime.print(text);
      return tuple([text.length, null]);
    }),
    Sprint: builtin("fmt.Sprint", function* (ctx, args) {
      return sprintArgs(args, false);
    }),
    Sprintln: builtin("fmt.Sprintln", function* (ctx, args) {
      return `${sprintArgs(args, true)}\n`;
    }),
    Sprintf: builtin("fmt.Sprintf", function* (ctx, args) {
      return sprintf(args[0] ?? "", args.slice(1));
    }),
    Errorf: builtin("fmt.Errorf", function* (ctx, args) {
      return new PawError(sprintf(args[0] ?? "", args.slice(1)));
    }),
    Fprint: builtin("fmt.Fprint", function* (ctx, args) {
      const text = sprintArgs(args.slice(1), false);
      writeToTarget(args[0], text);
      return tuple([text.length, null]);
    }),
    Fprintln: builtin("fmt.Fprintln", function* (ctx, args) {
      const text = `${sprintArgs(args.slice(1), true)}\n`;
      writeToTarget(args[0], text);
      return tuple([text.length, null]);
    }),
    Fprintf: builtin("fmt.Fprintf", function* (ctx, args) {
      const text = sprintf(args[1] ?? "", args.slice(2));
      writeToTarget(args[0], text);
      return tuple([text.length, null]);
    }),
  });
}
function writeToTarget(target, text) {
  const obj = target && target.tag === "ptr" ? target.value : target;
  if (obj instanceof PawStringBuilder) obj.write(text);
  else if (obj instanceof PawBuffer) obj.writeString(text);
  else if (obj && typeof obj.write === "function") obj.write(text);
}
function stringSlice(items) {
  return new PawSlice(items);
}
function makeStringsPackage() {
  const unary = (name, fn) => builtin(name, function* (ctx, args) {
    return fn(String(args[0] ?? ""), args);
  });
  return new PawPackage("strings", {
    Builder: typeValue("strings.Builder"),
    ToUpper: unary("strings.ToUpper", (s) => s.toUpperCase()),
    ToLower: unary("strings.ToLower", (s) => s.toLowerCase()),
    Title: unary("strings.Title", (s) => s.replace(/\b\w/g, (c) => c.toUpperCase())),
    TrimSpace: unary("strings.TrimSpace", (s) => s.trim()),
    Trim: builtin("strings.Trim", function* (ctx, args) {
      const cut = String(args[1] ?? "");
      let s = String(args[0] ?? "");
      while (s && cut.includes(s[0])) s = s.slice(1);
      while (s && cut.includes(s.at(-1))) s = s.slice(0, -1);
      return s;
    }),
    TrimPrefix: builtin("strings.TrimPrefix", function* (ctx, args) {
      const s = String(args[0] ?? "");
      const p = String(args[1] ?? "");
      return s.startsWith(p) ? s.slice(p.length) : s;
    }),
    TrimSuffix: builtin("strings.TrimSuffix", function* (ctx, args) {
      const s = String(args[0] ?? "");
      const p = String(args[1] ?? "");
      return s.endsWith(p) ? s.slice(0, -p.length) : s;
    }),
    Contains: builtin("strings.Contains", function* (ctx, args) {
      return String(args[0] ?? "").includes(String(args[1] ?? ""));
    }),
    HasPrefix: builtin("strings.HasPrefix", function* (ctx, args) {
      return String(args[0] ?? "").startsWith(String(args[1] ?? ""));
    }),
    HasSuffix: builtin("strings.HasSuffix", function* (ctx, args) {
      return String(args[0] ?? "").endsWith(String(args[1] ?? ""));
    }),
    Index: builtin("strings.Index", function* (ctx, args) {
      return String(args[0] ?? "").indexOf(String(args[1] ?? ""));
    }),
    LastIndex: builtin("strings.LastIndex", function* (ctx, args) {
      return String(args[0] ?? "").lastIndexOf(String(args[1] ?? ""));
    }),
    Count: builtin("strings.Count", function* (ctx, args) {
      const s = String(args[0] ?? "");
      const sub = String(args[1] ?? "");
      if (!sub) return [...s].length + 1;
      return s.split(sub).length - 1;
    }),
    Split: builtin("strings.Split", function* (ctx, args) {
      const sep = String(args[1] ?? "");
      return stringSlice(sep === "" ? [...String(args[0] ?? "")] : String(args[0] ?? "").split(sep));
    }),
    SplitN: builtin("strings.SplitN", function* (ctx, args) {
      const parts = String(args[0] ?? "").split(String(args[1] ?? ""));
      const n = args[2] ?? parts.length;
      if (n <= 0) return stringSlice([]);
      if (parts.length <= n) return stringSlice(parts);
      return stringSlice([...parts.slice(0, n - 1), parts.slice(n - 1).join(String(args[1] ?? ""))]);
    }),
    Fields: unary("strings.Fields", (s) => stringSlice(s.trim() ? s.trim().split(/\s+/) : [])),
    Join: builtin("strings.Join", function* (ctx, args) {
      const elems = args[0] instanceof PawSlice ? args[0].elems : [];
      return elems.map(String).join(String(args[1] ?? ""));
    }),
    ReplaceAll: builtin("strings.ReplaceAll", function* (ctx, args) {
      return String(args[0] ?? "").split(String(args[1] ?? "")).join(String(args[2] ?? ""));
    }),
    Replace: builtin("strings.Replace", function* (ctx, args) {
      let s = String(args[0] ?? "");
      const old = String(args[1] ?? "");
      const replacement = String(args[2] ?? "");
      let n = args[3] ?? -1;
      while (n !== 0 && s.includes(old)) {
        s = s.replace(old, replacement);
        if (n > 0) n--;
        if (!old) break;
      }
      return s;
    }),
    Repeat: builtin("strings.Repeat", function* (ctx, args) {
      const n = args[1] ?? 0;
      if (n < 0) throw new Error("strings.Repeat: negative count");
      return String(args[0] ?? "").repeat(n);
    }),
    Compare: builtin("strings.Compare", function* (ctx, args) {
      const a = String(args[0] ?? "");
      const b = String(args[1] ?? "");
      return a < b ? -1 : a > b ? 1 : 0;
    }),
    EqualFold: builtin("strings.EqualFold", function* (ctx, args) {
      return String(args[0] ?? "").toLowerCase() === String(args[1] ?? "").toLowerCase();
    }),
    NewBuilder: builtin("strings.NewBuilder", function* () {
      return new PawStringBuilder();
    }),
    NewReader: builtin("strings.NewReader", function* (ctx, args) {
      return new PawStruct("strings.Reader", { S: String(args[0] ?? ""), Pos: 0 });
    }),
  });
}
function makeMathPackage() {
  const one = (name, fn) => builtin(name, function* (ctx, args) {
    return fn(Number(args[0] ?? 0));
  });
  const two = (name, fn) => builtin(name, function* (ctx, args) {
    return fn(Number(args[0] ?? 0), Number(args[1] ?? 0));
  });
  return new PawPackage("math", {
    Pi: Math.PI,
    E: Math.E,
    Phi: (1 + Math.sqrt(5)) / 2,
    Sqrt2: Math.SQRT2,
    MaxInt: Number.MAX_SAFE_INTEGER,
    Sqrt: one("math.Sqrt", Math.sqrt),
    Abs: one("math.Abs", Math.abs),
    Floor: one("math.Floor", Math.floor),
    Ceil: one("math.Ceil", Math.ceil),
    Round: one("math.Round", Math.round),
    Trunc: one("math.Trunc", Math.trunc),
    Sin: one("math.Sin", Math.sin),
    Cos: one("math.Cos", Math.cos),
    Tan: one("math.Tan", Math.tan),
    Asin: one("math.Asin", Math.asin),
    Acos: one("math.Acos", Math.acos),
    Atan: one("math.Atan", Math.atan),
    Log: one("math.Log", Math.log),
    Log2: one("math.Log2", Math.log2),
    Log10: one("math.Log10", Math.log10),
    Exp: one("math.Exp", Math.exp),
    Pow: two("math.Pow", Math.pow),
    Max: two("math.Max", Math.max),
    Min: two("math.Min", Math.min),
    Mod: two("math.Mod", (a, b) => a % b),
    Hypot: two("math.Hypot", Math.hypot),
    Atan2: two("math.Atan2", Math.atan2),
    IsNaN: builtin("math.IsNaN", function* (ctx, args) {
      return Number.isNaN(args[0]);
    }),
    IsInf: builtin("math.IsInf", function* (ctx, args) {
      const sign = args[1] ?? 0;
      if (sign > 0) return args[0] === Infinity;
      if (sign < 0) return args[0] === -Infinity;
      return !Number.isFinite(args[0]);
    }),
    Inf: builtin("math.Inf", function* (ctx, args) {
      return (args[0] ?? 1) >= 0 ? Infinity : -Infinity;
    }),
    NaN: builtin("math.NaN", function* () {
      return NaN;
    }),
  });
}
function sortElems(slice, compare) {
  if (!(slice instanceof PawSlice)) throw new Error("sort: argument is not a slice");
  slice.elems.sort(compare);
  return slice;
}
function makeSortPackage() {
  return new PawPackage("sort", {
    Ints: builtin("sort.Ints", function* (ctx, args) {
      sortElems(args[0], (a, b) => a - b);
      return null;
    }),
    Strings: builtin("sort.Strings", function* (ctx, args) {
      sortElems(args[0], (a, b) => (a < b ? -1 : a > b ? 1 : 0));
      return null;
    }),
    Float64s: builtin("sort.Float64s", function* (ctx, args) {
      sortElems(args[0], (a, b) => a - b);
      return null;
    }),
    Slice: builtin("sort.Slice", function* (ctx, args) {
      const slice = args[0];
      const less = args[1];
      if (!(slice instanceof PawSlice)) throw new Error("sort.Slice: not a slice");
      for (let i = 1; i < slice.elems.length; i++) {
        let j = i;
        while (j > 0) {
          const swap = yield* ctx.callValue(less, [j, j - 1]);
          if (!swap) break;
          const tmp = slice.elems[j];
          slice.elems[j] = slice.elems[j - 1];
          slice.elems[j - 1] = tmp;
          j--;
        }
      }
      return null;
    }),
    SliceIsSorted: builtin("sort.SliceIsSorted", function* (ctx, args) {
      const slice = args[0];
      const less = args[1];
      for (let i = 1; i < slice.elems.length; i++) {
        const bad = yield* ctx.callValue(less, [i, i - 1]);
        if (bad) return false;
      }
      return true;
    }),
    IntsAreSorted: builtin("sort.IntsAreSorted", function* (ctx, args) {
      const e = args[0].elems;
      return e.every((v, i) => i === 0 || e[i - 1] <= v);
    }),
    StringsAreSorted: builtin("sort.StringsAreSorted", function* (ctx, args) {
      const e = args[0].elems;
      return e.every((v, i) => i === 0 || e[i - 1] <= v);
    }),
    SearchInts: builtin("sort.SearchInts", function* (ctx, args) {
      const e = args[0].elems;
      const x = args[1];
      let lo = 0;
      let hi = e.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (e[mid] < x) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }),
    SearchStrings: builtin("sort.SearchStrings", function* (ctx, args) {
      const e = args[0].elems;
      const x = args[1];
      let lo = 0;
      let hi = e.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (e[mid] < x) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }),
    Reverse: builtin("sort.Reverse", function* (ctx, args) {
      if (args[0] instanceof PawSlice) args[0].elems.reverse();
      return args[0];
    }),
  });
}
function makeTimePackage() {
  return new PawPackage("time", {
    Nanosecond: 0,
    Microsecond: 0,
    Millisecond: 1,
    Second: 1000,
    Minute: 60000,
    Hour: 3600000,
    Duration: typeValue("time.Duration"),
    Timer: typeValue("time.Timer"),
    Ticker: typeValue("time.Ticker"),
    Now: builtin("time.Now", function* (ctx) {
      return ctx.runtime.virtualTime;
    }),
    Since: builtin("time.Since", function* (ctx, args) {
      return ctx.runtime.virtualTime - (args[0] ?? 0);
    }),
    Until: builtin("time.Until", function* (ctx, args) {
      return (args[0] ?? 0) - ctx.runtime.virtualTime;
    }),
    Unix: builtin("time.Unix", function* (ctx, args) {
      return (args[0] ?? 0) * 1000;
    }),
    Sleep: builtin("time.Sleep", function* (ctx, args) {
      yield { type: "sleep", ms: Math.max(0, Number(args[0] ?? 0)) };
      return null;
    }),
    After: builtin("time.After", function* (ctx, args) {
      const chan = new PawChan(null, 1);
      ctx.runtime.afterTimer(chan, Math.max(0, Number(args[0] ?? 0)));
      return chan;
    }),
    NewTimer: builtin("time.NewTimer", function* (ctx, args) {
      const ms = Math.max(0, Number(args[0] ?? 0));
      const chan = new PawChan(null, 1);
      const timer = new PawTimer(chan, ctx.runtime.virtualTime + ms);
      timer.entry = ctx.runtime.afterTimer(chan, ms);
      return timer;
    }),
    NewTicker: builtin("time.NewTicker", function* (ctx, args) {
      const period = Number(args[0] ?? 0);
      if (period <= 0) throw new Error("non-positive interval for NewTicker");
      const chan = new PawChan(null, 1);
      const ticker = new PawTicker(chan, period, ctx.runtime.virtualTime + period);
      ctx.runtime.tickerTimer(ticker);
      return ticker;
    }),
    Tick: builtin("time.Tick", function* (ctx, args) {
      const period = Number(args[0] ?? 0);
      if (period <= 0) return null;
      const chan = new PawChan(null, 1);
      const ticker = new PawTicker(chan, period, ctx.runtime.virtualTime + period);
      ctx.runtime.tickerTimer(ticker);
      return chan;
    }),
    ParseDuration: builtin("time.ParseDuration", function* (ctx, args) {
      const s = String(args[0] ?? "");
      const match = /^(-?\d+(?:\.\d+)?)(ns|us|µs|ms|s|m|h)$/.exec(s.trim());
      if (!match) return tuple([0, new PawError(`time: invalid duration ${JSON.stringify(s)}`)]);
      const mult = { ns: 0, us: 0, "µs": 0, ms: 1, s: 1000, m: 60000, h: 3600000 }[match[2]];
      return tuple([parseFloat(match[1]) * mult, null]);
    }),
  });
}
function makeSyncPackage() {
  return new PawPackage("sync", {
    WaitGroup: typeValue("sync.WaitGroup"),
    Mutex: typeValue("sync.Mutex"),
    RWMutex: typeValue("sync.RWMutex"),
    Once: typeValue("sync.Once"),
    Cond: typeValue("sync.Cond"),
    Pool: typeValue("sync.Pool"),
    Map: typeValue("sync.Map"),
    NewCond: builtin("sync.NewCond", function* (ctx, args) {
      return new PawCond(unwrapPtr(args[0]));
    }),
  });
}
export function unwrapPtr(v) {
  return v && v.tag === "ptr" ? v.value : v;
}
function makeContextPackage() {
  const cancelFunc = (ctxObj) => builtin("context.cancel", function* (ctx) {
    ctx.runtime.cancelContext(ctxObj, new PawError("context canceled"));
    return null;
  });
  return new PawPackage("context", {
    Canceled: new PawError("context canceled"),
    DeadlineExceeded: new PawError("context deadline exceeded"),
    Background: builtin("context.Background", function* () {
      return backgroundContext();
    }),
    TODO: builtin("context.TODO", function* () {
      return backgroundContext();
    }),
    WithCancel: builtin("context.WithCancel", function* (ctx, args) {
      const parent = args[0] instanceof PawContext ? args[0] : backgroundContext();
      const child = new PawContext(parent);
      if (parent.isCancelled()) ctx.runtime.cancelContext(child, new PawError("context canceled"));
      return tuple([child, cancelFunc(child)]);
    }),
    WithTimeout: builtin("context.WithTimeout", function* (ctx, args) {
      const parent = args[0] instanceof PawContext ? args[0] : backgroundContext();
      const child = new PawContext(parent);
      const ms = Math.max(0, Number(args[1] ?? 0));
      child.deadline = ctx.runtime.virtualTime + ms;
      scheduleContextTimeout(ctx.runtime, child, ms);
      return tuple([child, cancelFunc(child)]);
    }),
    WithDeadline: builtin("context.WithDeadline", function* (ctx, args) {
      const parent = args[0] instanceof PawContext ? args[0] : backgroundContext();
      const child = new PawContext(parent);
      child.deadline = Number(args[1] ?? 0);
      const ms = Math.max(0, child.deadline - ctx.runtime.virtualTime);
      scheduleContextTimeout(ctx.runtime, child, ms);
      return tuple([child, cancelFunc(child)]);
    }),
    WithValue: builtin("context.WithValue", function* (ctx, args) {
      const parent = args[0] instanceof PawContext ? args[0] : backgroundContext();
      const child = new PawContext(parent);
      child.values.set(String(args[1]), args[2]);
      return child;
    }),
  });
}
function scheduleContextTimeout(runtime, child, ms) {
  const chan = new PawChan(null, 1);
  const entry = runtime.afterTimer(chan, ms);
  const check = () => {
    if (entry.fired && !child.cancelled) {
      runtime.cancelContext(child, new PawError("context deadline exceeded"));
    }
  };
  const original = runtime.fireTimers.bind(runtime);
  runtime.fireTimers = function patched() {
    const result = original();
    check();
    return result;
  };
}
function makeErrorsPackage() {
  return new PawPackage("errors", {
    New: builtin("errors.New", function* (ctx, args) {
      return new PawError(String(args[0] ?? ""));
    }),
    Is: builtin("errors.Is", function* (ctx, args) {
      if (!args[0] || !args[1]) return args[0] === args[1];
      return goString(args[0]) === goString(args[1]);
    }),
    As: builtin("errors.As", function* (ctx, args) {
      return args[0] instanceof PawError;
    }),
    Unwrap: builtin("errors.Unwrap", function* () {
      return null;
    }),
    Join: builtin("errors.Join", function* (ctx, args) {
      const msgs = args.filter(Boolean).map(goString);
      return msgs.length ? new PawError(msgs.join("\n")) : null;
    }),
  });
}
function makeStrconvPackage() {
  return new PawPackage("strconv", {
    Itoa: builtin("strconv.Itoa", function* (ctx, args) {
      return String(Math.trunc(Number(args[0] ?? 0)));
    }),
    Atoi: builtin("strconv.Atoi", function* (ctx, args) {
      const s = String(args[0] ?? "");
      if (!/^-?\d+$/.test(s.trim())) return tuple([0, new PawError(`strconv.Atoi: parsing ${JSON.stringify(s)}: invalid syntax`)]);
      return tuple([parseInt(s, 10), null]);
    }),
    ParseInt: builtin("strconv.ParseInt", function* (ctx, args) {
      const s = String(args[0] ?? "");
      const base = args[1] ?? 10;
      const n = parseInt(s, base === 0 ? 10 : base);
      if (Number.isNaN(n)) return tuple([0, new PawError(`strconv.ParseInt: parsing ${JSON.stringify(s)}: invalid syntax`)]);
      return tuple([n, null]);
    }),
    ParseFloat: builtin("strconv.ParseFloat", function* (ctx, args) {
      const n = parseFloat(String(args[0] ?? ""));
      if (Number.isNaN(n)) return tuple([0, new PawError("strconv.ParseFloat: invalid syntax")]);
      return tuple([n, null]);
    }),
    FormatFloat: builtin("strconv.FormatFloat", function* (ctx, args) {
      const prec = args[2] ?? -1;
      const n = Number(args[0] ?? 0);
      return prec >= 0 ? n.toFixed(prec) : String(n);
    }),
    FormatInt: builtin("strconv.FormatInt", function* (ctx, args) {
      return Math.trunc(Number(args[0] ?? 0)).toString(args[1] ?? 10);
    }),
    Quote: builtin("strconv.Quote", function* (ctx, args) {
      return JSON.stringify(String(args[0] ?? ""));
    }),
    Unquote: builtin("strconv.Unquote", function* (ctx, args) {
      try {
        return tuple([JSON.parse(String(args[0] ?? '""')), null]);
      } catch {
        return tuple(["", new PawError("strconv.Unquote: invalid syntax")]);
      }
    }),
    ParseBool: builtin("strconv.ParseBool", function* (ctx, args) {
      const s = String(args[0] ?? "");
      if (["1", "t", "T", "true", "TRUE", "True"].includes(s)) return tuple([true, null]);
      if (["0", "f", "F", "false", "FALSE", "False"].includes(s)) return tuple([false, null]);
      return tuple([false, new PawError("strconv.ParseBool: invalid syntax")]);
    }),
  });
}
function makeRandPackage() {
  return new PawPackage("rand", {
    Seed: builtin("rand.Seed", function* (ctx, args) {
      ctx.runtime.rngState = (Number(args[0] ?? 1) >>> 0) || 1;
      return null;
    }),
    Intn: builtin("rand.Intn", function* (ctx, args) {
      const n = Math.trunc(Number(args[0] ?? 0));
      if (n <= 0) throw new Error("invalid argument to Intn");
      return Math.floor(ctx.runtime.rng() * n);
    }),
    Int: builtin("rand.Int", function* (ctx) {
      return Math.floor(ctx.runtime.rng() * 2147483647);
    }),
    Float64: builtin("rand.Float64", function* (ctx) {
      return ctx.runtime.rng();
    }),
    Shuffle: builtin("rand.Shuffle", function* (ctx, args) {
      const n = args[0] ?? 0;
      const swap = args[1];
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(ctx.runtime.rng() * (i + 1));
        yield* ctx.callValue(swap, [i, j]);
      }
      return null;
    }),
  });
}
function makeOsPackage() {
  return new PawPackage("os", {
    Args: new PawSlice(["pawgo"]),
    Stdout: typeValue("os.Stdout"),
    Stderr: typeValue("os.Stderr"),
    Getenv: builtin("os.Getenv", function* () {
      return "";
    }),
    Exit: builtin("os.Exit", function* (ctx, args) {
      throw new Error(`os.Exit(${args[0] ?? 0})`);
    }),
  });
}
function makeBytesPackage() {
  return new PawPackage("bytes", {
    Buffer: typeValue("bytes.Buffer"),
    NewBufferString: builtin("bytes.NewBufferString", function* (ctx, args) {
      const buf = new PawBuffer();
      buf.writeString(String(args[0] ?? ""));
      return buf;
    }),
    Contains: builtin("bytes.Contains", function* (ctx, args) {
      return goString(args[0]).includes(goString(args[1]));
    }),
  });
}
function makeAtomicPackage() {
  return new PawPackage("atomic", {
    Int64: typeValue("sync/atomic.Int64"),
    AddInt64: builtin("atomic.AddInt64", function* (ctx, args) {
      const target = unwrapPtr(args[0]);
      if (target instanceof PawAtomicInt) return target.add(args[1] ?? 0);
      throw new Error("atomic.AddInt64: bad target");
    }),
    LoadInt64: builtin("atomic.LoadInt64", function* (ctx, args) {
      const target = unwrapPtr(args[0]);
      return target instanceof PawAtomicInt ? target.load() : 0;
    }),
    StoreInt64: builtin("atomic.StoreInt64", function* (ctx, args) {
      const target = unwrapPtr(args[0]);
      if (target instanceof PawAtomicInt) target.store(args[1] ?? 0);
      return null;
    }),
  });
}
export const STDLIB_PACKAGES = {
  fmt: makeFmtPackage,
  strings: makeStringsPackage,
  math: makeMathPackage,
  sort: makeSortPackage,
  time: makeTimePackage,
  sync: makeSyncPackage,
  context: makeContextPackage,
  errors: makeErrorsPackage,
  strconv: makeStrconvPackage,
  rand: makeRandPackage,
  "math/rand": makeRandPackage,
  os: makeOsPackage,
  bytes: makeBytesPackage,
  atomic: makeAtomicPackage,
  "sync/atomic": makeAtomicPackage,
};
export function getPackage(path) {
  const factory = STDLIB_PACKAGES[path];
  if (!factory) return null;
  const pkg = factory();
  pkg.path = path;
  return pkg;
}
export function knownPackages() {
  return Object.keys(STDLIB_PACKAGES);
}
export function packageMembers(path) {
  const pkg = getPackage(path);
  return pkg ? pkg.memberNames() : [];
}
export { PawWaitGroup, PawMutex, PawRWMutex, PawOnce, PawCond, PawPool, PawMapSync };
