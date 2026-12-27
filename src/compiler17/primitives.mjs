// Core primitives: equality, pairs/lists, symbols, control operators
// (call/cc, values, dynamic-wind, exceptions, parameters, promises),
// eval/environments and system queries. CPS primitives receive the current
// continuation explicitly; simple ones are wrapped automatically.
import {
  intern, gensymSym, isSym, isPair, NIL, isNil, Pair, cons, list,
  arrayToList, listToArray, listParts, isProperList, listLength,
  SchemeString, isString, SchemeChar, isChar, isVector, isBytevector,
  Values, VOID, UNDEFINED, EOF_OBJ, Primitive, ContinuationProc, Parameter,
  Promise, Macro, SchemeError, eq, eqv, equal, isProcedure, typeName,
  writeDatum, expectPair, expectSymbol, singleValue, valuesToArray,
} from "./values.mjs";
import { Env } from "./env.mjs";
import { applyProc, evalC, raiseScheme, applyDynamicWind, ExitException } from "./eval.mjs";
import { parseAll } from "./reader.mjs";
export function def(interp, name, min, max, fn) {
  const proc = new Primitive(name, min, max, (args, i2, k) => k(fn(args, i2)));
  interp.globalEnv.define(intern(name), proc);
  return proc;
}
export function defCPS(interp, name, min, max, fn) {
  const proc = new Primitive(name, min, max, fn, true);
  interp.globalEnv.define(intern(name), proc);
  return proc;
}
export function defValue(interp, name, value) {
  interp.globalEnv.define(intern(name), value);
}
export function installCore(interp) {
  def(interp, "void", 0, Infinity, () => VOID);
  def(interp, "undefined?", 1, 1, ([v]) => v === UNDEFINED);
  def(interp, "eof-object", 0, 0, () => EOF_OBJ);
  def(interp, "eof-object?", 1, 1, ([v]) => v === EOF_OBJ);
  def(interp, "not", 1, 1, ([v]) => v === false);
  def(interp, "boolean?", 1, 1, ([v]) => typeof v === "boolean");
  def(interp, "boolean=?", 2, Infinity, (args) =>
    args.every((v) => typeof v === "boolean" && v === args[0]));
  def(interp, "eq?", 2, 2, ([a, b]) => eq(a, b));
  def(interp, "eqv?", 2, 2, ([a, b]) => eqv(a, b));
  def(interp, "equal?", 2, 2, ([a, b]) => equal(a, b));
  def(interp, "procedure?", 1, 1, ([v]) => isProcedure(v));
  def(interp, "symbol?", 1, 1, ([v]) => isSym(v));
  def(interp, "symbol->string", 1, 1, ([v]) => {
    expectSymbol(v, "symbol->string");
    return new SchemeString(v.name);
  });
  def(interp, "string->symbol", 1, 1, ([v]) => {
    if (!isString(v)) throw new SchemeError("string->symbol: not a string", [v]);
    return intern(v.toString());
  });
  def(interp, "symbol=?", 2, Infinity, (args) =>
    args.every((v) => isSym(v) && v === args[0]));
  def(interp, "gensym", 0, 1, (args) =>
    gensymSym(args.length === 1 ? args[0].toString() : "g"));
  def(interp, "pair?", 1, 1, ([v]) => isPair(v));
  def(interp, "null?", 1, 1, ([v]) => isNil(v));
  def(interp, "cons", 2, 2, ([a, d]) => cons(a, d));
  def(interp, "car", 1, 1, ([v]) => expectPair(v, "car").car);
  def(interp, "cdr", 1, 1, ([v]) => expectPair(v, "cdr").cdr);
  def(interp, "set-car!", 2, 2, ([p, v]) => {
    expectPair(p, "set-car!").car = v;
    return VOID;
  });
  def(interp, "set-cdr!", 2, 2, ([p, v]) => {
    expectPair(p, "set-cdr!").cdr = v;
    return VOID;
  });
  installAccessors(interp);
  def(interp, "list?", 1, 1, ([v]) => isProperList(v));
  def(interp, "make-list", 1, 2, (args) => {
    const n = args[0];
    if (!Number.isInteger(n) || n < 0) {
      throw new SchemeError("make-list: bad length", [n]);
    }
    return arrayToList(new Array(n).fill(args.length > 1 ? args[1] : VOID));
  });
  def(interp, "list", 0, Infinity, (args) => arrayToList(args));
  def(interp, "length", 1, 1, ([v]) => {
    const n = listLength(v);
    if (n < 0) throw new SchemeError("length: not a proper list", [v]);
    return n;
  });
  def(interp, "append", 0, Infinity, (args) => {
    if (args.length === 0) return NIL;
    let result = args[args.length - 1];
    for (let i = args.length - 2; i >= 0; i--) {
      const items = listToArray(args[i], "append");
      result = arrayToList(items, result);
    }
    return result;
  });
  def(interp, "reverse", 1, 1, ([v]) => arrayToList(listToArray(v, "reverse").reverse()));
  def(interp, "list-tail", 2, 2, ([v, n]) => {
    let cur = v;
    for (let i = 0; i < n; i++) {
      cur = expectPair(cur, "list-tail").cdr;
    }
    return cur;
  });
  def(interp, "list-ref", 2, 2, ([v, n]) => {
    let cur = v;
    for (let i = 0; i < n; i++) {
      cur = expectPair(cur, "list-ref").cdr;
    }
    return expectPair(cur, "list-ref").car;
  });
  def(interp, "list-set!", 3, 3, ([v, n, value]) => {
    let cur = v;
    for (let i = 0; i < n; i++) {
      cur = expectPair(cur, "list-set!").cdr;
    }
    expectPair(cur, "list-set!").car = value;
    return VOID;
  });
  def(interp, "list-copy", 1, 1, ([v]) => {
    const { items, tail } = listParts(v);
    return arrayToList(items, tail);
  });
  installMembership(interp);
  def(interp, "string?", 1, 1, ([v]) => isString(v));
  def(interp, "char?", 1, 1, ([v]) => isChar(v));
  def(interp, "vector?", 1, 1, ([v]) => isVector(v));
  def(interp, "bytevector?", 1, 1, ([v]) => isBytevector(v));
  def(interp, "macro?", 1, 1, ([v]) => v instanceof Macro);
  def(interp, "type-of", 1, 1, ([v]) => intern(typeName(v)));
  installControl(interp);
  installExceptions(interp);
  installSystem(interp);
}
function installAccessors(interp) {
  const combos = [];
  const build = (prefix, depth) => {
    if (depth === 0) {
      combos.push(prefix);
      return;
    }
    build(prefix + "a", depth - 1);
    build(prefix + "d", depth - 1);
  };
  for (let depth = 2; depth <= 4; depth++) {
    build("", depth);
  }
  for (const combo of combos) {
    const name = `c${combo}r`;
    def(interp, name, 1, 1, ([v]) => {
      let cur = v;
      for (let i = combo.length - 1; i >= 0; i--) {
        cur = expectPair(cur, name);
        cur = combo[i] === "a" ? cur.car : cur.cdr;
      }
      return cur;
    });
  }
}
function memberImpl(args, compare, who) {
  const [obj, lst, maybeCompare] = args;
  let cur = lst;
  const seen = new Set();
  while (isPair(cur)) {
    if (seen.has(cur)) throw new SchemeError(`${who}: circular list`, [lst]);
    seen.add(cur);
    const hit = maybeCompare !== undefined
      ? compare(obj, cur.car, maybeCompare)
      : compare(obj, cur.car);
    if (hit) return cur;
    cur = cur.cdr;
  }
  if (!isNil(cur)) throw new SchemeError(`${who}: improper list`, [lst]);
  return false;
}
function assocImpl(args, compare, who) {
  const [obj, alist, maybeCompare] = args;
  for (const entry of listToArray(alist, who)) {
    expectPair(entry, who);
    const hit = maybeCompare !== undefined
      ? compare(obj, entry.car, maybeCompare)
      : compare(obj, entry.car);
    if (hit) return entry;
  }
  return false;
}
function installMembership(interp) {
  def(interp, "memq", 2, 2, (args) => memberImpl(args, eq, "memq"));
  def(interp, "memv", 2, 2, (args) => memberImpl(args, eqv, "memv"));
  defCPS(interp, "member", 2, 3, (args, i2, k) => {
    if (args.length === 2) {
      return k(memberImpl(args, equal, "member"));
    }
    return memberWithCompare(i2, args[0], args[1], args[2], k);
  });
  def(interp, "assq", 2, 2, (args) => assocImpl(args, eq, "assq"));
  def(interp, "assv", 2, 2, (args) => assocImpl(args, eqv, "assv"));
  defCPS(interp, "assoc", 2, 3, (args, i2, k) => {
    if (args.length === 2) {
      return k(assocImpl(args, equal, "assoc"));
    }
    return assocWithCompare(i2, args[0], args[1], args[2], k);
  });
}
function memberWithCompare(interp, obj, lst, compare, k) {
  const step = (cur) => () => {
    if (isNil(cur)) return k(false);
    expectPair(cur, "member");
    return applyProc(interp, compare, [obj, cur.car], (hit) => () =>
      singleValue(hit, "member compare") !== false ? k(cur) : step(cur.cdr)());
  };
  return step(lst);
}
function assocWithCompare(interp, obj, alist, compare, k) {
  const entries = listToArray(alist, "assoc");
  const step = (index) => () => {
    if (index >= entries.length) return k(false);
    const entry = expectPair(entries[index], "assoc");
    return applyProc(interp, compare, [obj, entry.car], (hit) => () =>
      singleValue(hit, "assoc compare") !== false ? k(entry) : step(index + 1)());
  };
  return step(0);
}
function installControl(interp) {
  const callCC = (args, i2, k) => {
    const proc = args[0];
    const continuation = new ContinuationProc(k, i2.winders.slice());
    return applyProc(i2, proc, [continuation], k);
  };
  defCPS(interp, "call-with-current-continuation", 1, 1, callCC);
  defCPS(interp, "call/cc", 1, 1, callCC);
  defCPS(interp, "values", 0, Infinity, (args, i2, k) =>
    k(args.length === 1 ? args[0] : new Values(args)));
  defCPS(interp, "call-with-values", 2, 2, (args, i2, k) => {
    const [producer, consumer] = args;
    return applyProc(i2, producer, [], (produced) => () =>
      applyProc(i2, consumer, valuesToArray(produced), k));
  });
  defCPS(interp, "apply", 2, Infinity, (args, i2, k) => {
    const proc = args[0];
    const last = listToArray(args[args.length - 1], "apply");
    const all = [...args.slice(1, -1), ...last];
    return applyProc(i2, proc, all, k);
  });
  defCPS(interp, "dynamic-wind", 3, 3, (args, i2, k) => {
    const [before, thunk, after] = args;
    const winder = { before, after };
    return applyDynamicWind(i2, winder,
      (kk) => applyProc(i2, thunk, [], kk), k);
  });
  defCPS(interp, "make-parameter", 1, 2, (args, i2, k) => {
    const converter = args.length > 1 ? args[1] : null;
    if (converter === null) {
      return k(new Parameter(args[0], null));
    }
    return applyProc(i2, converter, [args[0]], (converted) => () =>
      k(new Parameter(singleValue(converted, "parameter converter"), converter)));
  });
  def(interp, "parameter?", 1, 1, ([v]) => v instanceof Parameter);
  def(interp, "make-promise", 1, 1, ([thunk]) => {
    if (thunk instanceof Promise) return thunk;
    return new Promise(thunk, false);
  });
  def(interp, "make-lazy-promise", 1, 1, ([thunk]) => new Promise(thunk, true));
  def(interp, "promise?", 1, 1, ([v]) => v instanceof Promise);
  defCPS(interp, "force", 1, 1, (args, i2, k) => forcePromise(i2, args[0], k));
}
export function forcePromise(interp, promise, k) {
  if (!(promise instanceof Promise)) {
    return k(promise);
  }
  if (promise.done) {
    return k(promise.value);
  }
  if (promise.forcing) {
    throw new SchemeError("force: circular promise", [promise]);
  }
  promise.forcing = true;
  return applyProc(interp, promise.thunk, [], (value) => () => {
    const resolved = singleValue(value, "promise");
    if (promise.lazy && resolved instanceof Promise) {
      promise.forcing = false;
      return forcePromise(interp, resolved, (inner) => () => {
        promise.done = true;
        promise.value = inner;
        promise.thunk = null;
        return k(inner);
      });
    }
    promise.done = true;
    promise.value = resolved;
    promise.thunk = null;
    promise.forcing = false;
    return k(resolved);
  });
}
function installExceptions(interp) {
  defCPS(interp, "with-exception-handler", 2, 2, (args, i2, k) => {
    const [handler, thunk] = args;
    const saved = i2.handlers;
    i2.handlers = [...saved, handler];
    return applyProc(i2, thunk, [], (value) => () => {
      i2.handlers = saved;
      return k(value);
    });
  });
  defCPS(interp, "raise", 1, 1, (args, i2, k) => raiseScheme(i2, args[0], false, k));
  defCPS(interp, "raise-continuable", 1, 1, (args, i2, k) =>
    raiseScheme(i2, args[0], true, k));
  defCPS(interp, "error", 1, Infinity, (args, i2, k) => {
    const message = isString(args[0]) ? args[0].toString() : writeDatum(args[0]);
    const err = new SchemeError(message, args.slice(1));
    return raiseScheme(i2, err, false, k);
  });
  def(interp, "error-object?", 1, 1, ([v]) => v instanceof SchemeError);
  def(interp, "error-object-message", 1, 1, ([v]) => {
    if (!(v instanceof SchemeError)) {
      throw new SchemeError("error-object-message: not an error object", [v]);
    }
    return new SchemeString(v.message);
  });
  def(interp, "error-object-irritants", 1, 1, ([v]) => {
    if (!(v instanceof SchemeError)) {
      throw new SchemeError("error-object-irritants: not an error object", [v]);
    }
    return arrayToList(v.irritants);
  });
  def(interp, "read-error?", 1, 1, ([v]) => v instanceof SchemeError && v.kind === "read");
  def(interp, "file-error?", 1, 1, ([v]) => v instanceof SchemeError && v.kind === "file");
}
function installSystem(interp) {
  defCPS(interp, "eval", 1, 2, (args, i2, k) => {
    const env = args.length > 1 ? args[1] : i2.globalEnv;
    if (!(env instanceof Env)) {
      throw new SchemeError("eval: not an environment", [env]);
    }
    return evalC(i2, args[0], env, k);
  });
  def(interp, "interaction-environment", 0, 0, (args, i2) => i2.globalEnv);
  def(interp, "scheme-report-environment", 0, 1, (args, i2) =>
    i2.makeEnvironment ? i2.makeEnvironment("report") : i2.globalEnv);
  def(interp, "null-environment", 0, 1, (args, i2) =>
    i2.makeEnvironment ? i2.makeEnvironment("null") : new Env(null, "null"));
  def(interp, "environment", 0, Infinity, (args, i2) =>
    i2.makeEnvironment ? i2.makeEnvironment("report") : i2.globalEnv);
  defCPS(interp, "load", 1, 2, (args, i2, k) => {
    const path = args[0].toString();
    if (!i2.virtualFS.has(path)) {
      const err = new SchemeError(`load: no such file: ${path}`, [args[0]]);
      err.kind = "file";
      throw err;
    }
    const env = args.length > 1 ? args[1] : i2.globalEnv;
    const forms = parseAll(i2.virtualFS.get(path));
    const step = (index) => () => {
      if (index >= forms.length) return k(VOID);
      return evalC(i2, forms[index], env, () => step(index + 1));
    };
    return step(0);
  });
  def(interp, "features", 0, 0, (args, i2) =>
    arrayToList(Array.from(i2.features).map((f) => intern(f))));
  def(interp, "command-line", 0, 0, (args, i2) =>
    arrayToList(i2.commandLine.map((s) => new SchemeString(s))));
  def(interp, "get-environment-variable", 1, 1, (args, i2) => {
    const value = i2.environmentVars.get(args[0].toString());
    return value === undefined ? false : new SchemeString(value);
  });
  def(interp, "get-environment-variables", 0, 0, (args, i2) =>
    arrayToList(Array.from(i2.environmentVars.entries()).map(([name, value]) =>
      cons(new SchemeString(name), new SchemeString(value)))));
  def(interp, "exit", 0, 1, (args) => {
    throw new ExitException(args.length > 0 ? args[0] : true);
  });
  def(interp, "emergency-exit", 0, 1, (args) => {
    throw new ExitException(args.length > 0 ? args[0] : true);
  });
  def(interp, "current-second", 0, 0, () => Date.now() / 1000);
  def(interp, "current-jiffy", 0, 0, () => Math.floor(performance.now()));
  def(interp, "jiffies-per-second", 0, 0, () => 1000);
  def(interp, "scheme-implementation-name", 0, 0, () => new SchemeString("PawScheme"));
  def(interp, "scheme-implementation-version", 0, 0, () => new SchemeString("24.0"));
  def(interp, "bound?", 1, 1, (args, i2) => {
    expectSymbol(args[0], "bound?");
    return i2.globalEnv.isBound(args[0]);
  });
  def(interp, "global-value", 1, 1, (args, i2) => {
    expectSymbol(args[0], "global-value");
    return i2.globalEnv.get(args[0]);
  });
  def(interp, "environment-bindings", 0, 1, (args, i2) => {
    const env = args.length > 0 ? args[0] : i2.globalEnv;
    return arrayToList(env.allNames().map((name) => intern(name)));
  });
}
export { Pair, list };
