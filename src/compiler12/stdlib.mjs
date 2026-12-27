import { NIL, Pair, Sym, Keyword, LispChar, Rational, LispVector, HashTable, Builtin, Procedure, Macro, Values, PawLispError, sym, keyword, gensym, cons, list, listFromArray, listToArray, isTruthy, eqValues, equalValues, typeNameOf, toNumber, numericAdd, numericSub, numericMul, numericDiv, numericNeg, rational, deepCopy, toJS, fromJS } from "./values.mjs";
import { printValue, displayValue, prettyPrint, formatLisp } from "./printer.mjs";
import { read, readAll } from "./reader.mjs";
import { Condition, typeMatches, describeClass, describeGeneric } from "./clos.mjs";
function def(interp, name, fn, min = 0, max = Infinity) {
  const builtin = new Builtin(name, fn, min, max);
  interp.global.define(sym(name), builtin);
  return builtin;
}
function alias(interp, name, target) {
  const value = interp.global.lookup(sym(target));
  interp.global.define(sym(name), value);
  return value;
}
function needNumber(v, who) {
  if (typeof v !== "number" && !(v instanceof Rational)) throw new PawLispError(`${who}: expected number, got ${printValue(v)}`, { type: "type-error", value: v });
  return v;
}
function needInteger(v, who) {
  if (!Number.isInteger(v)) throw new PawLispError(`${who}: expected integer, got ${printValue(v)}`, { type: "type-error", value: v });
  return v;
}
function needString(v, who) {
  if (typeof v !== "string") throw new PawLispError(`${who}: expected string, got ${printValue(v)}`, { type: "type-error", value: v });
  return v;
}
function needSymbol(v, who) {
  if (!(v instanceof Sym)) throw new PawLispError(`${who}: expected symbol, got ${printValue(v)}`, { type: "type-error", value: v });
  return v;
}
function needPair(v, who) {
  if (!(v instanceof Pair)) throw new PawLispError(`${who}: expected pair, got ${printValue(v)}`, { type: "type-error", value: v });
  return v;
}
function needList(v, who) {
  if (v !== NIL && !(v instanceof Pair)) throw new PawLispError(`${who}: expected list, got ${printValue(v)}`, { type: "type-error", value: v });
  return v === NIL ? [] : listToArray(v, who);
}
function needVector(v, who) {
  if (!(v instanceof LispVector)) throw new PawLispError(`${who}: expected vector, got ${printValue(v)}`, { type: "type-error", value: v });
  return v;
}
function needHash(v, who) {
  if (!(v instanceof HashTable)) throw new PawLispError(`${who}: expected hash-table, got ${printValue(v)}`, { type: "type-error", value: v });
  return v;
}
function needChar(v, who) {
  if (v instanceof LispChar) return v.ch;
  if (typeof v === "string" && v.length === 1) return v;
  throw new PawLispError(`${who}: expected character, got ${printValue(v)}`, { type: "type-error", value: v });
}
function sequenceToArray(v, who) {
  if (v === NIL) return [];
  if (v instanceof Pair) return listToArray(v, who);
  if (v instanceof LispVector) return [...v.items];
  if (typeof v === "string") return [...v].map((ch) => new LispChar(ch));
  throw new PawLispError(`${who}: expected sequence, got ${printValue(v)}`, { type: "type-error", value: v });
}
function arrayToLike(original, items) {
  if (typeof original === "string") return items.map((x) => (x instanceof LispChar ? x.ch : String(x))).join("");
  if (original instanceof LispVector) return new LispVector(items);
  return listFromArray(items);
}
function testFunction(args, index, ctx, who) {
  const test = args[index];
  if (!test) return (a, b) => equalValues(a, b);
  return (a, b) => isTruthy(ctx.apply(test, b === undefined ? [a] : [a, b]));
}
function keywordArgs(args, start, who) {
  const map = new Map();
  for (let i = start; i < args.length; i += 2) {
    const key = args[i];
    if (!(key instanceof Keyword)) throw new PawLispError(`${who}: expected keyword, got ${printValue(key)}`, { type: "syntax-error", value: key });
    map.set(key.name, args[i + 1] ?? NIL);
  }
  return map;
}
function compareNumbers(args, who, predicate) {
  for (const arg of args) needNumber(arg, who);
  for (let i = 0; i + 1 < args.length; i++) {
    if (!predicate(toNumber(args[i]), toNumber(args[i + 1]))) return false;
  }
  return true;
}
function gcd2(a, b) {
  a = Math.abs(Math.trunc(a));
  b = Math.abs(Math.trunc(b));
  while (b !== 0) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}
export function installStdlib(interp) {
  interp.global.define(sym("t"), true);
  interp.global.define(sym("nil"), NIL);
  interp.global.define(sym("pi"), Math.PI);
  interp.global.define(sym("e"), Math.E);
  interp.global.define(sym("*features*"), listFromArray([...interp.features].map((f) => keyword(f))));
  interp.global.define(sym("*package*"), sym("pawlisp-user"));
  interp.global.define(sym("*print-base*"), 10);
  interp.global.define(sym("*print-case*"), keyword("downcase"));
  interp.global.define(sym("*gensym-counter*"), 0);
  interp.global.define(sym("most-positive-fixnum"), Number.MAX_SAFE_INTEGER);
  interp.global.define(sym("most-negative-fixnum"), Number.MIN_SAFE_INTEGER);
  def(interp, "+", (args) => {
    let result = 0;
    for (const arg of args) result = numericAdd(result, needNumber(arg, "+"));
    return result;
  });
  def(interp, "-", (args) => {
    if (args.length === 1) return numericNeg(needNumber(args[0], "-"));
    let result = needNumber(args[0], "-");
    for (const arg of args.slice(1)) result = numericSub(result, needNumber(arg, "-"));
    return result;
  }, 1);
  def(interp, "*", (args) => {
    let result = 1;
    for (const arg of args) result = numericMul(result, needNumber(arg, "*"));
    return result;
  });
  def(interp, "/", (args) => {
    if (args.length === 1) return numericDiv(1, needNumber(args[0], "/"));
    let result = needNumber(args[0], "/");
    for (const arg of args.slice(1)) result = numericDiv(result, needNumber(arg, "/"));
    return result;
  }, 1);
  def(interp, "1+", (args) => numericAdd(needNumber(args[0], "1+"), 1), 1, 1);
  def(interp, "1-", (args) => numericSub(needNumber(args[0], "1-"), 1), 1, 1);
  def(interp, "abs", (args) => {
    const v = needNumber(args[0], "abs");
    if (v instanceof Rational) return rational(Math.abs(v.num), v.den);
    return Math.abs(v);
  }, 1, 1);
  def(interp, "min", (args) => {
    let best = needNumber(args[0], "min");
    for (const arg of args.slice(1)) if (toNumber(arg) < toNumber(best)) best = arg;
    return best;
  }, 1);
  def(interp, "max", (args) => {
    let best = needNumber(args[0], "max");
    for (const arg of args.slice(1)) if (toNumber(arg) > toNumber(best)) best = arg;
    return best;
  }, 1);
  def(interp, "mod", (args) => {
    const a = toNumber(needNumber(args[0], "mod"));
    const b = toNumber(needNumber(args[1], "mod"));
    if (b === 0) throw new PawLispError("mod: division by zero", { type: "arithmetic-error" });
    return ((a % b) + b) % b;
  }, 2, 2);
  def(interp, "rem", (args) => {
    const a = toNumber(needNumber(args[0], "rem"));
    const b = toNumber(needNumber(args[1], "rem"));
    if (b === 0) throw new PawLispError("rem: division by zero", { type: "arithmetic-error" });
    return a % b;
  }, 2, 2);
  def(interp, "floor", (args) => {
    const a = toNumber(needNumber(args[0], "floor"));
    const b = args.length > 1 ? toNumber(needNumber(args[1], "floor")) : 1;
    const q = Math.floor(a / b);
    return new Values([q, numericSub(args[0], numericMul(q, args[1] ?? 1))]);
  }, 1, 2);
  def(interp, "ceiling", (args) => {
    const a = toNumber(needNumber(args[0], "ceiling"));
    const b = args.length > 1 ? toNumber(needNumber(args[1], "ceiling")) : 1;
    const q = Math.ceil(a / b);
    return new Values([q, numericSub(args[0], numericMul(q, args[1] ?? 1))]);
  }, 1, 2);
  def(interp, "truncate", (args) => {
    const a = toNumber(needNumber(args[0], "truncate"));
    const b = args.length > 1 ? toNumber(needNumber(args[1], "truncate")) : 1;
    const q = Math.trunc(a / b);
    return new Values([q, numericSub(args[0], numericMul(q, args[1] ?? 1))]);
  }, 1, 2);
  def(interp, "round", (args) => {
    const a = toNumber(needNumber(args[0], "round"));
    const b = args.length > 1 ? toNumber(needNumber(args[1], "round")) : 1;
    const q = Math.round(a / b);
    return new Values([q, numericSub(args[0], numericMul(q, args[1] ?? 1))]);
  }, 1, 2);
  def(interp, "gcd", (args) => {
    let result = 0;
    for (const arg of args) result = gcd2(result, needInteger(arg, "gcd"));
    return result;
  });
  def(interp, "lcm", (args) => {
    let result = 1;
    for (const arg of args) {
      const n = needInteger(arg, "lcm");
      result = n === 0 ? 0 : Math.abs(result * n) / gcd2(result, n);
    }
    return result;
  });
  def(interp, "expt", (args) => {
    const base = needNumber(args[0], "expt");
    const power = needNumber(args[1], "expt");
    if (Number.isInteger(power) && (Number.isInteger(base) || base instanceof Rational)) {
      if (power >= 0) {
        let result = 1;
        for (let i = 0; i < power; i++) result = numericMul(result, base);
        return result;
      }
      return numericDiv(1, Math.pow(toNumber(base), -power));
    }
    return Math.pow(toNumber(base), toNumber(power));
  }, 2, 2);
  def(interp, "sqrt", (args) => {
    const v = toNumber(needNumber(args[0], "sqrt"));
    if (v < 0) throw new PawLispError("sqrt: negative argument", { type: "arithmetic-error", value: args[0] });
    const root = Math.sqrt(v);
    return Number.isInteger(root) ? root : root;
  }, 1, 1);
  def(interp, "isqrt", (args) => Math.floor(Math.sqrt(needInteger(args[0], "isqrt"))), 1, 1);
  def(interp, "signum", (args) => {
    const v = toNumber(needNumber(args[0], "signum"));
    return v > 0 ? 1 : v < 0 ? -1 : 0;
  }, 1, 1);
  def(interp, "numerator", (args) => {
    const v = needNumber(args[0], "numerator");
    return v instanceof Rational ? v.num : Math.trunc(v);
  }, 1, 1);
  def(interp, "denominator", (args) => {
    const v = needNumber(args[0], "denominator");
    return v instanceof Rational ? v.den : 1;
  }, 1, 1);
  def(interp, "rational", (args) => {
    const v = toNumber(needNumber(args[0], "rational"));
    if (Number.isInteger(v)) return v;
    const den = 1000000;
    return rational(Math.round(v * den), den);
  }, 1, 1);
  def(interp, "float", (args) => toNumber(needNumber(args[0], "float")), 1, 2);
  def(interp, "realpart", (args) => needNumber(args[0], "realpart"), 1, 1);
  def(interp, "imagpart", (args) => {
    needNumber(args[0], "imagpart");
    return 0;
  }, 1, 1);
  def(interp, "conjugate", (args) => needNumber(args[0], "conjugate"), 1, 1);
  def(interp, "phase", (args) => {
    const v = toNumber(needNumber(args[0], "phase"));
    return v < 0 ? Math.PI : 0;
  }, 1, 1);
  const unaryMath = [
    ["sin", Math.sin], ["cos", Math.cos], ["tan", Math.tan],
    ["asin", Math.asin], ["acos", Math.acos], ["sinh", Math.sinh],
    ["cosh", Math.cosh], ["tanh", Math.tanh], ["exp", Math.exp],
    ["log", null], ["cis", null],
  ];
  for (const [name, fn] of unaryMath) {
    def(interp, name, (args) => {
      const v = toNumber(needNumber(args[0], name));
      if (name === "log") {
        const base = args.length > 1 ? toNumber(needNumber(args[1], "log")) : Math.E;
        if (v <= 0) throw new PawLispError("log: non-positive argument", { type: "arithmetic-error" });
        return Math.log(v) / Math.log(base);
      }
      if (name === "cis") return Math.cos(v);
      return fn(v);
    }, 1, name === "log" ? 2 : 1);
  }
  def(interp, "atan", (args) => {
    const y = toNumber(needNumber(args[0], "atan"));
    if (args.length > 1) return Math.atan2(y, toNumber(needNumber(args[1], "atan")));
    return Math.atan(y);
  }, 1, 2);
  def(interp, "=", (args) => compareNumbers(args, "=", (a, b) => a === b), 1);
  def(interp, "/=", (args) => {
    const seen = new Set();
    for (const arg of args) {
      const n = toNumber(needNumber(arg, "/="));
      if (seen.has(n)) return false;
      seen.add(n);
    }
    return true;
  }, 1);
  def(interp, "<", (args) => compareNumbers(args, "<", (a, b) => a < b), 1);
  def(interp, ">", (args) => compareNumbers(args, ">", (a, b) => a > b), 1);
  def(interp, "<=", (args) => compareNumbers(args, "<=", (a, b) => a <= b), 1);
  def(interp, ">=", (args) => compareNumbers(args, ">=", (a, b) => a >= b), 1);
  def(interp, "eq", (args) => eqValues(args[0], args[1]), 2, 2);
  def(interp, "eql", (args) => eqValues(args[0], args[1]) || (typeof args[0] === "number" && args[0] === args[1]) || (args[0] instanceof LispChar && args[1] instanceof LispChar && args[0].ch === args[1].ch), 2, 2);
  def(interp, "equal", (args) => equalValues(args[0], args[1]), 2, 2);
  def(interp, "equalp", (args) => {
    if (typeof args[0] === "string" && typeof args[1] === "string") return args[0].toLowerCase() === args[1].toLowerCase();
    if (typeof args[0] === "number" || args[0] instanceof Rational) return toNumber(args[0]) === toNumber(args[1]);
    return equalValues(args[0], args[1]);
  }, 2, 2);
  def(interp, "not", (args) => !isTruthy(args[0]), 1, 1);
  def(interp, "null", (args) => args[0] === NIL, 1, 1);
  def(interp, "atom", (args) => !(args[0] instanceof Pair), 1, 1);
  def(interp, "identity", (args) => args[0], 1, 1);
  const predicates = [
    ["numberp", (v) => typeof v === "number" || v instanceof Rational],
    ["integerp", (v) => Number.isInteger(v)],
    ["floatp", (v) => typeof v === "number" && !Number.isInteger(v)],
    ["rationalp", (v) => Number.isInteger(v) || v instanceof Rational],
    ["realp", (v) => typeof v === "number" || v instanceof Rational],
    ["complexp", () => false],
    ["zerop", (v) => toNumber(needNumber(v, "zerop")) === 0],
    ["plusp", (v) => toNumber(needNumber(v, "plusp")) > 0],
    ["minusp", (v) => toNumber(needNumber(v, "minusp")) < 0],
    ["evenp", (v) => needInteger(v, "evenp") % 2 === 0],
    ["oddp", (v) => Math.abs(needInteger(v, "oddp") % 2) === 1],
    ["stringp", (v) => typeof v === "string"],
    ["symbolp", (v) => v instanceof Sym],
    ["keywordp", (v) => v instanceof Keyword],
    ["characterp", (v) => v instanceof LispChar],
    ["consp", (v) => v instanceof Pair],
    ["listp", (v) => v === NIL || v instanceof Pair],
    ["vectorp", (v) => v instanceof LispVector],
    ["hash-table-p", (v) => v instanceof HashTable],
    ["functionp", (v) => Boolean(v && ["procedure", "builtin", "generic"].includes(v.kind))],
    ["macrop", (v) => v instanceof Macro],
    ["classp", (v) => Boolean(v && v.kind === "class")],
    ["instancep", (v) => Boolean(v && v.kind === "instance")],
    ["booleanp", (v) => v === true || v === false],
    ["conditionp", (v) => Boolean(v && v.kind === "condition")],
    ["arrayp", (v) => v instanceof LispVector || typeof v === "string"],
    ["sequencep", (v) => v === NIL || v instanceof Pair || v instanceof LispVector || typeof v === "string"],
    ["endp", (v) => v === NIL],
    ["boundp", (v) => interp.global.lookupOr(needSymbol(v, "boundp"), undefined) !== undefined],
    ["fboundp", (v) => {
      const value = interp.global.lookupOr(needSymbol(v, "fboundp"), null);
      return Boolean(value && ["procedure", "builtin", "generic", "macro"].includes(value.kind));
    }],
  ];
  for (const [name, predicate] of predicates) {
    def(interp, name, (args) => predicate(args[0]), 1, 1);
  }
  alias(interp, "null?", "null");
  alias(interp, "pair?", "consp");
  alias(interp, "list?", "listp");
  alias(interp, "number?", "numberp");
  alias(interp, "integer?", "integerp");
  alias(interp, "string?", "stringp");
  alias(interp, "symbol?", "symbolp");
  alias(interp, "procedure?", "functionp");
  alias(interp, "vector?", "vectorp");
  alias(interp, "zero?", "zerop");
  alias(interp, "positive?", "plusp");
  alias(interp, "negative?", "minusp");
  alias(interp, "even?", "evenp");
  alias(interp, "odd?", "oddp");
  alias(interp, "eq?", "eq");
  alias(interp, "eqv?", "eql");
  alias(interp, "equal?", "equal");
  def(interp, "logand", (args) => {
    let result = -1;
    for (const arg of args) result &= needInteger(arg, "logand");
    return args.length ? result : -1;
  });
  def(interp, "logior", (args) => {
    let result = 0;
    for (const arg of args) result |= needInteger(arg, "logior");
    return result;
  });
  def(interp, "logxor", (args) => {
    let result = 0;
    for (const arg of args) result ^= needInteger(arg, "logxor");
    return result;
  });
  def(interp, "lognot", (args) => ~needInteger(args[0], "lognot"), 1, 1);
  def(interp, "ash", (args) => {
    const n = needInteger(args[0], "ash");
    const shift = needInteger(args[1], "ash");
    return shift >= 0 ? n * Math.pow(2, shift) : Math.floor(n / Math.pow(2, -shift));
  }, 2, 2);
  def(interp, "logbitp", (args) => {
    const index = needInteger(args[0], "logbitp");
    const n = needInteger(args[1], "logbitp");
    return ((n >> index) & 1) === 1;
  }, 2, 2);
  def(interp, "logcount", (args) => {
    let n = Math.abs(needInteger(args[0], "logcount"));
    let count = 0;
    while (n > 0) {
      count += n & 1;
      n >>= 1;
    }
    return count;
  }, 1, 1);
  def(interp, "boole", (args) => {
    const op = needInteger(args[0], "boole");
    const a = needInteger(args[1], "boole");
    const b = needInteger(args[2], "boole");
    const table = [0, a & b, a & ~b, a, ~a & b, b, a ^ b, a | b, ~(a | b), ~(a ^ b), ~b, a | ~b, ~a, ~a | b, ~(a & b), -1];
    return table[op] ?? 0;
  }, 3, 3);
  def(interp, "cons", (args) => cons(args[0], args[1]), 2, 2);
  def(interp, "car", (args) => {
    if (args[0] === NIL) return NIL;
    return needPair(args[0], "car").car;
  }, 1, 1);
  def(interp, "cdr", (args) => {
    if (args[0] === NIL) return NIL;
    return needPair(args[0], "cdr").cdr;
  }, 1, 1);
  const accessorNames = ["caar", "cadr", "cdar", "cddr", "caaar", "caadr", "cadar", "caddr", "cdaar", "cdadr", "cddar", "cdddr", "caaaar", "caaadr", "caadar", "caaddr", "cadaar", "cadadr", "caddar", "cadddr", "cdaaar", "cdaadr", "cdadar", "cdaddr", "cddaar", "cddadr", "cdddar", "cddddr"];
  for (const name of accessorNames) {
    def(interp, name, (args) => {
      let value = args[0];
      const ops = name.slice(1, -1).split("").reverse();
      for (const op of ops) {
        if (value === NIL) return NIL;
        needPair(value, name);
        value = op === "a" ? value.car : value.cdr;
      }
      return value;
    }, 1, 1);
  }
  const ordinalNames = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
  ordinalNames.forEach((name, index) => {
    def(interp, name, (args) => {
      const items = needList(args[0], name);
      return index < items.length ? items[index] : NIL;
    }, 1, 1);
  });
  def(interp, "rest", (args) => {
    if (args[0] === NIL) return NIL;
    return needPair(args[0], "rest").cdr;
  }, 1, 1);
  def(interp, "list", (args) => listFromArray(args));
  def(interp, "list*", (args) => {
    if (args.length === 0) return NIL;
    let result = args[args.length - 1];
    for (let i = args.length - 2; i >= 0; i--) result = cons(args[i], result);
    return result;
  }, 1);
  def(interp, "make-list", (args) => {
    const size = needInteger(args[0], "make-list");
    const options = keywordArgs(args, 1, "make-list");
    const initial = options.has("initial-element") ? options.get("initial-element") : NIL;
    return listFromArray(Array.from({ length: size }, () => initial));
  }, 1);
  def(interp, "append", (args) => {
    if (args.length === 0) return NIL;
    let result = args[args.length - 1];
    for (let i = args.length - 2; i >= 0; i--) {
      const items = needList(args[i], "append");
      result = listFromArray(items, result);
    }
    return result;
  });
  def(interp, "revappend", (args) => {
    const items = needList(args[0], "revappend").reverse();
    return listFromArray(items, args[1] ?? NIL);
  }, 2, 2);
  def(interp, "reverse", (args) => {
    const items = sequenceToArray(args[0], "reverse").reverse();
    return arrayToLike(args[0], items);
  }, 1, 1);
  def(interp, "length", (args) => sequenceToArray(args[0], "length").length, 1, 1);
  def(interp, "list-length", (args) => {
    const items = args[0] === NIL ? [] : needList(args[0], "list-length");
    return items.length;
  }, 1, 1);
  def(interp, "nth", (args) => {
    const index = needInteger(args[0], "nth");
    const items = needList(args[1], "nth");
    return index >= 0 && index < items.length ? items[index] : NIL;
  }, 2, 2);
  def(interp, "nthcdr", (args) => {
    let index = needInteger(args[0], "nthcdr");
    let value = args[1];
    while (index > 0 && value instanceof Pair) {
      value = value.cdr;
      index--;
    }
    return value;
  }, 2, 2);
  def(interp, "elt", (args) => {
    const items = sequenceToArray(args[0], "elt");
    const index = needInteger(args[1], "elt");
    if (index < 0 || index >= items.length) throw new PawLispError("elt: index out of range", { type: "index-error" });
    return items[index];
  }, 2, 2);
  def(interp, "last", (args) => {
    const items = needList(args[0], "last");
    const n = args.length > 1 ? needInteger(args[1], "last") : 1;
    if (items.length === 0) return NIL;
    return listFromArray(items.slice(Math.max(0, items.length - n)));
  }, 1, 2);
  def(interp, "butlast", (args) => {
    const items = needList(args[0], "butlast");
    const n = args.length > 1 ? needInteger(args[1], "butlast") : 1;
    return listFromArray(items.slice(0, Math.max(0, items.length - n)));
  }, 1, 2);
  def(interp, "copy-list", (args) => {
    if (args[0] === NIL) return NIL;
    const items = [];
    let cur = args[0];
    while (cur instanceof Pair) {
      items.push(cur.car);
      cur = cur.cdr;
    }
    return listFromArray(items, cur);
  }, 1, 1);
  def(interp, "copy-tree", (args) => deepCopy(args[0]), 1, 1);
  def(interp, "tree-equal", (args) => equalValues(args[0], args[1]), 2, 2);
  def(interp, "member", (args) => {
    const options = keywordArgs(args, 2, "member");
    const test = options.get("test");
    const keyFn = options.get("key");
    let cur = args[1];
    while (cur instanceof Pair) {
      const candidate = keyFn ? null : cur.car;
      const compared = keyFn ? undefined : candidate;
      void compared;
      const match = test ? isTruthy(interp.applyValue(test, [args[0], cur.car])) : equalValues(args[0], cur.car);
      if (match) return cur;
      cur = cur.cdr;
    }
    return false;
  }, 2);
  def(interp, "member-if", (args, ctx) => {
    let cur = args[1];
    while (cur instanceof Pair) {
      if (isTruthy(ctx.apply(args[0], [cur.car]))) return cur;
      cur = cur.cdr;
    }
    return false;
  }, 2, 2);
  def(interp, "tailp", (args) => {
    let cur = args[1];
    while (cur instanceof Pair) {
      if (cur === args[0]) return true;
      cur = cur.cdr;
    }
    return cur === args[0];
  }, 2, 2);
  def(interp, "assoc", (args) => {
    const items = needList(args[1], "assoc");
    for (const entry of items) {
      if (entry instanceof Pair && equalValues(args[0], entry.car)) return entry;
    }
    return false;
  }, 2);
  def(interp, "assoc-if", (args, ctx) => {
    const items = needList(args[1], "assoc-if");
    for (const entry of items) {
      if (entry instanceof Pair && isTruthy(ctx.apply(args[0], [entry.car]))) return entry;
    }
    return false;
  }, 2, 2);
  def(interp, "rassoc", (args) => {
    const items = needList(args[1], "rassoc");
    for (const entry of items) {
      if (entry instanceof Pair && equalValues(args[0], entry.cdr)) return entry;
    }
    return false;
  }, 2);
  def(interp, "acons", (args) => cons(cons(args[0], args[1]), args[2]), 3, 3);
  def(interp, "pairlis", (args) => {
    const keys = needList(args[0], "pairlis");
    const values = needList(args[1], "pairlis");
    const pairs = keys.map((key, i) => cons(key, values[i] ?? NIL));
    return listFromArray(pairs, args[2] ?? NIL);
  }, 2, 3);
  def(interp, "getf", (args) => {
    const items = needList(args[0], "getf");
    for (let i = 0; i + 1 < items.length; i += 2) {
      if (eqValues(items[i], args[1])) return items[i + 1];
    }
    return args.length > 2 ? args[2] : false;
  }, 2, 3);
  def(interp, "remf", (args) => {
    const items = needList(args[0], "remf");
    const out = [];
    for (let i = 0; i < items.length; i += 2) {
      if (!eqValues(items[i], args[1])) out.push(items[i], items[i + 1]);
    }
    return listFromArray(out);
  }, 2, 2);
  def(interp, "subst", (args) => {
    const walk = (tree) => {
      if (equalValues(tree, args[1])) return args[0];
      if (tree instanceof Pair) return cons(walk(tree.car), walk(tree.cdr));
      return tree;
    };
    return walk(args[2]);
  }, 3);
  def(interp, "sublis", (args) => {
    const alist = needList(args[0], "sublis");
    const walk = (tree) => {
      for (const entry of alist) {
        if (entry instanceof Pair && equalValues(tree, entry.car)) return entry.cdr;
      }
      if (tree instanceof Pair) return cons(walk(tree.car), walk(tree.cdr));
      return tree;
    };
    return walk(args[1]);
  }, 2);
  def(interp, "adjoin", (args) => {
    const items = needList(args[1], "adjoin");
    if (items.some((x) => equalValues(x, args[0]))) return args[1];
    return cons(args[0], args[1]);
  }, 2);
  def(interp, "union", (args) => {
    const a = needList(args[0], "union");
    const b = needList(args[1], "union");
    const out = [...a];
    for (const item of b) if (!out.some((x) => equalValues(x, item))) out.push(item);
    return listFromArray(out);
  }, 2);
  def(interp, "intersection", (args) => {
    const a = needList(args[0], "intersection");
    const b = needList(args[1], "intersection");
    return listFromArray(a.filter((x) => b.some((y) => equalValues(x, y))));
  }, 2);
  def(interp, "set-difference", (args) => {
    const a = needList(args[0], "set-difference");
    const b = needList(args[1], "set-difference");
    return listFromArray(a.filter((x) => !b.some((y) => equalValues(x, y))));
  }, 2);
  def(interp, "set-exclusive-or", (args) => {
    const a = needList(args[0], "set-exclusive-or");
    const b = needList(args[1], "set-exclusive-or");
    const onlyA = a.filter((x) => !b.some((y) => equalValues(x, y)));
    const onlyB = b.filter((x) => !a.some((y) => equalValues(x, y)));
    return listFromArray([...onlyA, ...onlyB]);
  }, 2);
  def(interp, "subsetp", (args) => {
    const a = needList(args[0], "subsetp");
    const b = needList(args[1], "subsetp");
    return a.every((x) => b.some((y) => equalValues(x, y)));
  }, 2);
  def(interp, "funcall", (args, ctx) => ctx.apply(args[0], args.slice(1)), 1);
  def(interp, "apply", (args, ctx) => {
    const fn = args[0];
    const middle = args.slice(1, -1);
    const lastList = args[args.length - 1];
    const spread = lastList === NIL ? [] : needList(lastList, "apply");
    return ctx.apply(fn, [...middle, ...spread]);
  }, 2);
  def(interp, "values-list", (args) => {
    if (args[0] instanceof Values) return listFromArray(args[0].items);
    return list(args[0]);
  }, 1, 1);
  def(interp, "constantly", (args) => {
    const value = args[0];
    return new Builtin("constantly-fn", () => value);
  }, 1, 1);
  def(interp, "complement", (args, ctx) => {
    const fn = args[0];
    return new Builtin("complement-fn", (inner) => !isTruthy(ctx.apply(fn, inner)));
  }, 1, 1);
  def(interp, "mapcar", (args, ctx) => {
    const fn = args[0];
    const lists = args.slice(1).map((x) => needList(x, "mapcar"));
    const size = Math.min(...lists.map((x) => x.length));
    const out = [];
    for (let i = 0; i < size; i++) out.push(ctx.apply(fn, lists.map((x) => x[i])));
    return listFromArray(out);
  }, 2);
  def(interp, "map", (args, ctx) => {
    if (args.length >= 2 && args[1] instanceof Sym) {
      const resultType = args[1].name;
      const fn = args[2];
      const lists = args.slice(3).map((x) => sequenceToArray(x, "map"));
      const size = Math.min(...lists.map((x) => x.length));
      const out = [];
      for (let i = 0; i < size; i++) out.push(ctx.apply(fn, lists.map((x) => x[i])));
      if (resultType === "vector") return new LispVector(out);
      if (resultType === "string") return out.map((x) => (x instanceof LispChar ? x.ch : String(x))).join("");
      if (resultType === "nil") return NIL;
      return listFromArray(out);
    }
    const fn = args[0];
    const lists = args.slice(1).map((x) => sequenceToArray(x, "map"));
    const size = Math.min(...lists.map((x) => x.length));
    const out = [];
    for (let i = 0; i < size; i++) out.push(ctx.apply(fn, lists.map((x) => x[i])));
    return listFromArray(out);
  }, 2);
  def(interp, "mapc", (args, ctx) => {
    const lists = args.slice(1).map((x) => needList(x, "mapc"));
    const size = Math.min(...lists.map((x) => x.length));
    for (let i = 0; i < size; i++) ctx.apply(args[0], lists.map((x) => x[i]));
    return args[1];
  }, 2);
  def(interp, "mapcan", (args, ctx) => {
    const mapped = interp.applyValue(interp.global.lookup(sym("mapcar")), args);
    const parts = needList(mapped, "mapcan").map((x) => needList(x, "mapcan"));
    return listFromArray(parts.flat());
  }, 2);
  def(interp, "maplist", (args, ctx) => {
    let tails = args.slice(1);
    const out = [];
    while (tails.every((x) => x instanceof Pair)) {
      out.push(ctx.apply(args[0], tails));
      tails = tails.map((x) => x.cdr);
    }
    return listFromArray(out);
  }, 2);
  def(interp, "for-each", (args, ctx) => {
    const lists = args.slice(1).map((x) => sequenceToArray(x, "for-each"));
    const size = Math.min(...lists.map((x) => x.length));
    for (let i = 0; i < size; i++) ctx.apply(args[0], lists.map((x) => x[i]));
    return NIL;
  }, 2);
  def(interp, "filter", (args, ctx) => {
    const items = sequenceToArray(args[1], "filter");
    return listFromArray(items.filter((x) => isTruthy(ctx.apply(args[0], [x]))));
  }, 2, 2);
  def(interp, "remove-if", (args, ctx) => {
    const items = sequenceToArray(args[1], "remove-if");
    return arrayToLike(args[1], items.filter((x) => !isTruthy(ctx.apply(args[0], [x]))));
  }, 2);
  def(interp, "remove-if-not", (args, ctx) => {
    const items = sequenceToArray(args[1], "remove-if-not");
    return arrayToLike(args[1], items.filter((x) => isTruthy(ctx.apply(args[0], [x]))));
  }, 2);
  def(interp, "remove", (args) => {
    const items = sequenceToArray(args[1], "remove");
    return arrayToLike(args[1], items.filter((x) => !equalValues(x, args[0])));
  }, 2);
  def(interp, "delete", (args) => {
    const items = sequenceToArray(args[1], "delete");
    return arrayToLike(args[1], items.filter((x) => !equalValues(x, args[0])));
  }, 2);
  def(interp, "remove-duplicates", (args) => {
    const items = sequenceToArray(args[0], "remove-duplicates");
    const out = [];
    for (const item of items) if (!out.some((x) => equalValues(x, item))) out.push(item);
    return arrayToLike(args[0], out);
  }, 1);
  def(interp, "find", (args) => {
    const items = sequenceToArray(args[1], "find");
    const found = items.find((x) => equalValues(x, args[0]));
    return found === undefined ? false : found;
  }, 2);
  def(interp, "find-if", (args, ctx) => {
    const items = sequenceToArray(args[1], "find-if");
    const found = items.find((x) => isTruthy(ctx.apply(args[0], [x])));
    return found === undefined ? false : found;
  }, 2);
  def(interp, "find-if-not", (args, ctx) => {
    const items = sequenceToArray(args[1], "find-if-not");
    const found = items.find((x) => !isTruthy(ctx.apply(args[0], [x])));
    return found === undefined ? false : found;
  }, 2);
  def(interp, "position", (args) => {
    const items = sequenceToArray(args[1], "position");
    const index = items.findIndex((x) => equalValues(x, args[0]));
    return index === -1 ? false : index;
  }, 2);
  def(interp, "position-if", (args, ctx) => {
    const items = sequenceToArray(args[1], "position-if");
    const index = items.findIndex((x) => isTruthy(ctx.apply(args[0], [x])));
    return index === -1 ? false : index;
  }, 2);
  def(interp, "count", (args) => {
    const items = sequenceToArray(args[1], "count");
    return items.filter((x) => equalValues(x, args[0])).length;
  }, 2);
  def(interp, "count-if", (args, ctx) => {
    const items = sequenceToArray(args[1], "count-if");
    return items.filter((x) => isTruthy(ctx.apply(args[0], [x]))).length;
  }, 2);
  def(interp, "every", (args, ctx) => {
    const lists = args.slice(1).map((x) => sequenceToArray(x, "every"));
    const size = Math.min(...lists.map((x) => x.length));
    let result = true;
    for (let i = 0; i < size; i++) {
      result = ctx.apply(args[0], lists.map((x) => x[i]));
      if (!isTruthy(result)) return false;
    }
    return result;
  }, 2);
  def(interp, "some", (args, ctx) => {
    const lists = args.slice(1).map((x) => sequenceToArray(x, "some"));
    const size = Math.min(...lists.map((x) => x.length));
    for (let i = 0; i < size; i++) {
      const result = ctx.apply(args[0], lists.map((x) => x[i]));
      if (isTruthy(result)) return result;
    }
    return false;
  }, 2);
  def(interp, "notany", (args, ctx) => {
    const result = interp.applyValue(interp.global.lookup(sym("some")), args);
    return !isTruthy(result);
  }, 2);
  def(interp, "notevery", (args, ctx) => {
    const result = interp.applyValue(interp.global.lookup(sym("every")), args);
    return !isTruthy(result);
  }, 2);
  def(interp, "reduce", (args, ctx) => {
    const items = sequenceToArray(args[1], "reduce");
    const options = keywordArgs(args, 2, "reduce");
    let accumulator;
    let startIndex = 0;
    if (options.has("initial-value")) accumulator = options.get("initial-value");
    else if (items.length === 0) return ctx.apply(args[0], []);
    else {
      accumulator = items[0];
      startIndex = 1;
    }
    if (isTruthy(options.get("from-end"))) {
      const reversed = [...items].reverse();
      for (const item of reversed.slice(options.has("initial-value") ? 0 : 1)) accumulator = ctx.apply(args[0], [item, accumulator]);
      return accumulator;
    }
    for (let i = startIndex; i < items.length; i++) accumulator = ctx.apply(args[0], [accumulator, items[i]]);
    return accumulator;
  }, 2);
  def(interp, "fold-left", (args, ctx) => {
    const items = sequenceToArray(args[2], "fold-left");
    let accumulator = args[1];
    for (const item of items) accumulator = ctx.apply(args[0], [accumulator, item]);
    return accumulator;
  }, 3, 3);
  def(interp, "fold-right", (args, ctx) => {
    const items = sequenceToArray(args[2], "fold-right");
    let accumulator = args[1];
    for (let i = items.length - 1; i >= 0; i--) accumulator = ctx.apply(args[0], [items[i], accumulator]);
    return accumulator;
  }, 3, 3);
  alias(interp, "foldl", "fold-left");
  alias(interp, "foldr", "fold-right");
  def(interp, "sort", (args, ctx) => {
    const items = sequenceToArray(args[0], "sort");
    const predicate = args[1];
    const options = keywordArgs(args, 2, "sort");
    const keyFn = options.get("key");
    const decorated = items.map((item) => ({ item, key: keyFn ? ctx.apply(keyFn, [item]) : item }));
    decorated.sort((a, b) => {
      if (predicate) {
        if (isTruthy(ctx.apply(predicate, [a.key, b.key]))) return -1;
        if (isTruthy(ctx.apply(predicate, [b.key, a.key]))) return 1;
        return 0;
      }
      return toNumber(a.key) - toNumber(b.key);
    });
    return arrayToLike(args[0], decorated.map((x) => x.item));
  }, 1);
  def(interp, "stable-sort", (args, ctx) => {
    const sortFn = interp.global.lookup(sym("sort"));
    return ctx.apply(sortFn, args);
  }, 1);
  def(interp, "merge", (args, ctx) => {
    const resultType = args[0] instanceof Sym ? args[0].name : "list";
    const a = sequenceToArray(args[1], "merge");
    const b = sequenceToArray(args[2], "merge");
    const predicate = args[3];
    const out = [];
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      if (isTruthy(ctx.apply(predicate, [a[i], b[j]]))) out.push(a[i++]);
      else out.push(b[j++]);
    }
    out.push(...a.slice(i), ...b.slice(j));
    if (resultType === "vector") return new LispVector(out);
    if (resultType === "string") return out.map((x) => (x instanceof LispChar ? x.ch : String(x))).join("");
    return listFromArray(out);
  }, 4);
  def(interp, "subseq", (args) => {
    const items = sequenceToArray(args[0], "subseq");
    const start = needInteger(args[1], "subseq");
    const end = args.length > 2 && args[2] !== NIL ? needInteger(args[2], "subseq") : items.length;
    return arrayToLike(args[0], items.slice(start, end));
  }, 2, 3);
  def(interp, "concatenate", (args) => {
    const resultType = args[0] instanceof Sym ? args[0].name : "list";
    const parts = args.slice(1).map((x) => sequenceToArray(x, "concatenate"));
    const items = parts.flat();
    if (resultType === "string") return items.map((x) => (x instanceof LispChar ? x.ch : String(x))).join("");
    if (resultType === "vector") return new LispVector(items);
    return listFromArray(items);
  }, 1);
  def(interp, "fill", (args) => {
    const items = sequenceToArray(args[0], "fill");
    const options = keywordArgs(args, 2, "fill");
    const start = options.has("start") ? needInteger(options.get("start"), "fill") : 0;
    const end = options.has("end") ? needInteger(options.get("end"), "fill") : items.length;
    for (let i = start; i < end; i++) items[i] = args[1];
    if (args[0] instanceof LispVector) {
      args[0].items.splice(0, args[0].items.length, ...items);
      return args[0];
    }
    return arrayToLike(args[0], items);
  }, 2);
  def(interp, "replace", (args) => {
    const target = sequenceToArray(args[0], "replace");
    const source = sequenceToArray(args[1], "replace");
    for (let i = 0; i < Math.min(target.length, source.length); i++) target[i] = source[i];
    if (args[0] instanceof LispVector) {
      args[0].items.splice(0, args[0].items.length, ...target);
      return args[0];
    }
    return arrayToLike(args[0], target);
  }, 2);
  def(interp, "mismatch", (args) => {
    const a = sequenceToArray(args[0], "mismatch");
    const b = sequenceToArray(args[1], "mismatch");
    const size = Math.min(a.length, b.length);
    for (let i = 0; i < size; i++) if (!equalValues(a[i], b[i])) return i;
    return a.length === b.length ? false : size;
  }, 2);
  def(interp, "search", (args) => {
    const needle = sequenceToArray(args[0], "search");
    const haystack = sequenceToArray(args[1], "search");
    for (let i = 0; i + needle.length <= haystack.length; i++) {
      let ok = true;
      for (let j = 0; j < needle.length; j++) if (!equalValues(needle[j], haystack[i + j])) ok = false;
      if (ok) return i;
    }
    return false;
  }, 2);
  def(interp, "make-string", (args) => {
    const size = needInteger(args[0], "make-string");
    const options = keywordArgs(args, 1, "make-string");
    const ch = options.has("initial-element") ? needChar(options.get("initial-element"), "make-string") : " ";
    return ch.repeat(size);
  }, 1);
  def(interp, "string", (args) => {
    if (args[0] instanceof LispChar) return args[0].ch;
    if (args[0] instanceof Sym) return args[0].name;
    if (typeof args[0] === "string") return args[0];
    return displayValue(args[0]);
  }, 1, 1);
  def(interp, "string-length", (args) => needString(args[0], "string-length").length, 1, 1);
  def(interp, "string-ref", (args) => {
    const s = needString(args[0], "string-ref");
    const index = needInteger(args[1], "string-ref");
    if (index < 0 || index >= s.length) throw new PawLispError("string-ref: out of range", { type: "index-error" });
    return new LispChar(s[index]);
  }, 2, 2);
  def(interp, "char", (args) => {
    const s = needString(args[0], "char");
    const index = needInteger(args[1], "char");
    return new LispChar(s[index]);
  }, 2, 2);
  def(interp, "schar", (args) => {
    const s = needString(args[0], "schar");
    return new LispChar(s[needInteger(args[1], "schar")]);
  }, 2, 2);
  def(interp, "string-append", (args) => args.map((x) => needString(x, "string-append")).join(""));
  alias(interp, "string-concatenate", "string-append");
  def(interp, "substring", (args) => {
    const s = needString(args[0], "substring");
    const start = needInteger(args[1], "substring");
    const end = args.length > 2 && args[2] !== NIL ? needInteger(args[2], "substring") : s.length;
    return s.slice(start, end);
  }, 2, 3);
  def(interp, "string-upcase", (args) => needString(args[0], "string-upcase").toUpperCase(), 1);
  def(interp, "string-downcase", (args) => needString(args[0], "string-downcase").toLowerCase(), 1);
  def(interp, "string-capitalize", (args) => {
    const s = needString(args[0], "string-capitalize").toLowerCase();
    return s.replace(/\b\w/g, (ch) => ch.toUpperCase());
  }, 1);
  def(interp, "string-trim", (args) => {
    const bag = sequenceToArray(args[0], "string-trim").map((x) => (x instanceof LispChar ? x.ch : String(x)));
    let s = needString(args[1], "string-trim");
    while (s.length && bag.includes(s[0])) s = s.slice(1);
    while (s.length && bag.includes(s[s.length - 1])) s = s.slice(0, -1);
    return s;
  }, 2, 2);
  def(interp, "string-left-trim", (args) => {
    const bag = sequenceToArray(args[0], "string-left-trim").map((x) => (x instanceof LispChar ? x.ch : String(x)));
    let s = needString(args[1], "string-left-trim");
    while (s.length && bag.includes(s[0])) s = s.slice(1);
    return s;
  }, 2, 2);
  def(interp, "string-right-trim", (args) => {
    const bag = sequenceToArray(args[0], "string-right-trim").map((x) => (x instanceof LispChar ? x.ch : String(x)));
    let s = needString(args[1], "string-right-trim");
    while (s.length && bag.includes(s[s.length - 1])) s = s.slice(0, -1);
    return s;
  }, 2, 2);
  const stringComparisons = [
    ["string=", (a, b) => a === b], ["string/=", (a, b) => a !== b],
    ["string<", (a, b) => a < b], ["string>", (a, b) => a > b],
    ["string<=", (a, b) => a <= b], ["string>=", (a, b) => a >= b],
    ["string-equal", (a, b) => a.toLowerCase() === b.toLowerCase()],
    ["string-lessp", (a, b) => a.toLowerCase() < b.toLowerCase()],
    ["string-greaterp", (a, b) => a.toLowerCase() > b.toLowerCase()],
    ["string-not-equal", (a, b) => a.toLowerCase() !== b.toLowerCase()],
  ];
  for (const [name, predicate] of stringComparisons) {
    def(interp, name, (args) => {
      const a = typeof args[0] === "string" ? args[0] : displayValue(args[0]);
      const b = typeof args[1] === "string" ? args[1] : displayValue(args[1]);
      return predicate(a, b);
    }, 2);
  }
  def(interp, "string-split", (args) => {
    const s = needString(args[0], "string-split");
    const separator = args.length > 1 ? needString(args[1], "string-split") : " ";
    if (separator === "") return listFromArray([...s]);
    return listFromArray(s.split(separator));
  }, 1, 2);
  def(interp, "string-join", (args) => {
    const items = needList(args[0], "string-join").map((x) => needString(x, "string-join"));
    const separator = args.length > 1 ? needString(args[1], "string-join") : "";
    return items.join(separator);
  }, 1, 2);
  def(interp, "string-replace", (args) => {
    const s = needString(args[0], "string-replace");
    const from = needString(args[1], "string-replace");
    const to = needString(args[2], "string-replace");
    return s.split(from).join(to);
  }, 3, 3);
  def(interp, "string-contains", (args) => needString(args[0], "string-contains").includes(needString(args[1], "string-contains")), 2, 2);
  def(interp, "string-starts-with", (args) => needString(args[0], "string-starts-with").startsWith(needString(args[1], "string-starts-with")), 2, 2);
  def(interp, "string-ends-with", (args) => needString(args[0], "string-ends-with").endsWith(needString(args[1], "string-ends-with")), 2, 2);
  def(interp, "string-index", (args) => {
    const index = needString(args[0], "string-index").indexOf(needString(args[1], "string-index"));
    return index === -1 ? false : index;
  }, 2, 2);
  def(interp, "string-reverse", (args) => [...needString(args[0], "string-reverse")].reverse().join(""), 1, 1);
  def(interp, "string->list", (args) => listFromArray([...needString(args[0], "string->list")].map((ch) => new LispChar(ch))), 1, 1);
  def(interp, "list->string", (args) => needList(args[0], "list->string").map((x) => needChar(x, "list->string")).join(""), 1, 1);
  def(interp, "string->number", (args) => {
    const s = needString(args[0], "string->number").trim();
    const radix = args.length > 1 ? needInteger(args[1], "string->number") : 10;
    if (radix !== 10) {
      const value = parseInt(s, radix);
      return Number.isNaN(value) ? false : value;
    }
    const form = (() => {
      try {
        return read(s);
      } catch {
        return false;
      }
    })();
    return typeof form === "number" || form instanceof Rational ? form : false;
  }, 1, 2);
  def(interp, "number->string", (args) => {
    const value = needNumber(args[0], "number->string");
    const radix = args.length > 1 ? needInteger(args[1], "number->string") : 10;
    if (radix !== 10 && Number.isInteger(value)) return value.toString(radix);
    return printValue(value);
  }, 1, 2);
  def(interp, "symbol->string", (args) => needSymbol(args[0], "symbol->string").name, 1, 1);
  def(interp, "string->symbol", (args) => sym(needString(args[0], "string->symbol")), 1, 1);
  def(interp, "symbol-name", (args) => needSymbol(args[0], "symbol-name").name, 1, 1);
  def(interp, "make-symbol", (args) => {
    const { Sym: SymClass } = { Sym };
    return new SymClass(needString(args[0], "make-symbol"), false);
  }, 1, 1);
  def(interp, "intern", (args) => sym(needString(args[0], "intern")), 1, 2);
  def(interp, "gensym", (args) => {
    const prefix = args.length && typeof args[0] === "string" ? args[0] : args.length && args[0] instanceof Sym ? args[0].name : "g";
    interp.gensymCounter++;
    return gensym(prefix);
  }, 0, 1);
  def(interp, "gentemp", (args) => gensym(args.length ? String(args[0]) : "t"), 0, 1);
  def(interp, "keyword", (args) => {
    if (args[0] instanceof Keyword) return args[0];
    if (args[0] instanceof Sym) return keyword(args[0].name);
    return keyword(needString(args[0], "keyword"));
  }, 1, 1);
  const charPredicates = [
    ["alpha-char-p", (ch) => /[A-Za-z]/.test(ch)],
    ["alphanumericp", (ch) => /[A-Za-z0-9]/.test(ch)],
    ["digit-char-p", (ch) => /[0-9]/.test(ch)],
    ["upper-case-p", (ch) => /[A-Z]/.test(ch)],
    ["lower-case-p", (ch) => /[a-z]/.test(ch)],
    ["both-case-p", (ch) => /[A-Za-z]/.test(ch)],
    ["graphic-char-p", (ch) => ch > " "],
    ["standard-char-p", (ch) => ch >= " " && ch <= "~"],
  ];
  for (const [name, predicate] of charPredicates) {
    def(interp, name, (args) => predicate(needChar(args[0], name)), 1, 1);
  }
  def(interp, "char-code", (args) => needChar(args[0], "char-code").codePointAt(0), 1, 1);
  def(interp, "code-char", (args) => new LispChar(String.fromCodePoint(needInteger(args[0], "code-char"))), 1, 1);
  def(interp, "char-upcase", (args) => new LispChar(needChar(args[0], "char-upcase").toUpperCase()), 1, 1);
  def(interp, "char-downcase", (args) => new LispChar(needChar(args[0], "char-downcase").toLowerCase()), 1, 1);
  def(interp, "char-name", (args) => {
    const ch = needChar(args[0], "char-name");
    const names = { " ": "Space", "\n": "Newline", "\t": "Tab", "\r": "Return" };
    return names[ch] ?? ch;
  }, 1, 1);
  const charComparisons = [
    ["char=", (a, b) => a === b], ["char/=", (a, b) => a !== b],
    ["char<", (a, b) => a < b], ["char>", (a, b) => a > b],
    ["char<=", (a, b) => a <= b], ["char>=", (a, b) => a >= b],
    ["char-equal", (a, b) => a.toLowerCase() === b.toLowerCase()],
    ["char-lessp", (a, b) => a.toLowerCase() < b.toLowerCase()],
    ["char-greaterp", (a, b) => a.toLowerCase() > b.toLowerCase()],
  ];
  for (const [name, predicate] of charComparisons) {
    def(interp, name, (args) => {
      for (let i = 0; i + 1 < args.length; i++) {
        if (!predicate(needChar(args[i], name), needChar(args[i + 1], name))) return false;
      }
      return true;
    }, 1);
  }
  def(interp, "digit-char", (args) => {
    const weight = needInteger(args[0], "digit-char");
    const radix = args.length > 1 ? needInteger(args[1], "digit-char") : 10;
    if (weight < 0 || weight >= radix) return false;
    return new LispChar(weight.toString(radix).toUpperCase());
  }, 1, 2);
  def(interp, "make-vector", (args) => {
    const size = needInteger(args[0], "make-vector");
    const options = keywordArgs(args, 1, "make-vector");
    let initial = NIL;
    if (options.has("initial-element")) initial = options.get("initial-element");
    if (args.length > 1 && !(args[1] instanceof Keyword)) initial = args[1];
    if (options.has("initial-contents")) {
      const contents = sequenceToArray(options.get("initial-contents"), "make-vector");
      return new LispVector(contents.slice(0, size));
    }
    return new LispVector(Array.from({ length: size }, () => initial));
  }, 1);
  def(interp, "vector", (args) => new LispVector(args));
  def(interp, "vector-length", (args) => needVector(args[0], "vector-length").items.length, 1, 1);
  def(interp, "vector-ref", (args) => {
    const vector = needVector(args[0], "vector-ref");
    const index = needInteger(args[1], "vector-ref");
    if (index < 0 || index >= vector.items.length) throw new PawLispError("vector-ref: out of range", { type: "index-error" });
    return vector.items[index];
  }, 2, 2);
  def(interp, "vector-set!", (args) => {
    const vector = needVector(args[0], "vector-set!");
    const index = needInteger(args[1], "vector-set!");
    vector.items[index] = args[2];
    return args[2];
  }, 3, 3);
  def(interp, "aref", (args) => {
    if (typeof args[0] === "string") return new LispChar(args[0][needInteger(args[1], "aref")]);
    const vector = needVector(args[0], "aref");
    return vector.items[needInteger(args[1], "aref")];
  }, 2, 2);
  def(interp, "svref", (args) => needVector(args[0], "svref").items[needInteger(args[1], "svref")], 2, 2);
  def(interp, "vector->list", (args) => listFromArray(needVector(args[0], "vector->list").items), 1, 1);
  def(interp, "list->vector", (args) => new LispVector(needList(args[0], "list->vector")), 1, 1);
  def(interp, "vector-fill!", (args) => {
    const vector = needVector(args[0], "vector-fill!");
    vector.items.fill(args[1]);
    return vector;
  }, 2, 2);
  def(interp, "vector-copy", (args) => new LispVector([...needVector(args[0], "vector-copy").items]), 1, 1);
  def(interp, "vector-map", (args, ctx) => {
    const vectors = args.slice(1).map((x) => sequenceToArray(x, "vector-map"));
    const size = Math.min(...vectors.map((x) => x.length));
    const out = [];
    for (let i = 0; i < size; i++) out.push(ctx.apply(args[0], vectors.map((x) => x[i])));
    return new LispVector(out);
  }, 2);
  def(interp, "vector-for-each", (args, ctx) => {
    const items = sequenceToArray(args[1], "vector-for-each");
    for (const item of items) ctx.apply(args[0], [item]);
    return NIL;
  }, 2, 2);
  def(interp, "make-array", (args) => {
    const dimensions = args[0] instanceof Pair || args[0] === NIL ? needList(args[0], "make-array") : [args[0]];
    const size = dimensions.reduce((a, b) => a * needInteger(b, "make-array"), 1);
    const options = keywordArgs(args, 1, "make-array");
    const initial = options.has("initial-element") ? options.get("initial-element") : NIL;
    if (options.has("initial-contents")) return new LispVector(sequenceToArray(options.get("initial-contents"), "make-array"));
    return new LispVector(Array.from({ length: size }, () => initial));
  }, 1);
  def(interp, "array-dimensions", (args) => list(sequenceToArray(args[0], "array-dimensions").length), 1, 1);
  def(interp, "array-total-size", (args) => sequenceToArray(args[0], "array-total-size").length, 1, 1);
  def(interp, "make-hash-table", (args) => {
    const options = keywordArgs(args, 0, "make-hash-table");
    let test = "equal";
    if (options.has("test")) {
      const value = options.get("test");
      test = value instanceof Sym ? value.name : value instanceof Builtin ? value.name : "equal";
      if (test === "eq" || test === "eql") test = "eq";
      else test = "equal";
    }
    if (args.length && args[0] instanceof Sym) test = args[0].name === "eq" ? "eq" : "equal";
    return new HashTable(test);
  });
  def(interp, "gethash", (args) => {
    const table = needHash(args[1], "gethash");
    const fallback = args.length > 2 ? args[2] : false;
    if (!table.has(args[0])) return new Values([fallback, false]);
    return new Values([table.get(args[0]), true]);
  }, 2, 3);
  def(interp, "hash-ref", (args) => {
    const table = needHash(args[0], "hash-ref");
    return table.get(args[1], args.length > 2 ? args[2] : false);
  }, 2, 3);
  def(interp, "hash-set!", (args) => {
    const table = needHash(args[0], "hash-set!");
    table.set(args[1], args[2]);
    return args[2];
  }, 3, 3);
  def(interp, "puthash", (args) => {
    const table = needHash(args[2], "puthash");
    table.set(args[0], args[1]);
    return args[1];
  }, 3, 3);
  def(interp, "remhash", (args) => needHash(args[1], "remhash").delete(args[0]), 2, 2);
  def(interp, "hash-remove!", (args) => needHash(args[0], "hash-remove!").delete(args[1]), 2, 2);
  def(interp, "clrhash", (args) => {
    const table = needHash(args[0], "clrhash");
    table.clear();
    return table;
  }, 1, 1);
  def(interp, "hash-count", (args) => needHash(args[0], "hash-count").size, 1, 1);
  alias(interp, "hash-table-count", "hash-count");
  def(interp, "hash-keys", (args) => listFromArray(needHash(args[0], "hash-keys").keys()), 1, 1);
  def(interp, "hash-values", (args) => listFromArray(needHash(args[0], "hash-values").values()), 1, 1);
  def(interp, "hash->alist", (args) => {
    const table = needHash(args[0], "hash->alist");
    return listFromArray(table.entries().map((entry) => cons(entry.key, entry.value)));
  }, 1, 1);
  def(interp, "alist->hash", (args) => {
    const table = new HashTable("equal");
    for (const entry of needList(args[0], "alist->hash")) {
      if (entry instanceof Pair) table.set(entry.car, entry.cdr);
    }
    return table;
  }, 1, 1);
  def(interp, "maphash", (args, ctx) => {
    const table = needHash(args[1], "maphash");
    for (const entry of table.entries()) ctx.apply(args[0], [entry.key, entry.value]);
    return NIL;
  }, 2, 2);
  def(interp, "hash-table-test", (args) => sym(needHash(args[0], "hash-table-test").test), 1, 1);
  def(interp, "sxhash", (args) => {
    const text = printValue(args[0]);
    let hash = 0;
    for (let i = 0; i < text.length; i++) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
    return Math.abs(hash);
  }, 1, 1);
  def(interp, "type-of", (args) => sym(typeNameOf(args[0])), 1, 1);
  def(interp, "typep", (args) => {
    const typeForm = args[1];
    const typeName = typeForm instanceof Sym ? typeForm.name : String(typeForm);
    const cls = interp.findClass(typeName);
    if (cls && args[0] && args[0].kind === "instance") return args[0].cls.isSubclassOf(cls);
    return typeMatches(typeName, args[0]);
  }, 2, 2);
  def(interp, "class-of", (args) => {
    if (args[0] && args[0].kind === "instance") return args[0].cls;
    const name = typeNameOf(args[0]);
    return interp.findClass(name) ?? sym(name);
  }, 1, 1);
  def(interp, "find-class", (args) => {
    const cls = interp.findClass(args[0]);
    if (!cls && args.length > 1 && isTruthy(args[1])) {
      throw new PawLispError(`find-class: no class ${printValue(args[0])}`, { type: "class-error" });
    }
    return cls ?? false;
  }, 1, 3);
  def(interp, "class-name", (args) => {
    if (args[0] && args[0].kind === "class") return sym(args[0].name);
    throw new PawLispError("class-name: expected class", { type: "type-error", value: args[0] });
  }, 1, 1);
  def(interp, "class-slots", (args) => {
    if (!args[0] || args[0].kind !== "class") throw new PawLispError("class-slots: expected class", { type: "type-error" });
    return listFromArray(args[0].slotNames().map((name) => sym(name)));
  }, 1, 1);
  def(interp, "class-precedence-list", (args) => {
    if (!args[0] || args[0].kind !== "class") throw new PawLispError("class-precedence-list: expected class", { type: "type-error" });
    return listFromArray(args[0].precedence);
  }, 1, 1);
  def(interp, "subclassp", (args) => {
    const a = interp.findClass(args[0]);
    const b = interp.findClass(args[1]);
    if (!a || !b) return false;
    return a.isSubclassOf(b);
  }, 2, 2);
  def(interp, "make-instance", (args) => {
    const cls = interp.findClass(args[0]);
    if (!cls) throw new PawLispError(`make-instance: unknown class ${printValue(args[0])}`, { type: "class-error" });
    return interp.makeInstance(cls, args.slice(1));
  }, 1);
  def(interp, "slot-value", (args) => {
    const obj = args[0];
    const slot = args[1] instanceof Sym ? args[1].name : String(args[1]);
    if (!obj || obj.kind !== "instance") throw new PawLispError("slot-value: expected instance", { type: "type-error", value: obj });
    return obj.getSlot(slot);
  }, 2, 2);
  def(interp, "set-slot-value!", (args) => {
    const obj = args[0];
    const slot = args[1] instanceof Sym ? args[1].name : String(args[1]);
    if (!obj || obj.kind !== "instance") throw new PawLispError("set-slot-value!: expected instance", { type: "type-error", value: obj });
    return obj.setSlot(slot, args[2]);
  }, 3, 3);
  def(interp, "slot-boundp", (args) => {
    const obj = args[0];
    const slot = args[1] instanceof Sym ? args[1].name : String(args[1]);
    return Boolean(obj && obj.kind === "instance" && obj.slotBoundP(slot));
  }, 2, 2);
  def(interp, "slot-exists-p", (args) => {
    const obj = args[0];
    const slot = args[1] instanceof Sym ? args[1].name : String(args[1]);
    if (obj && obj.kind === "class") return Boolean(obj.findSlot(slot));
    return Boolean(obj && obj.kind === "instance" && obj.cls.findSlot(slot));
  }, 2, 2);
  def(interp, "slot-makunbound", (args) => {
    const obj = args[0];
    const slot = args[1] instanceof Sym ? args[1].name : String(args[1]);
    if (obj && obj.kind === "instance") obj.slots.set(slot, NIL);
    return obj;
  }, 2, 2);
  def(interp, "describe", (args, ctx) => {
    const value = args[0];
    let text;
    if (value && value.kind === "class") text = describeClass(value);
    else if (value && value.kind === "generic") text = describeGeneric(value);
    else if (value && value.kind === "instance") text = `${printValue(value)}\nclass: ${value.cls.name}\nslots: ${value.cls.slotNames().join(" ")}`;
    else text = `${printValue(value)} is a ${typeNameOf(value)}`;
    ctx.writeString(text + "\n");
    return NIL;
  }, 1, 2);
  def(interp, "inspect", (args, ctx) => {
    ctx.writeString(prettyPrint(args[0]) + "\n");
    return args[0];
  }, 1, 1);
  def(interp, "generic-function-methods", (args) => {
    if (!args[0] || args[0].kind !== "generic") throw new PawLispError("generic-function-methods: expected generic", { type: "type-error" });
    return listFromArray(args[0].methods.map((method) => sym(method.genericName)));
  }, 1, 1);
  def(interp, "print", (args, ctx) => {
    ctx.writeString("\n" + printValue(args[0]) + " ");
    return args[0];
  }, 1, 2);
  def(interp, "prin1", (args, ctx) => {
    ctx.writeString(printValue(args[0]));
    return args[0];
  }, 1, 2);
  def(interp, "princ", (args, ctx) => {
    ctx.writeString(displayValue(args[0]));
    return args[0];
  }, 1, 2);
  def(interp, "write", (args, ctx) => {
    ctx.writeString(printValue(args[0]));
    return args[0];
  }, 1);
  def(interp, "write-line", (args, ctx) => {
    const text = typeof args[0] === "string" ? args[0] : displayValue(args[0]);
    ctx.writeString(text + "\n");
    return args[0];
  }, 1, 2);
  def(interp, "write-string", (args, ctx) => {
    ctx.writeString(needString(args[0], "write-string"));
    return args[0];
  }, 1);
  def(interp, "write-char", (args, ctx) => {
    ctx.writeString(needChar(args[0], "write-char"));
    return args[0];
  }, 1, 2);
  def(interp, "display", (args, ctx) => {
    ctx.writeString(displayValue(args[0]));
    return NIL;
  }, 1, 2);
  def(interp, "newline", (args, ctx) => {
    ctx.writeString("\n");
    return NIL;
  }, 0, 1);
  def(interp, "terpri", (args, ctx) => {
    ctx.writeString("\n");
    return NIL;
  }, 0, 1);
  def(interp, "fresh-line", (args, ctx) => {
    const text = ctx.interp.outputText();
    if (text.length && !text.endsWith("\n")) ctx.writeString("\n");
    return true;
  }, 0, 1);
  def(interp, "format", (args, ctx) => {
    const destination = args[0];
    const control = needString(args[1], "format");
    const rendered = formatLisp(control, args.slice(2));
    if (destination === NIL || destination === false) return rendered;
    ctx.writeString(rendered);
    return NIL;
  }, 2);
  def(interp, "read-from-string", (args) => {
    const form = read(needString(args[0], "read-from-string"));
    return new Values([form, needString(args[0], "read-from-string").length]);
  }, 1);
  def(interp, "read", (args, ctx) => {
    void ctx;
    if (typeof args[0] === "string") return read(args[0]);
    throw new PawLispError("read: no input stream in PawLisp lite", { type: "stream-error" });
  }, 0, 4);
  def(interp, "eval", (args, ctx) => ctx.eval(args[0], ctx.interp.global), 1, 1);
  def(interp, "macroexpand-1", (args, ctx) => {
    const { expanded, didExpand } = ctx.interp.expandMacroOnce(args[0], ctx.interp.global);
    return new Values([expanded, didExpand]);
  }, 1, 2);
  def(interp, "macroexpand", (args, ctx) => {
    const expanded = ctx.interp.macroexpand(args[0], ctx.interp.global);
    return new Values([expanded, !equalValues(expanded, args[0])]);
  }, 1, 2);
  def(interp, "macro-function", (args, ctx) => {
    const value = ctx.interp.global.lookupOr(needSymbol(args[0], "macro-function"), null);
    return value instanceof Macro ? value : false;
  }, 1, 2);
  def(interp, "symbol-value", (args, ctx) => ctx.interp.global.lookup(needSymbol(args[0], "symbol-value")), 1, 1);
  def(interp, "symbol-function", (args, ctx) => {
    const value = ctx.interp.global.lookup(needSymbol(args[0], "symbol-function"));
    if (value && ["procedure", "builtin", "generic"].includes(value.kind)) return value;
    throw new PawLispError(`symbol-function: ${args[0].name} is not a function`, { type: "type-error" });
  }, 1, 1);
  def(interp, "fdefinition", (args, ctx) => ctx.interp.global.lookup(needSymbol(args[0], "fdefinition")), 1, 1);
  def(interp, "set", (args, ctx) => {
    ctx.interp.global.setOrDefine(needSymbol(args[0], "set"), args[1]);
    return args[1];
  }, 2, 2);
  def(interp, "makunbound", (args, ctx) => {
    ctx.interp.global.vars.delete(ctx.interp.global.keyOf(needSymbol(args[0], "makunbound")));
    return args[0];
  }, 1, 1);
  def(interp, "documentation", (args, ctx) => {
    const value = ctx.interp.global.lookupOr(args[0], null);
    if (value && value.documentation) return value.documentation;
    return false;
  }, 2, 2);
  def(interp, "error", (args) => {
    if (args.length === 1 && args[0] && args[0].kind === "condition") {
      const err = new PawLispError(args[0].message, { type: args[0].type, value: args[0] });
      err.condition = args[0];
      throw err;
    }
    const message = typeof args[0] === "string" ? formatLisp(args[0], args.slice(1)) : displayValue(args[0] ?? "error");
    const condition = new Condition("error", message, {});
    const err = new PawLispError(message, { type: "error", value: condition });
    err.condition = condition;
    throw err;
  }, 0);
  def(interp, "signal", (args) => {
    const message = typeof args[0] === "string" ? formatLisp(args[0], args.slice(1)) : displayValue(args[0] ?? "signal");
    const condition = new Condition("signal", message, {});
    const err = new PawLispError(message, { type: "signal", value: condition });
    err.condition = condition;
    throw err;
  }, 0);
  def(interp, "warn", (args, ctx) => {
    const message = typeof args[0] === "string" ? formatLisp(args[0], args.slice(1)) : displayValue(args[0] ?? "warning");
    ctx.writeString(`; warning: ${message}\n`);
    return NIL;
  }, 0);
  def(interp, "cerror", (args) => {
    const message = typeof args[1] === "string" ? formatLisp(args[1], args.slice(2)) : "continuable error";
    throw new PawLispError(message, { type: "error" });
  }, 1);
  def(interp, "make-condition", (args) => {
    const typeName = args[0] instanceof Sym ? args[0].name : String(args[0]);
    const options = keywordArgs(args, 1, "make-condition");
    const message = options.has("message") ? displayValue(options.get("message")) : typeName;
    const slots = {};
    for (const [key, value] of options.entries()) slots[key] = value;
    return new Condition(typeName, message, slots);
  }, 1);
  def(interp, "condition-type", (args) => {
    if (!args[0] || args[0].kind !== "condition") throw new PawLispError("condition-type: expected condition", { type: "type-error" });
    return sym(args[0].type);
  }, 1, 1);
  def(interp, "condition-message", (args) => {
    if (!args[0] || args[0].kind !== "condition") throw new PawLispError("condition-message: expected condition", { type: "type-error" });
    return args[0].message;
  }, 1, 1);
  def(interp, "random", (args) => {
    const limit = args[0];
    if (Number.isInteger(limit)) return Math.floor(Math.random() * limit);
    return Math.random() * toNumber(needNumber(limit, "random"));
  }, 1, 2);
  def(interp, "get-universal-time", () => Math.floor(Date.now() / 1000) + 2208988800, 0, 0);
  def(interp, "get-internal-real-time", () => Math.floor(performance.now()), 0, 0);
  def(interp, "sleep", (args) => {
    void toNumber(needNumber(args[0], "sleep"));
    return NIL;
  }, 1, 1);
  def(interp, "lisp-implementation-type", () => "PawLisp", 0, 0);
  def(interp, "lisp-implementation-version", () => "19.0", 0, 0);
  def(interp, "machine-type", () => "TempleOS-paw VM", 0, 0);
  def(interp, "software-type", () => "PawLisp compiler12", 0, 0);
  def(interp, "room", (args, ctx) => {
    ctx.writeString(`; globals: ${ctx.interp.global.ownNames().length}, classes: ${ctx.interp.classes.size}\n`);
    return NIL;
  }, 0, 1);
  def(interp, "trace", (args, ctx) => {
    for (const arg of args) if (arg instanceof Sym) ctx.interp.traced.add(arg.name);
    return listFromArray([...ctx.interp.traced].map((name) => sym(name)));
  });
  def(interp, "untrace", (args, ctx) => {
    if (args.length === 0) ctx.interp.traced.clear();
    for (const arg of args) if (arg instanceof Sym) ctx.interp.traced.delete(arg.name);
    return NIL;
  });
  def(interp, "apropos", (args, ctx) => {
    const needle = String(args[0] instanceof Sym ? args[0].name : args[0]).toLowerCase();
    const matches = ctx.interp.global.allNames().filter((name) => name.toLowerCase().includes(needle));
    for (const name of matches) ctx.writeString(name + "\n");
    return listFromArray(matches.map((name) => sym(name)));
  }, 1, 2);
  def(interp, "apropos-list", (args, ctx) => {
    const needle = String(args[0] instanceof Sym ? args[0].name : args[0]).toLowerCase();
    return listFromArray(ctx.interp.global.allNames().filter((name) => name.toLowerCase().includes(needle)).map((name) => sym(name)));
  }, 1, 2);
  def(interp, "to-js", (args) => JSON.stringify(toJS(args[0])), 1, 1);
  def(interp, "from-js", (args) => fromJS(JSON.parse(needString(args[0], "from-js"))), 1, 1);
  def(interp, "copy", (args) => deepCopy(args[0]), 1, 1);
  def(interp, "exit", (args) => {
    throw new PawLispError(`exit ${args[0] ?? 0}`, { type: "exit", value: args[0] ?? 0 });
  }, 0, 1);
  def(interp, "quit", (args) => {
    throw new PawLispError(`quit ${args[0] ?? 0}`, { type: "exit", value: args[0] ?? 0 });
  }, 0, 1);
  def(interp, "features", (args, ctx) => listFromArray([...ctx.interp.features].map((f) => keyword(f))), 0, 0);
  def(interp, "pawlisp-version", () => "19.0-compiler12", 0, 0);
  return interp;
}
export const PRELUDE_SOURCE = `
(defun compose (f g)
  (lambda (x) (funcall f (funcall g x))))
(defun compose3 (f g h)
  (lambda (x) (funcall f (funcall g (funcall h x)))))
(defun curry (f x)
  (lambda (y) (funcall f x y)))
(defun rcurry (f y)
  (lambda (x) (funcall f x y)))
(defun flip (f)
  (lambda (a b) (funcall f b a)))
(defun juxt2 (f g)
  (lambda (x) (list (funcall f x) (funcall g x))))
(defun always (x)
  (lambda (&rest ignored) x))
(defun sum-list (xs)
  (reduce #'+ xs :initial-value 0))
(defun product-list (xs)
  (reduce #'* xs :initial-value 1))
(defun average (xs)
  (if (null xs) 0 (/ (sum-list xs) (length xs))))
(defun range (start end &optional (step 1))
  (let ((result nil) (i start))
    (if (> step 0)
        (while (< i end)
          (push i result)
          (incf i step))
        (while (> i end)
          (push i result)
          (incf i step)))
    (reverse result)))
(defun iota (n &optional (start 0) (step 1))
  (range start (+ start (* n step)) step))
(defun take (n xs)
  (let ((result nil) (rest xs) (i 0))
    (while (and (< i n) (consp rest))
      (push (car rest) result)
      (setf rest (cdr rest))
      (incf i))
    (reverse result)))
(defun drop (n xs)
  (let ((rest xs) (i 0))
    (while (and (< i n) (consp rest))
      (setf rest (cdr rest))
      (incf i))
    rest))
(defun take-while (pred xs)
  (let ((result nil) (rest xs))
    (while (and (consp rest) (funcall pred (car rest)))
      (push (car rest) result)
      (setf rest (cdr rest)))
    (reverse result)))
(defun drop-while (pred xs)
  (let ((rest xs))
    (while (and (consp rest) (funcall pred (car rest)))
      (setf rest (cdr rest)))
    rest))
(defun zip (xs ys)
  (mapcar #'list xs ys))
(defun zip-with (f xs ys)
  (mapcar f xs ys))
(defun unzip (pairs)
  (list (mapcar #'first pairs) (mapcar #'second pairs)))
(defun flatten (xs)
  (cond ((null xs) nil)
        ((atom xs) (list xs))
        (t (append (flatten (car xs)) (flatten (cdr xs))))))
(defun deep-reverse (xs)
  (if (atom xs)
      xs
      (reverse (mapcar #'deep-reverse xs))))
(defun repeat (n x)
  (make-list n :initial-element x))
(defun replicate (n x)
  (repeat n x))
(defun intersperse (sep xs)
  (cond ((null xs) nil)
        ((null (cdr xs)) xs)
        (t (cons (car xs) (cons sep (intersperse sep (cdr xs)))))))
(defun unique (xs)
  (remove-duplicates xs))
(defun partition (pred xs)
  (list (remove-if-not pred xs) (remove-if pred xs)))
(defun scan-left (f init xs)
  (let ((acc init) (result (list init)))
    (dolist (x xs)
      (setf acc (funcall f acc x))
      (push acc result))
    (reverse result)))
(defun frequencies (xs)
  (let ((table (make-hash-table)))
    (dolist (x xs)
      (setf (gethash x table) (+ 1 (gethash x table 0))))
    table))
(defun group-by (key-fn xs)
  (let ((table (make-hash-table)))
    (dolist (x xs)
      (let ((key (funcall key-fn x)))
        (setf (gethash key table) (cons x (gethash key table nil)))))
    table))
(defun maximum (xs)
  (reduce #'max xs))
(defun minimum (xs)
  (reduce #'min xs))
(defun sort-ascending (xs)
  (sort (copy-list xs) #'<))
(defun sort-descending (xs)
  (sort (copy-list xs) #'>))
(defun string-repeat (s n)
  (let ((result ""))
    (dotimes (i n result)
      (setf result (string-append result s)))))
(defun sata-andagi (n)
  (repeat n "sata-andagi"))
(defun cloud-clock (hour)
  (format nil "~D o'clock in the clouds" hour))
(defmacro comment (&rest body)
  nil)
(defmacro let1 (name value &rest body)
  (list 'let (list (list name value)) (cons 'progn body)))
(defmacro when-let (binding &rest body)
  (let ((name (first binding)) (value (second binding)))
    (list 'let (list (list name value))
          (list 'when name (cons 'progn body)))))
(defmacro if-let (binding then else)
  (let ((name (first binding)) (value (second binding)))
    (list 'let (list (list name value))
          (list 'if name then else))))
(defmacro swap! (a b)
  (let ((tmp (gensym "tmp")))
    (list 'let (list (list tmp a))
          (list 'setf a b)
          (list 'setf b tmp))))
(defmacro inc! (place &optional (delta 1))
  (list 'setf place (list '+ place delta)))
(defmacro dec! (place &optional (delta 1))
  (list 'setf place (list '- place delta)))
(defmacro -> (value &rest forms)
  (let ((result value))
    (dolist (form forms)
      (setf result
            (if (consp form)
                (cons (car form) (cons result (cdr form)))
                (list form result))))
    result))
(defmacro ->> (value &rest forms)
  (let ((result value))
    (dolist (form forms)
      (setf result
            (if (consp form)
                (append form (list result))
                (list form result))))
    result))
(defmacro aif (test then &optional else)
  (list 'let (list (list 'it test))
        (list 'if 'it then else)))
(defmacro awhen (test &rest body)
  (list 'let (list (list 'it test))
        (list 'when 'it (cons 'progn body))))
(defmacro with-gensyms (names &rest body)
  (let ((bindings (mapcar (lambda (name) (list name (list 'gensym (symbol-name name)))) names)))
    (list 'let bindings (cons 'progn body))))
(defmacro dotimes-collect (spec &rest body)
  (let ((var (first spec)) (count (second spec)) (acc (gensym "acc")))
    (list 'let (list (list acc nil))
          (list 'dotimes (list var count)
                (list 'push (cons 'progn body) acc))
          (list 'reverse acc))))
(defgeneric describe-object (object))
(defmethod describe-object ((object t))
  (format nil "~A is a ~A" object (type-of object)))
(defmethod describe-object ((object string))
  (format nil "string of length ~D: ~S" (length object) object))
(defmethod describe-object ((object number))
  (format nil "number ~A" object))
(defmethod describe-object ((object list))
  (format nil "list of length ~D" (length object)))
`;
