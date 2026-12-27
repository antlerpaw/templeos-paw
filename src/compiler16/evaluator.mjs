import {
  PawArray, assembleCells, charVector, depthOf, emptyVector, indexAssign,
  indexSelect, mapElements, matchArrays, reshape, scalar, sliceAlongAxis,
  splitCells, tallyOf, vector,
} from "./array.mjs";
import {
  domainError, indexError, lengthError, limitError, rankError, valueError,
  wrapError,
} from "./errors.mjs";
import { formatValue, formatWithSpec } from "./formatter.mjs";
import { parse, statementToString } from "./parser.mjs";
import {
  IDENTITY_ELEMENTS, applyPrimitiveDyadic, applyPrimitiveMonadic,
  fromMajorCells, majorCells,
} from "./primitives.mjs";

// PawAPL evaluator: right-to-left phrase evaluation, dfns with ⍺/⍵/∇,
// trains (hooks and forks), operators (reduce, scan, each, rank, power,
// atop, over, under, commute, outer and inner product), control
// structures, guards, labels and → branching, system names ⎕IO ⎕PP
// ⎕CT ⎕RL ⎕TS and system functions ⎕UCS ⎕JSON ⎕EX ⎕NC ⎕CR ⎕DL.
export function isFunctionValue(value) {
  return Boolean(value) && typeof value === "object" && value.__pawFunction === true;
}

export function makePrimFunction(glyph, axis = null) {
  return { __pawFunction: true, kind: "prim", glyph, axis };
}

export function makeDfnFunction(body, env, name = null) {
  return { __pawFunction: true, kind: "dfn", body, env, name };
}

export function makeDerivedFunction(op, left, right, axis = null) {
  return { __pawFunction: true, kind: "derived", op, left, right, axis };
}

export function makeTrainFunction(fns) {
  return { __pawFunction: true, kind: "train", fns };
}

export function makeBuiltinFunction(name, monadic, dyadic = null) {
  return { __pawFunction: true, kind: "builtin", name, monadic, dyadic };
}

export function functionToString(fn) {
  if (!isFunctionValue(fn)) return String(fn);
  switch (fn.kind) {
    case "prim":
      return fn.glyph + (fn.axis === null ? "" : "[" + fn.axis + "]");
    case "dfn":
      return "{" + fn.body.map(statementToString).join(" ⋄ ") + "}";
    case "tradfn":
      return "∇" + fn.name + "∇";
    case "derived": {
      const right = fn.right === null || fn.right === undefined
        ? ""
        : isFunctionValue(fn.right)
          ? functionToString(fn.right)
          : formatValue(fn.right);
      return functionToString(fn.left) + fn.op + right;
    }
    case "train":
      return "(" + fn.fns.map(functionToString).join(" ") + ")";
    case "builtin":
      return fn.name;
    case "axis":
      return functionToString(fn.fn) + "[" + fn.axis + "]";
    default:
      return "function";
  }
}

const UNDEFINED = Symbol("paw-undefined");

export class Env {
  constructor(workspace, parent = null) {
    this.workspace = workspace;
    this.parent = parent;
    this.vars = new Map();
  }
  lookup(name) {
    let env = this;
    while (env) {
      if (env.vars.has(name)) {
        const value = env.vars.get(name);
        if (value === UNDEFINED) break;
        return value;
      }
      env = env.parent;
    }
    return undefined;
  }
  has(name) {
    return this.lookup(name) !== undefined;
  }
  define(name, value) {
    this.vars.set(name, value);
    return value;
  }
  erase(name) {
    let env = this;
    while (env) {
      if (env.vars.delete(name)) return true;
      env = env.parent;
    }
    return false;
  }
  names() {
    const seen = new Set();
    let env = this;
    while (env) {
      for (const name of env.vars.keys()) seen.add(name);
      env = env.parent;
    }
    return [...seen];
  }
}

export class Workspace {
  constructor(options = {}) {
    this.io = options.io ?? 1;
    this.pp = options.pp ?? 10;
    this.pw = options.pw ?? 80;
    this.ct = options.ct ?? 1e-14;
    this.rl = options.seed ?? 123456789;
    this.output = [];
    this.inputQueue = (options.input ?? []).slice();
    this.startedAt = Date.now();
    this.globalEnv = new Env(this, null);
    installAliases(this.globalEnv);
  }
  random() {
    // mulberry32: small, fast, seedable through ⎕RL.
    this.rl = (this.rl + 0x6d2b79f5) | 0;
    let t = this.rl;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  setSeed(seed) {
    this.rl = seed | 0;
  }
  print(text) {
    this.output.push(String(text));
  }
  takeOutput() {
    const out = this.output;
    this.output = [];
    return out;
  }
}

export function createWorkspace(options = {}) {
  return new Workspace(options);
}

const ALIASES = [
  ["iota", "⍳"], ["rho", "⍴"], ["take", "↑"], ["drop", "↓"],
  ["reverse", "⌽"], ["revfirst", "⊖"], ["transpose", "⍉"],
  ["gradeup", "⍋"], ["gradedown", "⍒"], ["member", "∈"],
  ["unique", "∪"], ["enclose", "⊂"], ["disclose", "⊃"],
  ["depth", "≡"], ["tally", "≢"], ["ravel", ","], ["table", "⍪"],
  ["sortup", "⍁"], ["sortdown", "⍂"], ["where", "⍸"],
  ["find", "⍷"], ["execute", "⍎"], ["format", "⍕"],
  ["decode", "⊥"], ["encode", "⊤"], ["pick", "⊃"],
];

export function installAliases(env) {
  for (const [name, glyph] of ALIASES) {
    env.define(name, makePrimFunction(glyph));
  }
}

class ReturnSignal {
  constructor(value, hasValue) {
    this.value = value;
    this.hasValue = hasValue;
  }
}
class LeaveSignal {}
class ContinueSignal {}

function primitiveContext(env) {
  const ws = env.workspace;
  return {
    get io() { return ws.io; },
    get ct() { return ws.ct; },
    get pp() { return ws.pp; },
    random: () => ws.random(),
    execute: (source) => {
      const result = evaluate(source, env);
      return result.hasValue && !isFunctionValue(result.value)
        ? result.value
        : emptyVector(0);
    },
    format: (value) => formatValue(value, { pp: ws.pp }),
    formatSpec: (spec, value) => formatWithSpec(spec, value, ws.pp),
  };
}

export function applyFunction(fn, alpha, omega, hasAlpha, env, position = null) {
  try {
    return applyFunctionInner(fn, alpha, omega, hasAlpha, env, position);
  } catch (error) {
    throw wrapError(error, position);
  }
}

function applyFunctionInner(fn, alpha, omega, hasAlpha, env, position) {
  if (!isFunctionValue(fn)) {
    throw valueError("attempt to apply a non-function", position);
  }
  const ctx = primitiveContext(env);
  switch (fn.kind) {
    case "prim":
      return hasAlpha
        ? applyPrimitiveDyadic(fn.glyph, alpha, omega, ctx, fn.axis)
        : applyPrimitiveMonadic(fn.glyph, omega, ctx, fn.axis);
    case "builtin": {
      const impl = hasAlpha ? fn.dyadic : fn.monadic;
      if (!impl) {
        throw domainError(
          fn.name + " has no " + (hasAlpha ? "dyadic" : "monadic") + " meaning",
          position,
        );
      }
      return impl(env, alpha, omega);
    }
    case "dfn":
      return callDfn(fn, alpha, omega, hasAlpha, position);
    case "tradfn":
      return callTradfn(fn, alpha, omega, hasAlpha, position);
    case "derived":
      return applyDerived(fn, alpha, omega, hasAlpha, env, position);
    case "train":
      return applyTrain(fn.fns, alpha, omega, hasAlpha, env, position);
    case "axis": {
      const inner = fn.fn;
      if (inner.kind === "prim") {
        return hasAlpha
          ? applyPrimitiveDyadic(inner.glyph, alpha, omega, ctx, fn.axis)
          : applyPrimitiveMonadic(inner.glyph, omega, ctx, fn.axis);
      }
      if (inner.kind === "derived") {
        return applyDerived(
          { ...inner, axis: fn.axis }, alpha, omega, hasAlpha, env, position,
        );
      }
      throw domainError("axis specification needs a primitive or derived function", position);
    }
    default:
      throw valueError("unknown function kind " + fn.kind, position);
  }
}

function callDfn(fn, alpha, omega, hasAlpha, position) {
  const env = new Env(fn.env.workspace, fn.env);
  env.define("⍵", omega);
  if (hasAlpha) env.define("⍺", alpha);
  env.define("∇", fn);
  if (fn.operands) {
    if (fn.operands.left !== undefined) env.define("⍺⍺", fn.operands.left);
    if (fn.operands.right !== undefined) env.define("⍵⍵", fn.operands.right);
  }
  try {
    const result = executeStatements(fn.body, env);
    if (result.hasValue) return result.value;
    return emptyVector(0);
  } catch (error) {
    if (error instanceof ReturnSignal) {
      return error.hasValue ? error.value : emptyVector(0);
    }
    throw wrapError(error, position);
  }
}

function callTradfn(fn, alpha, omega, hasAlpha, position) {
  const env = new Env(fn.env.workspace, fn.env);
  if (fn.right) env.define(fn.right, omega);
  if (fn.left) {
    if (!hasAlpha) throw valueError(fn.name + " needs a left argument", position);
    env.define(fn.left, alpha);
  }
  for (const local of fn.locals) env.define(local, UNDEFINED);
  if (fn.result) env.define(fn.result, UNDEFINED);
  env.define("∇", fn);
  env.define(fn.name, fn);
  try {
    const result = executeStatements(fn.body, env);
    if (fn.result) {
      const value = env.lookup(fn.result);
      if (value === undefined) {
        throw valueError("traditional function " + fn.name + " set no result", position);
      }
      return value;
    }
    return result.hasValue ? result.value : emptyVector(0);
  } catch (error) {
    if (error instanceof ReturnSignal) {
      if (fn.result) {
        const value = env.lookup(fn.result);
        if (value !== undefined) return value;
      }
      return error.hasValue ? error.value : emptyVector(0);
    }
    throw wrapError(error, position);
  }
}

export function applyTrain(fns, alpha, omega, hasAlpha, env, position) {
  if (fns.length === 1) {
    return applyFunction(fns[0], alpha, omega, hasAlpha, env, position);
  }
  if (fns.length === 2) {
    // Hook: (f g)⍵ = ⍵ f (g ⍵) ; ⍺(f g)⍵ = ⍺ f (g ⍵)
    const right = applyFunction(fns[1], null, omega, false, env, position);
    return applyFunction(fns[0], hasAlpha ? alpha : omega, right, true, env, position);
  }
  if (fns.length % 2 === 0) {
    const rest = makeTrainFunction(fns.slice(1));
    return applyTrain([fns[0], rest], alpha, omega, hasAlpha, env, position);
  }
  // Fork: (f g h)⍵ = (f ⍵) g (h ⍵) ; dyadic shares both arguments.
  const left = applyFunction(fns[0], alpha, omega, hasAlpha, env, position);
  const rightFn = fns.length === 3
    ? fns[2]
    : makeTrainFunction(fns.slice(2));
  const right = applyFunction(rightFn, alpha, omega, hasAlpha, env, position);
  return applyFunction(fns[1], left, right, true, env, position);
}

function inverseFunction(fn, position) {
  if (fn.kind === "prim") {
    const inverses = {
      "-": "-", "÷": "÷", "⌽": "⌽", "⊖": "⊖", "⍉": "⍉",
      "~": "~", "+": "+", "*": "⍟", "⍟": "*", "⊂": "⊃", "⊃": "⊂",
      "⌈": "⌊", "⌊": "⌈",
    };
    if (fn.glyph in inverses) return makePrimFunction(inverses[fn.glyph], fn.axis);
  }
  if (fn.kind === "derived" && fn.op === "¨") {
    return makeDerivedFunction("¨", inverseFunction(fn.left, position), null);
  }
  if (fn.kind === "derived" && fn.op === "⍨") {
    return makeDerivedFunction("⍨", inverseFunction(fn.left, position), null);
  }
  throw domainError(
    "no inverse known for " + functionToString(fn), position,
  );
}

function reduceAlongAxis(fn, omega, axis, env, position) {
  const target = omega.isScalar ? reshape([1], omega) : omega;
  const ax = axis ?? target.rank - 1;
  if (ax < 0 || ax >= target.rank) throw rankError("reduce axis out of range", position);
  const length = target.shape[ax];
  const resultShape = target.shape.filter((_, i) => i !== ax);
  if (length === 0) {
    let identity = null;
    if (fn.kind === "prim" && IDENTITY_ELEMENTS.has(fn.glyph)) {
      identity = IDENTITY_ELEMENTS.get(fn.glyph);
    }
    if (identity === null || identity === undefined) {
      throw domainError(
        "reduce of an empty axis needs an identity element for " +
          functionToString(fn),
        position,
      );
    }
    const total = resultShape.reduce((a, b) => a * b, 1);
    return new PawArray(resultShape, new Array(total).fill(identity), 0);
  }
  let accumulator = sliceAlongAxis(target, ax, length - 1);
  for (let i = length - 2; i >= 0; i--) {
    const cell = sliceAlongAxis(target, ax, i);
    accumulator = applyFunction(fn, cell, accumulator, true, env, position);
  }
  return accumulator;
}

function scanAlongAxis(fn, omega, axis, env, position) {
  const target = omega.isScalar ? reshape([1], omega) : omega;
  const ax = axis ?? target.rank - 1;
  if (ax < 0 || ax >= target.rank) throw rankError("scan axis out of range", position);
  const length = target.shape[ax];
  const prefixes = [];
  for (let end = 1; end <= length; end++) {
    const prefix = slicePrefix(target, ax, end);
    prefixes.push(reduceAlongAxis(fn, prefix, ax, env, position));
  }
  if (prefixes.length === 0) return target.clone();
  // Stack prefixes back along the scanned axis.
  const cellShape = prefixes[0].shape;
  const uniform = prefixes.every((p) => p.shape.join(",") === cellShape.join(","));
  if (!uniform) {
    return vector(prefixes);
  }
  // cellShape is target shape without ax; rebuild full shape.
  const fullShape = [];
  let cursor = 0;
  for (let i = 0; i < target.rank; i++) {
    if (i === ax) fullShape.push(length);
    else fullShape.push(cellShape[cursor++]);
  }
  const data = new Array(fullShape.reduce((a, b) => a * b, 1));
  prefixes.forEach((prefix, index) => {
    placeSlice(data, fullShape, ax, index, prefix);
  });
  return new PawArray(fullShape, data, target.proto);
}

function slicePrefix(arr, axis, end) {
  const indices = arr.shape.map((length, i) => {
    const count = i === axis ? end : length;
    return vector(Array.from({ length: count }, (_, k) => k));
  });
  return indexSelect(arr, indices);
}

function placeSlice(data, shape, axis, index, slice) {
  const strides = [];
  let stride = 1;
  for (let i = shape.length - 1; i >= 0; i--) {
    strides[i] = stride;
    stride *= shape[i];
  }
  const sliceShape = shape.filter((_, i) => i !== axis);
  const total = sliceShape.reduce((a, b) => a * b, 1);
  for (let flat = 0; flat < total; flat++) {
    const coords = [];
    let rest = flat;
    for (let i = sliceShape.length - 1; i >= 0; i--) {
      coords[i] = sliceShape[i] === 0 ? 0 : rest % sliceShape[i];
      rest = Math.floor(rest / Math.max(1, sliceShape[i]));
    }
    coords.splice(axis, 0, index);
    let dst = 0;
    for (let i = 0; i < coords.length; i++) dst += coords[i] * strides[i];
    data[dst] = slice.data[flat];
  }
}

function eachApply(fn, alpha, omega, hasAlpha, env, position) {
  const elementValue = (x) => (x instanceof PawArray ? x : scalar(x));
  const unwrap = (result) =>
    result.isScalar && !(result.data[0] instanceof PawArray)
      ? result.data[0]
      : result;
  if (!hasAlpha) {
    if (omega.isScalar) {
      return applyFunction(fn, null, elementValue(omega.data[0]), false, env, position);
    }
    const data = omega.data.map((x) =>
      unwrap(applyFunction(fn, null, elementValue(x), false, env, position)));
    return new PawArray(omega.shape, data, omega.proto);
  }
  if (alpha.isScalar && omega.isScalar) {
    return applyFunction(
      fn, elementValue(alpha.data[0]), elementValue(omega.data[0]), true, env, position,
    );
  }
  if (alpha.isScalar) {
    const a = elementValue(alpha.data[0]);
    const data = omega.data.map((x) =>
      unwrap(applyFunction(fn, a, elementValue(x), true, env, position)));
    return new PawArray(omega.shape, data, omega.proto);
  }
  if (omega.isScalar) {
    const b = elementValue(omega.data[0]);
    const data = alpha.data.map((x) =>
      unwrap(applyFunction(fn, elementValue(x), b, true, env, position)));
    return new PawArray(alpha.shape, data, alpha.proto);
  }
  if (alpha.shape.join(",") !== omega.shape.join(",")) {
    throw lengthError("each: shape mismatch", position);
  }
  const data = alpha.data.map((x, i) =>
    unwrap(applyFunction(
      fn, elementValue(x), elementValue(omega.data[i]), true, env, position,
    )));
  return new PawArray(alpha.shape, data, alpha.proto);
}

function rankApply(fn, rankSpec, alpha, omega, hasAlpha, env, position) {
  const spec = rankSpec.data.map((x) => {
    if (typeof x !== "number") throw domainError("⍤ rank must be numeric", position);
    return x;
  });
  let monadicRank;
  let leftRank;
  let rightRank;
  if (spec.length === 1) {
    monadicRank = leftRank = rightRank = spec[0];
  } else if (spec.length === 2) {
    [leftRank, rightRank] = spec;
    monadicRank = rightRank;
  } else if (spec.length === 3) {
    [monadicRank, leftRank, rightRank] = spec;
  } else {
    throw lengthError("⍤ rank operand must have 1, 2 or 3 elements", position);
  }
  const normalize = (rank, arr) => {
    if (rank === Infinity) return arr.rank;
    if (rank < 0) return Math.max(0, arr.rank + rank);
    return Math.min(rank, arr.rank);
  };
  if (!hasAlpha) {
    const cellRank = normalize(monadicRank, omega);
    const { frameShape, cells } = splitCells(omega, cellRank);
    const results = cells.map((cell) =>
      applyFunction(fn, null, cell, false, env, position));
    return assembleCells(frameShape, results, omega.proto);
  }
  const left = splitCells(alpha, normalize(leftRank, alpha));
  const right = splitCells(omega, normalize(rightRank, omega));
  const frameShape = agreeFrames(left.frameShape, right.frameShape, position);
  const frameSize = frameShape.reduce((a, b) => a * b, 1);
  const pickCell = (split, index) => {
    if (split.cells.length === frameSize) return split.cells[index];
    if (split.cells.length === 1) return split.cells[0];
    // Prefix frame: repeat each cell over the remaining frame axes.
    const repeat = frameSize / split.cells.length;
    return split.cells[Math.floor(index / repeat)];
  };
  const results = [];
  for (let i = 0; i < frameSize; i++) {
    results.push(applyFunction(
      fn, pickCell(left, i), pickCell(right, i), true, env, position,
    ));
  }
  return assembleCells(frameShape, results, omega.proto);
}

function agreeFrames(a, b, position) {
  if (a.join(",") === b.join(",")) return a;
  const isPrefix = (short, long) =>
    short.length <= long.length && short.every((d, i) => d === long[i]);
  if (isPrefix(a, b)) return b;
  if (isPrefix(b, a)) return a;
  throw lengthError(
    "rank operator frame mismatch: " + a.join(" ") + " vs " + b.join(" "),
    position,
  );
}

function outerProduct(fn, alpha, omega, env, position) {
  const shape = [...alpha.shape, ...omega.shape];
  const data = [];
  const elementValue = (x) => (x instanceof PawArray ? x : scalar(x));
  for (const a of alpha.data.length ? alpha.data : [alpha.proto]) {
    for (const b of omega.data.length ? omega.data : [omega.proto]) {
      const result = applyFunction(
        fn, elementValue(a), elementValue(b), true, env, position,
      );
      data.push(
        result.isScalar && !(result.data[0] instanceof PawArray)
          ? result.data[0]
          : result,
      );
    }
  }
  if (alpha.size === 0 || omega.size === 0) {
    return new PawArray(shape, [], 0);
  }
  return new PawArray(shape, data, 0);
}

function innerProduct(f, g, alpha, omega, env, position) {
  const left = alpha.isScalar ? reshape([1], alpha) : alpha;
  const right = omega.isScalar ? reshape([1], omega) : omega;
  const inner = left.shape[left.rank - 1];
  if (inner !== right.shape[0]) {
    throw lengthError(
      "inner product length mismatch: " + inner + " vs " + right.shape[0],
      position,
    );
  }
  const leftFrame = left.shape.slice(0, -1);
  const rightFrame = right.shape.slice(1);
  const resultShape = [...leftFrame, ...rightFrame];
  const leftCells = splitCells(left, 1).cells;
  const rightCells = [];
  const rightCount = rightFrame.reduce((a, b) => a * b, 1);
  for (let i = 0; i < rightCount; i++) {
    const coords = [];
    let rest = i;
    for (let axis = rightFrame.length - 1; axis >= 0; axis--) {
      coords[axis] = rest % rightFrame[axis];
      rest = Math.floor(rest / rightFrame[axis]);
    }
    const column = [];
    for (let k = 0; k < inner; k++) {
      column.push(right.at([k, ...coords]));
    }
    rightCells.push(vector(column));
  }
  const results = [];
  for (const a of leftCells.length ? leftCells : [vector([])]) {
    for (const b of rightCells.length ? rightCells : [vector([])]) {
      const products = [];
      for (let k = 0; k < inner; k++) {
        products.push(applyFunction(
          g,
          a.data[k] instanceof PawArray ? a.data[k] : scalar(a.data[k]),
          b.data[k] instanceof PawArray ? b.data[k] : scalar(b.data[k]),
          true, env, position,
        ));
      }
      if (products.length === 0) {
        if (f.kind === "prim" && IDENTITY_ELEMENTS.has(f.glyph)) {
          results.push(scalar(IDENTITY_ELEMENTS.get(f.glyph)));
        } else {
          throw domainError("inner product over empty axis needs identity", position);
        }
      } else {
        let acc = products[products.length - 1];
        for (let k = products.length - 2; k >= 0; k--) {
          acc = applyFunction(f, products[k], acc, true, env, position);
        }
        results.push(acc);
      }
    }
  }
  return assembleCells(resultShape, results, 0);
}

function powerApply(fn, right, alpha, omega, hasAlpha, env, position) {
  if (isFunctionValue(right)) {
    let current = omega;
    for (let iteration = 0; iteration < 10000; iteration++) {
      const next = applyFunction(fn, alpha, current, hasAlpha, env, position);
      const done = applyFunction(right, current, next, true, env, position);
      current = next;
      if (truthy(done, position)) return current;
    }
    throw limitError("⍣ iteration limit reached", position);
  }
  const count = right.size === 1 ? right.first() : null;
  if (typeof count !== "number" || !Number.isInteger(count)) {
    throw domainError("⍣ needs an integer count or a condition function", position);
  }
  let current = omega;
  if (count >= 0) {
    for (let i = 0; i < count; i++) {
      current = applyFunction(fn, alpha, current, hasAlpha, env, position);
    }
    return current;
  }
  const inverse = inverseFunction(fn, position);
  for (let i = 0; i < -count; i++) {
    current = applyFunction(inverse, alpha, current, hasAlpha, env, position);
  }
  return current;
}

function applyDerived(fn, alpha, omega, hasAlpha, env, position) {
  const left = fn.left;
  switch (fn.op) {
    case "/":
      if (hasAlpha) throw domainError("reduce is monadic", position);
      return reduceAlongAxis(left, omega, fn.axis, env, position);
    case "⌿":
      if (hasAlpha) throw domainError("reduce first is monadic", position);
      return reduceAlongAxis(left, omega, fn.axis ?? 0, env, position);
    case "\\":
      if (hasAlpha) throw domainError("scan is monadic", position);
      return scanAlongAxis(left, omega, fn.axis, env, position);
    case "⍀":
      if (hasAlpha) throw domainError("scan first is monadic", position);
      return scanAlongAxis(left, omega, fn.axis ?? 0, env, position);
    case "¨":
      return eachApply(left, alpha, omega, hasAlpha, env, position);
    case "⍨":
      if (hasAlpha) return applyFunction(left, omega, alpha, true, env, position);
      return applyFunction(left, omega, omega, true, env, position);
    case "⍤":
      return rankApply(left, fn.right, alpha, omega, hasAlpha, env, position);
    case "⍣":
      return powerApply(left, fn.right, alpha, omega, hasAlpha, env, position);
    case "∘": {
      const inner = applyFunction(fn.right, alpha, omega, hasAlpha, env, position);
      return applyFunction(left, null, inner, false, env, position);
    }
    case "⍥": {
      if (!hasAlpha) {
        const inner = applyFunction(fn.right, null, omega, false, env, position);
        return applyFunction(left, null, inner, false, env, position);
      }
      const a = applyFunction(fn.right, null, alpha, false, env, position);
      const b = applyFunction(fn.right, null, omega, false, env, position);
      return applyFunction(left, a, b, true, env, position);
    }
    case "⍢": {
      const inverse = inverseFunction(fn.right, position);
      if (!hasAlpha) {
        const inner = applyFunction(fn.right, null, omega, false, env, position);
        const middle = applyFunction(left, null, inner, false, env, position);
        return applyFunction(inverse, null, middle, false, env, position);
      }
      const a = applyFunction(fn.right, null, alpha, false, env, position);
      const b = applyFunction(fn.right, null, omega, false, env, position);
      const middle = applyFunction(left, a, b, true, env, position);
      return applyFunction(inverse, null, middle, false, env, position);
    }
    case "∘.":
      if (!hasAlpha) throw domainError("outer product is dyadic", position);
      return outerProduct(fn.right, alpha, omega, env, position);
    case ".":
      if (!hasAlpha) throw domainError("inner product is dyadic", position);
      return innerProduct(left, fn.right, alpha, omega, env, position);
    default:
      throw domainError("unknown operator " + fn.op, position);
  }
}

export function truthy(value, position = null) {
  if (isFunctionValue(value)) throw domainError("function used as a condition", position);
  if (value.size !== 1) {
    throw lengthError("condition must be a single boolean", position);
  }
  const x = value.first();
  if (x === 1) return true;
  if (x === 0) return false;
  throw domainError("condition must be 0 or 1, got " + String(x), position);
}

// --- System names and functions -------------------------------------------
const SYSTEM_FUNCTIONS = new Set(["⎕UCS", "⎕JSON", "⎕EX", "⎕NC", "⎕CR", "⎕DL", "⎕FMT"]);

function systemFunction(name) {
  switch (name) {
    case "⎕UCS":
      return makeBuiltinFunction(
        "⎕UCS",
        (env, alpha, omega) => mapElements(omega, (x) => {
          if (typeof x !== "string") throw domainError("⎕UCS needs characters");
          return x.codePointAt(0);
        }),
        (env, alpha, omega) => mapElements(omega, (x) => {
          if (typeof x !== "number") throw domainError("⎕UCS needs code points");
          return String.fromCodePoint(x);
        }),
      );
    case "⎕JSON":
      return makeBuiltinFunction(
        "⎕JSON",
        (env, alpha, omega) => charVector(JSON.stringify(arrayToJson(omega))),
        (env, alpha, omega) => {
          const mode = alpha.data.join("");
          if (mode !== "decode") throw domainError("⎕JSON left argument must be 'decode'");
          return jsonToArray(JSON.parse(omega.data.join("")));
        },
      );
    case "⎕EX":
      return makeBuiltinFunction("⎕EX", (env, alpha, omega) =>
        scalar(env.erase(omega.data.join("")) ? 1 : 0));
    case "⎕NC":
      return makeBuiltinFunction("⎕NC", (env, alpha, omega) => {
        const value = env.lookup(omega.data.join(""));
        if (value === undefined) return scalar(0);
        return scalar(isFunctionValue(value) ? 3 : 2);
      });
    case "⎕CR":
      return makeBuiltinFunction("⎕CR", (env, alpha, omega) => {
        const value = env.lookup(omega.data.join(""));
        if (value === undefined) throw valueError("⎕CR: undefined name");
        if (isFunctionValue(value)) return charVector(functionToString(value));
        return charVector(formatValue(value, { pp: env.workspace.pp }));
      });
    case "⎕DL":
      return makeBuiltinFunction("⎕DL", (env, alpha, omega) => {
        const seconds = omega.first();
        if (typeof seconds !== "number" || seconds < 0) {
          throw domainError("⎕DL needs a non-negative number of seconds");
        }
        const end = Date.now() + Math.min(seconds, 5) * 1000;
        while (Date.now() < end) {
          // Bounded busy wait; PawAPL is synchronous by design.
        }
        return scalar(seconds);
      });
    case "⎕FMT":
      return makeBuiltinFunction(
        "⎕FMT",
        (env, alpha, omega) => charVector(formatValue(omega, { pp: env.workspace.pp, boxed: true })),
        (env, alpha, omega) => charVector(formatWithSpec(alpha, omega, env.workspace.pp)),
      );
    default:
      return null;
  }
}

export function arrayToJson(value) {
  if (value.isChar && value.rank === 1) return value.data.join("");
  if (value.isScalar) {
    const x = value.data[0];
    return x instanceof PawArray ? arrayToJson(x) : x;
  }
  return majorCells(value).map(arrayToJson);
}

export function jsonToArray(value) {
  if (typeof value === "number") return scalar(value);
  if (typeof value === "string") return charVector(value);
  if (typeof value === "boolean") return scalar(value ? 1 : 0);
  if (value === null) return emptyVector(0);
  if (Array.isArray(value)) {
    if (value.length === 0) return emptyVector(0);
    const parts = value.map(jsonToArray);
    if (parts.every((p) => p.isScalar)) {
      return vector(parts.map((p) => p.data[0]));
    }
    return fromMajorCells(parts, 0);
  }
  throw domainError("⎕JSON cannot convert this JSON value");
}

function getSystemName(name, env, position) {
  const ws = env.workspace;
  switch (name) {
    case "⎕IO": return scalar(ws.io);
    case "⎕PP": return scalar(ws.pp);
    case "⎕PW": return scalar(ws.pw);
    case "⎕CT": return scalar(ws.ct);
    case "⎕RL": return scalar(ws.rl);
    case "⎕TS": {
      const now = new Date();
      return vector([
        now.getFullYear(), now.getMonth() + 1, now.getDate(),
        now.getHours(), now.getMinutes(), now.getSeconds(),
        now.getMilliseconds(),
      ]);
    }
    case "⎕A": return charVector("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    case "⎕D": return charVector("0123456789");
    case "⎕AV": {
      let text = "";
      for (let i = 0; i < 256; i++) text += String.fromCharCode(i);
      return charVector(text);
    }
    case "⎕": {
      const line = ws.inputQueue.shift();
      if (line === undefined) throw valueError("⎕ input: no queued input", position);
      const result = evaluate(line, env);
      return result.hasValue ? result.value : emptyVector(0);
    }
    case "⍞": {
      const line = ws.inputQueue.shift();
      if (line === undefined) throw valueError("⍞ input: no queued input", position);
      return charVector(line);
    }
    default:
      if (SYSTEM_FUNCTIONS.has(name)) return systemFunction(name);
      throw valueError("unknown system name " + name, position);
  }
}

function setSystemName(name, value, env, position) {
  const ws = env.workspace;
  const number = () => {
    if (isFunctionValue(value) || value.size !== 1 || typeof value.first() !== "number") {
      throw domainError(name + " needs a single number", position);
    }
    return value.first();
  };
  switch (name) {
    case "⎕IO": {
      const io = number();
      if (io !== 0 && io !== 1) throw domainError("⎕IO must be 0 or 1", position);
      ws.io = io;
      return value;
    }
    case "⎕PP": {
      const pp = number();
      if (!Number.isInteger(pp) || pp < 1 || pp > 17) {
        throw domainError("⎕PP must be an integer 1..17", position);
      }
      ws.pp = pp;
      return value;
    }
    case "⎕PW":
      ws.pw = Math.max(10, Math.trunc(number()));
      return value;
    case "⎕CT":
      ws.ct = Math.abs(number());
      return value;
    case "⎕RL":
      ws.setSeed(Math.trunc(number()));
      return value;
    case "⎕":
      ws.print(formatValue(value, { pp: ws.pp }));
      return value;
    case "⍞":
      ws.print(value.isChar ? value.data.join("") : formatValue(value, { pp: ws.pp }));
      return value;
    default:
      throw valueError("cannot assign to " + name, position);
  }
}

// --- Phrase evaluation ------------------------------------------------------
export function classifyItem(item, env) {
  switch (item.kind) {
    case "literal":
      return { isFunction: false, value: item.value };
    case "prim":
      return { isFunction: true, fn: makePrimFunction(item.glyph) };
    case "dfn":
      return { isFunction: true, fn: makeDfnFunction(item.body, env) };
    case "name": {
      const value = env.lookup(item.name);
      if (value === undefined) {
        throw valueError("undefined name: " + item.name, item.position);
      }
      return isFunctionValue(value)
        ? { isFunction: true, fn: value }
        : { isFunction: false, value };
    }
    case "sysname": {
      const value = getSystemName(item.name, env, item.position);
      return isFunctionValue(value)
        ? { isFunction: true, fn: value }
        : { isFunction: false, value };
    }
    case "paren": {
      const value = evaluatePhrase(item.phrase, env);
      return isFunctionValue(value)
        ? { isFunction: true, fn: value }
        : { isFunction: false, value };
    }
    case "parenAssign": {
      const result = executeStatement(item.statement, env);
      return { isFunction: false, value: result.value };
    }
    case "derived":
      return { isFunction: true, fn: derivedFromItem(item, env) };
    case "index": {
      const base = classifyItem(item.base, env);
      if (base.isFunction) {
        const axisValue = item.indices.length === 1 && item.indices[0]
          ? evaluatePhrase(item.indices[0], env)
          : null;
        const axis = axisValue === null ? null : axisValue.first();
        if (typeof axis !== "number") {
          throw domainError("axis specification must be a number", item.position);
        }
        const fn = base.fn.kind === "prim"
          ? makePrimFunction(base.fn.glyph, axis - env.workspace.io)
          : { __pawFunction: true, kind: "axis", fn: base.fn, axis: axis - env.workspace.io };
        return { isFunction: true, fn };
      }
      const indices = item.indices.map((phrase) => {
        if (phrase === null) return null;
        const value = evaluatePhrase(phrase, env);
        if (isFunctionValue(value)) throw domainError("index cannot be a function", item.position);
        return mapElements(value, (x) => {
          if (typeof x !== "number") throw domainError("indices must be numeric", item.position);
          return x - env.workspace.io;
        });
      });
      return { isFunction: false, value: indexSelect(base.value, indices) };
    }
    default:
      throw valueError("cannot evaluate item kind " + item.kind, item.position);
  }
}

function derivedFromItem(item, env) {
  if (item.op === "∘." && item.left === null) {
    const right = classifyItem(item.right, env);
    if (!right.isFunction) {
      throw domainError("outer product needs a function on its right", item.position);
    }
    return makeDerivedFunction("∘.", null, right.fn);
  }
  const left = classifyItem(item.left, env);
  if (!left.isFunction) {
    throw domainError(
      "operator " + item.op + " needs a function on its left", item.position,
    );
  }
  let right = null;
  if (item.right) {
    if (["∘", ".", "∘.", "⍥", "⍢"].includes(item.op)) {
      const classified = classifyItem(item.right, env);
      if (!classified.isFunction) {
        throw domainError("operator " + item.op + " needs a function on its right", item.position);
      }
      right = classified.fn;
    } else if (item.op === "⍣") {
      const classified = classifyItem(item.right, env);
      right = classified.isFunction ? classified.fn : classified.value;
    } else {
      // ⍤ rank operand: an array (possibly a strand in parentheses).
      const classified = classifyItem(item.right, env);
      if (classified.isFunction) {
        throw domainError("⍤ rank operand must be an array", item.position);
      }
      right = classified.value;
    }
  }
  return makeDerivedFunction(item.op, left.fn, right);
}

export function evaluatePhrase(phrase, env) {
  const items = phrase.items;
  const cache = new Map();
  const classify = (index) => {
    if (!cache.has(index)) cache.set(index, classifyItem(items[index], env));
    return cache.get(index);
  };
  const evalSeq = (lo, hi) => {
    if (lo > hi) throw valueError("empty phrase", phrase.position);
    if (lo === hi) {
      const only = classify(lo);
      return only.isFunction ? only.fn : only.value;
    }
    const firstItem = items[lo];
    // Ambiguous f/ or f\ where f turned out to be an array: replicate.
    if (
      firstItem.kind === "derived" && firstItem.ambiguous &&
      !classifyItem(firstItem.left, env).isFunction
    ) {
      const leftValue = classifyItem(firstItem.left, env).value;
      const right = evalSeq(lo + 1, hi);
      if (isFunctionValue(right)) {
        throw domainError("missing right argument for " + firstItem.op, firstItem.position);
      }
      return applyPrimitiveDyadic(
        firstItem.op, leftValue, right, primitiveContext(env), null,
      );
    }
    const first = classify(lo);
    if (first.isFunction) {
      let allFunctions = true;
      for (let i = lo + 1; i <= hi; i++) {
        if (!classify(i).isFunction) {
          allFunctions = false;
          break;
        }
      }
      if (allFunctions) {
        const fns = [];
        for (let i = lo; i <= hi; i++) fns.push(classify(i).fn);
        return makeTrainFunction(fns);
      }
      const argument = evalSeq(lo + 1, hi);
      if (isFunctionValue(argument)) {
        throw domainError("function applied to a function; use ∘ or parentheses", phrase.position);
      }
      return applyFunction(first.fn, null, argument, false, env, firstItem.position);
    }
    // Operand first: collect a strand of adjacent operands.
    const operands = [];
    let cursor = lo;
    while (cursor <= hi && !classify(cursor).isFunction) {
      operands.push(classify(cursor).value);
      cursor += 1;
    }
    const left = strandValue(operands);
    if (cursor > hi) return left;
    const fn = classify(cursor).fn;
    if (cursor === hi) {
      throw domainError("missing right argument", items[cursor].position);
    }
    const right = evalSeq(cursor + 1, hi);
    if (isFunctionValue(right)) {
      throw domainError("missing right argument", items[cursor].position);
    }
    return applyFunction(fn, left, right, true, env, items[cursor].position);
  };
  return evalSeq(0, items.length - 1);
}

export function strandValue(operands) {
  if (operands.length === 1) return operands[0];
  const items = operands.map((value) =>
    value.isScalar ? value.data[0] : value);
  return vector(items);
}

// --- Statements ---------------------------------------------------------------
export function executeStatements(body, env) {
  const labels = new Map();
  body.forEach((stmt, index) => {
    if (stmt.kind === "label") labels.set(stmt.name, index);
  });
  let result = { value: emptyVector(0), hasValue: false, shy: true };
  let pc = 0;
  while (pc < body.length) {
    const stmt = body[pc];
    if (stmt.kind === "goto") {
      const target = gotoTarget(stmt, env);
      if (target === null) {
        pc += 1;
        continue;
      }
      if (target === 0) break;
      if (typeof target === "string") {
        if (!labels.has(target)) {
          throw valueError("unknown label: " + target, stmt.position);
        }
        pc = labels.get(target);
        continue;
      }
      pc = target - 1;
      if (pc < 0 || pc >= body.length) break;
      continue;
    }
    const outcome = executeStatement(stmt, env);
    if (outcome.hasValue) result = outcome;
    pc += 1;
  }
  return result;
}

function gotoTarget(stmt, env) {
  if (!stmt.phrase) return 0;
  const items = stmt.phrase.items;
  // →label and the classic →(condition)/label branch idiom: the label
  // name is a branch target, not a variable reference.
  if (items.length === 1 && items[0].kind === "name") {
    return items[0].name;
  }
  if (
    items.length === 2 && items[0].kind === "derived" &&
    items[0].op === "/" && items[1].kind === "name"
  ) {
    const condition = classifyItem(items[0].left, env);
    if (!condition.isFunction && truthy(condition.value, stmt.position)) {
      return items[1].name;
    }
    return null;
  }
  const value = evaluatePhrase(stmt.phrase, env);
  if (isFunctionValue(value)) throw domainError("→ needs an array", stmt.position);
  if (value.size === 0) return null;
  if (value.isChar) return value.data.join("");
  const n = value.first();
  if (typeof n !== "number") throw domainError("→ needs a number or label", stmt.position);
  return n;
}

export function executeStatement(stmt, env) {
  switch (stmt.kind) {
    case "expr": {
      const value = evaluatePhrase(stmt.phrase, env);
      return { value, hasValue: true, shy: false };
    }
    case "assign":
      return executeAssign(stmt, env);
    case "guard": {
      const condition = evaluatePhrase(stmt.condition, env);
      if (truthy(condition, stmt.position)) {
        // A true guard exits the enclosing dfn with its value.
        const outcome = executeStatement(stmt.body, env);
        throw new ReturnSignal(outcome.value, outcome.hasValue);
      }
      return { value: emptyVector(0), hasValue: false, shy: true };
    }
    case "label":
      if (stmt.body) return executeStatement(stmt.body, env);
      return { value: emptyVector(0), hasValue: false, shy: true };
    case "goto": {
      // Handled by executeStatements; a lone →0 returns.
      const target = gotoTarget(stmt, env);
      if (target === 0) throw new ReturnSignal(emptyVector(0), false);
      return { value: emptyVector(0), hasValue: false, shy: true };
    }
    case "return": {
      if (!stmt.phrase) throw new ReturnSignal(emptyVector(0), false);
      const value = evaluatePhrase(stmt.phrase, env);
      throw new ReturnSignal(value, true);
    }
    case "leave":
      throw new LeaveSignal();
    case "continue":
      throw new ContinueSignal();
    case "tradfn": {
      const fn = {
        __pawFunction: true, kind: "tradfn", name: stmt.name,
        result: stmt.result, left: stmt.left, right: stmt.right,
        locals: stmt.locals, body: stmt.body, env,
      };
      env.define(stmt.name, fn);
      return { value: fn, hasValue: true, shy: true };
    }
    case "if":
      return executeIf(stmt, env);
    case "while":
      return executeWhile(stmt, env);
    case "repeat":
      return executeRepeat(stmt, env);
    case "for":
      return executeFor(stmt, env);
    case "select":
      return executeSelect(stmt, env);
    case "try":
      return executeTry(stmt, env);
    default:
      throw valueError("unknown statement kind " + stmt.kind, stmt.position);
  }
}

function executeAssign(stmt, env) {
  let value = evaluatePhrase(stmt.phrase, env);
  const target = stmt.target;
  if (stmt.modified) {
    const current = env.lookup(target.name);
    if (current === undefined || isFunctionValue(current)) {
      throw valueError("modified assignment needs an existing array: " + target.name, stmt.position);
    }
    value = applyPrimitiveDyadic(
      stmt.modified, current, value, primitiveContext(env), null,
    );
  }
  if (target.kind === "name") {
    if (isFunctionValue(value) && !value.name) value = { ...value, name: target.name };
    env.define(target.name, value);
    return { value, hasValue: true, shy: true };
  }
  if (target.kind === "sysname") {
    setSystemName(target.name, value, env, stmt.position);
    return { value, hasValue: true, shy: true };
  }
  if (target.kind === "strand") {
    if (isFunctionValue(value)) throw domainError("cannot strand-assign a function", stmt.position);
    const cells = majorCells(value);
    if (cells.length !== target.names.length) {
      throw lengthError(
        "strand assignment: " + target.names.length + " names, " +
          cells.length + " values",
        stmt.position,
      );
    }
    target.names.forEach((name, i) => env.define(name, cells[i]));
    return { value, hasValue: true, shy: true };
  }
  if (target.kind === "index") {
    const baseName = target.base.name;
    const current = target.base.kind === "sysname"
      ? getSystemName(baseName, env, stmt.position)
      : env.lookup(baseName);
    if (current === undefined || isFunctionValue(current)) {
      throw valueError("indexed assignment needs an array: " + baseName, stmt.position);
    }
    const indices = target.indices.map((phrase) => {
      if (phrase === null) return null;
      const indexValue = evaluatePhrase(phrase, env);
      return mapElements(indexValue, (x) => x - env.workspace.io);
    });
    const updated = indexAssign(current, indices, value);
    env.define(baseName, updated);
    return { value: updated, hasValue: true, shy: true };
  }
  throw valueError("bad assignment target", stmt.position);
}

function executeIf(stmt, env) {
  let chainResult = null;
  for (const branch of stmt.branches) {
    if (branch.mode === "elseif" && chainResult !== null) break;
    const condition = evaluatePhrase(branch.condition, env);
    const ok = truthy(condition, stmt.position);
    if (branch.mode === "andif") {
      if (!ok) return { value: emptyVector(0), hasValue: false, shy: true };
      const outcome = executeStatements(branch.body, env);
      if (outcome.hasValue) chainResult = outcome;
      continue;
    }
    if (branch.mode === "orif") {
      if (ok) {
        const outcome = executeStatements(branch.body, env);
        return outcome.hasValue ? outcome : { value: emptyVector(0), hasValue: false, shy: true };
      }
      continue;
    }
    if (ok) {
      const outcome = executeStatements(branch.body, env);
      return outcome.hasValue ? outcome : { value: emptyVector(0), hasValue: false, shy: true };
    }
    chainResult = null;
  }
  if (stmt.elseBody) {
    const outcome = executeStatements(stmt.elseBody, env);
    return outcome.hasValue ? outcome : { value: emptyVector(0), hasValue: false, shy: true };
  }
  if (chainResult) return chainResult;
  return { value: emptyVector(0), hasValue: false, shy: true };
}

function executeWhile(stmt, env) {
  let result = { value: emptyVector(0), hasValue: false, shy: true };
  let iterations = 0;
  while (truthy(evaluatePhrase(stmt.condition, env), stmt.position)) {
    iterations += 1;
    if (iterations > 1000000) throw limitError(":While iteration limit", stmt.position);
    try {
      const outcome = executeStatements(stmt.body, env);
      if (outcome.hasValue) result = outcome;
    } catch (error) {
      if (error instanceof LeaveSignal) break;
      if (error instanceof ContinueSignal) continue;
      throw error;
    }
  }
  return result;
}

function executeRepeat(stmt, env) {
  let result = { value: emptyVector(0), hasValue: false, shy: true };
  let iterations = 0;
  while (true) {
    iterations += 1;
    if (iterations > 1000000) throw limitError(":Repeat iteration limit", stmt.position);
    try {
      const outcome = executeStatements(stmt.body, env);
      if (outcome.hasValue) result = outcome;
    } catch (error) {
      if (error instanceof LeaveSignal) break;
      if (!(error instanceof ContinueSignal)) throw error;
    }
    if (truthy(evaluatePhrase(stmt.condition, env), stmt.position)) break;
  }
  return result;
}

function executeFor(stmt, env) {
  const collection = evaluatePhrase(stmt.phrase, env);
  if (isFunctionValue(collection)) {
    throw domainError(":For needs an array to iterate", stmt.position);
  }
  let result = { value: emptyVector(0), hasValue: false, shy: true };
  for (const cell of majorCells(collection)) {
    env.define(stmt.name, cell);
    try {
      const outcome = executeStatements(stmt.body, env);
      if (outcome.hasValue) result = outcome;
    } catch (error) {
      if (error instanceof LeaveSignal) break;
      if (error instanceof ContinueSignal) continue;
      throw error;
    }
  }
  return result;
}

function executeSelect(stmt, env) {
  const subject = evaluatePhrase(stmt.phrase, env);
  for (const branch of stmt.cases) {
    const values = evaluatePhrase(branch.values, env);
    const matches = majorCells(values).some((cell) =>
      matchArrays(cell, subject, env.workspace.ct));
    if (matches || matchArrays(values, subject, env.workspace.ct)) {
      const outcome = executeStatements(branch.body, env);
      return outcome.hasValue ? outcome : { value: emptyVector(0), hasValue: false, shy: true };
    }
  }
  if (stmt.elseBody) {
    const outcome = executeStatements(stmt.elseBody, env);
    return outcome.hasValue ? outcome : { value: emptyVector(0), hasValue: false, shy: true };
  }
  return { value: emptyVector(0), hasValue: false, shy: true };
}

function executeTry(stmt, env) {
  try {
    const outcome = executeStatements(stmt.body, env);
    return outcome.hasValue ? outcome : { value: emptyVector(0), hasValue: false, shy: true };
  } catch (error) {
    if (
      error instanceof ReturnSignal || error instanceof LeaveSignal ||
      error instanceof ContinueSignal
    ) {
      throw error;
    }
    if (!stmt.catchBody) throw error;
    env.define("⎕DM", charVector(error.message ?? String(error)));
    const outcome = executeStatements(stmt.catchBody, env);
    return outcome.hasValue ? outcome : { value: emptyVector(0), hasValue: false, shy: true };
  }
}

export function evaluate(source, workspaceOrEnv = null) {
  let env;
  let workspace;
  if (workspaceOrEnv instanceof Env) {
    env = workspaceOrEnv;
    workspace = env.workspace;
  } else if (workspaceOrEnv instanceof Workspace) {
    workspace = workspaceOrEnv;
    env = workspace.globalEnv;
  } else {
    workspace = new Workspace(workspaceOrEnv ?? {});
    env = workspace.globalEnv;
  }
  const program = parse(source);
  const outputBefore = workspace.output.length;
  let result;
  try {
    result = executeStatements(program.body, env);
  } catch (error) {
    if (error instanceof ReturnSignal) {
      result = { value: error.value, hasValue: error.hasValue, shy: false };
    } else {
      throw error;
    }
  }
  return {
    value: result.value,
    hasValue: result.hasValue,
    shy: result.shy,
    outputs: workspace.output.slice(outputBefore),
    workspace,
    env,
    program,
  };
}

export function evaluateToArray(source, workspaceOrEnv = null) {
  const result = evaluate(source, workspaceOrEnv);
  if (isFunctionValue(result.value)) {
    throw domainError("expected an array result, got a function");
  }
  return result.value;
}

export function depthOfValue(value) {
  return isFunctionValue(value) ? 0 : depthOf(value);
}

export function tallyOfValue(value) {
  return isFunctionValue(value) ? 1 : tallyOf(value);
}

export { indexError };
