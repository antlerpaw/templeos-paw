// R7RS-lite standard library: numeric tower procedures, characters,
// mutable strings, vectors, bytevectors, hash tables, sorting, higher
// order list/string/vector operations (CPS, so callbacks may use call/cc),
// ports I/O, record inspection, bitwise operations and a format procedure.
import {
  intern, isSym, isPair, NIL, isNil, Pair, cons, arrayToList, listToArray,
  SchemeString, isString, SchemeChar, charOf, isChar, Vector, isVector,
  Bytevector, isBytevector, Values, VOID, EOF_OBJ, Primitive, HashTable,
  Record, RecordType, SchemeError, Parameter, eq, eqv, equal, hashDatum, writeDatum,
  expectPair, expectString, expectVector, expectIndex, expectNumber,
  singleValue, Rational,
} from "./values.mjs";
import {
  isExact, isInexact, exactToInexact, inexactToExact, numAdd, numSub,
  numMul, numDiv, numAbs, numEqual, numCompare, isIntegerVal, isRationalVal,
  isRealVal, isZero, isPositive, isNegative, isOdd, isEven, numFloor,
  numCeiling, numTruncate, numRound, floorQuotient, floorRemainder,
  truncateQuotient, truncateRemainder, quotient, remainder, modulo,
  numGcd, numLcm, numExpt, numSqrt, exactIntegerSqrt, numerator,
  denominator, rationalize, realPart, imagPart, magnitude, angle,
  makeRectangular, makePolar, numExp, numLog, numSin, numCos, numTan,
  numAsin, numAcos, numAtan, isFiniteVal, isInfiniteVal, isNanVal,
  numberToStringRadix, parseNumberToken, toFloat,
} from "./numbers.mjs";
import { def, defCPS, defValue } from "./primitives.mjs";
import { applyProc } from "./eval.mjs";
import {
  StringInputPort, StringOutputPort, BytevectorInputPort,
  BytevectorOutputPort, VirtualFileInputPort, VirtualFileOutputPort,
  isInputPort, isOutputPort, isTextualPort, isBinaryPort, writeToPort,
  displayValue, writeValue, portReady,
} from "./ports.mjs";
import { describeRecordType } from "./records.mjs";
function numArgs(args, who) {
  for (const a of args) expectNumber(a, who);
  return args;
}
function foldNums(args, identity, op, who) {
  numArgs(args, who);
  return args.reduce(op, identity);
}
export function installStdlib(interp) {
  installNumbers(interp);
  installChars(interp);
  installStrings(interp);
  installVectors(interp);
  installBytevectors(interp);
  installLists(interp);
  installHashTables(interp);
  installSorting(interp);
  installIO(interp);
  installMisc(interp);
}
function installNumbers(interp) {
  def(interp, "number?", 1, 1, ([v]) => typeof v === "number" || v instanceof Rational ||
    (v !== null && typeof v === "object" && "re" in v && "im" in v));
  def(interp, "complex?", 1, 1, ([v]) => typeof v === "number" || v instanceof Rational ||
    (v !== null && typeof v === "object" && "re" in v));
  def(interp, "real?", 1, 1, ([v]) => isRealVal(v));
  def(interp, "rational?", 1, 1, ([v]) => isRationalVal(v));
  def(interp, "integer?", 1, 1, ([v]) => isIntegerVal(v));
  def(interp, "exact?", 1, 1, ([v]) => isExact(v));
  def(interp, "inexact?", 1, 1, ([v]) => isInexact(v));
  def(interp, "exact-integer?", 1, 1, ([v]) => isIntegerVal(v) && isExact(v));
  def(interp, "exact", 1, 1, ([v]) => inexactToExact(expectNumber(v, "exact")));
  def(interp, "inexact", 1, 1, ([v]) => exactToInexact(expectNumber(v, "inexact")));
  def(interp, "exact->inexact", 1, 1, ([v]) => exactToInexact(v));
  def(interp, "inexact->exact", 1, 1, ([v]) => inexactToExact(v));
  def(interp, "=", 2, Infinity, (args) => {
    numArgs(args, "=");
    return args.every((v) => numEqual(v, args[0]));
  });
  const compareChain = (name, test) => {
    def(interp, name, 2, Infinity, (args) => {
      numArgs(args, name);
      for (let i = 1; i < args.length; i++) {
        if (!test(numCompare(args[i - 1], args[i]))) return false;
      }
      return true;
    });
  };
  compareChain("<", (c) => c < 0);
  compareChain(">", (c) => c > 0);
  compareChain("<=", (c) => c <= 0);
  compareChain(">=", (c) => c >= 0);
  def(interp, "zero?", 1, 1, ([v]) => isZero(expectNumber(v, "zero?")));
  def(interp, "positive?", 1, 1, ([v]) => isPositive(v));
  def(interp, "negative?", 1, 1, ([v]) => isNegative(v));
  def(interp, "odd?", 1, 1, ([v]) => isOdd(v));
  def(interp, "even?", 1, 1, ([v]) => isEven(v));
  def(interp, "+", 0, Infinity, (args) => foldNums(args, 0, numAdd, "+"));
  def(interp, "*", 0, Infinity, (args) => foldNums(args, 1, numMul, "*"));
  def(interp, "-", 1, Infinity, (args) => {
    numArgs(args, "-");
    if (args.length === 1) return numSub(0, args[0]);
    return args.slice(1).reduce(numSub, args[0]);
  });
  def(interp, "/", 1, Infinity, (args) => {
    numArgs(args, "/");
    if (args.length === 1) return numDiv(1, args[0]);
    return args.slice(1).reduce(numDiv, args[0]);
  });
  def(interp, "abs", 1, 1, ([v]) => numAbs(v));
  def(interp, "max", 1, Infinity, (args) => {
    numArgs(args, "max");
    let best = args[0];
    for (const v of args.slice(1)) {
      if (numCompare(v, best) > 0) best = v;
    }
    return args.some((v) => isInexact(v)) ? exactToInexact(best) : best;
  });
  def(interp, "min", 1, Infinity, (args) => {
    numArgs(args, "min");
    let best = args[0];
    for (const v of args.slice(1)) {
      if (numCompare(v, best) < 0) best = v;
    }
    return args.some((v) => isInexact(v)) ? exactToInexact(best) : best;
  });
  def(interp, "floor", 1, 1, ([v]) => numFloor(v));
  def(interp, "ceiling", 1, 1, ([v]) => numCeiling(v));
  def(interp, "truncate", 1, 1, ([v]) => numTruncate(v));
  def(interp, "round", 1, 1, ([v]) => numRound(v));
  def(interp, "floor/", 2, 2, ([a, b]) => new Values([floorQuotient(a, b), floorRemainder(a, b)]));
  def(interp, "floor-quotient", 2, 2, ([a, b]) => floorQuotient(a, b));
  def(interp, "floor-remainder", 2, 2, ([a, b]) => floorRemainder(a, b));
  def(interp, "truncate/", 2, 2, ([a, b]) =>
    new Values([truncateQuotient(a, b), truncateRemainder(a, b)]));
  def(interp, "truncate-quotient", 2, 2, ([a, b]) => truncateQuotient(a, b));
  def(interp, "truncate-remainder", 2, 2, ([a, b]) => truncateRemainder(a, b));
  def(interp, "quotient", 2, 2, ([a, b]) => quotient(a, b));
  def(interp, "remainder", 2, 2, ([a, b]) => remainder(a, b));
  def(interp, "modulo", 2, 2, ([a, b]) => modulo(a, b));
  def(interp, "gcd", 0, Infinity, (args) => args.reduce(numGcd, 0));
  def(interp, "lcm", 0, Infinity, (args) => args.reduce(numLcm, 1));
  def(interp, "numerator", 1, 1, ([v]) => numerator(v));
  def(interp, "denominator", 1, 1, ([v]) => denominator(v));
  def(interp, "rationalize", 2, 2, ([x, y]) => rationalize(x, y));
  def(interp, "expt", 2, 2, ([a, b]) => numExpt(a, b));
  def(interp, "square", 1, 1, ([v]) => numMul(v, v));
  def(interp, "sqrt", 1, 1, ([v]) => numSqrt(v));
  def(interp, "exact-integer-sqrt", 1, 1, ([v]) => new Values(exactIntegerSqrt(v)));
  def(interp, "exp", 1, 1, ([v]) => numExp(v));
  def(interp, "log", 1, 2, (args) => numLog(args[0], args[1]));
  def(interp, "sin", 1, 1, ([v]) => numSin(v));
  def(interp, "cos", 1, 1, ([v]) => numCos(v));
  def(interp, "tan", 1, 1, ([v]) => numTan(v));
  def(interp, "asin", 1, 1, ([v]) => numAsin(v));
  def(interp, "acos", 1, 1, ([v]) => numAcos(v));
  def(interp, "atan", 1, 2, (args) => numAtan(args[0], args[1]));
  def(interp, "finite?", 1, 1, ([v]) => isFiniteVal(v));
  def(interp, "infinite?", 1, 1, ([v]) => isInfiniteVal(v));
  def(interp, "nan?", 1, 1, ([v]) => isNanVal(v));
  def(interp, "make-rectangular", 2, 2, ([re, im]) => makeRectangular(re, im));
  def(interp, "make-polar", 2, 2, ([mag, ang]) => makePolar(mag, ang));
  def(interp, "real-part", 1, 1, ([v]) => realPart(v));
  def(interp, "imag-part", 1, 1, ([v]) => imagPart(v));
  def(interp, "magnitude", 1, 1, ([v]) => magnitude(v));
  def(interp, "angle", 1, 1, ([v]) => angle(v));
  def(interp, "number->string", 1, 2, (args) =>
    new SchemeString(numberToStringRadix(args[0], args.length > 1 ? args[1] : 10)));
  def(interp, "string->number", 1, 2, (args) => {
    expectString(args[0], "string->number");
    let text = args[0].toString();
    if (args.length > 1) {
      const prefix = { 2: "#b", 8: "#o", 10: "#d", 16: "#x" }[args[1]];
      if (prefix === undefined) throw new SchemeError("string->number: bad radix", [args[1]]);
      text = prefix + text;
    }
    const value = parseNumberToken(text);
    return value === null ? false : value;
  });
  def(interp, "add1", 1, 1, ([v]) => numAdd(v, 1));
  def(interp, "sub1", 1, 1, ([v]) => numSub(v, 1));
  def(interp, "bitwise-and", 0, Infinity, (args) =>
    args.reduce((a, b) => Number(BigInt(a) & BigInt(b)), -1));
  def(interp, "bitwise-ior", 0, Infinity, (args) =>
    args.reduce((a, b) => Number(BigInt(a) | BigInt(b)), 0));
  def(interp, "bitwise-xor", 0, Infinity, (args) =>
    args.reduce((a, b) => Number(BigInt(a) ^ BigInt(b)), 0));
  def(interp, "bitwise-not", 1, 1, ([v]) => Number(~BigInt(v)));
  def(interp, "arithmetic-shift", 2, 2, ([v, n]) =>
    Number(n >= 0 ? BigInt(v) << BigInt(n) : BigInt(v) >> BigInt(-n)));
  def(interp, "bit-count", 1, 1, ([v]) => {
    let x = BigInt(v);
    if (x < 0n) x = ~x;
    let count = 0;
    while (x > 0n) {
      count += Number(x & 1n);
      x >>= 1n;
    }
    return count;
  });
  def(interp, "integer-length", 1, 1, ([v]) => {
    let x = BigInt(v);
    if (x < 0n) x = ~x;
    return x === 0n ? 0 : x.toString(2).length;
  });
  def(interp, "random-integer", 1, 1, (args, i2) => Math.floor(i2.nextRandom() * args[0]));
  def(interp, "random-real", 0, 0, (args, i2) => i2.nextRandom());
  def(interp, "random-seed!", 1, 1, (args, i2) => {
    i2.randomState = args[0] >>> 0;
    return VOID;
  });
}
function expectChar(v, who) {
  if (!isChar(v)) throw new SchemeError(`${who}: not a character`, [v]);
  return v.ch;
}
function installChars(interp) {
  const charCompare = (name, test) => {
    def(interp, name, 2, Infinity, (args) => {
      const chars = args.map((a) => expectChar(a, name));
      for (let i = 1; i < chars.length; i++) {
        if (!test(chars[i - 1], chars[i])) return false;
      }
      return true;
    });
  };
  charCompare("char=?", (a, b) => a === b);
  charCompare("char<?", (a, b) => a < b);
  charCompare("char>?", (a, b) => a > b);
  charCompare("char<=?", (a, b) => a <= b);
  charCompare("char>=?", (a, b) => a >= b);
  charCompare("char-ci=?", (a, b) => a.toLowerCase() === b.toLowerCase());
  charCompare("char-ci<?", (a, b) => a.toLowerCase() < b.toLowerCase());
  charCompare("char-ci>?", (a, b) => a.toLowerCase() > b.toLowerCase());
  charCompare("char-ci<=?", (a, b) => a.toLowerCase() <= b.toLowerCase());
  charCompare("char-ci>=?", (a, b) => a.toLowerCase() >= b.toLowerCase());
  def(interp, "char-alphabetic?", 1, 1, ([v]) => /\p{L}/u.test(expectChar(v, "char-alphabetic?")));
  def(interp, "char-numeric?", 1, 1, ([v]) => /\p{N}/u.test(expectChar(v, "char-numeric?")));
  def(interp, "char-whitespace?", 1, 1, ([v]) => /\s/.test(expectChar(v, "char-whitespace?")));
  def(interp, "char-upper-case?", 1, 1, ([v]) => {
    const ch = expectChar(v, "char-upper-case?");
    return ch === ch.toUpperCase() && ch !== ch.toLowerCase();
  });
  def(interp, "char-lower-case?", 1, 1, ([v]) => {
    const ch = expectChar(v, "char-lower-case?");
    return ch === ch.toLowerCase() && ch !== ch.toUpperCase();
  });
  def(interp, "digit-value", 1, 1, ([v]) => {
    const ch = expectChar(v, "digit-value");
    return ch >= "0" && ch <= "9" ? ch.charCodeAt(0) - 48 : false;
  });
  def(interp, "char->integer", 1, 1, ([v]) => expectChar(v, "char->integer").codePointAt(0));
  def(interp, "integer->char", 1, 1, ([v]) => charOf(String.fromCodePoint(v)));
  def(interp, "char-upcase", 1, 1, ([v]) => charOf(expectChar(v, "char-upcase").toUpperCase()));
  def(interp, "char-downcase", 1, 1, ([v]) => charOf(expectChar(v, "char-downcase").toLowerCase()));
  def(interp, "char-foldcase", 1, 1, ([v]) => charOf(expectChar(v, "char-foldcase").toLowerCase()));
}
function stringRange(args, str, who, startIndex = 1) {
  const start = args.length > startIndex ? args[startIndex] : 0;
  const end = args.length > startIndex + 1 ? args[startIndex + 1] : str.length;
  if (!Number.isInteger(start) || !Number.isInteger(end) ||
      start < 0 || end < start || end > str.length) {
    throw new SchemeError(`${who}: bad range`, args);
  }
  return [start, end];
}
function installStrings(interp) {
  def(interp, "make-string", 1, 2, (args) => {
    const ch = args.length > 1 ? expectChar(args[1], "make-string") : "\0";
    return SchemeString.fromChars(new Array(args[0]).fill(ch));
  });
  def(interp, "string", 0, Infinity, (args) =>
    SchemeString.fromChars(args.map((a) => expectChar(a, "string"))));
  def(interp, "string-length", 1, 1, ([v]) => expectString(v, "string-length").length);
  def(interp, "string-ref", 2, 2, ([s, i]) => {
    expectString(s, "string-ref");
    return charOf(s.ref(expectIndex(i, s.length, "string-ref")));
  });
  def(interp, "string-set!", 3, 3, ([s, i, ch]) => {
    expectString(s, "string-set!");
    s.set(expectIndex(i, s.length, "string-set!"), expectChar(ch, "string-set!"));
    return VOID;
  });
  const stringCompare = (name, test, fold = false) => {
    def(interp, name, 2, Infinity, (args) => {
      const strs = args.map((a) => {
        expectString(a, name);
        return fold ? a.toString().toLowerCase() : a.toString();
      });
      for (let i = 1; i < strs.length; i++) {
        if (!test(strs[i - 1], strs[i])) return false;
      }
      return true;
    });
  };
  stringCompare("string=?", (a, b) => a === b);
  stringCompare("string<?", (a, b) => a < b);
  stringCompare("string>?", (a, b) => a > b);
  stringCompare("string<=?", (a, b) => a <= b);
  stringCompare("string>=?", (a, b) => a >= b);
  stringCompare("string-ci=?", (a, b) => a === b, true);
  stringCompare("string-ci<?", (a, b) => a < b, true);
  stringCompare("string-ci>?", (a, b) => a > b, true);
  stringCompare("string-ci<=?", (a, b) => a <= b, true);
  stringCompare("string-ci>=?", (a, b) => a >= b, true);
  def(interp, "substring", 3, 3, ([s, start, end]) => {
    expectString(s, "substring");
    const [a, b] = stringRange([s, start, end], s, "substring");
    return s.slice(a, b);
  });
  def(interp, "string-append", 0, Infinity, (args) =>
    new SchemeString(args.map((a) => expectString(a, "string-append").toString()).join("")));
  def(interp, "string->list", 1, 3, (args) => {
    const s = expectString(args[0], "string->list");
    const [start, end] = stringRange(args, s, "string->list");
    return arrayToList(s.chars.slice(start, end).map((ch) => charOf(ch)));
  });
  def(interp, "list->string", 1, 1, ([v]) =>
    SchemeString.fromChars(listToArray(v, "list->string").map((c) => expectChar(c, "list->string"))));
  def(interp, "string-copy", 1, 3, (args) => {
    const s = expectString(args[0], "string-copy");
    const [start, end] = stringRange(args, s, "string-copy");
    return s.slice(start, end);
  });
  def(interp, "string-copy!", 3, 5, (args) => {
    const [to, at, from] = args;
    expectString(to, "string-copy!");
    expectString(from, "string-copy!");
    const start = args.length > 3 ? args[3] : 0;
    const end = args.length > 4 ? args[4] : from.length;
    for (let i = start; i < end; i++) {
      to.set(at + (i - start), from.ref(i));
    }
    return VOID;
  });
  def(interp, "string-fill!", 2, 4, (args) => {
    const s = expectString(args[0], "string-fill!");
    const ch = expectChar(args[1], "string-fill!");
    const [start, end] = stringRange([s, args[2] ?? 0, args[3] ?? s.length], s, "string-fill!");
    for (let i = start; i < end; i++) s.set(i, ch);
    return VOID;
  });
  def(interp, "string-upcase", 1, 1, ([s]) => new SchemeString(expectString(s, "string-upcase").toString().toUpperCase()));
  def(interp, "string-downcase", 1, 1, ([s]) => new SchemeString(expectString(s, "string-downcase").toString().toLowerCase()));
  def(interp, "string-foldcase", 1, 1, ([s]) => new SchemeString(expectString(s, "string-foldcase").toString().toLowerCase()));
  def(interp, "string-trim", 1, 1, ([s]) => new SchemeString(expectString(s, "string-trim").toString().trim()));
  def(interp, "string-split", 2, 2, ([s, sep]) => {
    expectString(s, "string-split");
    const separator = isChar(sep) ? sep.ch : expectString(sep, "string-split").toString();
    return arrayToList(s.toString().split(separator).map((p) => new SchemeString(p)));
  });
  def(interp, "string-join", 1, 2, (args) => {
    const parts = listToArray(args[0], "string-join").map((p) => expectString(p, "string-join").toString());
    const sep = args.length > 1 ? expectString(args[1], "string-join").toString() : "";
    return new SchemeString(parts.join(sep));
  });
  def(interp, "string-contains", 2, 2, ([s, sub]) => {
    const index = expectString(s, "string-contains").toString()
      .indexOf(expectString(sub, "string-contains").toString());
    return index < 0 ? false : index;
  });
  def(interp, "string-prefix?", 2, 2, ([prefix, s]) =>
    expectString(s, "string-prefix?").toString()
      .startsWith(expectString(prefix, "string-prefix?").toString()));
  def(interp, "string-suffix?", 2, 2, ([suffix, s]) =>
    expectString(s, "string-suffix?").toString()
      .endsWith(expectString(suffix, "string-suffix?").toString()));
  def(interp, "string-replace", 3, 3, ([s, from, to]) =>
    new SchemeString(expectString(s, "string-replace").toString()
      .split(expectString(from, "string-replace").toString())
      .join(expectString(to, "string-replace").toString())));
  def(interp, "string-repeat", 2, 2, ([s, n]) =>
    new SchemeString(expectString(s, "string-repeat").toString().repeat(n)));
  def(interp, "string-reverse", 1, 1, ([s]) =>
    SchemeString.fromChars(expectString(s, "string-reverse").chars.slice().reverse()));
  def(interp, "string->utf8", 1, 3, (args) => {
    const s = expectString(args[0], "string->utf8");
    const [start, end] = stringRange(args, s, "string->utf8");
    return new Bytevector(new TextEncoder().encode(s.slice(start, end).toString()));
  });
  def(interp, "utf8->string", 1, 3, (args) => {
    const bv = args[0];
    if (!isBytevector(bv)) throw new SchemeError("utf8->string: not a bytevector", [bv]);
    const start = args.length > 1 ? args[1] : 0;
    const end = args.length > 2 ? args[2] : bv.bytes.length;
    return new SchemeString(new TextDecoder().decode(bv.bytes.slice(start, end)));
  });
  defCPS(interp, "string-map", 2, Infinity, (args, i2, k) => {
    const proc = args[0];
    const strs = args.slice(1).map((s) => expectString(s, "string-map"));
    const length = Math.min(...strs.map((s) => s.length));
    const out = [];
    const step = (index) => () => {
      if (index >= length) return k(SchemeString.fromChars(out));
      const chars = strs.map((s) => charOf(s.ref(index)));
      return applyProc(i2, proc, chars, (value) => () => {
        out.push(expectChar(singleValue(value, "string-map"), "string-map result"));
        return step(index + 1)();
      });
    };
    return step(0);
  });
  defCPS(interp, "string-for-each", 2, Infinity, (args, i2, k) => {
    const proc = args[0];
    const strs = args.slice(1).map((s) => expectString(s, "string-for-each"));
    const length = Math.min(...strs.map((s) => s.length));
    const step = (index) => () => {
      if (index >= length) return k(VOID);
      const chars = strs.map((s) => charOf(s.ref(index)));
      return applyProc(i2, proc, chars, () => step(index + 1));
    };
    return step(0);
  });
}
function installVectors(interp) {
  def(interp, "make-vector", 1, 2, (args) =>
    new Vector(new Array(args[0]).fill(args.length > 1 ? args[1] : VOID)));
  def(interp, "vector", 0, Infinity, (args) => new Vector(args.slice()));
  def(interp, "vector-length", 1, 1, ([v]) => expectVector(v, "vector-length").items.length);
  def(interp, "vector-ref", 2, 2, ([v, i]) => {
    expectVector(v, "vector-ref");
    return v.items[expectIndex(i, v.items.length, "vector-ref")];
  });
  def(interp, "vector-set!", 3, 3, ([v, i, value]) => {
    expectVector(v, "vector-set!");
    v.items[expectIndex(i, v.items.length, "vector-set!")] = value;
    return VOID;
  });
  def(interp, "vector->list", 1, 3, (args) => {
    const v = expectVector(args[0], "vector->list");
    const start = args.length > 1 ? args[1] : 0;
    const end = args.length > 2 ? args[2] : v.items.length;
    return arrayToList(v.items.slice(start, end));
  });
  def(interp, "list->vector", 1, 1, ([v]) => new Vector(listToArray(v, "list->vector")));
  def(interp, "vector->string", 1, 3, (args) => {
    const v = expectVector(args[0], "vector->string");
    const start = args.length > 1 ? args[1] : 0;
    const end = args.length > 2 ? args[2] : v.items.length;
    return SchemeString.fromChars(
      v.items.slice(start, end).map((c) => expectChar(c, "vector->string")));
  });
  def(interp, "string->vector", 1, 3, (args) => {
    const s = expectString(args[0], "string->vector");
    const [start, end] = stringRange(args, s, "string->vector");
    return new Vector(s.chars.slice(start, end).map((ch) => charOf(ch)));
  });
  def(interp, "vector-copy", 1, 3, (args) => {
    const v = expectVector(args[0], "vector-copy");
    const start = args.length > 1 ? args[1] : 0;
    const end = args.length > 2 ? args[2] : v.items.length;
    return new Vector(v.items.slice(start, end));
  });
  def(interp, "vector-copy!", 3, 5, (args) => {
    const [to, at, from] = args;
    expectVector(to, "vector-copy!");
    expectVector(from, "vector-copy!");
    const start = args.length > 3 ? args[3] : 0;
    const end = args.length > 4 ? args[4] : from.items.length;
    const snapshot = from.items.slice(start, end);
    snapshot.forEach((value, i) => {
      to.items[at + i] = value;
    });
    return VOID;
  });
  def(interp, "vector-append", 0, Infinity, (args) =>
    new Vector(args.flatMap((v) => expectVector(v, "vector-append").items)));
  def(interp, "vector-fill!", 2, 4, (args) => {
    const v = expectVector(args[0], "vector-fill!");
    const start = args.length > 2 ? args[2] : 0;
    const end = args.length > 3 ? args[3] : v.items.length;
    for (let i = start; i < end; i++) v.items[i] = args[1];
    return VOID;
  });
  defCPS(interp, "vector-map", 2, Infinity, (args, i2, k) => {
    const proc = args[0];
    const vecs = args.slice(1).map((v) => expectVector(v, "vector-map"));
    const length = Math.min(...vecs.map((v) => v.items.length));
    const out = new Array(length);
    const step = (index) => () => {
      if (index >= length) return k(new Vector(out));
      return applyProc(i2, proc, vecs.map((v) => v.items[index]), (value) => () => {
        out[index] = singleValue(value, "vector-map");
        return step(index + 1)();
      });
    };
    return step(0);
  });
  defCPS(interp, "vector-for-each", 2, Infinity, (args, i2, k) => {
    const proc = args[0];
    const vecs = args.slice(1).map((v) => expectVector(v, "vector-for-each"));
    const length = Math.min(...vecs.map((v) => v.items.length));
    const step = (index) => () => {
      if (index >= length) return k(VOID);
      return applyProc(i2, proc, vecs.map((v) => v.items[index]), () => step(index + 1));
    };
    return step(0);
  });
}
function expectBytevector(v, who) {
  if (!isBytevector(v)) throw new SchemeError(`${who}: not a bytevector`, [v]);
  return v;
}
function installBytevectors(interp) {
  def(interp, "make-bytevector", 1, 2, (args) =>
    new Bytevector(new Array(args[0]).fill(args.length > 1 ? args[1] : 0)));
  def(interp, "bytevector", 0, Infinity, (args) => new Bytevector(args));
  def(interp, "bytevector-length", 1, 1, ([v]) => expectBytevector(v, "bytevector-length").bytes.length);
  def(interp, "bytevector-u8-ref", 2, 2, ([v, i]) => {
    expectBytevector(v, "bytevector-u8-ref");
    return v.bytes[expectIndex(i, v.bytes.length, "bytevector-u8-ref")];
  });
  def(interp, "bytevector-u8-set!", 3, 3, ([v, i, byte]) => {
    expectBytevector(v, "bytevector-u8-set!");
    v.bytes[expectIndex(i, v.bytes.length, "bytevector-u8-set!")] = byte & 0xff;
    return VOID;
  });
  def(interp, "bytevector-copy", 1, 3, (args) => {
    const bv = expectBytevector(args[0], "bytevector-copy");
    const start = args.length > 1 ? args[1] : 0;
    const end = args.length > 2 ? args[2] : bv.bytes.length;
    return new Bytevector(bv.bytes.slice(start, end));
  });
  def(interp, "bytevector-copy!", 3, 5, (args) => {
    const [to, at, from] = args;
    expectBytevector(to, "bytevector-copy!");
    expectBytevector(from, "bytevector-copy!");
    const start = args.length > 3 ? args[3] : 0;
    const end = args.length > 4 ? args[4] : from.bytes.length;
    to.bytes.set(from.bytes.slice(start, end), at);
    return VOID;
  });
  def(interp, "bytevector-append", 0, Infinity, (args) => {
    const all = args.flatMap((bv) => Array.from(expectBytevector(bv, "bytevector-append").bytes));
    return new Bytevector(all);
  });
}
function installLists(interp) {
  defCPS(interp, "map", 2, Infinity, (args, i2, k) => {
    const proc = args[0];
    const lists = args.slice(1).map((l) => listToArray(l, "map"));
    const length = Math.min(...lists.map((l) => l.length));
    const out = [];
    const step = (index) => () => {
      if (index >= length) return k(arrayToList(out));
      return applyProc(i2, proc, lists.map((l) => l[index]), (value) => () => {
        out.push(singleValue(value, "map"));
        return step(index + 1)();
      });
    };
    return step(0);
  });
  defCPS(interp, "for-each", 2, Infinity, (args, i2, k) => {
    const proc = args[0];
    const lists = args.slice(1).map((l) => listToArray(l, "for-each"));
    const length = Math.min(...lists.map((l) => l.length));
    const step = (index) => () => {
      if (index >= length) return k(VOID);
      return applyProc(i2, proc, lists.map((l) => l[index]), () => step(index + 1));
    };
    return step(0);
  });
  const fold = (name, fromLeft) => {
    defCPS(interp, name, 3, Infinity, (args, i2, k) => {
      const proc = args[0];
      const identity = args[1];
      const lists = args.slice(2).map((l) => listToArray(l, name));
      const length = Math.min(...lists.map((l) => l.length));
      const indices = Array.from({ length }, (_, i) => fromLeft ? i : length - 1 - i);
      const step = (pos, acc) => () => {
        if (pos >= indices.length) return k(acc);
        const index = indices[pos];
        const callArgs = fromLeft
          ? [...lists.map((l) => l[index]), acc]
          : [...lists.map((l) => l[index]), acc];
        return applyProc(i2, proc, callArgs, (value) => () =>
          step(pos + 1, singleValue(value, name))());
      };
      return step(0, identity);
    });
  };
  fold("fold-left", true);
  fold("fold-right", false);
  fold("fold", true);
  defCPS(interp, "filter", 2, 2, (args, i2, k) => {
    const items = listToArray(args[1], "filter");
    const out = [];
    const step = (index) => () => {
      if (index >= items.length) return k(arrayToList(out));
      return applyProc(i2, args[0], [items[index]], (keep) => () => {
        if (singleValue(keep, "filter") !== false) out.push(items[index]);
        return step(index + 1)();
      });
    };
    return step(0);
  });
  defCPS(interp, "remove", 2, 2, (args, i2, k) => {
    const items = listToArray(args[1], "remove");
    const out = [];
    const step = (index) => () => {
      if (index >= items.length) return k(arrayToList(out));
      return applyProc(i2, args[0], [items[index]], (drop) => () => {
        if (singleValue(drop, "remove") === false) out.push(items[index]);
        return step(index + 1)();
      });
    };
    return step(0);
  });
  defCPS(interp, "find", 2, 2, (args, i2, k) => {
    const items = listToArray(args[1], "find");
    const step = (index) => () => {
      if (index >= items.length) return k(false);
      return applyProc(i2, args[0], [items[index]], (hit) => () =>
        singleValue(hit, "find") !== false ? k(items[index]) : step(index + 1)());
    };
    return step(0);
  });
  defCPS(interp, "any", 2, Infinity, (args, i2, k) => {
    const lists = args.slice(1).map((l) => listToArray(l, "any"));
    const length = Math.min(...lists.map((l) => l.length));
    const step = (index) => () => {
      if (index >= length) return k(false);
      return applyProc(i2, args[0], lists.map((l) => l[index]), (value) => () => {
        const v = singleValue(value, "any");
        if (v !== false) {
          if (index === length - 1) return k(v);
          return k(true);
        }
        return step(index + 1)();
      });
    };
    return step(0);
  });
  defCPS(interp, "every", 2, Infinity, (args, i2, k) => {
    const lists = args.slice(1).map((l) => listToArray(l, "every"));
    const length = Math.min(...lists.map((l) => l.length));
    const step = (index) => () => {
      if (index >= length) return k(true);
      return applyProc(i2, args[0], lists.map((l) => l[index]), (value) => () => {
        const v = singleValue(value, "every");
        if (v === false) return k(false);
        if (index === length - 1) return k(v);
        return step(index + 1)();
      });
    };
    return step(0);
  });
  defCPS(interp, "count", 2, Infinity, (args, i2, k) => {
    const lists = args.slice(1).map((l) => listToArray(l, "count"));
    const length = Math.min(...lists.map((l) => l.length));
    const step = (index, total) => () => {
      if (index >= length) return k(total);
      return applyProc(i2, args[0], lists.map((l) => l[index]), (value) => () =>
        step(index + 1, total + (singleValue(value, "count") !== false ? 1 : 0))());
    };
    return step(0, 0);
  });
  def(interp, "iota", 1, 3, (args) => {
    const count = args[0];
    const start = args.length > 1 ? args[1] : 0;
    const stepValue = args.length > 2 ? args[2] : 1;
    const out = [];
    let current = start;
    for (let i = 0; i < count; i++) {
      out.push(current);
      current = numAdd(current, stepValue);
    }
    return arrayToList(out);
  });
  def(interp, "take", 2, 2, ([lst, n]) => arrayToList(listToArray(lst, "take").slice(0, n)));
  def(interp, "drop", 2, 2, ([lst, n]) => {
    let cur = lst;
    for (let i = 0; i < n; i++) cur = expectPair(cur, "drop").cdr;
    return cur;
  });
  def(interp, "take-right", 2, 2, ([lst, n]) => {
    const items = listToArray(lst, "take-right");
    return arrayToList(items.slice(items.length - n));
  });
  def(interp, "drop-right", 2, 2, ([lst, n]) => {
    const items = listToArray(lst, "drop-right");
    return arrayToList(items.slice(0, items.length - n));
  });
  def(interp, "split-at", 2, 2, ([lst, n]) => {
    const items = listToArray(lst, "split-at");
    return new Values([arrayToList(items.slice(0, n)), arrayToList(items.slice(n))]);
  });
  def(interp, "last", 1, 1, ([lst]) => {
    const items = listToArray(lst, "last");
    if (items.length === 0) throw new SchemeError("last: empty list", [lst]);
    return items[items.length - 1];
  });
  def(interp, "butlast", 1, 1, ([lst]) => {
    const items = listToArray(lst, "butlast");
    return arrayToList(items.slice(0, -1));
  });
  def(interp, "zip", 1, Infinity, (args) => {
    const lists = args.map((l) => listToArray(l, "zip"));
    const length = Math.min(...lists.map((l) => l.length));
    const out = [];
    for (let i = 0; i < length; i++) {
      out.push(arrayToList(lists.map((l) => l[i])));
    }
    return arrayToList(out);
  });
  def(interp, "unzip", 1, 1, ([lst]) => {
    const rows = listToArray(lst, "unzip").map((r) => listToArray(r, "unzip"));
    if (rows.length === 0) return NIL;
    const width = rows[0].length;
    const cols = [];
    for (let c = 0; c < width; c++) {
      cols.push(arrayToList(rows.map((r) => r[c])));
    }
    return new Values(cols);
  });
  def(interp, "flatten", 1, 1, ([lst]) => {
    const out = [];
    const walk = (value) => {
      if (isPair(value)) {
        walk(value.car);
        walk(value.cdr);
      } else if (!isNil(value)) {
        out.push(value);
      }
    };
    walk(lst);
    return arrayToList(out);
  });
  defCPS(interp, "list-index", 2, Infinity, (args, i2, k) => {
    const lists = args.slice(1).map((l) => listToArray(l, "list-index"));
    const length = Math.min(...lists.map((l) => l.length));
    const step = (index) => () => {
      if (index >= length) return k(false);
      return applyProc(i2, args[0], lists.map((l) => l[index]), (hit) => () =>
        singleValue(hit, "list-index") !== false ? k(index) : step(index + 1)());
    };
    return step(0);
  });
  def(interp, "delete", 2, 2, ([obj, lst]) =>
    arrayToList(listToArray(lst, "delete").filter((x) => !equal(x, obj))));
  def(interp, "delete-duplicates", 1, 1, ([lst]) => {
    const out = [];
    for (const item of listToArray(lst, "delete-duplicates")) {
      if (!out.some((x) => equal(x, item))) out.push(item);
    }
    return arrayToList(out);
  });
  def(interp, "concatenate", 1, 1, ([lists]) => {
    const all = listToArray(lists, "concatenate")
      .flatMap((l) => listToArray(l, "concatenate"));
    return arrayToList(all);
  });
}
function installHashTables(interp) {
  const makeTable = (equiv) => new HashTable(equiv);
  def(interp, "make-hash-table", 0, 1, (args) => {
    let equiv = "equal";
    if (args.length > 0 && isSym(args[0])) equiv = args[0].name;
    return makeTable(equiv);
  });
  def(interp, "make-eq-hash-table", 0, 0, () => makeTable("eq"));
  def(interp, "make-eqv-hash-table", 0, 0, () => makeTable("eqv"));
  def(interp, "make-equal-hash-table", 0, 0, () => makeTable("equal"));
  def(interp, "hash-table?", 1, 1, ([v]) => v instanceof HashTable);
  const expectTable = (v, who) => {
    if (!(v instanceof HashTable)) throw new SchemeError(`${who}: not a hash table`, [v]);
    return v;
  };
  def(interp, "hash-table-ref", 2, 3, (args) => {
    const table = expectTable(args[0], "hash-table-ref");
    const entry = table.map.get(hashDatum(args[1], table.equiv));
    if (entry === undefined) {
      if (args.length > 2) return args[2];
      throw new SchemeError("hash-table-ref: key not found", [args[1]]);
    }
    return entry.value;
  });
  def(interp, "hash-table-ref/default", 3, 3, ([table, key, fallback]) => {
    expectTable(table, "hash-table-ref/default");
    const entry = table.map.get(hashDatum(key, table.equiv));
    return entry === undefined ? fallback : entry.value;
  });
  def(interp, "hash-table-set!", 3, 3, ([table, key, value]) => {
    expectTable(table, "hash-table-set!");
    table.map.set(hashDatum(key, table.equiv), { key, value });
    return VOID;
  });
  def(interp, "hash-table-delete!", 2, 2, ([table, key]) => {
    expectTable(table, "hash-table-delete!");
    return table.map.delete(hashDatum(key, table.equiv));
  });
  def(interp, "hash-table-exists?", 2, 2, ([table, key]) => {
    expectTable(table, "hash-table-exists?");
    return table.map.has(hashDatum(key, table.equiv));
  });
  def(interp, "hash-table-size", 1, 1, ([table]) =>
    expectTable(table, "hash-table-size").map.size);
  def(interp, "hash-table-keys", 1, 1, ([table]) =>
    arrayToList(Array.from(expectTable(table, "hash-table-keys").map.values()).map((e) => e.key)));
  def(interp, "hash-table-values", 1, 1, ([table]) =>
    arrayToList(Array.from(expectTable(table, "hash-table-values").map.values()).map((e) => e.value)));
  def(interp, "hash-table->alist", 1, 1, ([table]) =>
    arrayToList(Array.from(expectTable(table, "hash-table->alist").map.values())
      .map((e) => cons(e.key, e.value))));
  def(interp, "alist->hash-table", 1, 2, (args) => {
    const table = makeTable(args.length > 1 && isSym(args[1]) ? args[1].name : "equal");
    for (const entry of listToArray(args[0], "alist->hash-table")) {
      expectPair(entry, "alist->hash-table");
      table.map.set(hashDatum(entry.car, table.equiv), { key: entry.car, value: entry.cdr });
    }
    return table;
  });
  def(interp, "hash-table-clear!", 1, 1, ([table]) => {
    expectTable(table, "hash-table-clear!").map.clear();
    return VOID;
  });
  defCPS(interp, "hash-table-update!", 3, 4, (args, i2, k) => {
    const table = expectTable(args[0], "hash-table-update!");
    const key = args[1];
    const entry = table.map.get(hashDatum(key, table.equiv));
    const current = entry === undefined ? (args.length > 3 ? args[3] : VOID) : entry.value;
    return applyProc(i2, args[2], [current], (value) => () => {
      table.map.set(hashDatum(key, table.equiv),
        { key, value: singleValue(value, "hash-table-update!") });
      return k(VOID);
    });
  });
  defCPS(interp, "hash-table-fold", 3, 3, (args, i2, k) => {
    const table = expectTable(args[0], "hash-table-fold");
    const entries = Array.from(table.map.values());
    const step = (index, acc) => () => {
      if (index >= entries.length) return k(acc);
      return applyProc(i2, args[1], [entries[index].key, entries[index].value, acc],
        (value) => () => step(index + 1, singleValue(value, "hash-table-fold"))());
    };
    return step(0, args[2]);
  });
  defCPS(interp, "hash-table-for-each", 2, 2, (args, i2, k) => {
    const table = expectTable(args[0], "hash-table-for-each");
    const entries = Array.from(table.map.values());
    const step = (index) => () => {
      if (index >= entries.length) return k(VOID);
      return applyProc(i2, args[1], [entries[index].key, entries[index].value],
        () => step(index + 1));
    };
    return step(0);
  });
}
function installSorting(interp) {
  const sortWith = (name, extract, rebuild) => {
    defCPS(interp, name, 2, 2, (args, i2, k) => {
      const less = args[0];
      const items = extract(args[1]);
      const mergeSort = (arr, done) => {
        if (arr.length <= 1) {
          return () => done(arr);
        }
        const mid = Math.floor(arr.length / 2);
        return mergeSort(arr.slice(0, mid), (left) => () =>
          mergeSort(arr.slice(mid), (right) => () =>
            merge(left, right, [], done))());
      };
      const merge = (left, right, out, done) => {
        if (left.length === 0) return () => done([...out, ...right]);
        if (right.length === 0) return () => done([...out, ...left]);
        return applyProc(i2, less, [right[0], left[0]], (takeRight) => () => {
          if (singleValue(takeRight, name) !== false) {
            return merge(left, right.slice(1), [...out, right[0]], done)();
          }
          return merge(left.slice(1), right, [...out, left[0]], done)();
        });
      };
      return mergeSort(items, (sorted) => k(rebuild(sorted)));
    });
  };
  sortWith("list-sort", (v) => listToArray(v, "list-sort"), (items) => arrayToList(items));
  sortWith("sort", (v) => listToArray(v, "sort"), (items) => arrayToList(items));
  sortWith("vector-sort", (v) => expectVector(v, "vector-sort").items.slice(),
    (items) => new Vector(items));
  defCPS(interp, "vector-sort!", 2, 2, (args, i2, k) => {
    const vec = expectVector(args[1], "vector-sort!");
    const sortProc = i2.globalEnv.get(intern("vector-sort"));
    return applyProc(i2, sortProc, args, (sorted) => () => {
      vec.items = sorted.items;
      return k(VOID);
    });
  });
  defCPS(interp, "list-merge", 3, 3, (args, i2, k) => {
    const less = args[0];
    const merge = (left, right, out) => () => {
      if (left.length === 0) return k(arrayToList([...out, ...right]));
      if (right.length === 0) return k(arrayToList([...out, ...left]));
      return applyProc(i2, less, [right[0], left[0]], (takeRight) => () => {
        if (singleValue(takeRight, "list-merge") !== false) {
          return merge(left, right.slice(1), [...out, right[0]])();
        }
        return merge(left.slice(1), right, [...out, left[0]])();
      });
    };
    return merge(listToArray(args[1], "list-merge"), listToArray(args[2], "list-merge"), []);
  });
  defCPS(interp, "shuffle", 1, 1, (args, i2, k) => {
    const items = listToArray(args[0], "shuffle").slice();
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(i2.nextRandom() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return k(arrayToList(items));
  });
}
function outputPortArg(args, index, interp, who) {
  if (args.length > index) {
    if (!isOutputPort(args[index])) throw new SchemeError(`${who}: not an output port`, [args[index]]);
    return args[index];
  }
  return interp.currentOutputParam ? interp.currentOutputParam.value : interp.currentOutput;
}
function inputPortArg(args, index, interp, who) {
  if (args.length > index) {
    if (!isInputPort(args[index])) throw new SchemeError(`${who}: not an input port`, [args[index]]);
    return args[index];
  }
  return interp.currentInputParam ? interp.currentInputParam.value : interp.currentInput;
}
function installIO(interp) {
  def(interp, "input-port?", 1, 1, ([v]) => isInputPort(v));
  def(interp, "output-port?", 1, 1, ([v]) => isOutputPort(v));
  def(interp, "textual-port?", 1, 1, ([v]) => isTextualPort(v));
  def(interp, "binary-port?", 1, 1, ([v]) => isBinaryPort(v));
  def(interp, "port?", 1, 1, ([v]) => isInputPort(v) || isOutputPort(v));
  interp.currentInputParam = new Parameter(interp.currentInput);
  interp.currentOutputParam = new Parameter(interp.currentOutput);
  interp.currentErrorParam = new Parameter(interp.currentError);
  defValue(interp, "current-input-port", interp.currentInputParam);
  defValue(interp, "current-output-port", interp.currentOutputParam);
  defValue(interp, "current-error-port", interp.currentErrorParam);
  def(interp, "open-input-string", 1, 1, ([s]) =>
    new StringInputPort(expectString(s, "open-input-string").toString()));
  def(interp, "open-output-string", 0, 0, () => new StringOutputPort());
  def(interp, "get-output-string", 1, 1, ([port]) => {
    if (!(port instanceof StringOutputPort)) {
      throw new SchemeError("get-output-string: not a string output port", [port]);
    }
    return new SchemeString(port.getString());
  });
  def(interp, "open-input-bytevector", 1, 1, ([bv]) =>
    new BytevectorInputPort(expectBytevector(bv, "open-input-bytevector")));
  def(interp, "open-output-bytevector", 0, 0, () => new BytevectorOutputPort());
  def(interp, "get-output-bytevector", 1, 1, ([port]) => {
    if (!(port instanceof BytevectorOutputPort)) {
      throw new SchemeError("get-output-bytevector: not a bytevector output port", [port]);
    }
    return port.getBytevector();
  });
  def(interp, "open-input-file", 1, 1, (args, i2) =>
    new VirtualFileInputPort(i2.virtualFS, args[0].toString()));
  def(interp, "open-output-file", 1, 1, (args, i2) =>
    new VirtualFileOutputPort(i2.virtualFS, args[0].toString()));
  def(interp, "close-port", 1, 1, ([port]) => {
    port.close();
    return VOID;
  });
  def(interp, "close-input-port", 1, 1, ([port]) => {
    port.close();
    return VOID;
  });
  def(interp, "close-output-port", 1, 1, ([port]) => {
    port.close();
    return VOID;
  });
  defCPS(interp, "call-with-port", 2, 2, (args, i2, k) => {
    const port = args[0];
    return applyProc(i2, args[1], [port], (value) => () => {
      port.close();
      return k(value);
    });
  });
  defCPS(interp, "call-with-input-string", 2, 2, (args, i2, k) => {
    const port = new StringInputPort(expectString(args[0], "call-with-input-string").toString());
    return applyProc(i2, args[1], [port], (value) => () => {
      port.close();
      return k(value);
    });
  });
  defCPS(interp, "call-with-output-string", 1, 1, (args, i2, k) => {
    const port = new StringOutputPort();
    return applyProc(i2, args[0], [port], () => () =>
      k(new SchemeString(port.getString())));
  });
  defCPS(interp, "with-input-from-string", 2, 2, (args, i2, k) => {
    const saved = i2.currentInput;
    i2.currentInput = new StringInputPort(expectString(args[0], "with-input-from-string").toString());
    if (i2.currentInputParam) i2.currentInputParam.value = i2.currentInput;
    return applyProc(i2, args[1], [], (value) => () => {
      i2.currentInput = saved;
      if (i2.currentInputParam) i2.currentInputParam.value = saved;
      return k(value);
    });
  });
  defCPS(interp, "with-output-to-string", 1, 1, (args, i2, k) => {
    const saved = i2.currentOutput;
    const port = new StringOutputPort();
    i2.currentOutput = port;
    if (i2.currentOutputParam) i2.currentOutputParam.value = port;
    return applyProc(i2, args[0], [], () => () => {
      i2.currentOutput = saved;
      if (i2.currentOutputParam) i2.currentOutputParam.value = saved;
      return k(new SchemeString(port.getString()));
    });
  });
  defCPS(interp, "with-input-from-file", 2, 2, (args, i2, k) => {
    const saved = i2.currentInput;
    i2.currentInput = new VirtualFileInputPort(i2.virtualFS, args[0].toString());
    if (i2.currentInputParam) i2.currentInputParam.value = i2.currentInput;
    return applyProc(i2, args[1], [], (value) => () => {
      i2.currentInput = saved;
      if (i2.currentInputParam) i2.currentInputParam.value = saved;
      return k(value);
    });
  });
  defCPS(interp, "with-output-to-file", 2, 2, (args, i2, k) => {
    const saved = i2.currentOutput;
    const port = new VirtualFileOutputPort(i2.virtualFS, args[0].toString());
    i2.currentOutput = port;
    if (i2.currentOutputParam) i2.currentOutputParam.value = port;
    return applyProc(i2, args[1], [], (value) => () => {
      port.close();
      i2.currentOutput = saved;
      if (i2.currentOutputParam) i2.currentOutputParam.value = saved;
      return k(value);
    });
  });
  def(interp, "read-char", 0, 1, (args, i2) =>
    inputPortArg(args, 0, i2, "read-char").readChar());
  def(interp, "peek-char", 0, 1, (args, i2) =>
    inputPortArg(args, 0, i2, "peek-char").peekChar());
  def(interp, "read-line", 0, 1, (args, i2) =>
    inputPortArg(args, 0, i2, "read-line").readLine());
  def(interp, "read", 0, 1, (args, i2) => {
    const port = inputPortArg(args, 0, i2, "read");
    if (!(port instanceof StringInputPort)) {
      throw new SchemeError("read: port does not support datum reading", [port]);
    }
    return port.readDatum();
  });
  def(interp, "read-string", 1, 2, (args, i2) => {
    const port = inputPortArg(args, 1, i2, "read-string");
    let out = "";
    for (let i = 0; i < args[0]; i++) {
      const ch = port.readChar();
      if (ch === EOF_OBJ) break;
      out += ch.ch;
    }
    return out === "" ? EOF_OBJ : new SchemeString(out);
  });
  def(interp, "read-u8", 0, 1, (args, i2) => {
    const port = inputPortArg(args, 0, i2, "read-u8");
    if (port instanceof BytevectorInputPort) return port.readU8();
    const ch = port.readChar();
    return ch === EOF_OBJ ? EOF_OBJ : ch.ch.charCodeAt(0) & 0xff;
  });
  def(interp, "peek-u8", 0, 1, (args, i2) => {
    const port = inputPortArg(args, 0, i2, "peek-u8");
    if (port instanceof BytevectorInputPort) return port.peekU8();
    const ch = port.peekChar();
    return ch === EOF_OBJ ? EOF_OBJ : ch.ch.charCodeAt(0) & 0xff;
  });
  def(interp, "read-bytevector", 1, 2, (args, i2) => {
    const port = inputPortArg(args, 1, i2, "read-bytevector");
    if (port instanceof BytevectorInputPort) return port.readBytevector(args[0]);
    const bytes = [];
    for (let i = 0; i < args[0]; i++) {
      const ch = port.readChar();
      if (ch === EOF_OBJ) break;
      bytes.push(ch.ch.charCodeAt(0) & 0xff);
    }
    return bytes.length === 0 ? EOF_OBJ : new Bytevector(bytes);
  });
  def(interp, "char-ready?", 0, 1, (args, i2) =>
    portReady(inputPortArg(args, 0, i2, "char-ready?")));
  def(interp, "u8-ready?", 0, 1, (args, i2) =>
    portReady(inputPortArg(args, 0, i2, "u8-ready?")));
  def(interp, "write-char", 1, 2, (args, i2) => {
    const port = outputPortArg(args, 1, i2, "write-char");
    writeToPort(port, expectChar(args[0], "write-char"));
    return VOID;
  });
  def(interp, "write-string", 1, 4, (args, i2) => {
    const s = expectString(args[0], "write-string");
    const port = args.length > 1 && isOutputPort(args[1])
      ? args[1] : outputPortArg([], 0, i2, "write-string");
    const start = args.length > 2 ? args[2] : 0;
    const end = args.length > 3 ? args[3] : s.length;
    writeToPort(port, s.slice(start, end).toString());
    return VOID;
  });
  def(interp, "write-u8", 1, 2, (args, i2) => {
    const port = outputPortArg(args, 1, i2, "write-u8");
    if (port instanceof BytevectorOutputPort) port.writeU8(args[0]);
    else writeToPort(port, String.fromCharCode(args[0] & 0xff));
    return VOID;
  });
  def(interp, "write-bytevector", 1, 4, (args, i2) => {
    const bv = expectBytevector(args[0], "write-bytevector");
    const port = args.length > 1 && isOutputPort(args[1]) ? args[1] : outputPortArg([], 0, i2, "write-bytevector");
    const start = args.length > 2 ? args[2] : 0;
    const end = args.length > 3 ? args[3] : bv.bytes.length;
    if (port instanceof BytevectorOutputPort) {
      port.writeBytevector(bv, start, end);
    } else {
      for (let i = start; i < end; i++) {
        writeToPort(port, String.fromCharCode(bv.bytes[i]));
      }
    }
    return VOID;
  });
  def(interp, "display", 1, 2, (args, i2) => {
    displayValue(outputPortArg(args, 1, i2, "display"), args[0]);
    return VOID;
  });
  def(interp, "write", 1, 2, (args, i2) => {
    writeValue(outputPortArg(args, 1, i2, "write"), args[0]);
    return VOID;
  });
  def(interp, "write-shared", 1, 2, (args, i2) => {
    writeValue(outputPortArg(args, 1, i2, "write-shared"), args[0], true);
    return VOID;
  });
  def(interp, "write-simple", 1, 2, (args, i2) => {
    writeValue(outputPortArg(args, 1, i2, "write-simple"), args[0]);
    return VOID;
  });
  def(interp, "newline", 0, 1, (args, i2) => {
    writeToPort(outputPortArg(args, 0, i2, "newline"), "\n");
    return VOID;
  });
  def(interp, "flush-output-port", 0, 1, (args, i2) => {
    const port = outputPortArg(args, 0, i2, "flush-output-port");
    if (typeof port.flush === "function") port.flush();
    return VOID;
  });
  def(interp, "file-exists?", 1, 1, (args, i2) => i2.virtualFS.has(args[0].toString()));
  def(interp, "delete-file", 1, 1, (args, i2) => i2.virtualFS.delete(args[0].toString()));
}
function installMisc(interp) {
  def(interp, "record?", 1, 1, ([v]) => v instanceof Record);
  def(interp, "record-type?", 1, 1, ([v]) => v instanceof RecordType);
  def(interp, "record-type-name", 1, 1, ([v]) => {
    if (v instanceof Record) return intern(v.type.name);
    if (v instanceof RecordType) return intern(v.name);
    throw new SchemeError("record-type-name: not a record", [v]);
  });
  def(interp, "record-fields", 1, 1, ([v]) => {
    if (!(v instanceof Record)) throw new SchemeError("record-fields: not a record", [v]);
    return arrayToList(v.fields);
  });
  def(interp, "record-type-descriptor", 1, 1, ([v]) => {
    if (v instanceof Record) return v.type;
    throw new SchemeError("record-type-descriptor: not a record", [v]);
  });
  def(interp, "describe-record-type", 1, 1, ([v]) => {
    const type = v instanceof Record ? v.type : v;
    if (!(type instanceof RecordType)) {
      throw new SchemeError("describe-record-type: not a record type", [v]);
    }
    return new SchemeString(describeRecordType(type));
  });
  def(interp, "format", 2, Infinity, (args, i2) => {
    const destination = args[0];
    const template = expectString(args[1], "format").toString();
    const rendered = renderFormat(template, args.slice(2));
    if (destination === false) {
      return new SchemeString(rendered);
    }
    if (destination === true) {
      writeToPort(outputPortArg([], 0, i2, "format"), rendered);
      return VOID;
    }
    if (isOutputPort(destination)) {
      writeToPort(destination, rendered);
      return VOID;
    }
    throw new SchemeError("format: bad destination", [destination]);
  });
  def(interp, "object->string", 1, 1, ([v]) => new SchemeString(writeDatum(v)));
  def(interp, "display->string", 1, 1, ([v]) =>
    new SchemeString(writeDatum(v, { display: true })));
}
export function renderFormat(template, args) {
  let out = "";
  let argIndex = 0;
  for (let i = 0; i < template.length; i++) {
    const ch = template[i];
    if (ch !== "~" || i + 1 >= template.length) {
      out += ch;
      continue;
    }
    const directive = template[++i];
    const nextArg = () => {
      if (argIndex >= args.length) {
        throw new SchemeError("format: not enough arguments", []);
      }
      return args[argIndex++];
    };
    switch (directive) {
      case "a":
      case "A":
        out += writeDatum(nextArg(), { display: true });
        break;
      case "s":
      case "S":
        out += writeDatum(nextArg());
        break;
      case "d":
      case "D":
        out += String(nextArg());
        break;
      case "x":
        out += Number(nextArg()).toString(16);
        break;
      case "o":
        out += Number(nextArg()).toString(8);
        break;
      case "b":
        out += Number(nextArg()).toString(2);
        break;
      case "%":
        out += "\n";
        break;
      case "~":
        out += "~";
        break;
      case "t":
        out += "\t";
        break;
      default:
        throw new SchemeError(`format: unknown directive ~${directive}`, []);
    }
  }
  return out;
}
export { Primitive, toFloat };
