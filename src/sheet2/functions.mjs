// Built-in function library (110+ functions). Each entry receives evaluated
// arguments (scalars or RangeValue) plus an evaluation context; lazy
// functions (IF, IFERROR, ...) receive thunks instead so untaken branches
// are never evaluated.
import {
  ERR, isError, isRange, isEmpty, toNumber, toBoolean, toText, unwrapScalar,
  compareValues, criteriaMatch, formatNumber, parseNumberString,
  serialFromParts, serialToParts, parseDateString, generalFormatNumber,
  wildcardToRegExp,
} from "./values.mjs";
import { parseRange, parseAddress, colToLetters, lettersToCol, MAX_ROW, MAX_COL } from "./address.mjs";

export const FUNCTION_REGISTRY = new Map();

function def(name, fn, opts = {}) {
  FUNCTION_REGISTRY.set(name, {
    name,
    fn,
    minArgs: opts.min ?? 0,
    maxArgs: opts.max ?? Infinity,
    lazy: opts.lazy ?? false,
    errorTolerant: opts.errorTolerant ?? false,
    volatile: opts.volatile ?? false,
    category: opts.category ?? "general",
    description: opts.description ?? "",
  });
}

export function registerFunction(name, fn, opts = {}) {
  const upper = String(name).toUpperCase();
  if (!/^[A-Z][A-Z0-9_.]*$/.test(upper)) throw new Error(`Bad function name: ${name}`);
  def(upper, fn, opts);
  return FUNCTION_REGISTRY.get(upper);
}

export function getFunction(name) {
  return FUNCTION_REGISTRY.get(String(name).toUpperCase()) ?? null;
}

export function listFunctions(category = null) {
  const all = [...FUNCTION_REGISTRY.values()];
  const filtered = category ? all.filter((f) => f.category === category) : all;
  return filtered.map(({ name, minArgs, maxArgs, category: cat, description }) => ({
    name, minArgs, maxArgs, category: cat, description,
  })).sort((a, b) => a.name.localeCompare(b.name));
}

// ---- argument helpers ----
export function flattenArgs(args) {
  const out = [];
  for (const arg of args) {
    if (isRange(arg)) out.push(...arg.flatten());
    else out.push(arg === undefined ? null : arg);
  }
  return out;
}

// Numbers for aggregation: range cells contribute only real numbers, while
// direct scalar arguments are coerced (SUM("5", TRUE) = 6 in Excel).
function collectNumbers(args, ctx) {
  const nums = [];
  for (const arg of args) {
    if (isRange(arg)) {
      for (const v of arg.flatten()) {
        if (isError(v)) return v;
        if (typeof v === "number") nums.push(v);
      }
    } else {
      if (isError(arg)) return arg;
      if (arg === null || arg === undefined) continue;
      const n = toNumber(arg, ctx);
      if (isError(n)) return n;
      nums.push(n);
    }
  }
  return nums;
}

function scalarNumber(arg, ctx) {
  return toNumber(arg, ctx);
}

function twoNumbers(args, ctx) {
  const a = scalarNumber(args[0], ctx);
  if (isError(a)) return a;
  const b = scalarNumber(args[1], ctx);
  if (isError(b)) return b;
  return [a, b];
}

function sortedNumbers(args, ctx) {
  const nums = collectNumbers(args, ctx);
  if (isError(nums)) return nums;
  return [...nums].sort((a, b) => a - b);
}

function criteriaPairs(args, startIndex) {
  const pairs = [];
  for (let i = startIndex; i + 1 < args.length; i += 2) {
    pairs.push({ range: args[i], criteria: args[i + 1] });
  }
  return pairs;
}

function rangeGrid(arg) {
  if (isRange(arg)) return arg;
  return null;
}

// Positions (flat index) where every criteria range matches.
function matchingIndices(pairs) {
  const grids = pairs.map((p) => rangeGrid(p.range));
  if (grids.some((g) => g === null)) return ERR.value();
  const size = grids[0].rows * grids[0].cols;
  for (const g of grids) {
    if (g.rows * g.cols !== size) return ERR.value();
  }
  const flats = grids.map((g) => g.flatten());
  const out = [];
  for (let i = 0; i < size; i++) {
    let ok = true;
    for (let p = 0; p < pairs.length; p++) {
      if (!criteriaMatch(flats[p][i], unwrapScalar(pairs[p].criteria))) { ok = false; break; }
    }
    if (ok) out.push(i);
  }
  return out;
}

function aggregateIf(args, ctx, mode) {
  // SUMIF(range, criteria[, sumRange]); AVERAGEIF likewise.
  const pairs = [{ range: args[0], criteria: args[1] }];
  const indices = matchingIndices(pairs);
  if (isError(indices)) return indices;
  const target = args[2] !== undefined ? rangeGrid(args[2]) : rangeGrid(args[0]);
  if (!target) return ERR.value();
  const flat = target.flatten();
  let sum = 0;
  let count = 0;
  for (const i of indices) {
    const v = flat[i];
    if (typeof v === "number") { sum += v; count++; }
  }
  if (mode === "sum") return sum;
  if (mode === "average") return count === 0 ? ERR.div0() : sum / count;
  return count;
}

function aggregateIfs(args, ctx, mode) {
  // SUMIFS(sumRange, critRange1, crit1, ...); MAXIFS/MINIFS same shape.
  const target = rangeGrid(args[0]);
  if (!target) return ERR.value();
  const pairs = criteriaPairs(args, 1);
  if (pairs.length === 0) return ERR.value();
  const indices = matchingIndices(pairs);
  if (isError(indices)) return indices;
  const flat = target.flatten();
  const values = indices.map((i) => flat[i]).filter((v) => typeof v === "number");
  if (mode === "sum") return values.reduce((a, b) => a + b, 0);
  if (mode === "average") {
    return values.length === 0 ? ERR.div0() : values.reduce((a, b) => a + b, 0) / values.length;
  }
  if (mode === "max") return values.length === 0 ? 0 : Math.max(...values);
  if (mode === "min") return values.length === 0 ? 0 : Math.min(...values);
  return values.length;
}

// ---- math & trigonometry ----
def("SUM", (args, ctx) => {
  const nums = collectNumbers(args, ctx);
  return isError(nums) ? nums : nums.reduce((a, b) => a + b, 0);
}, { min: 1, category: "math", description: "Sum of all numbers" });

def("PRODUCT", (args, ctx) => {
  const nums = collectNumbers(args, ctx);
  if (isError(nums)) return nums;
  return nums.length === 0 ? 0 : nums.reduce((a, b) => a * b, 1);
}, { min: 1, category: "math" });

def("SUMPRODUCT", (args) => {
  const grids = args.map(rangeGrid);
  if (grids.some((g) => g === null)) return ERR.value();
  const { rows, cols } = grids[0];
  if (grids.some((g) => g.rows !== rows || g.cols !== cols)) return ERR.value();
  let total = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let term = 1;
      for (const g of grids) {
        const v = g.get(r, c);
        if (isError(v)) return v;
        term *= typeof v === "number" ? v : 0;
      }
      total += term;
    }
  }
  return total;
}, { min: 1, category: "math" });

def("SUMSQ", (args, ctx) => {
  const nums = collectNumbers(args, ctx);
  return isError(nums) ? nums : nums.reduce((a, b) => a + b * b, 0);
}, { min: 1, category: "math" });

const UNARY_MATH = {
  ABS: Math.abs, EXP: Math.exp, SQRT: (x) => (x < 0 ? NaN : Math.sqrt(x)),
  LN: (x) => (x <= 0 ? NaN : Math.log(x)),
  LOG10: (x) => (x <= 0 ? NaN : Math.log10(x)),
  INT: Math.floor, SIGN: Math.sign,
  SIN: Math.sin, COS: Math.cos, TAN: Math.tan,
  ASIN: (x) => (x < -1 || x > 1 ? NaN : Math.asin(x)),
  ACOS: (x) => (x < -1 || x > 1 ? NaN : Math.acos(x)),
  ATAN: Math.atan, SINH: Math.sinh, COSH: Math.cosh, TANH: Math.tanh,
  DEGREES: (x) => (x * 180) / Math.PI,
  RADIANS: (x) => (x * Math.PI) / 180,
  EVEN: (x) => Math.sign(x) * Math.ceil(Math.abs(x) / 2) * 2,
  ODD: (x) => {
    const up = Math.ceil(Math.abs(x));
    return Math.sign(x || 1) * (up % 2 === 0 ? up + 1 : up);
  },
};
for (const [name, fn] of Object.entries(UNARY_MATH)) {
  def(name, (args, ctx) => {
    const n = scalarNumber(args[0], ctx);
    if (isError(n)) return n;
    const result = fn(n);
    return Number.isNaN(result) ? ERR.num() : result;
  }, { min: 1, max: 1, category: "math" });
}

def("PI", () => Math.PI, { max: 0, category: "math" });

def("POWER", (args, ctx) => {
  const pair = twoNumbers(args, ctx);
  if (isError(pair)) return pair;
  const result = pair[0] ** pair[1];
  return Number.isNaN(result) ? ERR.num() : result;
}, { min: 2, max: 2, category: "math" });

def("LOG", (args, ctx) => {
  const n = scalarNumber(args[0], ctx);
  if (isError(n)) return n;
  const base = args[1] === undefined ? 10 : scalarNumber(args[1], ctx);
  if (isError(base)) return base;
  if (n <= 0 || base <= 0 || base === 1) return ERR.num();
  return Math.log(n) / Math.log(base);
}, { min: 1, max: 2, category: "math" });

def("MOD", (args, ctx) => {
  const pair = twoNumbers(args, ctx);
  if (isError(pair)) return pair;
  if (pair[1] === 0) return ERR.div0();
  return pair[0] - pair[1] * Math.floor(pair[0] / pair[1]);
}, { min: 2, max: 2, category: "math" });

def("QUOTIENT", (args, ctx) => {
  const pair = twoNumbers(args, ctx);
  if (isError(pair)) return pair;
  if (pair[1] === 0) return ERR.div0();
  return Math.trunc(pair[0] / pair[1]);
}, { min: 2, max: 2, category: "math" });

def("ATAN2", (args, ctx) => {
  const pair = twoNumbers(args, ctx); // Excel order: ATAN2(x, y)
  if (isError(pair)) return pair;
  if (pair[0] === 0 && pair[1] === 0) return ERR.div0();
  return Math.atan2(pair[1], pair[0]);
}, { min: 2, max: 2, category: "math" });

function roundWithMode(args, ctx, mode) {
  const n = scalarNumber(args[0], ctx);
  if (isError(n)) return n;
  const digits = args[1] === undefined ? 0 : scalarNumber(args[1], ctx);
  if (isError(digits)) return digits;
  const factor = 10 ** Math.trunc(digits);
  const scaled = n * factor;
  let rounded;
  if (mode === "round") rounded = Math.sign(scaled) * Math.round(Math.abs(scaled));
  else if (mode === "up") rounded = Math.sign(scaled) * Math.ceil(Math.abs(scaled));
  else if (mode === "down") rounded = Math.trunc(scaled);
  else rounded = Math.trunc(scaled);
  return rounded / factor;
}
def("ROUND", (a, c) => roundWithMode(a, c, "round"), { min: 2, max: 2, category: "math" });
def("ROUNDUP", (a, c) => roundWithMode(a, c, "up"), { min: 2, max: 2, category: "math" });
def("ROUNDDOWN", (a, c) => roundWithMode(a, c, "down"), { min: 2, max: 2, category: "math" });
def("TRUNC", (a, c) => roundWithMode(a, c, "trunc"), { min: 1, max: 2, category: "math" });

def("MROUND", (args, ctx) => {
  const pair = twoNumbers(args, ctx);
  if (isError(pair)) return pair;
  if (pair[1] === 0) return 0;
  if (Math.sign(pair[0]) !== Math.sign(pair[1]) && pair[0] !== 0) return ERR.num();
  return Math.round(pair[0] / pair[1]) * pair[1];
}, { min: 2, max: 2, category: "math" });

function ceilingFloor(args, ctx, up) {
  const n = scalarNumber(args[0], ctx);
  if (isError(n)) return n;
  const significance = args[1] === undefined ? 1 : scalarNumber(args[1], ctx);
  if (isError(significance)) return significance;
  if (significance === 0) return 0;
  const ratio = n / significance;
  return (up ? Math.ceil(ratio) : Math.floor(ratio)) * significance;
}
def("CEILING", (a, c) => ceilingFloor(a, c, true), { min: 1, max: 2, category: "math" });
def("FLOOR", (a, c) => ceilingFloor(a, c, false), { min: 1, max: 2, category: "math" });

function gcdPair(a, b) {
  a = Math.abs(Math.trunc(a));
  b = Math.abs(Math.trunc(b));
  while (b) [a, b] = [b, a % b];
  return a;
}
def("GCD", (args, ctx) => {
  const nums = collectNumbers(args, ctx);
  if (isError(nums)) return nums;
  if (nums.some((n) => n < 0)) return ERR.num();
  return nums.reduce(gcdPair, 0);
}, { min: 1, category: "math" });

def("LCM", (args, ctx) => {
  const nums = collectNumbers(args, ctx);
  if (isError(nums)) return nums;
  if (nums.some((n) => n < 0)) return ERR.num();
  if (nums.some((n) => n === 0)) return 0;
  return nums.reduce((a, b) => (a / gcdPair(a, b)) * Math.trunc(b), 1);
}, { min: 1, category: "math" });

def("FACT", (args, ctx) => {
  const n = scalarNumber(args[0], ctx);
  if (isError(n)) return n;
  if (n < 0) return ERR.num();
  let result = 1;
  for (let i = 2; i <= Math.trunc(n); i++) result *= i;
  return result;
}, { min: 1, max: 1, category: "math" });

def("COMBIN", (args, ctx) => {
  const pair = twoNumbers(args, ctx);
  if (isError(pair)) return pair;
  const [n, k] = [Math.trunc(pair[0]), Math.trunc(pair[1])];
  if (n < 0 || k < 0 || k > n) return ERR.num();
  const kk = Math.min(k, n - k);
  let result = 1;
  for (let i = 1; i <= kk; i++) result = (result * (n - kk + i)) / i;
  return result;
}, { min: 2, max: 2, category: "math" });

def("PERMUT", (args, ctx) => {
  const pair = twoNumbers(args, ctx);
  if (isError(pair)) return pair;
  const [n, k] = [Math.trunc(pair[0]), Math.trunc(pair[1])];
  if (n < 0 || k < 0 || k > n) return ERR.num();
  let result = 1;
  for (let i = 0; i < k; i++) result *= n - i;
  return result;
}, { min: 2, max: 2, category: "math" });

def("RAND", (args, ctx) => (ctx.random ? ctx.random() : Math.random()),
  { max: 0, category: "math", volatile: true });

def("RANDBETWEEN", (args, ctx) => {
  const pair = twoNumbers(args, ctx);
  if (isError(pair)) return pair;
  const low = Math.ceil(pair[0]);
  const high = Math.floor(pair[1]);
  if (high < low) return ERR.num();
  const r = ctx.random ? ctx.random() : Math.random();
  return low + Math.floor(r * (high - low + 1));
}, { min: 2, max: 2, category: "math", volatile: true });

// ---- statistics ----
def("AVERAGE", (args, ctx) => {
  const nums = collectNumbers(args, ctx);
  if (isError(nums)) return nums;
  return nums.length === 0 ? ERR.div0() : nums.reduce((a, b) => a + b, 0) / nums.length;
}, { min: 1, category: "stats" });

def("AVERAGEA", (args) => {
  const values = flattenArgs(args).filter((v) => !isEmpty(v));
  if (values.some(isError)) return values.find(isError);
  if (values.length === 0) return ERR.div0();
  let sum = 0;
  for (const v of values) {
    if (typeof v === "number") sum += v;
    else if (typeof v === "boolean") sum += v ? 1 : 0;
    // text counts as 0 in AVERAGEA
  }
  return sum / values.length;
}, { min: 1, category: "stats" });

def("MEDIAN", (args, ctx) => {
  const nums = sortedNumbers(args, ctx);
  if (isError(nums)) return nums;
  if (nums.length === 0) return ERR.num();
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}, { min: 1, category: "stats" });

def("MODE", (args, ctx) => {
  const nums = collectNumbers(args, ctx);
  if (isError(nums)) return nums;
  const counts = new Map();
  for (const n of nums) counts.set(n, (counts.get(n) ?? 0) + 1);
  let best = null;
  let bestCount = 1;
  for (const [value, count] of counts) {
    if (count > bestCount) { best = value; bestCount = count; }
  }
  return best === null ? ERR.na() : best;
}, { min: 1, category: "stats" });

function varianceOf(nums, sample) {
  if (nums.length === 0 || (sample && nums.length < 2)) return null;
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  const ss = nums.reduce((a, b) => a + (b - mean) ** 2, 0);
  return ss / (sample ? nums.length - 1 : nums.length);
}
def("VAR", (args, ctx) => {
  const nums = collectNumbers(args, ctx);
  if (isError(nums)) return nums;
  const v = varianceOf(nums, true);
  return v === null ? ERR.div0() : v;
}, { min: 1, category: "stats" });
def("VARP", (args, ctx) => {
  const nums = collectNumbers(args, ctx);
  if (isError(nums)) return nums;
  const v = varianceOf(nums, false);
  return v === null ? ERR.div0() : v;
}, { min: 1, category: "stats" });
def("STDEV", (args, ctx) => {
  const nums = collectNumbers(args, ctx);
  if (isError(nums)) return nums;
  const v = varianceOf(nums, true);
  return v === null ? ERR.div0() : Math.sqrt(v);
}, { min: 1, category: "stats" });
def("STDEVP", (args, ctx) => {
  const nums = collectNumbers(args, ctx);
  if (isError(nums)) return nums;
  const v = varianceOf(nums, false);
  return v === null ? ERR.div0() : Math.sqrt(v);
}, { min: 1, category: "stats" });

def("MIN", (args, ctx) => {
  const nums = collectNumbers(args, ctx);
  if (isError(nums)) return nums;
  return nums.length === 0 ? 0 : Math.min(...nums);
}, { min: 1, category: "stats" });
def("MAX", (args, ctx) => {
  const nums = collectNumbers(args, ctx);
  if (isError(nums)) return nums;
  return nums.length === 0 ? 0 : Math.max(...nums);
}, { min: 1, category: "stats" });

def("LARGE", (args, ctx) => {
  const k = scalarNumber(args[1], ctx);
  if (isError(k)) return k;
  const nums = sortedNumbers([args[0]], ctx);
  if (isError(nums)) return nums;
  const idx = nums.length - Math.trunc(k);
  return idx < 0 || idx >= nums.length ? ERR.num() : nums[idx];
}, { min: 2, max: 2, category: "stats" });
def("SMALL", (args, ctx) => {
  const k = scalarNumber(args[1], ctx);
  if (isError(k)) return k;
  const nums = sortedNumbers([args[0]], ctx);
  if (isError(nums)) return nums;
  const idx = Math.trunc(k) - 1;
  return idx < 0 || idx >= nums.length ? ERR.num() : nums[idx];
}, { min: 2, max: 2, category: "stats" });

def("COUNT", (args) => {
  let count = 0;
  for (const arg of args) {
    if (isRange(arg)) {
      for (const v of arg.flatten()) if (typeof v === "number") count++;
    } else if (typeof arg === "number") count++;
    else if (typeof arg === "string" && parseNumberString(arg) !== null) count++;
    else if (typeof arg === "boolean") count++;
  }
  return count;
}, { min: 1, category: "stats" });

def("COUNTA", (args) => flattenArgs(args).filter((v) => !isEmpty(v)).length,
  { min: 1, category: "stats" });
def("COUNTBLANK", (args) => flattenArgs(args).filter((v) => isEmpty(v)).length,
  { min: 1, category: "stats" });

def("COUNTIF", (args) => {
  const indices = matchingIndices([{ range: args[0], criteria: args[1] }]);
  return isError(indices) ? indices : indices.length;
}, { min: 2, max: 2, category: "stats" });
def("COUNTIFS", (args) => {
  const pairs = criteriaPairs(args, 0);
  if (pairs.length === 0 || args.length % 2 !== 0) return ERR.value();
  const indices = matchingIndices(pairs);
  return isError(indices) ? indices : indices.length;
}, { min: 2, category: "stats" });
def("SUMIF", (args, ctx) => aggregateIf(args, ctx, "sum"), { min: 2, max: 3, category: "stats" });
def("AVERAGEIF", (args, ctx) => aggregateIf(args, ctx, "average"), { min: 2, max: 3, category: "stats" });
def("SUMIFS", (args, ctx) => aggregateIfs(args, ctx, "sum"), { min: 3, category: "stats" });
def("AVERAGEIFS", (args, ctx) => aggregateIfs(args, ctx, "average"), { min: 3, category: "stats" });
def("MAXIFS", (args, ctx) => aggregateIfs(args, ctx, "max"), { min: 3, category: "stats" });
def("MINIFS", (args, ctx) => aggregateIfs(args, ctx, "min"), { min: 3, category: "stats" });

function percentileOf(nums, p) {
  if (nums.length === 0) return ERR.num();
  if (p < 0 || p > 1) return ERR.num();
  const sorted = [...nums].sort((a, b) => a - b);
  const rank = p * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  if (low === high) return sorted[low];
  return sorted[low] + (sorted[high] - sorted[low]) * (rank - low);
}
def("PERCENTILE", (args, ctx) => {
  const p = scalarNumber(args[1], ctx);
  if (isError(p)) return p;
  const nums = collectNumbers([args[0]], ctx);
  return isError(nums) ? nums : percentileOf(nums, p);
}, { min: 2, max: 2, category: "stats" });
def("QUARTILE", (args, ctx) => {
  const q = scalarNumber(args[1], ctx);
  if (isError(q)) return q;
  const nums = collectNumbers([args[0]], ctx);
  if (isError(nums)) return nums;
  const map = { 0: 0, 1: 0.25, 2: 0.5, 3: 0.75, 4: 1 };
  if (!(Math.trunc(q) in map)) return ERR.num();
  return percentileOf(nums, map[Math.trunc(q)]);
}, { min: 2, max: 2, category: "stats" });

def("RANK", (args, ctx) => {
  const value = scalarNumber(args[0], ctx);
  if (isError(value)) return value;
  const nums = collectNumbers([args[1]], ctx);
  if (isError(nums)) return nums;
  const ascending = args[2] !== undefined && toBoolean(args[2], ctx) === true;
  if (!nums.includes(value)) return ERR.na();
  const better = nums.filter((n) => (ascending ? n < value : n > value)).length;
  return better + 1;
}, { min: 2, max: 3, category: "stats" });

function pairedNumbers(args, ctx) {
  const a = collectNumbers([args[0]], ctx);
  if (isError(a)) return a;
  const b = collectNumbers([args[1]], ctx);
  if (isError(b)) return b;
  if (a.length !== b.length || a.length === 0) return ERR.na();
  return [a, b];
}
function regression(args, ctx) {
  const pair = pairedNumbers(args, ctx); // (knownY, knownX)
  if (isError(pair)) return pair;
  const [ys, xs] = pair;
  const n = xs.length;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - meanX) * (ys[i] - meanY);
    sxx += (xs[i] - meanX) ** 2;
    syy += (ys[i] - meanY) ** 2;
  }
  return { n, meanX, meanY, sxy, sxx, syy };
}
def("CORREL", (args, ctx) => {
  const r = regression(args, ctx);
  if (isError(r)) return r;
  if (r.sxx === 0 || r.syy === 0) return ERR.div0();
  return r.sxy / Math.sqrt(r.sxx * r.syy);
}, { min: 2, max: 2, category: "stats" });
def("SLOPE", (args, ctx) => {
  const r = regression(args, ctx);
  if (isError(r)) return r;
  return r.sxx === 0 ? ERR.div0() : r.sxy / r.sxx;
}, { min: 2, max: 2, category: "stats" });
def("INTERCEPT", (args, ctx) => {
  const r = regression(args, ctx);
  if (isError(r)) return r;
  return r.sxx === 0 ? ERR.div0() : r.meanY - (r.sxy / r.sxx) * r.meanX;
}, { min: 2, max: 2, category: "stats" });
def("RSQ", (args, ctx) => {
  const r = regression(args, ctx);
  if (isError(r)) return r;
  if (r.sxx === 0 || r.syy === 0) return ERR.div0();
  return (r.sxy ** 2) / (r.sxx * r.syy);
}, { min: 2, max: 2, category: "stats" });
def("FORECAST", (args, ctx) => {
  const x = scalarNumber(args[0], ctx);
  if (isError(x)) return x;
  const r = regression([args[1], args[2]], ctx);
  if (isError(r)) return r;
  if (r.sxx === 0) return ERR.div0();
  const slope = r.sxy / r.sxx;
  return r.meanY - slope * r.meanX + slope * x;
}, { min: 3, max: 3, category: "stats" });

def("GEOMEAN", (args, ctx) => {
  const nums = collectNumbers(args, ctx);
  if (isError(nums)) return nums;
  if (nums.length === 0 || nums.some((n) => n <= 0)) return ERR.num();
  return Math.exp(nums.reduce((a, b) => a + Math.log(b), 0) / nums.length);
}, { min: 1, category: "stats" });
def("HARMEAN", (args, ctx) => {
  const nums = collectNumbers(args, ctx);
  if (isError(nums)) return nums;
  if (nums.length === 0 || nums.some((n) => n <= 0)) return ERR.num();
  return nums.length / nums.reduce((a, b) => a + 1 / b, 0);
}, { min: 1, category: "stats" });
def("TRIMMEAN", (args, ctx) => {
  const percent = scalarNumber(args[1], ctx);
  if (isError(percent)) return percent;
  const nums = sortedNumbers([args[0]], ctx);
  if (isError(nums)) return nums;
  if (percent < 0 || percent >= 1) return ERR.num();
  const trim = Math.floor((nums.length * percent) / 2);
  const kept = nums.slice(trim, nums.length - trim);
  return kept.length === 0 ? ERR.num() : kept.reduce((a, b) => a + b, 0) / kept.length;
}, { min: 2, max: 2, category: "stats" });

// ---- logic & information ----
def("IF", (thunks, ctx) => {
  const cond = toBoolean(thunks[0](), ctx);
  if (isError(cond)) return cond;
  if (cond) return thunks[1] ? thunks[1]() : true;
  return thunks[2] ? thunks[2]() : false;
}, { min: 1, max: 3, lazy: true, category: "logic" });

def("IFS", (thunks, ctx) => {
  for (let i = 0; i + 1 < thunks.length; i += 2) {
    const cond = toBoolean(thunks[i](), ctx);
    if (isError(cond)) return cond;
    if (cond) return thunks[i + 1]();
  }
  return ERR.na();
}, { min: 2, lazy: true, category: "logic" });

def("IFERROR", (thunks) => {
  const value = thunks[0]();
  if (isRange(value)) {
    const flat = value.flatten();
    if (flat.some(isError)) {
      return value.map((v) => (isError(v) ? unwrapScalar(thunks[1]()) : v));
    }
    return value;
  }
  return isError(value) ? thunks[1]() : value;
}, { min: 2, max: 2, lazy: true, errorTolerant: true, category: "logic" });

def("IFNA", (thunks) => {
  const value = thunks[0]();
  return isError(value) && value.code === "#N/A" ? thunks[1]() : value;
}, { min: 2, max: 2, lazy: true, errorTolerant: true, category: "logic" });

def("SWITCH", (thunks, ctx) => {
  const target = thunks[0]();
  let i = 1;
  for (; i + 1 < thunks.length; i += 2) {
    const candidate = thunks[i]();
    if (compareValues(unwrapScalar(target, ctx), unwrapScalar(candidate, ctx)) === 0) {
      return thunks[i + 1]();
    }
  }
  if (i < thunks.length) return thunks[i]();
  return ERR.na();
}, { min: 3, lazy: true, category: "logic" });

function logicalReduce(args, ctx, mode) {
  const values = [];
  for (const arg of args) {
    if (isRange(arg)) {
      for (const v of arg.flatten()) {
        if (isError(v)) return v;
        if (typeof v === "boolean") values.push(v);
        else if (typeof v === "number") values.push(v !== 0);
      }
    } else {
      const b = toBoolean(arg, ctx);
      if (isError(b)) return b;
      values.push(b);
    }
  }
  if (values.length === 0) return ERR.value();
  if (mode === "and") return values.every(Boolean);
  if (mode === "or") return values.some(Boolean);
  return values.filter(Boolean).length % 2 === 1; // xor
}
def("AND", (a, c) => logicalReduce(a, c, "and"), { min: 1, category: "logic" });
def("OR", (a, c) => logicalReduce(a, c, "or"), { min: 1, category: "logic" });
def("XOR", (a, c) => logicalReduce(a, c, "xor"), { min: 1, category: "logic" });
def("NOT", (args, ctx) => {
  const b = toBoolean(args[0], ctx);
  return isError(b) ? b : !b;
}, { min: 1, max: 1, category: "logic" });
def("TRUE", () => true, { max: 0, category: "logic" });
def("FALSE", () => false, { max: 0, category: "logic" });

const TYPE_TESTS = {
  ISBLANK: (v) => isEmpty(v),
  ISNUMBER: (v) => typeof v === "number",
  ISTEXT: (v) => typeof v === "string",
  ISLOGICAL: (v) => typeof v === "boolean",
  ISERROR: (v) => isError(v),
  ISERR: (v) => isError(v) && v.code !== "#N/A",
  ISNA: (v) => isError(v) && v.code === "#N/A",
};
for (const [name, test] of Object.entries(TYPE_TESTS)) {
  def(name, (args, ctx) => test(unwrapScalar(args[0], ctx)),
    { min: 1, max: 1, errorTolerant: true, category: "info" });
}
def("NA", () => ERR.na(), { max: 0, category: "info" });
def("TYPE", (args, ctx) => {
  const v = args[0];
  if (isRange(v)) return 64;
  const s = unwrapScalar(v, ctx);
  if (typeof s === "number") return 1;
  if (typeof s === "string") return 2;
  if (typeof s === "boolean") return 4;
  if (isError(s)) return 16;
  return 1;
}, { min: 1, max: 1, errorTolerant: true, category: "info" });
def("N", (args, ctx) => {
  const s = unwrapScalar(args[0], ctx);
  if (isError(s)) return s;
  if (typeof s === "number") return s;
  if (typeof s === "boolean") return s ? 1 : 0;
  return 0;
}, { min: 1, max: 1, category: "info" });
def("T", (args, ctx) => {
  const s = unwrapScalar(args[0], ctx);
  return typeof s === "string" ? s : "";
}, { min: 1, max: 1, category: "info" });

// ---- lookup & reference ----
function findMatch(lookup, values, matchType) {
  if (matchType === 0) {
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (typeof lookup === "string" && typeof v === "string" &&
          (lookup.includes("*") || lookup.includes("?"))) {
        if (wildcardToRegExp(lookup).test(v)) return i;
      } else if (compareValues(v, lookup) === 0) return i;
    }
    return -1;
  }
  // Approximate match assumes sorted order (ascending for 1, descending -1).
  let best = -1;
  for (let i = 0; i < values.length; i++) {
    const cmp = compareValues(values[i], lookup);
    if (cmp === null) continue;
    if (matchType === 1 && cmp <= 0) best = i;
    if (matchType === -1 && cmp >= 0) best = i;
  }
  return best;
}

def("VLOOKUP", (args, ctx) => {
  const table = rangeGrid(args[1]);
  if (!table) return ERR.value();
  const colIndex = scalarNumber(args[2], ctx);
  if (isError(colIndex)) return colIndex;
  const col = Math.trunc(colIndex);
  if (col < 1) return ERR.value();
  if (col > table.cols) return ERR.ref();
  const exact = args[3] !== undefined && toBoolean(args[3], ctx) === false;
  const lookup = unwrapScalar(args[0], ctx);
  if (isError(lookup)) return lookup;
  const row = findMatch(lookup, table.colValues(0), exact ? 0 : 1);
  if (row === -1) return ERR.na();
  return table.get(row, col - 1);
}, { min: 3, max: 4, category: "lookup" });

def("HLOOKUP", (args, ctx) => {
  const table = rangeGrid(args[1]);
  if (!table) return ERR.value();
  const rowIndex = scalarNumber(args[2], ctx);
  if (isError(rowIndex)) return rowIndex;
  const row = Math.trunc(rowIndex);
  if (row < 1) return ERR.value();
  if (row > table.rows) return ERR.ref();
  const exact = args[3] !== undefined && toBoolean(args[3], ctx) === false;
  const lookup = unwrapScalar(args[0], ctx);
  if (isError(lookup)) return lookup;
  const col = findMatch(lookup, table.rowValues(0), exact ? 0 : 1);
  if (col === -1) return ERR.na();
  return table.get(row - 1, col);
}, { min: 3, max: 4, category: "lookup" });

def("XLOOKUP", (args, ctx) => {
  const lookup = unwrapScalar(args[0], ctx);
  if (isError(lookup)) return lookup;
  const search = rangeGrid(args[1]);
  const results = rangeGrid(args[2]);
  if (!search || !results) return ERR.value();
  const searchFlat = search.flatten();
  const idx = findMatch(lookup, searchFlat, 0);
  if (idx === -1) return args[3] !== undefined ? unwrapScalar(args[3], ctx) : ERR.na();
  const flat = results.flatten();
  return idx < flat.length ? flat[idx] : ERR.value();
}, { min: 3, max: 4, category: "lookup" });

def("INDEX", (args, ctx) => {
  const grid = rangeGrid(args[0]);
  if (!grid) {
    return args[1] !== undefined && Math.trunc(toNumber(args[1], ctx)) === 1
      ? unwrapScalar(args[0], ctx) : ERR.ref();
  }
  const rowNum = scalarNumber(args[1], ctx);
  if (isError(rowNum)) return rowNum;
  const colNum = args[2] === undefined ? null : scalarNumber(args[2], ctx);
  if (isError(colNum)) return colNum;
  const row = Math.trunc(rowNum);
  if (grid.rows === 1 && colNum === null) {
    return row >= 1 && row <= grid.cols ? grid.get(0, row - 1) : ERR.ref();
  }
  if (grid.cols === 1 && colNum === null) {
    return row >= 1 && row <= grid.rows ? grid.get(row - 1, 0) : ERR.ref();
  }
  const col = colNum === null ? 1 : Math.trunc(colNum);
  if (row === 0 && col >= 1 && col <= grid.cols) {
    return grid.slice(0, col - 1, grid.rows - 1, col - 1);
  }
  if (col === 0 && row >= 1 && row <= grid.rows) {
    return grid.slice(row - 1, 0, row - 1, grid.cols - 1);
  }
  if (row < 1 || row > grid.rows || col < 1 || col > grid.cols) return ERR.ref();
  return grid.get(row - 1, col - 1);
}, { min: 2, max: 3, category: "lookup" });

def("MATCH", (args, ctx) => {
  const grid = rangeGrid(args[1]);
  if (!grid) return ERR.value();
  if (grid.rows > 1 && grid.cols > 1) return ERR.na();
  const matchType = args[2] === undefined ? 1 : scalarNumber(args[2], ctx);
  if (isError(matchType)) return matchType;
  const lookup = unwrapScalar(args[0], ctx);
  if (isError(lookup)) return lookup;
  const idx = findMatch(lookup, grid.flatten(), Math.sign(matchType));
  return idx === -1 ? ERR.na() : idx + 1;
}, { min: 2, max: 3, category: "lookup" });

def("LOOKUP", (args, ctx) => {
  const lookup = unwrapScalar(args[0], ctx);
  if (isError(lookup)) return lookup;
  const search = rangeGrid(args[1]);
  if (!search) return ERR.value();
  if (args[2] !== undefined) {
    const results = rangeGrid(args[2]);
    if (!results) return ERR.value();
    const idx = findMatch(lookup, search.flatten(), 1);
    if (idx === -1) return ERR.na();
    return results.flatten()[idx] ?? ERR.na();
  }
  // Array form: search first row/column, return last row/column.
  if (search.cols >= search.rows) {
    const col = findMatch(lookup, search.rowValues(0), 1);
    return col === -1 ? ERR.na() : search.get(search.rows - 1, col);
  }
  const row = findMatch(lookup, search.colValues(0), 1);
  return row === -1 ? ERR.na() : search.get(row, search.cols - 1);
}, { min: 2, max: 3, category: "lookup" });

def("CHOOSE", (thunks, ctx) => {
  const index = toNumber(thunks[0](), ctx);
  if (isError(index)) return index;
  const i = Math.trunc(index);
  if (i < 1 || i >= thunks.length) return ERR.value();
  return thunks[i]();
}, { min: 2, lazy: true, category: "lookup" });

def("ROW", (args, ctx) => {
  if (args.length === 0) return ctx.cell ? ctx.cell.row : ERR.value();
  const grid = rangeGrid(args[0]);
  if (grid) {
    if (grid.rows === 1) return grid.r1;
    const values = [];
    for (let r = 0; r < grid.rows; r++) values.push([grid.r1 + r]);
    return new grid.constructor(values, { sheet: grid.sheet, c1: grid.c1, r1: grid.r1 });
  }
  return ERR.value();
}, { max: 1, category: "lookup" });

def("COLUMN", (args, ctx) => {
  if (args.length === 0) return ctx.cell ? ctx.cell.col : ERR.value();
  const grid = rangeGrid(args[0]);
  if (grid) {
    if (grid.cols === 1) return grid.c1;
    const values = [Array.from({ length: grid.cols }, (_, c) => grid.c1 + c)];
    return new grid.constructor(values, { sheet: grid.sheet, c1: grid.c1, r1: grid.r1 });
  }
  return ERR.value();
}, { max: 1, category: "lookup" });

def("ROWS", (args) => (isRange(args[0]) ? args[0].rows : 1), { min: 1, max: 1, category: "lookup" });
def("COLUMNS", (args) => (isRange(args[0]) ? args[0].cols : 1), { min: 1, max: 1, category: "lookup" });

def("TRANSPOSE", (args) => {
  const grid = rangeGrid(args[0]);
  return grid ? grid.transpose() : unwrapScalar(args[0]);
}, { min: 1, max: 1, category: "lookup" });

def("OFFSET", (args, ctx) => {
  const base = rangeGrid(args[0]);
  if (!base || !ctx.resolveRange) return ERR.value();
  const dRow = scalarNumber(args[1], ctx);
  const dCol = scalarNumber(args[2], ctx);
  if (isError(dRow)) return dRow;
  if (isError(dCol)) return dCol;
  const height = args[3] === undefined ? base.rows : scalarNumber(args[3], ctx);
  const width = args[4] === undefined ? base.cols : scalarNumber(args[4], ctx);
  if (isError(height)) return height;
  if (isError(width)) return width;
  const r1 = base.r1 + Math.trunc(dRow);
  const c1 = base.c1 + Math.trunc(dCol);
  const h = Math.trunc(height);
  const w = Math.trunc(width);
  if (r1 < 1 || c1 < 1 || h < 1 || w < 1 || r1 + h - 1 > MAX_ROW || c1 + w - 1 > MAX_COL) {
    return ERR.ref();
  }
  return ctx.resolveRange(base.sheet ?? ctx.sheet, c1, r1, c1 + w - 1, r1 + h - 1);
}, { min: 3, max: 5, category: "lookup", volatile: true });

def("INDIRECT", (args, ctx) => {
  const text = toText(args[0], ctx);
  if (isError(text)) return text;
  if (!ctx.resolveRange || !ctx.resolveCell) return ERR.ref();
  const trimmed = text.trim();
  try {
    if (trimmed.includes(":")) {
      const range = parseRange(trimmed);
      return ctx.resolveRange(range.sheet ?? ctx.sheet, range.c1, range.r1, range.c2, range.r2);
    }
    const addr = parseAddress(trimmed);
    return ctx.resolveCell(addr.sheet ?? ctx.sheet, addr.col, addr.row);
  } catch {
    if (ctx.resolveName) {
      const named = ctx.resolveName(trimmed, ctx.sheet);
      if (!isError(named)) return named;
    }
    return ERR.ref();
  }
}, { min: 1, max: 2, category: "lookup", volatile: true });

def("ADDRESS", (args, ctx) => {
  const row = scalarNumber(args[0], ctx);
  const col = scalarNumber(args[1], ctx);
  if (isError(row)) return row;
  if (isError(col)) return col;
  if (row < 1 || row > MAX_ROW || col < 1 || col > MAX_COL) return ERR.value();
  const absType = args[2] === undefined ? 1 : Math.trunc(scalarNumber(args[2], ctx));
  const colAbs = absType === 1 || absType === 3;
  const rowAbs = absType === 1 || absType === 2;
  const sheetPart = args[4] !== undefined ? toText(args[4], ctx) + "!" : "";
  if (isError(sheetPart)) return sheetPart;
  return sheetPart + (colAbs ? "$" : "") + colToLetters(Math.trunc(col)) +
    (rowAbs ? "$" : "") + String(Math.trunc(row));
}, { min: 2, max: 5, category: "lookup" });

// ---- text ----
def("CONCAT", (args, ctx) => {
  let out = "";
  for (const v of flattenArgs(args)) {
    const text = toText(v, ctx);
    if (isError(text)) return text;
    out += text;
  }
  return out;
}, { min: 1, category: "text" });
def("CONCATENATE", (args, ctx) => {
  let out = "";
  for (const arg of args) {
    const text = toText(arg, ctx);
    if (isError(text)) return text;
    out += text;
  }
  return out;
}, { min: 1, category: "text" });
def("TEXTJOIN", (args, ctx) => {
  const delimiter = toText(args[0], ctx);
  if (isError(delimiter)) return delimiter;
  const ignoreEmpty = toBoolean(args[1], ctx);
  if (isError(ignoreEmpty)) return ignoreEmpty;
  const parts = [];
  for (const v of flattenArgs(args.slice(2))) {
    if (ignoreEmpty && isEmpty(v)) continue;
    const text = toText(v, ctx);
    if (isError(text)) return text;
    parts.push(text);
  }
  return parts.join(delimiter);
}, { min: 3, category: "text" });

function textArg(args, ctx, index = 0) {
  return toText(args[index], ctx);
}
def("LEFT", (args, ctx) => {
  const text = textArg(args, ctx);
  if (isError(text)) return text;
  const n = args[1] === undefined ? 1 : scalarNumber(args[1], ctx);
  if (isError(n)) return n;
  if (n < 0) return ERR.value();
  return [...text].slice(0, Math.trunc(n)).join("");
}, { min: 1, max: 2, category: "text" });
def("RIGHT", (args, ctx) => {
  const text = textArg(args, ctx);
  if (isError(text)) return text;
  const n = args[1] === undefined ? 1 : scalarNumber(args[1], ctx);
  if (isError(n)) return n;
  if (n < 0) return ERR.value();
  const chars = [...text];
  return chars.slice(Math.max(0, chars.length - Math.trunc(n))).join("");
}, { min: 1, max: 2, category: "text" });
def("MID", (args, ctx) => {
  const text = textArg(args, ctx);
  if (isError(text)) return text;
  const start = scalarNumber(args[1], ctx);
  const count = scalarNumber(args[2], ctx);
  if (isError(start)) return start;
  if (isError(count)) return count;
  if (start < 1 || count < 0) return ERR.value();
  return [...text].slice(Math.trunc(start) - 1, Math.trunc(start) - 1 + Math.trunc(count)).join("");
}, { min: 3, max: 3, category: "text" });
def("LEN", (args, ctx) => {
  const text = textArg(args, ctx);
  return isError(text) ? text : [...text].length;
}, { min: 1, max: 1, category: "text" });
def("UPPER", (args, ctx) => {
  const text = textArg(args, ctx);
  return isError(text) ? text : text.toUpperCase();
}, { min: 1, max: 1, category: "text" });
def("LOWER", (args, ctx) => {
  const text = textArg(args, ctx);
  return isError(text) ? text : text.toLowerCase();
}, { min: 1, max: 1, category: "text" });
def("PROPER", (args, ctx) => {
  const text = textArg(args, ctx);
  if (isError(text)) return text;
  return text.toLowerCase().replace(/(^|[^A-Za-zÀ-ÿ])([a-zà-ÿ])/g,
    (_, before, ch) => before + ch.toUpperCase());
}, { min: 1, max: 1, category: "text" });
def("TRIM", (args, ctx) => {
  const text = textArg(args, ctx);
  return isError(text) ? text : text.replace(/\s+/g, " ").trim();
}, { min: 1, max: 1, category: "text" });
def("CLEAN", (args, ctx) => {
  const text = textArg(args, ctx);
  return isError(text) ? text : text.replace(/[\u0000-\u001f\u007f]/g, "");
}, { min: 1, max: 1, category: "text" });
def("REPT", (args, ctx) => {
  const text = textArg(args, ctx);
  if (isError(text)) return text;
  const n = scalarNumber(args[1], ctx);
  if (isError(n)) return n;
  if (n < 0) return ERR.value();
  const result = text.repeat(Math.trunc(n));
  return result.length > 32767 ? ERR.value() : result;
}, { min: 2, max: 2, category: "text" });
def("SUBSTITUTE", (args, ctx) => {
  const text = textArg(args, ctx);
  const oldText = textArg(args, ctx, 1);
  const newText = textArg(args, ctx, 2);
  for (const v of [text, oldText, newText]) if (isError(v)) return v;
  if (oldText === "") return text;
  if (args[3] === undefined) return text.split(oldText).join(newText);
  const instance = scalarNumber(args[3], ctx);
  if (isError(instance)) return instance;
  if (instance < 1) return ERR.value();
  let seen = 0;
  let index = -1;
  let from = 0;
  while (seen < Math.trunc(instance)) {
    index = text.indexOf(oldText, from);
    if (index === -1) return text;
    seen++;
    from = index + oldText.length;
  }
  return text.slice(0, index) + newText + text.slice(index + oldText.length);
}, { min: 3, max: 4, category: "text" });
def("REPLACE", (args, ctx) => {
  const text = textArg(args, ctx);
  const newText = textArg(args, ctx, 3);
  const start = scalarNumber(args[1], ctx);
  const count = scalarNumber(args[2], ctx);
  for (const v of [text, newText, start, count]) if (isError(v)) return v;
  if (start < 1 || count < 0) return ERR.value();
  const chars = [...text];
  return chars.slice(0, Math.trunc(start) - 1).join("") + newText +
    chars.slice(Math.trunc(start) - 1 + Math.trunc(count)).join("");
}, { min: 4, max: 4, category: "text" });
function findText(args, ctx, caseSensitive) {
  const needle = textArg(args, ctx, 0);
  const haystack = textArg(args, ctx, 1);
  if (isError(needle)) return needle;
  if (isError(haystack)) return haystack;
  const start = args[2] === undefined ? 1 : scalarNumber(args[2], ctx);
  if (isError(start)) return start;
  if (start < 1 || start > haystack.length + 1) return ERR.value();
  if (needle === "") return Math.trunc(start);
  if (!caseSensitive && (needle.includes("*") || needle.includes("?"))) {
    const pattern = new RegExp(wildcardToRegExp(needle).source.slice(1, -1), "is");
    const match = pattern.exec(haystack.slice(Math.trunc(start) - 1));
    return match ? Math.trunc(start) + match.index : ERR.value();
  }
  const hay = caseSensitive ? haystack : haystack.toLowerCase();
  const ndl = caseSensitive ? needle : needle.toLowerCase();
  const idx = hay.indexOf(ndl, Math.trunc(start) - 1);
  return idx === -1 ? ERR.value() : idx + 1;
}
def("FIND", (a, c) => findText(a, c, true), { min: 2, max: 3, category: "text" });
def("SEARCH", (a, c) => findText(a, c, false), { min: 2, max: 3, category: "text" });
def("EXACT", (args, ctx) => {
  const a = textArg(args, ctx, 0);
  const b = textArg(args, ctx, 1);
  if (isError(a)) return a;
  if (isError(b)) return b;
  return a === b;
}, { min: 2, max: 2, category: "text" });
def("VALUE", (args, ctx) => {
  const text = textArg(args, ctx);
  if (isError(text)) return text;
  const n = parseNumberString(text);
  if (n !== null) return n;
  const serial = parseDateString(text);
  return serial !== null ? serial : ERR.value();
}, { min: 1, max: 1, category: "text" });
def("NUMBERVALUE", (args, ctx) => {
  let text = textArg(args, ctx);
  if (isError(text)) return text;
  const decimalSep = args[1] === undefined ? "." : textArg(args, ctx, 1);
  const groupSep = args[2] === undefined ? "," : textArg(args, ctx, 2);
  if (isError(decimalSep)) return decimalSep;
  if (isError(groupSep)) return groupSep;
  if (groupSep) text = text.split(groupSep).join("");
  if (decimalSep && decimalSep !== ".") text = text.split(decimalSep).join(".");
  const n = parseNumberString(text);
  return n === null ? ERR.value() : n;
}, { min: 1, max: 3, category: "text" });
def("CHAR", (args, ctx) => {
  const n = scalarNumber(args[0], ctx);
  if (isError(n)) return n;
  if (n < 1 || n > 255) return ERR.value();
  return String.fromCharCode(Math.trunc(n));
}, { min: 1, max: 1, category: "text" });
def("CODE", (args, ctx) => {
  const text = textArg(args, ctx);
  if (isError(text)) return text;
  return text.length === 0 ? ERR.value() : text.charCodeAt(0);
}, { min: 1, max: 1, category: "text" });
def("TEXT", (args, ctx) => {
  const format = textArg(args, ctx, 1);
  if (isError(format)) return format;
  const value = unwrapScalar(args[0], ctx);
  if (isError(value)) return value;
  return formatNumber(value, format);
}, { min: 2, max: 2, category: "text" });
def("FIXED", (args, ctx) => {
  const n = scalarNumber(args[0], ctx);
  if (isError(n)) return n;
  const decimals = args[1] === undefined ? 2 : scalarNumber(args[1], ctx);
  if (isError(decimals)) return decimals;
  const noCommas = args[2] !== undefined && toBoolean(args[2], ctx) === true;
  const pattern = (noCommas ? "0" : "#,##0") + (decimals > 0 ? "." + "0".repeat(Math.trunc(decimals)) : "");
  return formatNumber(n, pattern);
}, { min: 1, max: 3, category: "text" });
def("DOLLAR", (args, ctx) => {
  const n = scalarNumber(args[0], ctx);
  if (isError(n)) return n;
  const decimals = args[1] === undefined ? 2 : scalarNumber(args[1], ctx);
  if (isError(decimals)) return decimals;
  const pattern = '"$"#,##0' + (decimals > 0 ? "." + "0".repeat(Math.trunc(decimals)) : "");
  return formatNumber(n, pattern);
}, { min: 1, max: 2, category: "text" });

// ---- date & time ----
def("DATE", (args, ctx) => {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const n = scalarNumber(args[i], ctx);
    if (isError(n)) return n;
    parts.push(Math.trunc(n));
  }
  let [year, month, day] = parts;
  if (year < 0) return ERR.num();
  if (year < 1900) year += 1900;
  return serialFromParts(year, month, day);
}, { min: 3, max: 3, category: "date" });
def("TIME", (args, ctx) => {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const n = scalarNumber(args[i], ctx);
    if (isError(n)) return n;
    parts.push(Math.trunc(n));
  }
  if (parts.some((p) => p < 0)) return ERR.num();
  const totalSeconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
  return (totalSeconds % 86400) / 86400;
}, { min: 3, max: 3, category: "date" });
def("TODAY", (args, ctx) => Math.floor(ctx.nowSerial ? ctx.nowSerial() : 0),
  { max: 0, category: "date", volatile: true });
def("NOW", (args, ctx) => (ctx.nowSerial ? ctx.nowSerial() : 0),
  { max: 0, category: "date", volatile: true });

const DATE_PARTS = {
  YEAR: (p) => p.year,
  MONTH: (p) => p.month,
  DAY: (p) => p.day,
  HOUR: (p) => p.hour,
  MINUTE: (p) => p.minute,
  SECOND: (p) => p.second,
};
for (const [name, extract] of Object.entries(DATE_PARTS)) {
  def(name, (args, ctx) => {
    const serial = scalarNumber(args[0], ctx);
    if (isError(serial)) return serial;
    if (serial < 0) return ERR.num();
    return extract(serialToParts(serial));
  }, { min: 1, max: 1, category: "date" });
}
def("WEEKDAY", (args, ctx) => {
  const serial = scalarNumber(args[0], ctx);
  if (isError(serial)) return serial;
  const type = args[1] === undefined ? 1 : Math.trunc(scalarNumber(args[1], ctx));
  const day = serialToParts(serial).weekday; // 0 Sun
  if (type === 1) return day + 1;
  if (type === 2) return ((day + 6) % 7) + 1;
  if (type === 3) return (day + 6) % 7;
  return ERR.num();
}, { min: 1, max: 2, category: "date" });
def("WEEKNUM", (args, ctx) => {
  const serial = scalarNumber(args[0], ctx);
  if (isError(serial)) return serial;
  const parts = serialToParts(Math.floor(serial));
  const jan1 = serialFromParts(parts.year, 1, 1);
  const jan1Weekday = serialToParts(jan1).weekday;
  const firstSunday = jan1 - jan1Weekday;
  return Math.floor((Math.floor(serial) - firstSunday) / 7) + 1;
}, { min: 1, max: 2, category: "date" });
def("DAYS", (args, ctx) => {
  const pair = twoNumbers(args, ctx);
  return isError(pair) ? pair : Math.trunc(pair[0]) - Math.trunc(pair[1]);
}, { min: 2, max: 2, category: "date" });
def("DATEDIF", (args, ctx) => {
  const start = scalarNumber(args[0], ctx);
  const end = scalarNumber(args[1], ctx);
  const unit = textArg(args, ctx, 2);
  for (const v of [start, end, unit]) if (isError(v)) return v;
  if (end < start) return ERR.num();
  const a = serialToParts(start);
  const b = serialToParts(end);
  const upper = unit.toUpperCase();
  if (upper === "D") return Math.floor(end) - Math.floor(start);
  let months = (b.year - a.year) * 12 + (b.month - a.month);
  if (b.day < a.day) months--;
  if (upper === "M") return months;
  if (upper === "Y") return Math.floor(months / 12);
  if (upper === "YM") return months % 12;
  if (upper === "MD") {
    const anchor = serialFromParts(a.year, a.month + months, a.day);
    return Math.floor(end) - Math.floor(anchor);
  }
  if (upper === "YD") {
    const years = Math.floor(months / 12);
    const anchor = serialFromParts(a.year + years, a.month, a.day);
    return Math.floor(end) - Math.floor(anchor);
  }
  return ERR.num();
}, { min: 3, max: 3, category: "date" });
def("EDATE", (args, ctx) => {
  const serial = scalarNumber(args[0], ctx);
  const months = scalarNumber(args[1], ctx);
  if (isError(serial)) return serial;
  if (isError(months)) return months;
  const p = serialToParts(serial);
  const targetMonth = p.month + Math.trunc(months);
  const lastDay = serialToParts(serialFromParts(p.year, targetMonth + 1, 0)).day;
  return serialFromParts(p.year, targetMonth, Math.min(p.day, lastDay)) +
    (serial - Math.floor(serial));
}, { min: 2, max: 2, category: "date" });
def("EOMONTH", (args, ctx) => {
  const serial = scalarNumber(args[0], ctx);
  const months = scalarNumber(args[1], ctx);
  if (isError(serial)) return serial;
  if (isError(months)) return months;
  const p = serialToParts(serial);
  return serialFromParts(p.year, p.month + Math.trunc(months) + 1, 0);
}, { min: 2, max: 2, category: "date" });
function holidaySet(args, index) {
  const set = new Set();
  if (args[index] === undefined) return set;
  for (const v of flattenArgs([args[index]])) {
    if (typeof v === "number") set.add(Math.floor(v));
  }
  return set;
}
def("NETWORKDAYS", (args, ctx) => {
  const start = scalarNumber(args[0], ctx);
  const end = scalarNumber(args[1], ctx);
  if (isError(start)) return start;
  if (isError(end)) return end;
  const holidays = holidaySet(args, 2);
  const sign = end >= start ? 1 : -1;
  let count = 0;
  for (let d = Math.floor(Math.min(start, end)); d <= Math.floor(Math.max(start, end)); d++) {
    const weekday = serialToParts(d).weekday;
    if (weekday !== 0 && weekday !== 6 && !holidays.has(d)) count++;
  }
  return sign * count;
}, { min: 2, max: 3, category: "date" });
def("WORKDAY", (args, ctx) => {
  const start = scalarNumber(args[0], ctx);
  const days = scalarNumber(args[1], ctx);
  if (isError(start)) return start;
  if (isError(days)) return days;
  const holidays = holidaySet(args, 2);
  let remaining = Math.trunc(days);
  let current = Math.floor(start);
  const step = remaining >= 0 ? 1 : -1;
  while (remaining !== 0) {
    current += step;
    const weekday = serialToParts(current).weekday;
    if (weekday !== 0 && weekday !== 6 && !holidays.has(current)) remaining -= step;
  }
  return current;
}, { min: 2, max: 3, category: "date" });
def("DATEVALUE", (args, ctx) => {
  const text = textArg(args, ctx);
  if (isError(text)) return text;
  const serial = parseDateString(text);
  return serial === null ? ERR.value() : Math.floor(serial);
}, { min: 1, max: 1, category: "date" });
def("TIMEVALUE", (args, ctx) => {
  const text = textArg(args, ctx);
  if (isError(text)) return text;
  const serial = parseDateString(text);
  return serial === null ? ERR.value() : serial - Math.floor(serial);
}, { min: 1, max: 1, category: "date" });

// ---- financial (compact but real) ----
def("PMT", (args, ctx) => {
  const rate = scalarNumber(args[0], ctx);
  const nper = scalarNumber(args[1], ctx);
  const pv = scalarNumber(args[2], ctx);
  const fv = args[3] === undefined ? 0 : scalarNumber(args[3], ctx);
  const type = args[4] === undefined ? 0 : scalarNumber(args[4], ctx);
  for (const v of [rate, nper, pv, fv, type]) if (isError(v)) return v;
  if (nper === 0) return ERR.div0();
  if (rate === 0) return -(pv + fv) / nper;
  const factor = (1 + rate) ** nper;
  return (-rate * (fv + pv * factor)) / ((1 + rate * type) * (factor - 1));
}, { min: 3, max: 5, category: "financial" });
def("FV", (args, ctx) => {
  const rate = scalarNumber(args[0], ctx);
  const nper = scalarNumber(args[1], ctx);
  const pmt = scalarNumber(args[2], ctx);
  const pv = args[3] === undefined ? 0 : scalarNumber(args[3], ctx);
  const type = args[4] === undefined ? 0 : scalarNumber(args[4], ctx);
  for (const v of [rate, nper, pmt, pv, type]) if (isError(v)) return v;
  if (rate === 0) return -(pv + pmt * nper);
  const factor = (1 + rate) ** nper;
  return -(pv * factor + pmt * (1 + rate * type) * ((factor - 1) / rate));
}, { min: 3, max: 5, category: "financial" });
def("PV", (args, ctx) => {
  const rate = scalarNumber(args[0], ctx);
  const nper = scalarNumber(args[1], ctx);
  const pmt = scalarNumber(args[2], ctx);
  const fv = args[3] === undefined ? 0 : scalarNumber(args[3], ctx);
  const type = args[4] === undefined ? 0 : scalarNumber(args[4], ctx);
  for (const v of [rate, nper, pmt, fv, type]) if (isError(v)) return v;
  if (rate === 0) return -(fv + pmt * nper);
  const factor = (1 + rate) ** nper;
  return -(fv + pmt * (1 + rate * type) * ((factor - 1) / rate)) / factor;
}, { min: 3, max: 5, category: "financial" });
def("NPV", (args, ctx) => {
  const rate = scalarNumber(args[0], ctx);
  if (isError(rate)) return rate;
  const nums = collectNumbers(args.slice(1), ctx);
  if (isError(nums)) return nums;
  return nums.reduce((sum, v, i) => sum + v / (1 + rate) ** (i + 1), 0);
}, { min: 2, category: "financial" });
def("IRR", (args, ctx) => {
  const nums = collectNumbers([args[0]], ctx);
  if (isError(nums)) return nums;
  if (!nums.some((n) => n > 0) || !nums.some((n) => n < 0)) return ERR.num();
  let rate = args[1] === undefined ? 0.1 : scalarNumber(args[1], ctx);
  if (isError(rate)) return rate;
  for (let iter = 0; iter < 100; iter++) {
    let npv = 0;
    let derivative = 0;
    for (let i = 0; i < nums.length; i++) {
      npv += nums[i] / (1 + rate) ** i;
      derivative -= (i * nums[i]) / (1 + rate) ** (i + 1);
    }
    if (Math.abs(npv) < 1e-10) return rate;
    if (derivative === 0) return ERR.num();
    rate -= npv / derivative;
    if (rate <= -1) rate = -0.9999;
  }
  return ERR.num();
}, { min: 1, max: 2, category: "financial" });

export function functionCount() {
  return FUNCTION_REGISTRY.size;
}

export { colToLetters, lettersToCol, generalFormatNumber };
