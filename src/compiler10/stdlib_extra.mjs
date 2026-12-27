import {
  PawArray, PawClass, PawFloat, PawHash, PawObject, PawProc, PawRange, PawRegexp,
  PawString, PawSymbol, BreakSignal, NextSignal, isTruthy, structuralEqual, unwrapNumber,
  inspectBasic, hashKey,
} from "./values.mjs";
import {
  makeEnumerator, makeLazyEnumerator, methodNameArg, defineMethodFromProc,
  gcd, makeRational, makeComplex,
} from "./stdlib.mjs";
import { enumValues, stringArg } from "./stdlib_collections.mjs";
export function installExtra(runtime, h, interpreter) {
  installMath(runtime, h);
  installTime(runtime, h);
  installRandom(runtime, h);
  installStruct(runtime, h);
  installOpenStruct(runtime, h);
  installSet(runtime, h);
  installJSON(runtime, h);
  installBase64Digest(runtime, h);
  installStringIOFileDir(runtime, h);
  installBindingEncoding(runtime, h);
  installRationalComplex(runtime, h);
  installSecureRandomUriCgi(runtime, h);
  void interpreter;
}
function moduleNamed(runtime, h, name) {
  let mod = runtime.classes.get(name);
  if (!mod) {
    mod = runtime.makeClass(name, null, true);
  }
  return mod;
}
function installMath(runtime, h) {
  const math = moduleNamed(runtime, h, "Math");
  const unary = (fn) => (ctx, self, args) => runtime.makeFloat(fn(runtime.expectNumber(args[0])));
  const table = {
    sqrt: (ctx, self, args) => {
      const value = runtime.expectNumber(args[0]);
      if (value < 0) runtime.raise("MathDomainError", "Numerical argument is out of domain - sqrt");
      return runtime.makeFloat(Math.sqrt(value));
    },
    cbrt: unary(Math.cbrt),
    sin: unary(Math.sin),
    cos: unary(Math.cos),
    tan: unary(Math.tan),
    asin: unary(Math.asin),
    acos: unary(Math.acos),
    atan: unary(Math.atan),
    atan2: (ctx, self, args) => runtime.makeFloat(Math.atan2(runtime.expectNumber(args[0]), runtime.expectNumber(args[1]))),
    sinh: unary(Math.sinh),
    cosh: unary(Math.cosh),
    tanh: unary(Math.tanh),
    asinh: unary(Math.asinh),
    acosh: unary(Math.acosh),
    atanh: unary(Math.atanh),
    exp: unary(Math.exp),
    log: (ctx, self, args) => {
      const value = runtime.expectNumber(args[0]);
      if (value < 0) runtime.raise("MathDomainError", "Numerical argument is out of domain - log");
      if (args.length > 1) return runtime.makeFloat(Math.log(value) / Math.log(runtime.expectNumber(args[1])));
      return runtime.makeFloat(Math.log(value));
    },
    log2: unary(Math.log2),
    log10: unary(Math.log10),
    hypot: (ctx, self, args) => runtime.makeFloat(Math.hypot(runtime.expectNumber(args[0]), runtime.expectNumber(args[1]))),
    ldexp: (ctx, self, args) => runtime.makeFloat(runtime.expectNumber(args[0]) * (2 ** runtime.expectInteger(args[1]))),
    frexp: (ctx, self, args) => {
      const value = runtime.expectNumber(args[0]);
      if (value === 0) return h.arr([0.0, 0]);
      const exponent = Math.floor(Math.log2(Math.abs(value))) + 1;
      const mantissa = value / (2 ** exponent);
      return h.arr([runtime.makeFloat(mantissa), exponent]);
    },
    erf: unary((value) => {
      const sign = value < 0 ? -1 : 1;
      const x = Math.abs(value);
      const t = 1 / (1 + 0.3275911 * x);
      const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
      return sign * y;
    }),
    erfc: (ctx, self, args) => runtime.makeFloat(1 - unwrapNumber(ctx.call(self, "erf", args))),
    gamma: unary((value) => Math.exp(logGamma(value))),
    lgamma: (ctx, self, args) => {
      const value = runtime.expectNumber(args[0]);
      return h.arr([runtime.makeFloat(logGamma(Math.abs(value))), value < 0 ? -1 : 1]);
    },
  };
  h.defAll(math, table);
  const singleton = runtime.singletonClassOf(math);
  for (const [name, fn] of Object.entries(table)) {
    runtime.defineBuiltin(singleton, name, fn);
  }
  math.constants.set("PI", runtime.makeFloat(Math.PI));
  math.constants.set("E", runtime.makeFloat(Math.E));
  runtime.topLevel.constants.set("Math", math);
}
export function logGamma(value) {
  const coefficients = [
    0.9999999999998099, 676.5203681218851, -1259.1392167224028,
    771.3234287776531, -176.6150291621406, 12.507343278686905,
    -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7,
  ];
  if (value < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * value)) - logGamma(1 - value);
  }
  const shifted = value - 1;
  let sum = coefficients[0];
  for (let i = 1; i < coefficients.length; i += 1) {
    sum += coefficients[i] / (shifted + i);
  }
  const t = shifted + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(sum);
}
function makeTime(runtime, h, date, utc = false) {
  const object = new PawObject(h.cls("Time"));
  object.data = { date, utc };
  return object;
}
function installTime(runtime, h) {
  const timeClass = h.cls("Time");
  timeClass.includedModules.push(h.cls("Comparable"));
  h.defClass(timeClass, "now", () => makeTime(runtime, h, new Date()));
  h.defClass(timeClass, "new", (ctx, self, args) => {
    if (args.length === 0) return makeTime(runtime, h, new Date());
    return ctx.call(self, "local", args);
  });
  h.defClass(timeClass, "at", (ctx, self, args) => {
    if (args[0] instanceof PawObject && args[0].data && args[0].data.date) {
      return makeTime(runtime, h, new Date(args[0].data.date.getTime()), args[0].data.utc);
    }
    const seconds = runtime.expectNumber(args[0]);
    const extra = args.length > 1 ? runtime.expectNumber(args[1]) / 1000000 : 0;
    return makeTime(runtime, h, new Date((seconds + extra) * 1000));
  });
  const buildTime = (utc) => (ctx, self, args) => {
    const year = runtime.expectInteger(args[0]);
    const month = args.length > 1 ? runtime.expectInteger(args[1]) : 1;
    const day = args.length > 2 ? runtime.expectInteger(args[2]) : 1;
    const hour = args.length > 3 ? runtime.expectInteger(args[3]) : 0;
    const minute = args.length > 4 ? runtime.expectInteger(args[4]) : 0;
    const second = args.length > 5 ? runtime.expectNumber(args[5]) : 0;
    const wholeSecond = Math.floor(second);
    const millis = Math.round((second - wholeSecond) * 1000);
    const date = utc
      ? new Date(Date.UTC(year, month - 1, day, hour, minute, wholeSecond, millis))
      : new Date(year, month - 1, day, hour, minute, wholeSecond, millis);
    return makeTime(runtime, h, date, utc);
  };
  h.defClass(timeClass, "utc", buildTime(true));
  h.defClass(timeClass, "gm", buildTime(true));
  h.defClass(timeClass, "local", buildTime(false));
  h.defClass(timeClass, "mktime", buildTime(false));
  const part = (getter, utcGetter) => (ctx, self) => {
    const date = self.data.date;
    return self.data.utc ? date[utcGetter]() : date[getter]();
  };
  const table = {
    year: part("getFullYear", "getUTCFullYear"),
    month: (ctx, self) => (self.data.utc ? self.data.date.getUTCMonth() : self.data.date.getMonth()) + 1,
    mon: (ctx, self) => ctx.call(self, "month", []),
    day: part("getDate", "getUTCDate"),
    mday: part("getDate", "getUTCDate"),
    hour: part("getHours", "getUTCHours"),
    min: part("getMinutes", "getUTCMinutes"),
    sec: part("getSeconds", "getUTCSeconds"),
    usec: (ctx, self) => self.data.date.getMilliseconds() * 1000,
    nsec: (ctx, self) => self.data.date.getMilliseconds() * 1000000,
    subsec: (ctx, self) => self.data.date.getMilliseconds() / 1000,
    wday: part("getDay", "getUTCDay"),
    yday: (ctx, self) => {
      const date = self.data.date;
      const start = self.data.utc
        ? Date.UTC(date.getUTCFullYear(), 0, 0)
        : new Date(date.getFullYear(), 0, 0).getTime();
      return Math.floor((date.getTime() - start) / 86400000);
    },
    to_i: (ctx, self) => Math.floor(self.data.date.getTime() / 1000),
    to_f: (ctx, self) => runtime.makeFloat(self.data.date.getTime() / 1000),
    to_r: (ctx, self) => ctx.call(ctx.call(self, "to_f", []), "to_r", []),
    to_a: (ctx, self) => h.arr([
      ctx.call(self, "sec", []),
      ctx.call(self, "min", []),
      ctx.call(self, "hour", []),
      ctx.call(self, "day", []),
      ctx.call(self, "month", []),
      ctx.call(self, "year", []),
      ctx.call(self, "wday", []),
      ctx.call(self, "yday", []),
      false,
      h.str(self.data.utc ? "UTC" : "local"),
    ]),
    "+": (ctx, self, args) => {
      const seconds = runtime.expectNumber(args[0]);
      return makeTime(runtime, h, new Date(self.data.date.getTime() + seconds * 1000), self.data.utc);
    },
    "-": (ctx, self, args) => {
      if (args[0] instanceof PawObject && args[0].data && args[0].data.date) {
        return runtime.makeFloat((self.data.date.getTime() - args[0].data.date.getTime()) / 1000);
      }
      const seconds = runtime.expectNumber(args[0]);
      return makeTime(runtime, h, new Date(self.data.date.getTime() - seconds * 1000), self.data.utc);
    },
    "<=>": (ctx, self, args) => {
      if (!(args[0] instanceof PawObject) || !args[0].data || !args[0].data.date) return null;
      const diff = self.data.date.getTime() - args[0].data.date.getTime();
      if (diff < 0) return -1;
      if (diff > 0) return 1;
      return 0;
    },
    "==": (ctx, self, args) => args[0] instanceof PawObject
      && args[0].data
      && args[0].data.date
      && self.data.date.getTime() === args[0].data.date.getTime(),
    "eql?": (ctx, self, args) => ctx.call(self, "==", args),
    hash: (ctx, self) => Math.abs(Math.floor(self.data.date.getTime() / 1000)),
    utc: (ctx, self) => {
      self.data.utc = true;
      return self;
    },
    gmtime: (ctx, self) => ctx.call(self, "utc", []),
    getutc: (ctx, self) => makeTime(runtime, h, new Date(self.data.date.getTime()), true),
    getgm: (ctx, self) => ctx.call(self, "getutc", []),
    localtime: (ctx, self) => {
      self.data.utc = false;
      return self;
    },
    getlocal: (ctx, self) => makeTime(runtime, h, new Date(self.data.date.getTime()), false),
    "utc?": (ctx, self) => Boolean(self.data.utc),
    "gmt?": (ctx, self) => Boolean(self.data.utc),
    zone: (ctx, self) => h.str(self.data.utc ? "UTC" : "local"),
    utc_offset: (ctx, self) => (self.data.utc ? 0 : -self.data.date.getTimezoneOffset() * 60),
    gmt_offset: (ctx, self) => ctx.call(self, "utc_offset", []),
    "dst?": () => false,
    "isdst": () => false,
    "sunday?": (ctx, self) => ctx.call(self, "wday", []) === 0,
    "monday?": (ctx, self) => ctx.call(self, "wday", []) === 1,
    "tuesday?": (ctx, self) => ctx.call(self, "wday", []) === 2,
    "wednesday?": (ctx, self) => ctx.call(self, "wday", []) === 3,
    "thursday?": (ctx, self) => ctx.call(self, "wday", []) === 4,
    "friday?": (ctx, self) => ctx.call(self, "wday", []) === 5,
    "saturday?": (ctx, self) => ctx.call(self, "wday", []) === 6,
    strftime: (ctx, self, args) => h.str(strftime(runtime, ctx, self, stringArg(runtime, args[0]))),
    to_s: (ctx, self) => h.str(strftime(runtime, ctx, self, "%Y-%m-%d %H:%M:%S %z")),
    inspect: (ctx, self) => h.str(strftime(runtime, ctx, self, "%Y-%m-%d %H:%M:%S %z")),
    ctime: (ctx, self) => h.str(strftime(runtime, ctx, self, "%a %b %e %H:%M:%S %Y")),
    asctime: (ctx, self) => ctx.call(self, "ctime", []),
    round: (ctx, self, args) => {
      const digits = args.length > 0 ? runtime.expectInteger(args[0]) : 0;
      const factor = 10 ** (3 - digits);
      const millis = Math.round(self.data.date.getTime() / factor) * factor;
      return makeTime(runtime, h, new Date(millis), self.data.utc);
    },
    floor: (ctx, self, args) => {
      const digits = args.length > 0 ? runtime.expectInteger(args[0]) : 0;
      const factor = 10 ** (3 - digits);
      const millis = Math.floor(self.data.date.getTime() / factor) * factor;
      return makeTime(runtime, h, new Date(millis), self.data.utc);
    },
    ceil: (ctx, self, args) => {
      const digits = args.length > 0 ? runtime.expectInteger(args[0]) : 0;
      const factor = 10 ** (3 - digits);
      const millis = Math.ceil(self.data.date.getTime() / factor) * factor;
      return makeTime(runtime, h, new Date(millis), self.data.utc);
    },
  };
  h.defAll(timeClass, table);
}
export function strftime(runtime, ctx, time, format) {
  const get = (name) => ctx.call(time, name, []);
  const pad = (value, width = 2) => String(value).padStart(width, "0");
  const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  let out = "";
  for (let i = 0; i < format.length; i += 1) {
    if (format[i] !== "%") {
      out += format[i];
      continue;
    }
    i += 1;
    let flag = "";
    if (format[i] === "-" || format[i] === "_" || format[i] === "0") {
      flag = format[i];
      i += 1;
    }
    const spec = format[i];
    const hour = get("hour");
    switch (spec) {
      case "%": out += "%"; break;
      case "Y": out += pad(get("year"), 4); break;
      case "y": out += pad(get("year") % 100); break;
      case "m": out += flag === "-" ? String(get("month")) : pad(get("month")); break;
      case "d": out += flag === "-" ? String(get("day")) : pad(get("day")); break;
      case "e": out += String(get("day")).padStart(2, " "); break;
      case "H": out += pad(hour); break;
      case "k": out += String(hour).padStart(2, " "); break;
      case "I": out += pad(hour % 12 === 0 ? 12 : hour % 12); break;
      case "l": out += String(hour % 12 === 0 ? 12 : hour % 12).padStart(2, " "); break;
      case "M": out += pad(get("min")); break;
      case "S": out += pad(get("sec")); break;
      case "L": out += pad(Math.floor(get("usec") / 1000), 3); break;
      case "N": out += pad(get("nsec"), 9); break;
      case "p": out += hour < 12 ? "AM" : "PM"; break;
      case "P": out += hour < 12 ? "am" : "pm"; break;
      case "A": out += weekdays[get("wday")]; break;
      case "a": out += weekdays[get("wday")].slice(0, 3); break;
      case "B": out += months[get("month") - 1]; break;
      case "b":
      case "h": out += months[get("month") - 1].slice(0, 3); break;
      case "j": out += pad(get("yday"), 3); break;
      case "u": out += String(get("wday") === 0 ? 7 : get("wday")); break;
      case "w": out += String(get("wday")); break;
      case "F": out += `${pad(get("year"), 4)}-${pad(get("month"))}-${pad(get("day"))}`; break;
      case "T":
      case "X": out += `${pad(hour)}:${pad(get("min"))}:${pad(get("sec"))}`; break;
      case "R": out += `${pad(hour)}:${pad(get("min"))}`; break;
      case "r": out += `${pad(hour % 12 === 0 ? 12 : hour % 12)}:${pad(get("min"))}:${pad(get("sec"))} ${hour < 12 ? "AM" : "PM"}`; break;
      case "D": out += `${pad(get("month"))}/${pad(get("day"))}/${pad(get("year") % 100)}`; break;
      case "s": out += String(get("to_i")); break;
      case "z": {
        const offset = get("utc_offset");
        const sign = offset < 0 ? "-" : "+";
        const abs = Math.abs(offset);
        out += `${sign}${pad(Math.floor(abs / 3600))}${pad(Math.floor((abs % 3600) / 60))}`;
        break;
      }
      case "Z": out += get("zone").value; break;
      case "C": out += pad(Math.floor(get("year") / 100)); break;
      case "G": out += pad(get("year"), 4); break;
      case "V": out += pad(Math.ceil(get("yday") / 7)); break;
      case "n": out += "\n"; break;
      case "t": out += "\t"; break;
      default: out += `%${spec || ""}`; break;
    }
  }
  void runtime;
  return out;
}
function installRandom(runtime, h) {
  const randomClass = h.cls("Random");
  const makeRandom = (seed) => {
    const object = new PawObject(randomClass);
    object.data = { state: (seed >>> 0) || 1, seed };
    return object;
  };
  const nextValue = (object) => {
    let state = (object.data.state + 0x9e3779b9) >>> 0;
    object.data.state = state;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    z = (z ^ (z >>> 16)) >>> 0;
    return z / 4294967296;
  };
  h.defClass(randomClass, "new", (ctx, self, args) => {
    const seed = args.length > 0 ? runtime.expectInteger(args[0]) : Math.floor(Math.random() * 2 ** 31);
    return makeRandom(seed);
  });
  h.defClass(randomClass, "rand", (ctx, self, args) => {
    const object = makeRandom(runtime.randomState);
    const result = ctx.call(object, "rand", args);
    runtime.randomState = object.data.state;
    return result;
  });
  h.defClass(randomClass, "srand", (ctx, self, args) => {
    const previous = runtime.randomState;
    runtime.randomState = (args.length > 0 ? runtime.expectInteger(args[0]) : Math.floor(Math.random() * 2 ** 31)) >>> 0 || 1;
    return previous;
  });
  h.defClass(randomClass, "bytes", (ctx, self, args) => {
    const count = runtime.expectInteger(args[0]);
    let out = "";
    for (let i = 0; i < count; i += 1) {
      out += String.fromCharCode(Math.floor(runtime.nextRandom() * 256));
    }
    return h.str(out);
  });
  const table = {
    rand: (ctx, self, args) => {
      if (args.length === 0 || args[0] === null) return runtime.makeFloat(nextValue(self));
      const limit = args[0];
      if (limit instanceof PawRange) {
        const begin = limit.begin;
        const end = limit.end;
        if (Number.isInteger(begin) && Number.isInteger(end)) {
          const size = end - begin + (limit.excludeEnd ? 0 : 1);
          return begin + Math.floor(nextValue(self) * size);
        }
        return runtime.makeFloat(begin + nextValue(self) * (end - begin));
      }
      const max = runtime.expectInteger(limit);
      if (max <= 0) return runtime.makeFloat(nextValue(self));
      return Math.floor(nextValue(self) * max);
    },
    bytes: (ctx, self, args) => {
      const count = runtime.expectInteger(args[0]);
      let out = "";
      for (let i = 0; i < count; i += 1) {
        out += String.fromCharCode(Math.floor(nextValue(self) * 256));
      }
      return h.str(out);
    },
    seed: (ctx, self) => self.data.seed,
    inspect: (ctx, self) => h.str(`#<Random:0x${self.objectId.toString(16)}>`),
  };
  h.defAll(randomClass, table);
  const defaultRandom = makeRandom(runtime.randomState);
  randomClass.constants.set("DEFAULT", defaultRandom);
}
function installStruct(runtime, h) {
  const structClass = h.cls("Struct");
  structClass.includedModules.push(h.cls("Enumerable"));
  h.defClass(structClass, "new", (ctx, self, args, kwargs, block) => {
    let className = null;
    let members = [...args];
    if (members.length > 0 && members[0] instanceof PawString) {
      className = members[0].value;
      members = members.slice(1);
    }
    const memberNames = members.map((member) => {
      if (member instanceof PawSymbol) return member.name;
      if (member instanceof PawString) return member.value;
      runtime.raise("TypeError", `${runtime.inspect(member)} is not a symbol nor a string`);
      return "";
    });
    const keywordInit = kwargs && kwargs.has("keyword_init") ? isTruthy(kwargs.get("keyword_init")) : false;
    const klass = new PawClass(className ? `Struct::${className}` : null, structClass, false);
    klass.klass = h.cls("Class");
    klass.data = { structMembers: memberNames, keywordInit };
    if (className) {
      structClass.constants.set(className, klass);
    }
    defineStructMethods(runtime, h, klass, memberNames, keywordInit);
    if (block) {
      const proc = cloneWithCref(runtime, block, klass);
      runtime.callProc(proc, [klass], new Map(), null, ctx.frame);
    }
    return klass;
  });
  const baseTable = {
    initialize: (ctx, self, args, kwargs) => {
      const klass = runtime.classOf(self);
      const members = klass.data && klass.data.structMembers ? klass.data.structMembers : [];
      const keywordInit = klass.data && klass.data.keywordInit;
      self.data = { structValues: new Map() };
      if (keywordInit) {
        for (const member of members) {
          self.data.structValues.set(member, kwargs.has(member) ? kwargs.get(member) : null);
        }
        for (const key of kwargs.keys()) {
          if (!members.includes(key)) runtime.raise("ArgumentError", `unknown keywords: ${key}`);
        }
      } else {
        if (args.length > members.length) {
          runtime.raise("ArgumentError", "struct size differs");
        }
        members.forEach((member, index) => {
          self.data.structValues.set(member, index < args.length ? args[index] : null);
        });
      }
      return self;
    },
    members: (ctx, self) => {
      const klass = runtime.classOf(self);
      const members = klass.data && klass.data.structMembers ? klass.data.structMembers : [];
      return h.arr(members.map((member) => h.sym(member)));
    },
    length: (ctx, self) => ctx.call(self, "members", []).items.length,
    size: (ctx, self) => ctx.call(self, "length", []),
    values: (ctx, self) => {
      const members = ctx.call(self, "members", []).items.map((member) => member.name);
      return h.arr(members.map((member) => self.data.structValues.get(member)));
    },
    to_a: (ctx, self) => ctx.call(self, "values", []),
    to_h: (ctx, self, args, kwargs, block) => {
      const hash = h.hash();
      const members = ctx.call(self, "members", []).items.map((member) => member.name);
      for (const member of members) {
        const value = self.data.structValues.get(member);
        if (block) {
          const pair = ctx.callProc(block, [h.sym(member), value]);
          if (pair instanceof PawArray) hash.set(pair.items[0], pair.items[1]);
        } else {
          hash.set(h.sym(member), value);
        }
      }
      return hash;
    },
    each: (ctx, self, args, kwargs, block) => {
      const values = ctx.call(self, "values", []).items;
      if (!block) return makeEnumerator(runtime, () => values.map((value) => [value]), self, "each");
      for (const value of values) ctx.callProc(block, [value]);
      return self;
    },
    each_pair: (ctx, self, args, kwargs, block) => {
      const members = ctx.call(self, "members", []).items;
      if (!block) {
        return makeEnumerator(runtime, () => members.map((member) => [member, self.data.structValues.get(member.name)]), self, "each_pair");
      }
      for (const member of members) {
        ctx.callProc(block, [member, self.data.structValues.get(member.name)]);
      }
      return self;
    },
    "[]": (ctx, self, args) => {
      const members = ctx.call(self, "members", []).items.map((member) => member.name);
      if (typeof args[0] === "number") {
        const index = args[0] < 0 ? members.length + args[0] : args[0];
        if (index < 0 || index >= members.length) runtime.raise("IndexError", "offset out of range");
        return self.data.structValues.get(members[index]);
      }
      const name = args[0] instanceof PawSymbol ? args[0].name : stringArg(runtime, args[0]);
      if (!members.includes(name)) runtime.raise("NameError", `no member '${name}' in struct`);
      return self.data.structValues.get(name);
    },
    "[]=": (ctx, self, args) => {
      runtime.checkFrozen(self);
      const members = ctx.call(self, "members", []).items.map((member) => member.name);
      let name;
      if (typeof args[0] === "number") {
        const index = args[0] < 0 ? members.length + args[0] : args[0];
        name = members[index];
      } else {
        name = args[0] instanceof PawSymbol ? args[0].name : stringArg(runtime, args[0]);
      }
      if (!members.includes(name)) runtime.raise("NameError", `no member '${name}' in struct`);
      self.data.structValues.set(name, args[1]);
      return args[1];
    },
    dig: (ctx, self, args) => {
      let current = ctx.call(self, "[]", [args[0]]);
      for (let i = 1; i < args.length; i += 1) {
        if (current === null) return null;
        current = ctx.call(current, "dig", args.slice(i));
        return current;
      }
      return current;
    },
    "==": (ctx, self, args) => {
      if (runtime.classOf(self) !== runtime.classOf(args[0])) return false;
      const mine = ctx.call(self, "values", []).items;
      const theirs = ctx.call(args[0], "values", []).items;
      return mine.every((value, index) => runtime.equals(value, theirs[index]));
    },
    "eql?": (ctx, self, args) => ctx.call(self, "==", args),
    hash: (ctx, self) => {
      const values = ctx.call(self, "values", []).items;
      let hash = 0;
      for (const value of values) hash = (hash * 31 + hashKey(value).length) | 0;
      return Math.abs(hash);
    },
    inspect: (ctx, self) => {
      const klass = runtime.classOf(self);
      const name = klass.name || "Struct";
      const members = ctx.call(self, "members", []).items;
      const parts = members.map((member) => `${member.name}=${runtime.inspect(self.data.structValues.get(member.name))}`);
      return h.str(`#<struct ${name} ${parts.join(", ")}>`);
    },
    to_s: (ctx, self) => ctx.call(self, "inspect", []),
    deconstruct: (ctx, self) => ctx.call(self, "values", []),
    deconstruct_keys: (ctx, self, args) => {
      const hash = h.hash();
      const members = ctx.call(self, "members", []).items.map((member) => member.name);
      const wanted = args[0] === null ? members : args[0].items.map((item) => item instanceof PawSymbol ? item.name : stringArg(runtime, item));
      for (const member of wanted) {
        if (members.includes(member)) hash.set(h.sym(member), self.data.structValues.get(member));
      }
      return hash;
    },
  };
  h.defAll(structClass, baseTable);
}
function defineStructMethods(runtime, h, klass, memberNames, keywordInit) {
  void keywordInit;
  for (const member of memberNames) {
    runtime.defineBuiltin(klass, member, (ctx, self) => {
      if (!self.data || !self.data.structValues) return null;
      return self.data.structValues.get(member);
    });
    runtime.defineBuiltin(klass, `${member}=`, (ctx, self, args) => {
      runtime.checkFrozen(self);
      if (!self.data) self.data = { structValues: new Map() };
      self.data.structValues.set(member, args[0]);
      return args[0];
    });
  }
  const singleton = runtime.singletonClassOf(klass);
  runtime.defineBuiltin(singleton, "members", () => h.arr(memberNames.map((member) => h.sym(member))));
  runtime.defineBuiltin(singleton, "keyword_init?", () => Boolean(keywordInit));
  runtime.defineBuiltin(singleton, "new", (ctx, self, args, kwargs, block) => {
    const object = new PawObject(klass);
    runtime.callMethod(object, "initialize", args, kwargs, block, {
      frame: ctx.frame,
      bypassVisibility: true,
    });
    return object;
  });
}
export function cloneWithCref(runtime, proc, cref) {
  const copy = runtime.makeProc({
    params: proc.params,
    body: proc.body,
    env: proc.env,
    selfValue: cref,
    cref,
    crefStack: [cref, ...(proc.crefStack || [])],
    isLambda: proc.isLambda,
    builtin: proc.builtin,
  });
  copy.returnTarget = proc.returnTarget;
  copy.capturedBlock = proc.capturedBlock;
  return copy;
}
function installOpenStruct(runtime, h) {
  const openStruct = runtime.makeClass("OpenStruct", h.cls("Object"));
  openStruct.includedModules.push(h.cls("Enumerable"));
  const table = {
    initialize: (ctx, self, args, kwargs) => {
      self.data = { table: h.hash() };
      const source = args[0] instanceof PawHash ? args[0] : null;
      if (source) {
        for (const [key, value] of source.pairs()) {
          const name = key instanceof PawSymbol ? key.name : stringArg(runtime, key);
          self.data.table.set(h.sym(name), value);
        }
      }
      for (const [key, value] of kwargs.entries()) {
        self.data.table.set(h.sym(key), value);
      }
      return self;
    },
    "[]": (ctx, self, args) => {
      const name = args[0] instanceof PawSymbol ? args[0].name : stringArg(runtime, args[0]);
      const entry = self.data.table.getEntry(h.sym(name));
      return entry ? entry.value : null;
    },
    "[]=": (ctx, self, args) => {
      runtime.checkFrozen(self);
      const name = args[0] instanceof PawSymbol ? args[0].name : stringArg(runtime, args[0]);
      self.data.table.set(h.sym(name), args[1]);
      return args[1];
    },
    to_h: (ctx, self, args, kwargs, block) => {
      const hash = h.hash();
      for (const [key, value] of self.data.table.pairs()) {
        if (block) {
          const pair = ctx.callProc(block, [key, value]);
          if (pair instanceof PawArray) hash.set(pair.items[0], pair.items[1]);
        } else {
          hash.set(key, value);
        }
      }
      return hash;
    },
    each_pair: (ctx, self, args, kwargs, block) => {
      if (!block) return makeEnumerator(runtime, () => self.data.table.pairs().map(([k, v]) => [k, v]), self, "each_pair");
      for (const [key, value] of self.data.table.pairs()) ctx.callProc(block, [key, value]);
      return self;
    },
    delete_field: (ctx, self, args) => {
      runtime.checkFrozen(self);
      const name = args[0] instanceof PawSymbol ? args[0].name : stringArg(runtime, args[0]);
      const entry = self.data.table.delete(h.sym(name));
      return entry ? entry.value : null;
    },
    inspect: (ctx, self) => {
      const parts = self.data.table.pairs().map(([key, value]) => `${key.name}=${runtime.inspect(value)}`);
      return h.str(`#<OpenStruct ${parts.join(", ")}>`);
    },
    to_s: (ctx, self) => ctx.call(self, "inspect", []),
    "==": (ctx, self, args) => {
      if (!(args[0] instanceof PawObject) || !args[0].data || !args[0].data.table) return false;
      return runtime.equals(self.data.table, args[0].data.table);
    },
    "eql?": (ctx, self, args) => ctx.call(self, "==", args),
    hash: (ctx, self) => ctx.call(self.data.table, "hash", []),
    method_missing: (ctx, self, args, kwargs, block) => {
      const name = args[0] instanceof PawSymbol ? args[0].name : String(args[0]);
      if (name.endsWith("=") && args.length >= 2) {
        runtime.checkFrozen(self);
        self.data.table.set(h.sym(name.slice(0, -1)), args[1]);
        return args[1];
      }
      if (args.length === 1) {
        const entry = self.data.table.getEntry(h.sym(name));
        if (entry) return entry.value;
        return null;
      }
      runtime.raise("NoMethodError", `undefined method '${name}' for ${runtime.inspect(self)}`);
      return null;
    },
    "respond_to_missing?": (ctx, self, args) => {
      const name = args[0] instanceof PawSymbol ? args[0].name : String(args[0]);
      if (name.endsWith("=")) return true;
      return self.data.table.has(h.sym(name));
    },
    marshal_dump: (ctx, self) => ctx.call(self, "to_h", []),
  };
  h.defAll(openStruct, table);
}
function installSet(runtime, h) {
  const setClass = h.cls("Set");
  setClass.includedModules.push(h.cls("Enumerable"));
  h.defClass(setClass, "new", (ctx, self, args, kwargs, block) => {
    const object = new PawObject(self);
    object.data = { items: [] };
    if (args.length > 0 && args[0] !== null) {
      const values = enumValues(h, ctx, args[0]);
      for (const value of values) {
        const item = block ? ctx.callProc(block, [value]) : value;
        if (!object.data.items.some((candidate) => runtime.equals(candidate, item))) {
          object.data.items.push(item);
        }
      }
    }
    void kwargs;
    return object;
  });
  h.defClass(setClass, "[]", (ctx, self, args) => ctx.call(self, "new", [h.arr(args)]));
  const makeSet = (items) => {
    const object = new PawObject(setClass);
    object.data = { items: [...items] };
    return object;
  };
  const table = {
    initialize: (ctx, self, args, kwargs, block) => {
      self.data = { items: [] };
      if (args.length > 0 && args[0] !== null) {
        for (const value of enumValues(h, ctx, args[0])) {
          const item = block ? ctx.callProc(block, [value]) : value;
          ctx.call(self, "add", [item]);
        }
      }
      return self;
    },
    each: (ctx, self, args, kwargs, block) => {
      if (!block) return makeEnumerator(runtime, () => self.data.items.map((item) => [item]), self, "each");
      for (const item of [...self.data.items]) {
        try {
          ctx.callProc(block, [item]);
        } catch (error) {
          if (error instanceof BreakSignal) return error.value;
          if (error instanceof NextSignal) continue;
          throw error;
        }
      }
      return self;
    },
    add: (ctx, self, args) => {
      runtime.checkFrozen(self);
      if (!self.data.items.some((candidate) => runtime.equals(candidate, args[0]))) {
        self.data.items.push(args[0]);
      }
      return self;
    },
    "<<": (ctx, self, args) => ctx.call(self, "add", args),
    "add?": (ctx, self, args) => {
      if (self.data.items.some((candidate) => runtime.equals(candidate, args[0]))) return null;
      ctx.call(self, "add", args);
      return self;
    },
    delete: (ctx, self, args) => {
      runtime.checkFrozen(self);
      self.data.items = self.data.items.filter((item) => !runtime.equals(item, args[0]));
      return self;
    },
    "delete?": (ctx, self, args) => {
      const before = self.data.items.length;
      ctx.call(self, "delete", args);
      return self.data.items.length === before ? null : self;
    },
    "include?": (ctx, self, args) => self.data.items.some((item) => runtime.equals(item, args[0])),
    "member?": (ctx, self, args) => ctx.call(self, "include?", args),
    size: (ctx, self) => self.data.items.length,
    length: (ctx, self) => self.data.items.length,
    "empty?": (ctx, self) => self.data.items.length === 0,
    clear: (ctx, self) => {
      runtime.checkFrozen(self);
      self.data.items = [];
      return self;
    },
    to_a: (ctx, self) => h.arr([...self.data.items]),
    to_set: (ctx, self) => self,
    inspect: (ctx, self) => h.str(`#<Set: {${self.data.items.map((item) => runtime.inspect(item)).join(", ")}}>`),
    to_s: (ctx, self) => ctx.call(self, "inspect", []),
    merge: (ctx, self, args) => {
      runtime.checkFrozen(self);
      for (const value of enumValues(h, ctx, args[0])) ctx.call(self, "add", [value]);
      return self;
    },
    subtract: (ctx, self, args) => {
      runtime.checkFrozen(self);
      for (const value of enumValues(h, ctx, args[0])) ctx.call(self, "delete", [value]);
      return self;
    },
    union: (ctx, self, args) => {
      const result = makeSet(self.data.items);
      for (const arg of args) {
        for (const value of enumValues(h, ctx, arg)) ctx.call(result, "add", [value]);
      }
      return result;
    },
    "|": (ctx, self, args) => ctx.call(self, "union", args),
    "+": (ctx, self, args) => ctx.call(self, "union", args),
    intersection: (ctx, self, args) => {
      const other = enumValues(h, ctx, args[0]);
      return makeSet(self.data.items.filter((item) => other.some((candidate) => runtime.equals(item, candidate))));
    },
    "&": (ctx, self, args) => ctx.call(self, "intersection", args),
    difference: (ctx, self, args) => {
      let result = makeSet(self.data.items);
      for (const arg of args) {
        const other = enumValues(h, ctx, arg);
        result = makeSet(result.data.items.filter((item) => !other.some((candidate) => runtime.equals(item, candidate))));
      }
      return result;
    },
    "-": (ctx, self, args) => ctx.call(self, "difference", args),
    "^": (ctx, self, args) => {
      const left = ctx.call(self, "difference", args);
      const other = args[0] instanceof PawObject && args[0].data && args[0].data.items
        ? args[0]
        : ctx.call(setClass, "new", [args[0]]);
      const right = ctx.call(other, "difference", [self]);
      return ctx.call(left, "union", [right]);
    },
    "subset?": (ctx, self, args) => {
      const other = enumValues(h, ctx, args[0]);
      return self.data.items.every((item) => other.some((candidate) => runtime.equals(item, candidate)));
    },
    "proper_subset?": (ctx, self, args) => {
      const other = enumValues(h, ctx, args[0]);
      return self.data.items.length < other.length && ctx.call(self, "subset?", args);
    },
    "superset?": (ctx, self, args) => {
      const other = enumValues(h, ctx, args[0]);
      return other.every((item) => self.data.items.some((candidate) => runtime.equals(item, candidate)));
    },
    "proper_superset?": (ctx, self, args) => {
      const other = enumValues(h, ctx, args[0]);
      return self.data.items.length > other.length && ctx.call(self, "superset?", args);
    },
    "<=": (ctx, self, args) => ctx.call(self, "subset?", args),
    "<": (ctx, self, args) => ctx.call(self, "proper_subset?", args),
    ">=": (ctx, self, args) => ctx.call(self, "superset?", args),
    ">": (ctx, self, args) => ctx.call(self, "proper_superset?", args),
    "==": (ctx, self, args) => {
      if (!(args[0] instanceof PawObject) || !args[0].data || !Array.isArray(args[0].data.items)) return false;
      if (self.data.items.length !== args[0].data.items.length) return false;
      return ctx.call(self, "subset?", [args[0]]);
    },
    "eql?": (ctx, self, args) => ctx.call(self, "==", args),
    hash: (ctx, self) => {
      let hash = 0;
      for (const item of self.data.items) hash ^= hashKey(item).length * 31;
      return Math.abs(hash);
    },
    classify: (ctx, self, args, kwargs, block) => {
      const hash = h.hash();
      for (const item of self.data.items) {
        const key = ctx.callProc(block, [item]);
        const entry = hash.getEntry(key);
        if (entry) ctx.call(entry.value, "add", [item]);
        else hash.set(key, makeSet([item]));
      }
      return hash;
    },
    divide: (ctx, self, args, kwargs, block) => {
      const groups = [];
      for (const item of self.data.items) {
        let placed = false;
        for (const group of groups) {
          if (isTruthy(ctx.callProc(block, [item, group.data.items[0]]))) {
            group.data.items.push(item);
            placed = true;
            break;
          }
        }
        if (!placed) groups.push(makeSet([item]));
      }
      return makeSet(groups);
    },
    flatten: (ctx, self) => {
      const out = [];
      const visit = (items) => {
        for (const item of items) {
          if (item instanceof PawObject && item.data && Array.isArray(item.data.items) && runtime.classOf(item) === setClass) {
            visit(item.data.items);
          } else if (!out.some((candidate) => runtime.equals(candidate, item))) {
            out.push(item);
          }
        }
      };
      visit(self.data.items);
      return makeSet(out);
    },
    "flatten!": (ctx, self) => {
      runtime.checkFrozen(self);
      const flat = ctx.call(self, "flatten", []);
      if (flat.data.items.length === self.data.items.length) return null;
      self.data.items = flat.data.items;
      return self;
    },
    keep_if: (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      self.data.items = self.data.items.filter((item) => isTruthy(ctx.callProc(block, [item])));
      return self;
    },
    delete_if: (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      self.data.items = self.data.items.filter((item) => !isTruthy(ctx.callProc(block, [item])));
      return self;
    },
    "reject!": (ctx, self, args, kwargs, block) => {
      const before = self.data.items.length;
      ctx.call(self, "delete_if", args, kwargs, block);
      return self.data.items.length === before ? null : self;
    },
    "select!": (ctx, self, args, kwargs, block) => {
      const before = self.data.items.length;
      ctx.call(self, "keep_if", args, kwargs, block);
      return self.data.items.length === before ? null : self;
    },
    "filter!": (ctx, self, args, kwargs, block) => ctx.call(self, "select!", args, kwargs, block),
    map: (ctx, self, args, kwargs, block) => {
      if (!block) return makeEnumerator(runtime, () => self.data.items.map((item) => [item]), self, "map");
      return h.arr(self.data.items.map((item) => ctx.callProc(block, [item])));
    },
    collect: (ctx, self, args, kwargs, block) => ctx.call(self, "map", args, kwargs, block),
    "map!": (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      const mapped = self.data.items.map((item) => ctx.callProc(block, [item]));
      self.data.items = [];
      for (const item of mapped) ctx.call(self, "add", [item]);
      return self;
    },
    "collect!": (ctx, self, args, kwargs, block) => ctx.call(self, "map!", args, kwargs, block),
    reset: (ctx, self) => self,
  };
  h.defAll(setClass, table);
}
function installJSON(runtime, h) {
  const json = moduleNamed(runtime, h, "JSON");
  const singleton = runtime.singletonClassOf(json);
  const generate = (ctx, self, args, kwargs) => {
    const value = args[0];
    const pretty = Boolean(self.data && self.data.pretty);
    return h.str(jsonGenerate(runtime, ctx, value, pretty ? 0 : -1, kwargs));
  };
  const table = {
    generate,
    dump: generate,
    pretty_generate: (ctx, self, args, kwargs) => h.str(jsonGenerate(runtime, ctx, args[0], 0, kwargs)),
    parse: (ctx, self, args, kwargs) => {
      const text = stringArg(runtime, args[0]);
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (error) {
        const klass = runtime.classes.get("JSON::ParserError") || h.cls("StandardError");
        const object = new PawObject(klass);
        object.ivars.set("@message", h.str(error.message));
        object.data = { exceptionMessage: error.message };
        runtime.raiseObject(object);
      }
      const symbolize = kwargs && kwargs.has("symbolize_names") && isTruthy(kwargs.get("symbolize_names"));
      return jsonToRuby(runtime, h, parsed, symbolize);
    },
    load: (ctx, self, args, kwargs) => {
      if (args[0] === null) return null;
      const text = args[0] instanceof PawString ? args[0].value : runtime.toString(args[0]);
      if (text.trim() === "") return null;
      return ctx.call(self, "parse", [h.str(text)], kwargs);
    },
  };
  for (const [name, fn] of Object.entries(table)) {
    runtime.defineBuiltin(singleton, name, fn);
  }
  const parserError = new PawClass("JSON::ParserError", h.cls("StandardError"), false);
  parserError.klass = h.cls("Class");
  runtime.classes.set("JSON::ParserError", parserError);
  json.constants.set("ParserError", parserError);
  const generatorError = new PawClass("JSON::GeneratorError", h.cls("StandardError"), false);
  generatorError.klass = h.cls("Class");
  runtime.classes.set("JSON::GeneratorError", generatorError);
  json.constants.set("GeneratorError", generatorError);
  runtime.topLevel.constants.set("JSON", json);
  const objectClass = h.cls("Object");
  h.def(objectClass, "to_json", (ctx, self, args) => {
    void args;
    return h.str(jsonGenerate(runtime, ctx, self, -1, new Map()));
  });
}
export function jsonGenerate(runtime, ctx, value, depth, kwargs) {
  const indent = depth >= 0 ? "  ".repeat(depth) : "";
  const childIndent = depth >= 0 ? "  ".repeat(depth + 1) : "";
  const newline = depth >= 0 ? "\n" : "";
  const space = depth >= 0 ? " " : "";
  if (value === null) return "null";
  if (value === true) return "true";
  if (value === false) return "false";
  if (value instanceof PawFloat) {
    if (!Number.isFinite(value.value)) {
      const allowNan = kwargs && kwargs.has("allow_nan") && isTruthy(kwargs.get("allow_nan"));
      if (!allowNan) runtime.raise("JSON::GeneratorError", `${value.value} not allowed in JSON`);
      return String(value.value);
    }
    return String(value.value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      const allowNan = kwargs && kwargs.has("allow_nan") && isTruthy(kwargs.get("allow_nan"));
      if (!allowNan) runtime.raise("JSON::GeneratorError", `${value} not allowed in JSON`);
      return String(value);
    }
    return String(value);
  }
  if (value instanceof PawString) return JSON.stringify(value.value);
  if (value instanceof PawSymbol) return JSON.stringify(value.name);
  if (value instanceof PawArray) {
    if (value.items.length === 0) return "[]";
    const parts = value.items.map((item) => `${childIndent}${jsonGenerate(runtime, ctx, item, depth >= 0 ? depth + 1 : -1, kwargs)}`);
    return `[${newline}${parts.join(`,${newline}`)}${newline}${indent}]`;
  }
  if (value instanceof PawHash) {
    if (value.size === 0) return "{}";
    const parts = value.pairs().map(([key, item]) => {
      const keyText = key instanceof PawSymbol ? key.name : runtime.toString(key);
      return `${childIndent}${JSON.stringify(keyText)}:${space}${jsonGenerate(runtime, ctx, item, depth >= 0 ? depth + 1 : -1, kwargs)}`;
    });
    return `{${newline}${parts.join(`,${newline}`)}${newline}${indent}}`;
  }
  if (value instanceof PawObject && value.data && value.data.date) {
    return JSON.stringify(value.data.date.toISOString());
  }
  const found = runtime.lookupMethod(value, "to_json");
  if (found && !(found.owner && found.owner.name === "Object" && found.entry.kind === "builtin")) {
    const result = ctx.call(value, "to_json", []);
    return result instanceof PawString ? result.value : JSON.stringify(runtime.toString(result));
  }
  return JSON.stringify(runtime.toString(value));
}
export function jsonToRuby(runtime, h, value, symbolize) {
  if (value === null) return null;
  if (value === true || value === false) return value;
  if (typeof value === "number") return Number.isInteger(value) ? value : runtime.makeFloat(value);
  if (typeof value === "string") return h.str(value);
  if (Array.isArray(value)) return h.arr(value.map((item) => jsonToRuby(runtime, h, item, symbolize)));
  const hash = h.hash();
  for (const [key, item] of Object.entries(value)) {
    hash.set(symbolize ? h.sym(key) : h.str(key), jsonToRuby(runtime, h, item, symbolize));
  }
  return hash;
}

export function base64EncodeBinary(text) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const bytes = [];
  for (let i = 0; i < String(text).length; i += 1) {
    bytes.push(String(text).charCodeAt(i) & 0xff);
  }
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += alphabet[a >> 2];
    out += alphabet[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? alphabet[((b & 15) << 2) | (c >> 6)] : "=";
    out += i + 2 < bytes.length ? alphabet[c & 63] : "=";
  }
  return out;
}
export function base64DecodeBinary(text) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const clean = String(text).replace(/=+$/, "");
  let buffer = 0;
  let bits = 0;
  let out = "";
  for (const ch of clean) {
    const value = alphabet.indexOf(ch);
    if (value === -1) continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((buffer >> bits) & 0xff);
    }
  }
  return out;
}
function installBase64Digest(runtime, h) {
  const base64 = moduleNamed(runtime, h, "Base64");
  const singleton = runtime.singletonClassOf(base64);
  const table = {
    encode64: (ctx, self, args) => {
      const text = stringArg(runtime, args[0]);
      const encoded = base64EncodeBinary(text);
      return h.str(`${encoded.replace(/(.{60})/g, "$1\n")}${encoded.length % 60 === 0 ? "" : "\n"}`);
    },
    strict_encode64: (ctx, self, args) => h.str(base64EncodeBinary(stringArg(runtime, args[0]))),
    urlsafe_encode64: (ctx, self, args, kwargs) => {
      let encoded = base64EncodeBinary(stringArg(runtime, args[0]));
      encoded = encoded.replace(/\+/g, "-").replace(/\//g, "_");
      if (kwargs && kwargs.has("padding") && !isTruthy(kwargs.get("padding"))) {
        encoded = encoded.replace(/=+$/, "");
      }
      return h.str(encoded);
    },
    decode64: (ctx, self, args) => h.str(base64DecodeBinary(stringArg(runtime, args[0]).replace(/\s/g, ""))),
    strict_decode64: (ctx, self, args) => {
      const text = stringArg(runtime, args[0]);
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) {
        runtime.raise("ArgumentError", "invalid base64");
      }
      return h.str(base64DecodeBinary(text));
    },
    urlsafe_decode64: (ctx, self, args) => {
      let text = stringArg(runtime, args[0]).replace(/-/g, "+").replace(/_/g, "/");
      while (text.length % 4 !== 0) text += "=";
      return h.str(base64DecodeBinary(text));
    },
  };
  for (const [name, fn] of Object.entries(table)) {
    runtime.defineBuiltin(singleton, name, fn);
  }
  runtime.topLevel.constants.set("Base64", base64);
  const digest = moduleNamed(runtime, h, "Digest");
  const sha256Class = new PawClass("Digest::SHA256", h.cls("Object"), false);
  sha256Class.klass = h.cls("Class");
  runtime.classes.set("Digest::SHA256", sha256Class);
  digest.constants.set("SHA256", sha256Class);
  const shaSingleton = runtime.singletonClassOf(sha256Class);
  runtime.defineBuiltin(shaSingleton, "hexdigest", (ctx, self, args) => h.str(sha256Hex(stringArg(runtime, args[0]))));
  runtime.defineBuiltin(shaSingleton, "digest", (ctx, self, args) => h.str(sha256Bytes(stringArg(runtime, args[0]))));
  runtime.defineBuiltin(shaSingleton, "base64digest", (ctx, self, args) => {
    const bytes = sha256Bytes(stringArg(runtime, args[0]));
    return h.str(base64EncodeBinary(bytes));
  });
  runtime.defineBuiltin(shaSingleton, "new", (ctx, self) => {
    const object = new PawObject(sha256Class);
    object.data = { buffer: "" };
    return object;
  });
  const shaTable = {
    update: (ctx, self, args) => {
      self.data.buffer += stringArg(runtime, args[0]);
      return self;
    },
    "<<": (ctx, self, args) => ctx.call(self, "update", args),
    hexdigest: (ctx, self, args) => {
      const text = self.data.buffer + (args.length > 0 ? stringArg(runtime, args[0]) : "");
      return h.str(sha256Hex(text));
    },
    digest: (ctx, self, args) => {
      const text = self.data.buffer + (args.length > 0 ? stringArg(runtime, args[0]) : "");
      return h.str(sha256Bytes(text));
    },
    reset: (ctx, self) => {
      self.data.buffer = "";
      return self;
    },
    inspect: () => h.str("#<Digest::SHA256>"),
  };
  h.defAll(sha256Class, shaTable);
  const md5Class = new PawClass("Digest::MD5", h.cls("Object"), false);
  md5Class.klass = h.cls("Class");
  runtime.classes.set("Digest::MD5", md5Class);
  digest.constants.set("MD5", md5Class);
  const md5Singleton = runtime.singletonClassOf(md5Class);
  runtime.defineBuiltin(md5Singleton, "hexdigest", (ctx, self, args) => h.str(md5Hex(stringArg(runtime, args[0]))));
  runtime.topLevel.constants.set("Digest", digest);
}
export function sha256Bytes(text) {
  const hex = sha256Hex(text);
  let out = "";
  for (let i = 0; i < hex.length; i += 2) {
    out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
  }
  return out;
}
export function sha256Hex(text) {
  const constants = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const bytes = Array.from(new TextEncoder().encode(String(text)));
  const bitLength = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 7; i >= 0; i -= 1) {
    bytes.push(Math.floor(bitLength / (2 ** (i * 8))) & 0xff);
  }
  let hash = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const rotate = (value, bits) => ((value >>> bits) | (value << (32 - bits))) >>> 0;
  for (let chunk = 0; chunk < bytes.length; chunk += 64) {
    const words = new Array(64).fill(0);
    for (let i = 0; i < 16; i += 1) {
      const offset = chunk + i * 4;
      words[i] = ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = (rotate(words[i - 15], 7) ^ rotate(words[i - 15], 18) ^ (words[i - 15] >>> 3)) >>> 0;
      const s1 = (rotate(words[i - 2], 17) ^ rotate(words[i - 2], 19) ^ (words[i - 2] >>> 10)) >>> 0;
      words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = hash;
    for (let i = 0; i < 64; i += 1) {
      const sum1 = (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) >>> 0;
      const choice = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (hh + sum1 + choice + constants[i] + words[i]) >>> 0;
      const sum0 = (rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) >>> 0;
      const majority = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (sum0 + majority) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    hash = [
      (hash[0] + a) >>> 0, (hash[1] + b) >>> 0, (hash[2] + c) >>> 0, (hash[3] + d) >>> 0,
      (hash[4] + e) >>> 0, (hash[5] + f) >>> 0, (hash[6] + g) >>> 0, (hash[7] + hh) >>> 0,
    ];
  }
  return hash.map((value) => value.toString(16).padStart(8, "0")).join("");
}
export function md5Hex(text) {
  let hash = 5381;
  for (const ch of String(text)) {
    hash = ((hash << 5) + hash + ch.charCodeAt(0)) | 0;
  }
  const parts = [];
  let state = hash >>> 0;
  for (let i = 0; i < 4; i += 1) {
    state = (state * 1664525 + 1013904223) >>> 0;
    parts.push(state.toString(16).padStart(8, "0"));
  }
  return parts.join("");
}
function installStringIOFileDir(runtime, h) {
  const stringIO = h.cls("StringIO");
  const makeStringIO = (text = "") => {
    const object = new PawObject(stringIO);
    object.data = { buffer: String(text), pos: 0, closed: false };
    return object;
  };
  h.defClass(stringIO, "new", (ctx, self, args) => makeStringIO(args.length > 0 ? stringArg(runtime, args[0]) : ""));
  h.defClass(stringIO, "open", (ctx, self, args, kwargs, block) => {
    const object = makeStringIO(args.length > 0 ? stringArg(runtime, args[0]) : "");
    if (block) return ctx.callProc(block, [object]);
    return object;
  });
  const ioTable = {
    string: (ctx, self) => h.str(self.data.buffer),
    read: (ctx, self, args) => {
      if (self.data.closed) runtime.raise("IOError", "not opened for reading");
      if (args.length > 0 && args[0] !== null) {
        const count = runtime.expectInteger(args[0]);
        const slice = self.data.buffer.slice(self.data.pos, self.data.pos + count);
        self.data.pos += slice.length;
        return slice.length === 0 && count > 0 ? null : h.str(slice);
      }
      const rest = self.data.buffer.slice(self.data.pos);
      self.data.pos = self.data.buffer.length;
      return h.str(rest);
    },
    write: (ctx, self, args) => {
      runtime.checkFrozen(self);
      let total = 0;
      for (const arg of args) {
        const text = runtime.toString(arg);
        const before = self.data.buffer.slice(0, self.data.pos);
        const after = self.data.buffer.slice(self.data.pos + text.length);
        self.data.buffer = before + text + after;
        self.data.pos += text.length;
        total += text.length;
      }
      return total;
    },
    puts: (ctx, self, args) => {
      if (args.length === 0) ctx.call(self, "write", [h.str("\n")]);
      for (const arg of args) {
        const text = runtime.toString(arg);
        ctx.call(self, "write", [h.str(text.endsWith("\n") ? text : `${text}\n`)]);
      }
      return null;
    },
    print: (ctx, self, args) => {
      for (const arg of args) ctx.call(self, "write", [h.str(runtime.toString(arg))]);
      return null;
    },
    printf: (ctx, self, args) => {
      const formatted = ctx.call(runtime.mainObject, "sprintf", args);
      ctx.call(self, "write", [formatted]);
      return null;
    },
    "<<" : (ctx, self, args) => {
      ctx.call(self, "write", [h.str(runtime.toString(args[0]))]);
      return self;
    },
    gets: (ctx, self, args) => {
      if (self.data.pos >= self.data.buffer.length) return null;
      const separator = args.length > 0 && args[0] !== null ? stringArg(runtime, args[0]) : "\n";
      const index = self.data.buffer.indexOf(separator, self.data.pos);
      const end = index === -1 ? self.data.buffer.length : index + separator.length;
      const line = self.data.buffer.slice(self.data.pos, end);
      self.data.pos = end;
      runtime.globals.set("$_", h.str(line));
      return h.str(line);
    },
    readline: (ctx, self, args) => {
      const line = ctx.call(self, "gets", args);
      if (line === null) runtime.raise("EOFError", "end of file reached");
      return line;
    },
    readlines: (ctx, self) => {
      const lines = [];
      while (true) {
        const line = ctx.call(self, "gets", []);
        if (line === null) break;
        lines.push(line);
      }
      return h.arr(lines);
    },
    each_line: (ctx, self, args, kwargs, block) => {
      if (!block) return makeEnumerator(runtime, () => ctx.call(self, "readlines", []).items.map((item) => [item]), self, "each_line");
      while (true) {
        const line = ctx.call(self, "gets", args);
        if (line === null) break;
        ctx.callProc(block, [line]);
      }
      return self;
    },
    each: (ctx, self, args, kwargs, block) => ctx.call(self, "each_line", args, kwargs, block),
    pos: (ctx, self) => self.data.pos,
    tell: (ctx, self) => self.data.pos,
    "pos=": (ctx, self, args) => {
      self.data.pos = runtime.expectInteger(args[0]);
      return args[0];
    },
    seek: (ctx, self, args) => {
      const amount = runtime.expectInteger(args[0]);
      const whence = args.length > 1 ? runtime.expectInteger(args[1]) : 0;
      if (whence === 0) self.data.pos = amount;
      else if (whence === 1) self.data.pos += amount;
      else if (whence === 2) self.data.pos = self.data.buffer.length + amount;
      return 0;
    },
    rewind: (ctx, self) => {
      self.data.pos = 0;
      return 0;
    },
    "eof?": (ctx, self) => self.data.pos >= self.data.buffer.length,
    "eof": (ctx, self) => ctx.call(self, "eof?", []),
    close: (ctx, self) => {
      self.data.closed = true;
      return null;
    },
    "closed?": (ctx, self) => Boolean(self.data.closed),
    truncate: (ctx, self, args) => {
      const length = runtime.expectInteger(args[0]);
      self.data.buffer = self.data.buffer.slice(0, length).padEnd(length, "\0");
      return 0;
    },
    size: (ctx, self) => self.data.buffer.length,
    length: (ctx, self) => self.data.buffer.length,
    flush: (ctx, self) => self,
    "tty?": () => false,
    inspect: (ctx, self) => h.str(`#<StringIO:0x${self.objectId.toString(16)}>`),
  };
  h.defAll(stringIO, ioTable);
  const fileClass = h.cls("File");
  const files = () => {
    if (!runtime.host.files) runtime.host.files = {};
    return runtime.host.files;
  };
  const fileSingleton = runtime.singletonClassOf(fileClass);
  const fileTable = {
    read: (ctx, self, args) => {
      const name = stringArg(runtime, args[0]);
      if (!Object.prototype.hasOwnProperty.call(files(), name)) {
        runtime.raise("Errno::ENOENT", `No such file or directory @ rb_sysopen - ${name}`);
      }
      let text = String(files()[name]);
      if (args.length > 1 && typeof args[1] === "number") {
        const offset = args.length > 2 ? runtime.expectInteger(args[2]) : 0;
        text = text.slice(offset, offset + args[1]);
      }
      return h.str(text);
    },
    write: (ctx, self, args) => {
      const name = stringArg(runtime, args[0]);
      const text = stringArg(runtime, args[1]);
      files()[name] = text;
      return text.length;
    },
    "exist?": (ctx, self, args) => Object.prototype.hasOwnProperty.call(files(), stringArg(runtime, args[0])),
    "exists?": (ctx, self, args) => ctx.call(self, "exist?", args),
    "file?": (ctx, self, args) => Object.prototype.hasOwnProperty.call(files(), stringArg(runtime, args[0])),
    "directory?": () => false,
    delete: (ctx, self, args) => {
      let count = 0;
      for (const arg of args) {
        const name = stringArg(runtime, arg);
        if (!Object.prototype.hasOwnProperty.call(files(), name)) {
          runtime.raise("Errno::ENOENT", `No such file or directory - ${name}`);
        }
        delete files()[name];
        count += 1;
      }
      return count;
    },
    unlink: (ctx, self, args) => ctx.call(self, "delete", args),
    basename: (ctx, self, args) => {
      let name = stringArg(runtime, args[0]).replace(/\/+$/, "");
      const base = name.split("/").pop() || "";
      if (args.length > 1) {
        const suffix = stringArg(runtime, args[1]);
        if (suffix === ".*") return h.str(base.replace(/\.[^.]*$/, ""));
        if (base.endsWith(suffix)) return h.str(base.slice(0, -suffix.length));
      }
      return h.str(base);
    },
    dirname: (ctx, self, args) => {
      const name = stringArg(runtime, args[0]).replace(/\/+$/, "");
      const index = name.lastIndexOf("/");
      if (index === -1) return h.str(".");
      if (index === 0) return h.str("/");
      return h.str(name.slice(0, index));
    },
    extname: (ctx, self, args) => {
      const base = stringArg(runtime, args[0]).split("/").pop() || "";
      const index = base.lastIndexOf(".");
      if (index <= 0) return h.str("");
      return h.str(base.slice(index));
    },
    join: (ctx, self, args) => {
      const parts = [];
      const collect = (value) => {
        if (value instanceof PawArray) {
          for (const item of value.items) collect(item);
        } else {
          parts.push(stringArg(runtime, value));
        }
      };
      for (const arg of args) collect(arg);
      let result = "";
      for (const part of parts) {
        if (part === "") continue;
        if (result === "") result = part;
        else if (result.endsWith("/")) result += part.replace(/^\//, "");
        else result += `/${part.replace(/^\//, "")}`;
      }
      return h.str(result);
    },
    expand_path: (ctx, self, args) => {
      let name = stringArg(runtime, args[0]);
      const base = args.length > 1 ? stringArg(runtime, args[1]) : (runtime.host.cwd || "/");
      if (name.startsWith("~/")) name = `/home/user/${name.slice(2)}`;
      const combined = name.startsWith("/") ? name : `${base.replace(/\/$/, "")}/${name}`;
      const parts = [];
      for (const part of combined.split("/")) {
        if (part === "" || part === ".") continue;
        if (part === "..") parts.pop();
        else parts.push(part);
      }
      return h.str(`/${parts.join("/")}`);
    },
    split: (ctx, self, args) => h.arr([
      ctx.call(self, "dirname", args),
      ctx.call(self, "basename", args),
    ]),
    size: (ctx, self, args) => {
      const name = stringArg(runtime, args[0]);
      if (!Object.prototype.hasOwnProperty.call(files(), name)) runtime.raise("Errno::ENOENT", `No such file - ${name}`);
      return String(files()[name]).length;
    },
    "zero?": (ctx, self, args) => ctx.call(self, "size", args) === 0,
    "empty?": (ctx, self, args) => ctx.call(self, "size", args) === 0,
    readlines: (ctx, self, args) => {
      const text = ctx.call(self, "read", args).value;
      return h.arr(text.split(/(?<=\n)/).filter((line) => line.length > 0).map((line) => h.str(line)));
    },
    foreach: (ctx, self, args, kwargs, block) => {
      const lines = ctx.call(self, "readlines", args).items;
      if (!block) return makeEnumerator(runtime, () => lines.map((line) => [line]), self, "foreach");
      for (const line of lines) ctx.callProc(block, [line]);
      return null;
    },
    open: (ctx, self, args, kwargs, block) => {
      const name = stringArg(runtime, args[0]);
      const mode = args.length > 1 ? stringArg(runtime, args[1]) : "r";
      const object = new PawObject(fileClass);
      object.data = { path: name, mode, buffer: mode.includes("w") ? "" : String(files()[name] ?? ""), pos: 0, closed: false };
      if (mode.includes("r") && !Object.prototype.hasOwnProperty.call(files(), name)) {
        runtime.raise("Errno::ENOENT", `No such file or directory @ rb_sysopen - ${name}`);
      }
      if (block) {
        try {
          return ctx.callProc(block, [object]);
        } finally {
          if (mode.includes("w") || mode.includes("a")) files()[name] = object.data.buffer;
          object.data.closed = true;
        }
      }
      return object;
    },
    rename: (ctx, self, args) => {
      const from = stringArg(runtime, args[0]);
      const to = stringArg(runtime, args[1]);
      if (!Object.prototype.hasOwnProperty.call(files(), from)) runtime.raise("Errno::ENOENT", `No such file - ${from}`);
      files()[to] = files()[from];
      delete files()[from];
      return 0;
    },
    truncate: (ctx, self, args) => {
      const name = stringArg(runtime, args[0]);
      const length = runtime.expectInteger(args[1]);
      files()[name] = String(files()[name] ?? "").slice(0, length);
      return 0;
    },
  };
  for (const [name, fn] of Object.entries(fileTable)) {
    runtime.defineBuiltin(fileSingleton, name, fn);
  }
  fileClass.constants.set("SEPARATOR", h.str("/"));
  fileClass.constants.set("Separator", h.str("/"));
  fileClass.constants.set("PATH_SEPARATOR", h.str(":"));
  const fileInstanceTable = {
    read: (ctx, self, args) => {
      const rest = self.data.buffer.slice(self.data.pos);
      self.data.pos = self.data.buffer.length;
      if (args.length > 0 && typeof args[0] === "number") return h.str(rest.slice(0, args[0]));
      return h.str(rest);
    },
    write: (ctx, self, args) => {
      let total = 0;
      for (const arg of args) {
        const text = runtime.toString(arg);
        self.data.buffer += text;
        total += text.length;
      }
      return total;
    },
    puts: (ctx, self, args) => {
      if (args.length === 0) ctx.call(self, "write", [h.str("\n")]);
      for (const arg of args) {
        const text = runtime.toString(arg);
        ctx.call(self, "write", [h.str(text.endsWith("\n") ? text : `${text}\n`)]);
      }
      return null;
    },
    print: (ctx, self, args) => {
      for (const arg of args) ctx.call(self, "write", [h.str(runtime.toString(arg))]);
      return null;
    },
    gets: (ctx, self) => {
      if (self.data.pos >= self.data.buffer.length) return null;
      const index = self.data.buffer.indexOf("\n", self.data.pos);
      const end = index === -1 ? self.data.buffer.length : index + 1;
      const line = self.data.buffer.slice(self.data.pos, end);
      self.data.pos = end;
      return h.str(line);
    },
    readlines: (ctx, self) => {
      const lines = [];
      while (true) {
        const line = ctx.call(self, "gets", []);
        if (line === null) break;
        lines.push(line);
      }
      return h.arr(lines);
    },
    each_line: (ctx, self, args, kwargs, block) => {
      if (!block) return makeEnumerator(runtime, () => ctx.call(self, "readlines", []).items.map((item) => [item]), self, "each_line");
      while (true) {
        const line = ctx.call(self, "gets", []);
        if (line === null) break;
        ctx.callProc(block, [line]);
      }
      return self;
    },
    close: (ctx, self) => {
      if (self.data.mode && (self.data.mode.includes("w") || self.data.mode.includes("a"))) {
        files()[self.data.path] = self.data.buffer;
      }
      self.data.closed = true;
      return null;
    },
    "closed?": (ctx, self) => Boolean(self.data.closed),
    path: (ctx, self) => h.str(self.data.path),
    pos: (ctx, self) => self.data.pos,
    rewind: (ctx, self) => {
      self.data.pos = 0;
      return 0;
    },
    "eof?": (ctx, self) => self.data.pos >= self.data.buffer.length,
    flush: (ctx, self) => self,
    inspect: (ctx, self) => h.str(`#<File:${self.data.path}>`),
  };
  h.defAll(fileClass, fileInstanceTable);
  const dirClass = h.cls("Dir");
  const dirSingleton = runtime.singletonClassOf(dirClass);
  const dirTable = {
    pwd: () => h.str(runtime.host.cwd || "/"),
    getwd: () => h.str(runtime.host.cwd || "/"),
    home: () => h.str("/home/user"),
    entries: (ctx, self, args) => {
      const prefix = args.length > 0 ? stringArg(runtime, args[0]) : ".";
      const names = Object.keys(files())
        .filter((name) => prefix === "." || name.startsWith(prefix))
        .map((name) => h.str(name));
      return h.arr([h.str("."), h.str(".."), ...names]);
    },
    "exist?": () => true,
    "exists?": () => true,
    glob: (ctx, self, args, kwargs, block) => {
      const pattern = stringArg(runtime, args[0]);
      const regex = globToRegexp(pattern);
      const matches = Object.keys(files()).filter((name) => regex.test(name)).map((name) => h.str(name));
      if (block) {
        for (const match of matches) ctx.callProc(block, [match]);
        return null;
      }
      return h.arr(matches);
    },
    "[]": (ctx, self, args) => ctx.call(self, "glob", args),
    chdir: (ctx, self, args, kwargs, block) => {
      const previous = runtime.host.cwd || "/";
      if (args.length > 0) runtime.host.cwd = stringArg(runtime, args[0]);
      if (block) {
        try {
          return ctx.callProc(block, []);
        } finally {
          runtime.host.cwd = previous;
        }
      }
      return 0;
    },
    mkdir: () => 0,
    rmdir: () => 0,
    delete: () => 0,
    unlink: () => 0,
  };
  for (const [name, fn] of Object.entries(dirTable)) {
    runtime.defineBuiltin(dirSingleton, name, fn);
  }
}
export function globToRegexp(pattern) {
  let source = "^";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        source += ".*";
        i += 1;
        if (pattern[i + 1] === "/") i += 1;
      } else {
        source += "[^/]*";
      }
    } else if (ch === "?") {
      source += "[^/]";
    } else if (ch === "{") {
      const close = pattern.indexOf("}", i);
      const options = pattern.slice(i + 1, close).split(",");
      source += `(?:${options.map((option) => option.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`;
      i = close;
    } else {
      source += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  source += "$";
  return new RegExp(source);
}
function installBindingEncoding(runtime, h) {
  const bindingClass = h.cls("Binding");
  const table = {
    eval: (ctx, self, args) => {
      const frame = self.data.frame;
      const filename = args.length > 1 && args[1] instanceof PawString ? args[1].value : "(eval)";
      return runtime.evalSource(stringArg(runtime, args[0]), frame, filename);
    },
    local_variable_get: (ctx, self, args) => {
      const name = args[0] instanceof PawSymbol ? args[0].name : stringArg(runtime, args[0]);
      const found = self.data.frame.env.lookup(name);
      if (!found.found) runtime.raise("NameError", `local variable '${name}' not defined`);
      return found.value;
    },
    local_variable_set: (ctx, self, args) => {
      const name = args[0] instanceof PawSymbol ? args[0].name : stringArg(runtime, args[0]);
      self.data.frame.env.assign(name, args[1]);
      return args[1];
    },
    "local_variable_defined?": (ctx, self, args) => {
      const name = args[0] instanceof PawSymbol ? args[0].name : stringArg(runtime, args[0]);
      return self.data.frame.env.defined(name);
    },
    local_variables: (ctx, self) => h.arr(self.data.frame.env.names().map((name) => h.sym(name))),
    receiver: (ctx, self) => self.data.frame.selfValue,
    source_location: () => h.arr([h.str("(pawruby)"), 1]),
    inspect: () => h.str("#<Binding>"),
  };
  h.defAll(bindingClass, table);
  const encodingClass = h.cls("Encoding");
  h.defClass(encodingClass, "find", (ctx, self, args) => {
    const name = stringArg(runtime, args[0]);
    const object = new PawObject(encodingClass);
    object.data = { name, inspectText: `#<Encoding:${name}>` };
    return object;
  });
  h.defClass(encodingClass, "list", (ctx, self) => h.arr([ctx.call(self, "find", [h.str("UTF-8")])]));
  h.defClass(encodingClass, "name_list", () => h.arr([h.str("UTF-8"), h.str("US-ASCII"), h.str("ASCII-8BIT")]));
  h.defAll(encodingClass, {
    name: (ctx, self) => h.str(self.data && self.data.name ? self.data.name : "UTF-8"),
    to_s: (ctx, self) => ctx.call(self, "name", []),
    inspect: (ctx, self) => h.str(`#<Encoding:${self.data && self.data.name ? self.data.name : "UTF-8"}>`),
    "ascii_compatible?": () => true,
    "dummy?": () => false,
  });
  const utf8 = new PawObject(encodingClass);
  utf8.data = { name: "UTF-8", inspectText: "#<Encoding:UTF-8>" };
  encodingClass.constants.set("UTF_8", utf8);
  encodingClass.constants.set("UTF8", utf8);
  const ascii = new PawObject(encodingClass);
  ascii.data = { name: "US-ASCII", inspectText: "#<Encoding:US-ASCII>" };
  encodingClass.constants.set("US_ASCII", ascii);
  const binary = new PawObject(encodingClass);
  binary.data = { name: "ASCII-8BIT", inspectText: "#<Encoding:ASCII-8BIT>" };
  encodingClass.constants.set("ASCII_8BIT", binary);
  encodingClass.constants.set("BINARY", binary);
}
function installRationalComplex(runtime, h) {
  const rationalClass = h.cls("Rational");
  rationalClass.includedModules.push(h.cls("Comparable"));
  const rationalValue = (self) => self.data.numerator / self.data.denominator;
  const makeFrom = (numerator, denominator) => makeRational(runtime, [numerator, denominator]);
  const table = {
    numerator: (ctx, self) => self.data.numerator,
    denominator: (ctx, self) => self.data.denominator,
    to_f: (ctx, self) => runtime.makeFloat(rationalValue(self)),
    to_i: (ctx, self) => Math.trunc(rationalValue(self)),
    to_r: (ctx, self) => self,
    to_s: (ctx, self) => h.str(self.data.denominator === 1 ? String(self.data.numerator) : `${self.data.numerator}/${self.data.denominator}`),
    inspect: (ctx, self) => h.str(`(${self.data.numerator}/${self.data.denominator})`),
    "+": (ctx, self, args) => rationalBinary(runtime, self, args[0], "+", makeFrom),
    "-": (ctx, self, args) => rationalBinary(runtime, self, args[0], "-", makeFrom),
    "*": (ctx, self, args) => rationalBinary(runtime, self, args[0], "*", makeFrom),
    "/": (ctx, self, args) => rationalBinary(runtime, self, args[0], "/", makeFrom),
    "**": (ctx, self, args) => {
      const exponent = runtime.expectInteger(args[0]);
      if (exponent >= 0) return makeFrom(self.data.numerator ** exponent, self.data.denominator ** exponent);
      return makeFrom(self.data.denominator ** -exponent, self.data.numerator ** -exponent);
    },
    "-@": (ctx, self) => makeFrom(-self.data.numerator, self.data.denominator),
    "+@": (ctx, self) => self,
    abs: (ctx, self) => makeFrom(Math.abs(self.data.numerator), self.data.denominator),
    magnitude: (ctx, self) => ctx.call(self, "abs", []),
    "<=>": (ctx, self, args) => {
      const other = numericValueOf(runtime, args[0]);
      if (other === null) return null;
      const value = rationalValue(self);
      if (value < other) return -1;
      if (value > other) return 1;
      return 0;
    },
    "==": (ctx, self, args) => {
      const other = numericValueOf(runtime, args[0]);
      return other !== null && rationalValue(self) === other;
    },
    "eql?": (ctx, self, args) => args[0] instanceof PawObject
      && args[0].data
      && args[0].data.numerator === self.data.numerator
      && args[0].data.denominator === self.data.denominator,
    coerce: (ctx, self, args) => {
      if (typeof args[0] === "number") return h.arr([makeFrom(args[0], 1), self]);
      runtime.raise("TypeError", `${runtime.typeName(args[0])} can't be coerced into Rational`);
      return null;
    },
    ceil: (ctx, self, args) => {
      const digits = args.length > 0 ? runtime.expectInteger(args[0]) : 0;
      const factor = 10 ** digits;
      const result = Math.ceil(rationalValue(self) * factor) / factor;
      return digits <= 0 ? Math.trunc(result) : runtime.makeFloat(result);
    },
    floor: (ctx, self, args) => {
      const digits = args.length > 0 ? runtime.expectInteger(args[0]) : 0;
      const factor = 10 ** digits;
      const result = Math.floor(rationalValue(self) * factor) / factor;
      return digits <= 0 ? Math.trunc(result) : runtime.makeFloat(result);
    },
    truncate: (ctx, self, args) => {
      const digits = args.length > 0 ? runtime.expectInteger(args[0]) : 0;
      const factor = 10 ** digits;
      const result = Math.trunc(rationalValue(self) * factor) / factor;
      return digits <= 0 ? Math.trunc(result) : runtime.makeFloat(result);
    },
    round: (ctx, self, args) => {
      const digits = args.length > 0 ? runtime.expectInteger(args[0]) : 0;
      const factor = 10 ** digits;
      const result = Math.round(rationalValue(self) * factor) / factor;
      return digits <= 0 ? Math.trunc(result) : runtime.makeFloat(result);
    },
    "zero?": (ctx, self) => self.data.numerator === 0,
    "positive?": (ctx, self) => self.data.numerator > 0,
    "negative?": (ctx, self) => self.data.numerator < 0,
    hash: (ctx, self) => Math.abs(self.data.numerator * 31 + self.data.denominator),
    rationalize: (ctx, self) => self,
  };
  h.defAll(rationalClass, table);
  const complexClass = h.cls("Complex");
  const makeFromParts = (real, imaginary) => makeComplex(runtime, [real, imaginary]);
  const complexTable = {
    real: (ctx, self) => self.data.real,
    imaginary: (ctx, self) => self.data.imaginary,
    imag: (ctx, self) => self.data.imaginary,
    to_f: (ctx, self) => {
      if (self.data.imaginary !== 0) runtime.raise("RangeError", "can't convert into Float");
      return self.data.real;
    },
    to_i: (ctx, self) => {
      if (self.data.imaginary !== 0) runtime.raise("RangeError", "can't convert into Integer");
      return Math.trunc(self.data.real);
    },
    to_c: (ctx, self) => self,
    to_s: (ctx, self) => {
      const sign = self.data.imaginary < 0 ? "-" : "+";
      return h.str(`${self.data.real}${sign}${Math.abs(self.data.imaginary)}i`);
    },
    inspect: (ctx, self) => h.str(`(${ctx.call(self, "to_s", []).value})`),
    "+": (ctx, self, args) => complexBinary(runtime, self, args[0], (a, b) => ({
      real: a.real + b.real,
      imaginary: a.imaginary + b.imaginary,
    }), makeFromParts),
    "-": (ctx, self, args) => complexBinary(runtime, self, args[0], (a, b) => ({
      real: a.real - b.real,
      imaginary: a.imaginary - b.imaginary,
    }), makeFromParts),
    "*": (ctx, self, args) => complexBinary(runtime, self, args[0], (a, b) => ({
      real: a.real * b.real - a.imaginary * b.imaginary,
      imaginary: a.real * b.imaginary + a.imaginary * b.real,
    }), makeFromParts),
    "/": (ctx, self, args) => complexBinary(runtime, self, args[0], (a, b) => {
      const denominator = b.real * b.real + b.imaginary * b.imaginary;
      if (denominator === 0) runtime.raise("ZeroDivisionError", "divided by 0");
      return {
        real: (a.real * b.real + a.imaginary * b.imaginary) / denominator,
        imaginary: (a.imaginary * b.real - a.real * b.imaginary) / denominator,
      };
    }, makeFromParts),
    "-@": (ctx, self) => makeFromParts(-self.data.real, -self.data.imaginary),
    "+@": (ctx, self) => self,
    abs: (ctx, self) => runtime.makeFloat(Math.hypot(self.data.real, self.data.imaginary)),
    magnitude: (ctx, self) => ctx.call(self, "abs", []),
    abs2: (ctx, self) => self.data.real ** 2 + self.data.imaginary ** 2,
    arg: (ctx, self) => runtime.makeFloat(Math.atan2(self.data.imaginary, self.data.real)),
    angle: (ctx, self) => ctx.call(self, "arg", []),
    phase: (ctx, self) => ctx.call(self, "arg", []),
    conj: (ctx, self) => makeFromParts(self.data.real, -self.data.imaginary),
    conjugate: (ctx, self) => ctx.call(self, "conj", []),
    polar: (ctx, self) => h.arr([ctx.call(self, "abs", []), ctx.call(self, "arg", [])]),
    rect: (ctx, self) => h.arr([self.data.real, self.data.imaginary]),
    rectangular: (ctx, self) => ctx.call(self, "rect", []),
    "real?": () => false,
    "==": (ctx, self, args) => {
      const other = complexPartsOf(runtime, args[0]);
      return other !== null && self.data.real === other.real && self.data.imaginary === other.imaginary;
    },
    "eql?": (ctx, self, args) => ctx.call(self, "==", args),
    coerce: (ctx, self, args) => {
      if (typeof args[0] === "number") return h.arr([makeFromParts(args[0], 0), self]);
      runtime.raise("TypeError", `${runtime.typeName(args[0])} can't be coerced into Complex`);
      return null;
    },
    numerator: (ctx, self) => self.data.real,
    denominator: () => 1,
    hash: (ctx, self) => Math.abs(Math.floor(self.data.real * 31 + self.data.imaginary)),
  };
  h.defAll(complexClass, complexTable);
  h.defClass(complexClass, "polar", (ctx, self, args) => {
    const magnitude = runtime.expectNumber(args[0]);
    const angle = args.length > 1 ? runtime.expectNumber(args[1]) : 0;
    return makeFromParts(magnitude * Math.cos(angle), magnitude * Math.sin(angle));
  });
  h.defClass(complexClass, "rect", (ctx, self, args) => makeFromParts(
    runtime.expectNumber(args[0]),
    args.length > 1 ? runtime.expectNumber(args[1]) : 0,
  ));
  h.defClass(complexClass, "rectangular", (ctx, self, args) => ctx.call(self, "rect", args));
}
export function numericValueOf(runtime, value) {
  const unwrapped = unwrapNumber(value);
  if (unwrapped !== null) return unwrapped;
  if (value instanceof PawObject && value.data && value.data.denominator !== undefined) {
    return value.data.numerator / value.data.denominator;
  }
  return null;
}
function rationalBinary(runtime, self, other, op, makeFrom) {
  let otherNumerator;
  let otherDenominator;
  if (other instanceof PawObject && other.data && other.data.denominator !== undefined) {
    otherNumerator = other.data.numerator;
    otherDenominator = other.data.denominator;
  } else if (typeof other === "number") {
    otherNumerator = other;
    otherDenominator = 1;
  } else if (other instanceof PawFloat) {
    const rational = makeRational(runtime, [Math.round(other.value * 1000000), 1000000]);
    otherNumerator = rational.data.numerator;
    otherDenominator = rational.data.denominator;
  } else {
    runtime.raise("TypeError", `${runtime.typeName(other)} can't be coerced into Rational`);
    return null;
  }
  const a = self.data.numerator;
  const b = self.data.denominator;
  const c = otherNumerator;
  const d = otherDenominator;
  if (op === "+") return makeFrom(a * d + c * b, b * d);
  if (op === "-") return makeFrom(a * d - c * b, b * d);
  if (op === "*") return makeFrom(a * c, b * d);
  if (op === "/") {
    if (c === 0) runtime.raise("ZeroDivisionError", "divided by 0");
    return makeFrom(a * d, b * c);
  }
  runtime.raise("ArgumentError", `unknown rational operator ${op}`);
  return null;
}
export function complexPartsOf(runtime, value) {
  const unwrapped = unwrapNumber(value);
  if (unwrapped !== null) return { real: unwrapped, imaginary: 0 };
  if (value instanceof PawObject && value.data && value.data.imaginary !== undefined) {
    return { real: value.data.real, imaginary: value.data.imaginary };
  }
  void runtime;
  return null;
}
function complexBinary(runtime, self, other, compute, makeFromParts) {
  const parts = complexPartsOf(runtime, other);
  if (!parts) runtime.raise("TypeError", `${runtime.typeName(other)} can't be coerced into Complex`);
  const result = compute(self.data, parts);
  return makeFromParts(result.real, result.imaginary);
}
function installSecureRandomUriCgi(runtime, h) {
  const secureRandom = moduleNamed(runtime, h, "SecureRandom");
  const singleton = runtime.singletonClassOf(secureRandom);
  const randomHex = (count) => {
    let out = "";
    for (let i = 0; i < count; i += 1) {
      out += Math.floor(runtime.nextRandom() * 16).toString(16);
    }
    return out;
  };
  const table = {
    hex: (ctx, self, args) => h.str(randomHex((args.length > 0 ? runtime.expectInteger(args[0]) : 16) * 2)),
    base64: (ctx, self, args) => {
      const count = args.length > 0 ? runtime.expectInteger(args[0]) : 16;
      let text = "";
      for (let i = 0; i < count; i += 1) text += String.fromCharCode(Math.floor(runtime.nextRandom() * 256));
      return h.str(base64EncodeBinary(text));
    },
    urlsafe_base64: (ctx, self, args) => {
      const encoded = ctx.call(self, "base64", args).value;
      return h.str(encoded.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
    },
    random_bytes: (ctx, self, args) => {
      const count = runtime.expectInteger(args[0]);
      let out = "";
      for (let i = 0; i < count; i += 1) out += String.fromCharCode(Math.floor(runtime.nextRandom() * 256));
      return h.str(out);
    },
    random_number: (ctx, self, args) => {
      if (args.length === 0) return runtime.nextRandom();
      const limit = runtime.expectInteger(args[0]);
      return Math.floor(runtime.nextRandom() * limit);
    },
    uuid: () => {
      const hex = randomHex(32);
      return h.str(`${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`);
    },
    alphanumeric: (ctx, self, args) => {
      const count = args.length > 0 ? runtime.expectInteger(args[0]) : 16;
      const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
      let out = "";
      for (let i = 0; i < count; i += 1) out += chars[Math.floor(runtime.nextRandom() * chars.length)];
      return h.str(out);
    },
  };
  for (const [name, fn] of Object.entries(table)) {
    runtime.defineBuiltin(singleton, name, fn);
  }
  runtime.topLevel.constants.set("SecureRandom", secureRandom);
  const uri = moduleNamed(runtime, h, "URI");
  const uriSingleton = runtime.singletonClassOf(uri);
  const uriTable = {
    encode_www_form_component: (ctx, self, args) => h.str(encodeURIComponent(stringArg(runtime, args[0])).replace(/%20/g, "+")),
    decode_www_form_component: (ctx, self, args) => h.str(decodeURIComponent(stringArg(runtime, args[0]).replace(/\+/g, " "))),
    encode_www_form: (ctx, self, args) => {
      const pairs = args[0] instanceof PawHash ? args[0].pairs() : args[0].items.map((pair) => pair.items);
      const parts = pairs.map(([key, value]) => {
        const encodedKey = encodeURIComponent(runtime.toString(key)).replace(/%20/g, "+");
        const encodedValue = encodeURIComponent(runtime.toString(value)).replace(/%20/g, "+");
        return `${encodedKey}=${encodedValue}`;
      });
      return h.str(parts.join("&"));
    },
    decode_www_form: (ctx, self, args) => {
      const text = stringArg(runtime, args[0]);
      if (text === "") return h.arr([]);
      return h.arr(text.split("&").map((part) => {
        const [key, value = ""] = part.split("=");
        return h.arr([
          h.str(decodeURIComponent(key.replace(/\+/g, " "))),
          h.str(decodeURIComponent(value.replace(/\+/g, " "))),
        ]);
      }));
    },
    parse: (ctx, self, args) => {
      const text = stringArg(runtime, args[0]);
      let parsed;
      try {
        parsed = new URL(text);
      } catch (error) {
        runtime.raise("URI::InvalidURIError", `bad URI(is not URI?): ${text}`);
      }
      const object = new PawObject(h.cls("Object"));
      object.data = { uri: parsed, inspectText: `#<URI::Generic ${text}>` };
      const objectSingleton = runtime.singletonClassOf(object);
      const methods = {
        scheme: () => h.str(parsed.protocol.replace(/:$/, "")),
        host: () => (parsed.hostname ? h.str(parsed.hostname) : null),
        port: () => (parsed.port ? Number(parsed.port) : null),
        path: () => h.str(parsed.pathname),
        query: () => (parsed.search ? h.str(parsed.search.slice(1)) : null),
        fragment: () => (parsed.hash ? h.str(parsed.hash.slice(1)) : null),
        user: () => (parsed.username ? h.str(parsed.username) : null),
        password: () => (parsed.password ? h.str(parsed.password) : null),
        to_s: () => h.str(parsed.toString()),
        inspect: () => h.str(`#<URI::Generic ${parsed.toString()}>`),
      };
      for (const [name, fn] of Object.entries(methods)) {
        runtime.defineBuiltin(objectSingleton, name, fn);
      }
      return object;
    },
    join: (ctx, self, args) => {
      const base = stringArg(runtime, args[0]);
      const rest = args.slice(1).map((arg) => stringArg(runtime, arg));
      let result = base;
      for (const part of rest) {
        result = new URL(part, result.endsWith("/") ? result : `${result}/`).toString();
      }
      return ctx.call(self, "parse", [h.str(result)]);
    },
  };
  for (const [name, fn] of Object.entries(uriTable)) {
    runtime.defineBuiltin(uriSingleton, name, fn);
  }
  runtime.topLevel.constants.set("URI", uri);
  const cgi = moduleNamed(runtime, h, "CGI");
  const cgiSingleton = runtime.singletonClassOf(cgi);
  const cgiTable = {
    escape: (ctx, self, args) => h.str(encodeURIComponent(stringArg(runtime, args[0])).replace(/%20/g, "+")),
    unescape: (ctx, self, args) => h.str(decodeURIComponent(stringArg(runtime, args[0]).replace(/\+/g, " "))),
    escapeHTML: (ctx, self, args) => h.str(escapeHTML(stringArg(runtime, args[0]))),
    unescapeHTML: (ctx, self, args) => h.str(unescapeHTML(stringArg(runtime, args[0]))),
    escapeURIComponent: (ctx, self, args) => h.str(encodeURIComponent(stringArg(runtime, args[0]))),
    unescapeURIComponent: (ctx, self, args) => h.str(decodeURIComponent(stringArg(runtime, args[0]))),
  };
  for (const [name, fn] of Object.entries(cgiTable)) {
    runtime.defineBuiltin(cgiSingleton, name, fn);
  }
  runtime.topLevel.constants.set("CGI", cgi);
  const erb = moduleNamed(runtime, h, "ERB");
  const erbSingleton = runtime.singletonClassOf(erb);
  runtime.defineBuiltin(erbSingleton, "Util", () => null);
  const erbUtil = moduleNamed(runtime, h, "ERB::Util");
  const erbUtilSingleton = runtime.singletonClassOf(erbUtil);
  runtime.defineBuiltin(erbUtilSingleton, "html_escape", (ctx, self, args) => h.str(escapeHTML(stringArg(runtime, args[0]))));
  runtime.defineBuiltin(erbUtilSingleton, "url_encode", (ctx, self, args) => h.str(encodeURIComponent(stringArg(runtime, args[0]))));
  erb.constants.set("Util", erbUtil);
  runtime.topLevel.constants.set("ERB", erb);
}
export function escapeHTML(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
export function unescapeHTML(text) {
  return String(text)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}
