import {
  PawArray, assembleCells, asIntegerVector, charVector, catenateAxis,
  compareElements, depthOf, disclose, dropAlongAxis, elementsMatch,
  emptyVector, enclose, gradeIndices, indexSelect, keyOfElement, laminate,
  mapElements, matchArrays, pervasiveDyadic,
  pervasiveMonadic, prototypeOf, ravel, reshape, reverseAxis, rotateAxis,
  scalar, shapeText, singleInteger, singleNumber, sizeOfShape,
  sliceAlongAxis, subArray, takeAlongAxis, tallyOf, transposePerm, vector,
} from "./array.mjs";
import { domainError, indexError, lengthError, rankError } from "./errors.mjs";


// Primitive functions of PawAPL. Every glyph is ambivalent where APL is:
// the same glyph has a monadic and a dyadic meaning. ctx carries the
// workspace settings the primitives need: { io, ct, pp, random,
// execute, format, formatSpec }.
export const PRIMITIVE_INFO = [
  ["+", "plus / conjugate", "identity", "add"],
  ["-", "minus / negate", "negate", "subtract"],
  ["×", "times / signum", "signum", "multiply"],
  ["÷", "divide / reciprocal", "reciprocal", "divide"],
  ["*", "power / exponential", "e to the power", "power"],
  ["⍟", "logarithm", "natural log", "log base left"],
  ["⌈", "ceiling / maximum", "ceiling", "maximum"],
  ["⌊", "floor / minimum", "floor", "minimum"],
  ["|", "residue / magnitude", "absolute value", "residue (right mod left)"],
  ["!", "binomial / factorial", "factorial (gamma)", "combinations"],
  ["○", "circle", "pi times", "trigonometric functions"],
  ["?", "deal / roll", "random roll", "random deal without replacement"],
  ["<", "less than", null, "compare"],
  ["≤", "less or equal", null, "compare"],
  ["=", "equal", null, "compare with ⎕CT"],
  ["≥", "greater or equal", null, "compare"],
  ["≠", "not equal", null, "compare"],
  ["∧", "and / gcd", null, "and, or greatest common divisor"],
  ["∨", "or / lcm", null, "or, or least common multiple"],
  ["⍲", "nand", null, "not and"],
  ["⍱", "nor", null, "not or"],
  ["⍳", "index generator / index of", "indices  ⎕IO..", "position of right in left"],
  ["⍴", "shape / reshape", "shape vector", "reshape right to left shape"],
  [",", "ravel / catenate", "ravel", "catenate along last axis"],
  ["⍪", "table / catenate first", "make a table", "catenate along first axis"],
  ["↑", "mix / take", "mix (disclose all)", "take from each axis"],
  ["↓", "split / drop", "split into major cells", "drop from each axis"],
  ["⌽", "reverse / rotate", "reverse last axis", "rotate last axis"],
  ["⊖", "reverse first / rotate first", "reverse first axis", "rotate first axis"],
  ["⍉", "transpose", "reverse axes", "permute axes by left"],
  ["⍋", "grade up", "sorting indices ascending", "grade with collation"],
  ["⍒", "grade down", "sorting indices descending", "grade with collation"],
  ["∈", "enlist / membership", "unique ravelled elements", "is each left in right"],
  ["∪", "unique / union", "unique major cells", "union of major cells"],
  ["∩", "intersection", null, "intersection of major cells"],
  ["~", "not / without", "logical not", "remove right elements from left"],
  ["/", "replicate (operator: reduce)", null, "replicate / compress last axis"],
  ["\\", "expand (operator: scan)", null, "expand with fill"],
  ["⊂", "enclose / partition", "enclose", "partition by boolean left"],
  ["⊃", "first / pick", "first major cell, disclosing", "pick by index path"],
  ["≡", "depth / match", "nesting depth", "exact match"],
  ["≢", "tally / not match", "number of major cells", "not match"],
  ["⍎", "execute", "evaluate character data", null],
  ["⍕", "format", "format as characters", "format with width.decimals"],
  ["⌹", "matrix inverse / divide", "matrix inverse", "solve linear system"],
  ["⊥", "decode", null, "value of digits in base left"],
  ["⊤", "encode", null, "represent right in base left"],
  ["⊣", "left / same", "identity", "left argument"],
  ["⊢", "right / same", "identity", "right argument"],
  ["⌷", "index", null, "select left indices from right"],
  ["⍸", "where / interval index", "indices of ones", "bin of right in sorted left"],
  ["⍷", "find", null, "where left pattern occurs in right"],
  ["⊇", "superset (PawAPL)", null, "every right element is in left"],
  ["⍁", "sort ascending (PawAPL)", "sorted major cells", null],
  ["⍂", "sort descending (PawAPL)", "sorted major cells descending", null],
];

export const IDENTITY_ELEMENTS = new Map([
  ["+", 0], ["×", 1], ["⌈", -Infinity], ["⌊", Infinity],
  ["∧", 1], ["∨", 0], ["⍲", 0], ["⍱", 1],
  ["=", 1], ["≠", 0], ["<", 0], ["≤", 1], [">", 0], ["≥", 1],
  [",", null], ["⍪", null], ["∪", null], ["∩", null],
]);

function needNumber(x, glyph) {
  if (typeof x !== "number") {
    throw domainError(glyph + " needs numeric data, got " + typeof x);
  }
  return x;
}

function gamma(z) {
  // Lanczos approximation, reflection for z < 0.5.
  const coefficients = [
    0.9999999999998099, 676.5203681218851, -1259.1392167224028,
    771.3234287776531, -176.6150291621406, 12.507343278686905,
    -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.PI / (Math.sin(Math.PI * z) * gamma(1 - z));
  }
  const zz = z - 1;
  let x = coefficients[0];
  for (let i = 1; i < coefficients.length; i++) {
    x += coefficients[i] / (zz + i);
  }
  const t = zz + coefficients.length - 1.5;
  return Math.sqrt(2 * Math.PI) * Math.pow(t, zz + 0.5) * Math.exp(-t) * x;
}

function factorial(x) {
  if (Number.isInteger(x) && x >= 0 && x <= 170) {
    let result = 1;
    for (let i = 2; i <= x; i++) result *= i;
    return result;
  }
  return gamma(x + 1);
}

function binomial(k, n) {
  if (Number.isInteger(k) && Number.isInteger(n) && n >= 0) {
    if (k < 0 || k > n) return 0;
    const kk = Math.min(k, n - k);
    let result = 1;
    for (let i = 1; i <= kk; i++) {
      result = (result * (n - kk + i)) / i;
    }
    return result;
  }
  return gamma(n + 1) / (gamma(k + 1) * gamma(n - k + 1));
}

function gcd(a, b) {
  a = Math.abs(a);
  b = Math.abs(b);
  if (!Number.isInteger(a) || !Number.isInteger(b)) {
    // APL extends gcd to reals via residue; iterate a few steps.
    for (let i = 0; i < 64 && b > 1e-12; i++) {
      const r = a % b;
      a = b;
      b = r;
    }
    return a;
  }
  while (b !== 0) {
    const r = a % b;
    a = b;
    b = r;
  }
  return a;
}

function isBoolean(x) {
  return x === 0 || x === 1;
}

const MONADIC_SCALAR = {
  "+": (x) => needNumber(x, "+"),
  "-": (x) => -needNumber(x, "-"),
  "×": (x) => Math.sign(needNumber(x, "×")),
  "÷": (x) => {
    needNumber(x, "÷");
    if (x === 0) return Infinity;
    return 1 / x;
  },
  "*": (x) => Math.exp(needNumber(x, "*")),
  "⍟": (x) => {
    needNumber(x, "⍟");
    if (x < 0) throw domainError("⍟ of a negative number");
    return Math.log(x);
  },
  "⌈": (x) => Math.ceil(needNumber(x, "⌈") - 1e-12),
  "⌊": (x) => Math.floor(needNumber(x, "⌊") + 1e-12),
  "|": (x) => Math.abs(needNumber(x, "|")),
  "!": (x) => factorial(needNumber(x, "!")),
  "○": (x) => Math.PI * needNumber(x, "○"),
  "~": (x) => {
    needNumber(x, "~");
    if (!isBoolean(x)) throw domainError("~ needs boolean data");
    return 1 - x;
  },
  "∼": (x) => MONADIC_SCALAR["~"](x),
};

function circleFunction(code, x) {
  needNumber(x, "○");
  switch (code) {
    case 0: return Math.sqrt(Math.max(0, 1 - x * x));
    case 1: return Math.sin(x);
    case 2: return Math.cos(x);
    case 3: return Math.tan(x);
    case 4: return Math.sqrt(1 + x * x);
    case 5: return Math.sinh(x);
    case 6: return Math.cosh(x);
    case 7: return Math.tanh(x);
    case -1:
      if (x < -1 || x > 1) throw domainError("¯1○ needs -1..1");
      return Math.asin(x);
    case -2:
      if (x < -1 || x > 1) throw domainError("¯2○ needs -1..1");
      return Math.acos(x);
    case -3: return Math.atan(x);
    case -4: return Math.sqrt(Math.max(0, x * x - 1));
    case -5: return Math.asinh(x);
    case -6:
      if (x < 1) throw domainError("¯6○ needs x≥1");
      return Math.acosh(x);
    case -7:
      if (x <= -1 || x >= 1) throw domainError("¯7○ needs -1<x<1");
      return Math.atanh(x);
    case 8: return -Math.sqrt(Math.max(0, 1 - x * x));
    case 9: return x;
    case 10: return Math.abs(x);
    case 11: return x * Math.PI / 180;
    case 12: return x * 180 / Math.PI;
    default:
      throw domainError("unknown circle function code " + code);
  }
}

function residue(a, b) {
  // a|b in APL: b modulo a, sign follows a; 0|b is b.
  if (a === 0) return b;
  let r = b % a;
  if (r !== 0 && Math.sign(r) !== Math.sign(a)) r += a;
  if (Math.abs(r) < 1e-12 * Math.max(1, Math.abs(a))) r = 0;
  return r;
}

function compareWithTolerance(op, a, b, ct) {
  if (typeof a === "string" || typeof b === "string") {
    if (typeof a !== "string" || typeof b !== "string") {
      if (op === "=") return 0;
      if (op === "≠") return 1;
      throw domainError(op + " cannot compare character with number");
    }
    switch (op) {
      case "=": return a === b ? 1 : 0;
      case "≠": return a !== b ? 1 : 0;
      case "<": return a < b ? 1 : 0;
      case "≤": return a <= b ? 1 : 0;
      case ">": return a > b ? 1 : 0;
      case "≥": return a >= b ? 1 : 0;
      default: throw domainError("bad comparison " + op);
    }
  }
  needNumber(a, op);
  needNumber(b, op);
  const scale = Math.max(Math.abs(a), Math.abs(b), 1);
  const equal = a === b || Math.abs(a - b) <= ct * scale;
  switch (op) {
    case "=": return equal ? 1 : 0;
    case "≠": return equal ? 0 : 1;
    case "<": return !equal && a < b ? 1 : 0;
    case "≤": return equal || a < b ? 1 : 0;
    case ">": return !equal && a > b ? 1 : 0;
    case "≥": return equal || a > b ? 1 : 0;
    default: throw domainError("bad comparison " + op);
  }
}

const DYADIC_SCALAR = {
  "+": (a, b) => needNumber(a, "+") + needNumber(b, "+"),
  "-": (a, b) => needNumber(a, "-") - needNumber(b, "-"),
  "×": (a, b) => needNumber(a, "×") * needNumber(b, "×"),
  "÷": (a, b) => {
    needNumber(a, "÷");
    needNumber(b, "÷");
    if (b === 0) return a === 0 ? 0 : Math.sign(a) * Infinity;
    return a / b;
  },
  "*": (a, b) => Math.pow(needNumber(a, "*"), needNumber(b, "*")),
  "⍟": (a, b) => {
    needNumber(a, "⍟");
    needNumber(b, "⍟");
    if (a <= 0 || b < 0) throw domainError("⍟ domain");
    return Math.log(b) / Math.log(a);
  },
  "⌈": (a, b) => Math.max(needNumber(a, "⌈"), needNumber(b, "⌈")),
  "⌊": (a, b) => Math.min(needNumber(a, "⌊"), needNumber(b, "⌊")),
  "|": (a, b) => residue(needNumber(a, "|"), needNumber(b, "|")),
  "!": (a, b) => binomial(needNumber(a, "!"), needNumber(b, "!")),
  "○": (a, b) => circleFunction(needNumber(a, "○"), b),
  "∧": (a, b) => {
    needNumber(a, "∧");
    needNumber(b, "∧");
    if (isBoolean(a) && isBoolean(b)) return a & b;
    return gcd(a, b);
  },
  "∨": (a, b) => {
    needNumber(a, "∨");
    needNumber(b, "∨");
    if (isBoolean(a) && isBoolean(b)) return a | b;
    if (a === 0 || b === 0) return 0;
    return Math.abs(a * b) / gcd(a, b);
  },
  "⍲": (a, b) => {
    needNumber(a, "⍲");
    needNumber(b, "⍲");
    if (!isBoolean(a) || !isBoolean(b)) throw domainError("⍲ needs boolean data");
    return 1 - (a & b);
  },
  "⍱": (a, b) => {
    needNumber(a, "⍱");
    needNumber(b, "⍱");
    if (!isBoolean(a) || !isBoolean(b)) throw domainError("⍱ needs boolean data");
    return 1 - (a | b);
  },
};

export function majorCells(arr) {
  if (arr.isScalar) return [arr];
  const cells = [];
  for (let i = 0; i < arr.shape[0]; i++) {
    cells.push(sliceAlongAxis(arr, 0, i));
  }
  return cells;
}

export function fromMajorCells(cells, proto = 0) {
  if (cells.length === 0) return emptyVector(proto);
  const shape0 = cells[0].shape.join(",");
  if (cells.every((c) => c.shape.join(",") === shape0)) {
    const data = [];
    for (const c of cells) data.push(...c.data);
    return new PawArray([cells.length, ...cells[0].shape], data, proto);
  }
  return vector(cells.map((c) => (c.isScalar ? c.data[0] : c)), proto);
}

function cellKey(cell) {
  return cell.shape.join(",") + ":" + cell.data.map(keyOfElement).join("|");
}

function uniqueCells(arr) {
  const seen = new Set();
  const out = [];
  for (const cell of majorCells(arr)) {
    const key = cellKey(cell);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cell);
    }
  }
  return fromMajorCells(out, arr.proto);
}

function indexGenerator(omega, ctx) {
  const io = ctx.io;
  if (omega.isScalar || omega.size === 1) {
    const n = singleInteger(omega, "⍳ argument");
    if (n < 0) throw domainError("⍳ needs a non-negative integer");
    return vector(Array.from({ length: n }, (_, i) => i + io));
  }
  const shape = asIntegerVector(omega, "⍳ shape");
  for (const d of shape) {
    if (d < 0) throw domainError("⍳ shape must be non-negative");
  }
  const total = sizeOfShape(shape);
  const data = [];
  for (let flat = 0; flat < total; flat++) {
    const coords = [];
    let rest = flat;
    for (let axis = shape.length - 1; axis >= 0; axis--) {
      coords[axis] = (rest % shape[axis]) + io;
      rest = Math.floor(rest / shape[axis]);
    }
    data.push(vector(coords));
  }
  return new PawArray(shape, data, 0);
}

function indexOf(alpha, omega, ctx) {
  const cells = majorCells(alpha);
  const keys = cells.map(cellKey);
  const missing = ctx.io + cells.length;
  const findOne = (cell) => {
    const key = cellKey(cell);
    const at = keys.indexOf(key);
    if (at !== -1) return at + ctx.io;
    // Tolerance-aware fallback for numeric scalars.
    for (let i = 0; i < cells.length; i++) {
      if (matchArrays(cells[i], cell, ctx.ct)) return i + ctx.io;
    }
    return missing;
  };
  if (omega.isScalar) return scalar(findOne(omega));
  const omegaCells = majorCells(omega);
  if (omega.rank <= 1 || alpha.rank <= 1) {
    return new PawArray(
      omega.shape,
      omega.data.map((x) => findOne(x instanceof PawArray ? x : scalar(x))),
      0,
    );
  }
  return vector(omegaCells.map(findOne));
}

function takeDrop(alpha, omega, isTake) {
  const counts = alpha.isScalar || alpha.size === 1
    ? [singleInteger(alpha, isTake ? "↑ count" : "↓ count")]
    : asIntegerVector(alpha, isTake ? "↑ counts" : "↓ counts");
  let result = omega;
  if (result.isScalar) result = reshape([1], result);
  if (counts.length > result.rank) {
    // Extra leading counts grow the rank with singleton axes (APL take).
    const extra = counts.length - result.rank;
    result = reshape([...new Array(extra).fill(1), ...result.shape], result);
  }
  for (let i = 0; i < counts.length; i++) {
    const axis = result.rank - counts.length + i;
    result = isTake
      ? takeAlongAxis(result, axis, counts[i])
      : dropAlongAxis(result, axis, counts[i]);
  }
  return result;
}

function replicate(alpha, omega, axis) {
  const counts = alpha.isScalar || alpha.size === 1
    ? null
    : asIntegerVector(alpha, "/ counts");
  const ax = axis ?? Math.max(0, omega.rank - 1);
  const target = omega.isScalar
    ? reshape([counts === null ? 1 : counts.length], omega)
    : omega;
  if (ax >= target.rank) throw rankError("/ axis out of range");
  const length = target.shape[ax];
  let reps;
  if (counts === null) {
    reps = new Array(length).fill(singleInteger(alpha, "/ count"));
  } else if (counts.length === length) {
    reps = counts;
  } else if (counts.length === 1) {
    reps = new Array(length).fill(counts[0]);
  } else {
    throw lengthError("/ counts must match axis length " + length);
  }
  for (const r of reps) {
    if (r < 0) throw domainError("/ counts must be non-negative");
  }
  const shape = target.shape.slice();
  shape[ax] = reps.reduce((a, b) => a + b, 0);
  const starts = [];
  let cursor = 0;
  for (const r of reps) {
    starts.push(cursor);
    cursor += r;
  }
  const data = new Array(sizeOfShape(shape));
  const fillFrom = (coords, outCoords) => {
    data[flatOf(outCoords, shape)] = target.at(coords);
  };
  walkCoords(shape, (outCoords) => {
    const along = outCoords[ax];
    let source = 0;
    for (let i = 0; i < reps.length; i++) {
      if (along >= starts[i] && along < starts[i] + reps[i]) {
        source = i;
        break;
      }
    }
    const coords = outCoords.slice();
    coords[ax] = source;
    fillFrom(coords, outCoords);
  });
  return new PawArray(shape, data, target.proto);
}

function expand(alpha, omega, axis) {
  const mask = alpha.isScalar || alpha.size === 1
    ? null
    : asIntegerVector(alpha, "\\ mask");
  const ax = axis ?? Math.max(0, omega.rank - 1);
  const target = omega.isScalar ? reshape([1], omega) : omega;
  if (mask === null) throw lengthError("\\ needs a boolean mask");
  for (const m of mask) {
    if (!isBoolean(m)) throw domainError("\\ mask must be boolean");
  }
  const ones = mask.reduce((a, b) => a + b, 0);
  if (ones !== target.shape[ax]) {
    throw lengthError("\\ mask has " + ones + " ones, axis length is " + target.shape[ax]);
  }
  const shape = target.shape.slice();
  shape[ax] = mask.length;
  const data = new Array(sizeOfShape(shape));
  const fill = prototypeOf(target.first());
  const sourceIndex = [];
  let next = 0;
  for (const m of mask) {
    sourceIndex.push(m === 1 ? next++ : -1);
  }
  walkCoords(shape, (coords) => {
    const src = sourceIndex[coords[ax]];
    if (src === -1) {
      data[flatOf(coords, shape)] = fill;
    } else {
      const from = coords.slice();
      from[ax] = src;
      data[flatOf(coords, shape)] = target.at(from);
    }
  });
  return new PawArray(shape, data, target.proto);
}

function flatOf(coords, shape) {
  let flat = 0;
  let stride = 1;
  for (let axis = shape.length - 1; axis >= 0; axis--) {
    flat += coords[axis] * stride;
    stride *= shape[axis];
  }
  return flat;
}

function walkCoords(shape, fn) {
  const total = sizeOfShape(shape);
  const coords = new Array(shape.length).fill(0);
  for (let flat = 0; flat < total; flat++) {
    let rest = flat;
    for (let axis = shape.length - 1; axis >= 0; axis--) {
      coords[axis] = shape[axis] === 0 ? 0 : rest % shape[axis];
      rest = Math.floor(rest / Math.max(1, shape[axis]));
    }
    fn(coords.slice());
  }
}

function partition(alpha, omega) {
  const mask = asIntegerVector(alpha, "⊂ partition mask");
  const cells = majorCells(omega);
  if (mask.length !== cells.length) {
    throw lengthError("⊂ mask length must match tally of right argument");
  }
  const groups = [];
  let current = null;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === 1) {
      current = [cells[i]];
      groups.push(current);
    } else if (mask[i] === 0) {
      if (current) current.push(cells[i]);
    } else {
      throw domainError("⊂ mask must be boolean");
    }
  }
  const parts = groups.map((group) => fromMajorCells(group, omega.proto));
  return vector(parts.map((p) => (p.isScalar ? p.data[0] : p)), omega.proto);
}

function pick(alpha, omega, ctx) {
  const path = alpha.isScalar || alpha.size === 1
    ? [singleInteger(alpha, "⊃ index")]
    : asIntegerVector(alpha, "⊃ index path");
  let current = omega;
  for (const step of path) {
    const index = step - ctx.io;
    if (current.isScalar) {
      const v = current.data[0];
      if (v instanceof PawArray) current = v;
      else throw indexError("⊃ cannot pick into a simple scalar");
    }
    if (index < 0 || index >= current.shape[0]) {
      throw indexError("⊃ index " + step + " out of range");
    }
    current = sliceAlongAxis(current, 0, index);
    if (current.isScalar && current.data[0] instanceof PawArray) {
      current = current.data[0];
    }
  }
  return current;
}

function decode(alpha, omega) {
  // ⍺⊥⍵: polynomial value of digits ⍵ in base(s) ⍺ along the first
  // axis; a matrix decodes each column.
  if (omega.isScalar) return omega;
  const rows = omega.shape[0];
  const bases = alpha.isScalar || alpha.size === 1
    ? new Array(rows).fill(singleNumber(alpha, "⊥ base"))
    : asIntegerVector(alpha, "⊥ bases");
  if (bases.length !== rows) {
    throw lengthError("⊥ bases must match the first axis of the digits");
  }
  const restShape = omega.shape.slice(1);
  const columns = sizeOfShape(restShape);
  const data = new Array(columns);
  for (let column = 0; column < columns; column++) {
    let value = 0;
    for (let row = 0; row < rows; row++) {
      const digit = omega.data[row * columns + column];
      needNumber(digit, "⊥");
      value = row === 0 ? digit : value * bases[row] + digit;
    }
    data[column] = value;
  }
  return new PawArray(restShape, data, 0);
}

function encode(alpha, omega) {
  // ⍺⊤⍵: represent ⍵ in base(s) ⍺; several values give a matrix whose
  // columns are the representations.
  const bases = alpha.isScalar
    ? [singleInteger(alpha, "⊤ base")]
    : asIntegerVector(alpha, "⊤ bases");
  const values = omega.data.map((x) => needNumber(x, "⊤"));
  const data = new Array(bases.length * values.length);
  values.forEach((value, column) => {
    let rest = value;
    for (let i = bases.length - 1; i >= 0; i--) {
      const base = bases[i];
      let digit;
      if (base === 0) {
        digit = rest;
        rest = 0;
      } else {
        digit = residue(base, rest);
        rest = (rest - digit) / base;
      }
      data[i * values.length + column] = digit;
    }
  });
  if (omega.isScalar) return vector(data);
  return new PawArray([bases.length, ...omega.shape], data, 0);
}

function matrixInverse(omega) {
  if (omega.rank !== 2 || omega.shape[0] !== omega.shape[1]) {
    throw rankError("⌹ needs a square matrix");
  }
  const n = omega.shape[0];
  const a = [];
  for (let r = 0; r < n; r++) {
    const row = [];
    for (let c = 0; c < n; c++) row.push(needNumber(omega.data[r * n + c], "⌹"));
    for (let c = 0; c < n; c++) row.push(r === c ? 1 : 0);
    a.push(row);
  }
  gaussJordan(a, n);
  const data = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) data.push(a[r][n + c]);
  }
  return new PawArray([n, n], data, 0);
}

function gaussJordan(a, n) {
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    }
    if (Math.abs(a[pivot][col]) < 1e-14) {
      throw domainError("⌹ singular matrix");
    }
    if (pivot !== col) {
      const tmp = a[col];
      a[col] = a[pivot];
      a[pivot] = tmp;
    }
    const divisor = a[col][col];
    for (let c = 0; c < a[col].length; c++) a[col][c] /= divisor;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = a[r][col];
      if (factor === 0) continue;
      for (let c = 0; c < a[col].length; c++) {
        a[r][c] -= factor * a[col][c];
      }
    }
  }
  return a;
}

function matrixDivide(alpha, omega) {
  // ⍺⌹⍵ solves ⍵+.×x = ⍺ (least squares when overdetermined).
  if (omega.rank !== 2) throw rankError("⌹ right argument must be a matrix");
  const rows = omega.shape[0];
  const cols = omega.shape[1];
  const rhs = alpha.isScalar ? reshape([rows], alpha) : alpha;
  if (rhs.shape[0] !== rows) throw lengthError("⌹ shape mismatch");
  const rhsCols = rhs.rank === 2 ? rhs.shape[1] : 1;
  // Normal equations: (MᵀM) x = Mᵀ b.
  const ata = [];
  for (let i = 0; i < cols; i++) {
    const row = [];
    for (let j = 0; j < cols; j++) {
      let sum = 0;
      for (let r = 0; r < rows; r++) {
        sum += omega.data[r * cols + i] * omega.data[r * cols + j];
      }
      row.push(sum);
    }
    for (let k = 0; k < rhsCols; k++) {
      let sum = 0;
      for (let r = 0; r < rows; r++) {
        const b = rhs.rank === 2 ? rhs.data[r * rhsCols + k] : rhs.data[r];
        sum += omega.data[r * cols + i] * b;
      }
      row.push(sum);
    }
    ata.push(row);
  }
  gaussJordan(ata, cols);
  const data = [];
  for (let i = 0; i < cols; i++) {
    for (let k = 0; k < rhsCols; k++) data.push(ata[i][cols + k]);
  }
  if (rhs.rank === 2) return new PawArray([cols, rhsCols], data, 0);
  return vector(data);
}

function whereIndices(omega, ctx) {
  if (omega.rank <= 1) {
    const out = [];
    omega.data.forEach((x, i) => {
      if (x === 1) out.push(i + ctx.io);
      else if (x !== 0) throw domainError("⍸ needs boolean data");
    });
    return vector(out);
  }
  const out = [];
  walkCoords(omega.shape, (coords) => {
    const x = omega.at(coords);
    if (x === 1) out.push(vector(coords.map((c) => c + ctx.io)));
    else if (x !== 0) throw domainError("⍸ needs boolean data");
  });
  return vector(out);
}

function intervalIndex(alpha, omega, ctx) {
  const bins = alpha.data.map((x) => needNumber(x, "⍸"));
  const findBin = (x) => {
    needNumber(x, "⍸");
    let lo = 0;
    let hi = bins.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (bins[mid] <= x) lo = mid + 1;
      else hi = mid;
    }
    return lo - 1 + ctx.io;
  };
  return mapElements(omega, findBin);
}

function findPattern(alpha, omega) {
  if (alpha.rank > omega.rank) throw rankError("⍷ pattern rank too high");
  const shape = omega.shape;
  const patShape = [];
  for (let axis = 0; axis < omega.rank; axis++) {
    patShape.push(alpha.shape[alpha.rank - omega.rank + axis] ?? 1);
  }
  const pattern = reshape(patShape, alpha);
  const data = new Array(omega.size).fill(0);
  walkCoords(shape, (coords) => {
    let matches = true;
    walkCoords(patShape, (offset) => {
      if (!matches) return;
      const at = coords.map((c, axis) => c + offset[axis]);
      if (at.some((c, axis) => c >= shape[axis])) {
        matches = false;
        return;
      }
      if (!elementsMatch(omega.at(at), pattern.at(offset), 0)) {
        matches = false;
      }
    });
    data[flatOf(coords, shape)] = matches ? 1 : 0;
  });
  return new PawArray(shape, data, 0);
}

function gradeWithCollation(alpha, omega, ascending, ctx) {
  const order = new Map();
  alpha.data.forEach((x, i) => order.set(keyOfElement(x), i));
  const key = (x) => order.get(keyOfElement(x)) ?? alpha.size + 1;
  const indices = omega.data.map((_, i) => i);
  indices.sort((x, y) => {
    const c = key(omega.data[x]) - key(omega.data[y]);
    if (c !== 0) return ascending ? c : -c;
    return x - y;
  });
  return vector(indices.map((i) => i + ctx.io));
}

function roll(omega, ctx) {
  return mapElements(omega, (x) => {
    needNumber(x, "?");
    if (x === 0) return ctx.random();
    if (!Number.isInteger(x) || x < 0) {
      throw domainError("? needs a non-negative integer or 0");
    }
    return Math.floor(ctx.random() * x) + ctx.io;
  });
}

function deal(alpha, omega, ctx) {
  const count = singleInteger(alpha, "? count");
  const population = singleInteger(omega, "? population");
  if (count < 0 || population < 0 || count > population) {
    throw domainError("? deal count must be between 0 and the population");
  }
  const pool = Array.from({ length: population }, (_, i) => i + ctx.io);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(ctx.random() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return vector(pool.slice(0, count));
}

export function applyPrimitiveMonadic(glyph, omega, ctx, axis = null) {
  if (glyph in MONADIC_SCALAR) {
    return pervasiveMonadic(omega, MONADIC_SCALAR[glyph]);
  }
  switch (glyph) {
    case "?":
      return roll(omega, ctx);
    case "⍳":
      return indexGenerator(omega, ctx);
    case "⍴":
      return vector(omega.shape.slice());
    case ",":
      return ravel(omega);
    case "⍪": {
      if (omega.isScalar) return reshape([1, 1], omega);
      if (omega.rank === 1) return reshape([omega.shape[0], 1], omega);
      const rest = omega.size / omega.shape[0];
      return reshape([omega.shape[0], rest], omega);
    }
    case "↑":
      return disclose(omega);
    case "↓": {
      if (omega.isScalar) return omega;
      const cells = majorCells(omega);
      return vector(cells.map((c) => (c.isScalar ? c.data[0] : c)), omega.proto);
    }
    case "⌽":
      return reverseAxis(omega, axis ?? Math.max(0, omega.rank - 1));
    case "⊖":
      return reverseAxis(omega, axis ?? 0);
    case "⍉": {
      const perm = omega.shape.map((_, i) => omega.rank - 1 - i);
      return transposePerm(omega, perm);
    }
    case "⍋":
      return mapElements(gradeIndices(omega, true), (x) => x + ctx.io);
    case "⍒":
      return mapElements(gradeIndices(omega, false), (x) => x + ctx.io);
    case "∈":
    case "∊": {
      const seen = new Set();
      const out = [];
      const visit = (arr) => {
        for (const x of arr.data) {
          if (x instanceof PawArray) visit(x);
          else {
            const key = keyOfElement(x);
            if (!seen.has(key)) {
              seen.add(key);
              out.push(x);
            }
          }
        }
      };
      visit(omega);
      return vector(out, omega.proto);
    }
    case "∪":
      return uniqueCells(omega);
    case "~":
    case "∼":
      return pervasiveMonadic(omega, MONADIC_SCALAR["~"]);
    case "⊂":
      return enclose(omega);
    case "⊃": {
      if (omega.isScalar) {
        const v = omega.data[0];
        return v instanceof PawArray ? v : omega;
      }
      if (omega.shape[0] === 0) {
        const proto = omega.proto;
        return proto instanceof PawArray ? proto : scalar(proto);
      }
      const first = sliceAlongAxis(omega, 0, 0);
      if (first.isScalar && first.data[0] instanceof PawArray) {
        return first.data[0];
      }
      return first;
    }
    case "≡":
      return scalar(depthOf(omega));
    case "≢":
      return scalar(tallyOf(omega));
    case "⍎": {
      if (!ctx.execute) throw domainError("⍎ execute is not available here");
      const source = omega.rank === 2
        ? majorCells(omega).map((row) => row.data.join("").trimEnd()).join(" ⋄ ")
        : omega.data.join("");
      return ctx.execute(source);
    }
    case "⍕": {
      if (!ctx.format) throw domainError("⍕ format is not available here");
      const text = ctx.format(omega);
      const lines = text.split("\n");
      if (lines.length === 1) return charVector(lines[0]);
      const width = Math.max(...lines.map((l) => [...l].length));
      const data = [];
      for (const line of lines) {
        const chars = [...line];
        while (chars.length < width) chars.push(" ");
        data.push(...chars);
      }
      return new PawArray([lines.length, width], data, " ");
    }
    case "⌹":
      return matrixInverse(omega);
    case "⊣":
    case "⊢":
      return omega;
    case "⍸":
      return whereIndices(omega, ctx);
    case "⍁": {
      const order = gradeIndices(omega, true);
      return indexSelect(omega, [order]);
    }
    case "⍂": {
      const order = gradeIndices(omega, false);
      return indexSelect(omega, [order]);
    }
    default:
      throw domainError("no monadic meaning for " + glyph);
  }
}

export function applyPrimitiveDyadic(glyph, alpha, omega, ctx, axis = null) {
  if (glyph in DYADIC_SCALAR) {
    return pervasiveDyadic(alpha, omega, DYADIC_SCALAR[glyph]);
  }
  if (["<", "≤", "=", "≥", ">", "≠"].includes(glyph)) {
    return pervasiveDyadic(alpha, omega, (a, b) =>
      compareWithTolerance(glyph, a, b, ctx.ct));
  }
  switch (glyph) {
    case "?":
      return deal(alpha, omega, ctx);
    case "⍳":
      return indexOf(alpha, omega, ctx);
    case "⍴": {
      const shape = alpha.isScalar || alpha.size === 0
        ? (alpha.size === 0 ? [] : [singleInteger(alpha, "⍴ shape")])
        : asIntegerVector(alpha, "⍴ shape");
      return reshape(shape, omega);
    }
    case ",": {
      if (axis !== null && !Number.isInteger(axis)) {
        return laminate(alpha, omega);
      }
      const ax = axis ?? Math.max(alpha.rank, omega.rank, 1) - 1;
      if (alpha.isScalar && omega.isScalar) {
        return vector([alpha.data[0], omega.data[0]]);
      }
      return catenateAxis(alpha, omega, ax);
    }
    case "⍪": {
      const ax = axis ?? 0;
      if (alpha.isScalar && omega.isScalar) {
        return reshape([2, 1], vector([alpha.data[0], omega.data[0]]));
      }
      return catenateAxis(alpha, omega, ax);
    }
    case "↑":
      return takeDrop(alpha, omega, true);
    case "↓":
      return takeDrop(alpha, omega, false);
    case "⌽":
      return rotateAxis(omega, axis ?? Math.max(0, omega.rank - 1), alpha);
    case "⊖":
      return rotateAxis(omega, axis ?? 0, alpha);
    case "⍉": {
      const perm = asIntegerVector(alpha, "⍉ permutation")
        .map((x) => x - ctx.io);
      return transposePerm(omega, perm);
    }
    case "⍋":
      return gradeWithCollation(alpha, omega, true, ctx);
    case "⍒":
      return gradeWithCollation(alpha, omega, false, ctx);
    case "∈":
    case "∊": {
      const cells = majorCells(omega);
      const keys = new Set(cells.map(cellKey));
      const test = (x) => {
        const cell = x instanceof PawArray ? x : scalar(x);
        if (keys.has(cellKey(cell))) return 1;
        for (const candidate of cells) {
          if (matchArrays(candidate, cell, ctx.ct)) return 1;
        }
        return 0;
      };
      if (alpha.isScalar) return scalar(test(alpha.data[0]));
      if (alpha.rank === 1 || omega.rank <= 1) {
        return new PawArray(alpha.shape, alpha.data.map(test), 0);
      }
      return vector(majorCells(alpha).map((cell) => test(cell)));
    }
    case "∪": {
      const seen = new Set();
      const out = [];
      for (const cell of [...majorCells(alpha), ...majorCells(omega)]) {
        const key = cellKey(cell);
        if (!seen.has(key)) {
          seen.add(key);
          out.push(cell);
        }
      }
      return fromMajorCells(out, alpha.proto);
    }
    case "∩": {
      const rightKeys = new Set(majorCells(omega).map(cellKey));
      const seen = new Set();
      const out = [];
      for (const cell of majorCells(alpha)) {
        const key = cellKey(cell);
        if (rightKeys.has(key) && !seen.has(key)) {
          seen.add(key);
          out.push(cell);
        }
      }
      return fromMajorCells(out, alpha.proto);
    }
    case "~":
    case "∼": {
      const rightKeys = new Set(majorCells(omega).map(cellKey));
      const out = majorCells(alpha).filter(
        (cell) => !rightKeys.has(cellKey(cell)),
      );
      return fromMajorCells(out, alpha.proto);
    }
    case "/":
      return replicate(alpha, omega, axis);
    case "\\":
      return expand(alpha, omega, axis);
    case "⊂":
      return partition(alpha, omega);
    case "⊃":
      return pick(alpha, omega, ctx);
    case "≡":
      return scalar(matchArrays(alpha, omega, ctx.ct) ? 1 : 0);
    case "≢":
      return scalar(matchArrays(alpha, omega, ctx.ct) ? 0 : 1);
    case "⍕": {
      if (!ctx.formatSpec) throw domainError("⍕ format is not available here");
      const text = ctx.formatSpec(alpha, omega);
      const lines = text.split("\n");
      if (lines.length === 1) return charVector(lines[0]);
      const width = Math.max(...lines.map((l) => [...l].length));
      const data = [];
      for (const line of lines) {
        const chars = [...line];
        while (chars.length < width) chars.push(" ");
        data.push(...chars);
      }
      return new PawArray([lines.length, width], data, " ");
    }
    case "⌹":
      return matrixDivide(alpha, omega);
    case "⊥":
      return decode(alpha, omega);
    case "⊤":
      return encode(alpha, omega);
    case "⊣":
      return alpha;
    case "⊢":
      return omega;
    case "⌷": {
      const indices = alpha.isNested || alpha.rank > 1
        ? majorCells(alpha).map((cell) =>
            mapElements(cell, (x) => needNumber(x, "⌷") - ctx.io))
        : [mapElements(alpha, (x) => needNumber(x, "⌷") - ctx.io)];
      return indexSelect(omega, indices);
    }
    case "⍸":
      return intervalIndex(alpha, omega, ctx);
    case "⍷":
      return findPattern(alpha, omega);
    case "⊇": {
      const leftKeys = new Set(majorCells(alpha).map(cellKey));
      const ok = majorCells(omega).every((cell) => leftKeys.has(cellKey(cell)));
      return scalar(ok ? 1 : 0);
    }
    default:
      throw domainError("no dyadic meaning for " + glyph);
  }
}

export function isPrimitiveGlyph(glyph) {
  return PRIMITIVE_INFO.some(([g]) => g === glyph) ||
    glyph in MONADIC_SCALAR || glyph in DYADIC_SCALAR;
}

export function primitiveInfo(glyph) {
  const row = PRIMITIVE_INFO.find(([g]) => g === glyph);
  if (!row) return null;
  return { glyph: row[0], name: row[1], monadic: row[2], dyadic: row[3] };
}

export { shapeText, subArray };
