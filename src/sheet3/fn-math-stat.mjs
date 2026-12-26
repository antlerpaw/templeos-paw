import {
  ERR, isError, num, textArg, unaryMath, matrixOf, criteriaPairs, rowMatches,
  percentileSorted, mean, variance, gamma, logGamma, normCdf, normPdf, normInv,
  betaIncomplete, factorial, gcd2, roundTo, flattenValues, scalarValue, matchesCriteria,
  toNumber, numericList,
} from './fn-helpers.mjs';
function aggregate(fn, opts) {
  return (args) => {
    const list = numericList(args, opts);
    if (isError(list)) return list;
    return fn(list);
  };
}
function sumIfs(args, mode) {
  let sumRange;
  let start;
  if (mode === 'SUMIF') {
    const range = flattenValues([args[0]]);
    const criteria = scalarValue(args[1]);
    sumRange = args.length > 2 ? flattenValues([args[2]]) : range;
    let total = 0;
    for (let i = 0; i < range.length; i++) {
      if (matchesCriteria(range[i], criteria)) {
        const n = toNumber(sumRange[i] === undefined ? null : sumRange[i]);
        if (!isError(n) && typeof sumRange[i] === 'number') total += sumRange[i];
        else if (!isError(n) && sumRange[i] !== null && sumRange[i] !== undefined && sumRange[i] !== '') total += n;
      }
    }
    return total;
  }
  sumRange = flattenValues([args[0]]);
  start = 1;
  const pairs = criteriaPairs(args, start);
  let total = 0;
  let count = 0;
  for (let i = 0; i < sumRange.length; i++) {
    if (rowMatches(pairs, i)) {
      count++;
      if (typeof sumRange[i] === 'number') total += sumRange[i];
    }
  }
  if (mode === 'AVERAGEIFS') return count ? total / count : ERR.div0();
  return total;
}
function countIfs(args, single) {
  if (single) {
    const range = flattenValues([args[0]]);
    const criteria = scalarValue(args[1]);
    return range.filter((v) => matchesCriteria(v, criteria)).length;
  }
  const pairs = criteriaPairs(args, 0);
  const len = pairs.length ? pairs[0].range.length : 0;
  let count = 0;
  for (let i = 0; i < len; i++) if (rowMatches(pairs, i)) count++;
  return count;
}
function minMaxIfs(args, wantMax) {
  const range = flattenValues([args[0]]);
  const pairs = criteriaPairs(args, 1);
  let best = null;
  for (let i = 0; i < range.length; i++) {
    if (typeof range[i] !== 'number') continue;
    if (!rowMatches(pairs, i)) continue;
    if (best === null || (wantMax ? range[i] > best : range[i] < best)) best = range[i];
  }
  return best === null ? 0 : best;
}
function determinant(m) {
  const n = m.length;
  if (n === 0 || m.some((r) => r.length !== n)) return ERR.value('Matrix must be square');
  const a = m.map((r) => r.slice());
  let det = 1;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    if (Math.abs(a[pivot][col]) < 1e-12) return 0;
    if (pivot !== col) { [a[col], a[pivot]] = [a[pivot], a[col]]; det = -det; }
    det *= a[col][col];
    for (let r = col + 1; r < n; r++) {
      const factor = a[r][col] / a[col][col];
      for (let c = col; c < n; c++) a[r][c] -= factor * a[col][c];
    }
  }
  return det;
}
function invertMatrix(m) {
  const n = m.length;
  if (n === 0 || m.some((r) => r.length !== n)) return ERR.value('Matrix must be square');
  const a = m.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    if (Math.abs(a[pivot][col]) < 1e-12) return ERR.num('Singular matrix');
    if (pivot !== col) [a[col], a[pivot]] = [a[pivot], a[col]];
    const div = a[col][col];
    for (let c = 0; c < 2 * n; c++) a[col][c] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = a[r][col];
      if (factor === 0) continue;
      for (let c = 0; c < 2 * n; c++) a[r][c] -= factor * a[col][c];
    }
  }
  return a.map((row) => row.slice(n));
}
function romanNumeral(n, form = 0) {
  if (n < 0 || n > 3999) return ERR.value();
  if (n === 0) return '';
  const table = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
    [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let out = '';
  let rest = Math.trunc(n);
  for (const [value, glyph] of table) {
    while (rest >= value) { out += glyph; rest -= value; }
  }
  if (form > 0) {
    out = out.replace(/CM/g, 'DCCCC').replace(/CD/g, 'CCCC')
      .replace(/XC/g, 'LXXXX').replace(/XL/g, 'XXXX')
      .replace(/IX/g, 'VIIII').replace(/IV/g, 'IIII');
  }
  return out;
}
export const MATH_FUNCTIONS = {
  ABS: unaryMath(Math.abs),
  ACOS: unaryMath(Math.acos, (x) => (x < -1 || x > 1 ? ERR.num() : null)),
  ACOSH: unaryMath(Math.acosh, (x) => (x < 1 ? ERR.num() : null)),
  ASIN: unaryMath(Math.asin, (x) => (x < -1 || x > 1 ? ERR.num() : null)),
  ASINH: unaryMath(Math.asinh),
  ATAN: unaryMath(Math.atan),
  ATANH: unaryMath(Math.atanh, (x) => (x <= -1 || x >= 1 ? ERR.num() : null)),
  ATAN2: (args, ctx) => {
    const x = num(args, 0, ctx);
    const y = num(args, 1, ctx);
    if (isError(x)) return x;
    if (isError(y)) return y;
    if (x === 0 && y === 0) return ERR.div0();
    return Math.atan2(y, x);
  },
  COS: unaryMath(Math.cos),
  COSH: unaryMath(Math.cosh),
  SIN: unaryMath(Math.sin),
  SINH: unaryMath(Math.sinh),
  TAN: unaryMath(Math.tan),
  TANH: unaryMath(Math.tanh),
  COT: unaryMath((x) => 1 / Math.tan(x), (x) => (x === 0 ? ERR.div0() : null)),
  CSC: unaryMath((x) => 1 / Math.sin(x), (x) => (Math.sin(x) === 0 ? ERR.div0() : null)),
  SEC: unaryMath((x) => 1 / Math.cos(x), (x) => (Math.cos(x) === 0 ? ERR.div0() : null)),
  DEGREES: unaryMath((x) => x * 180 / Math.PI),
  RADIANS: unaryMath((x) => x * Math.PI / 180),
  EXP: unaryMath(Math.exp),
  LN: unaryMath(Math.log, (x) => (x <= 0 ? ERR.num() : null)),
  LOG10: unaryMath(Math.log10, (x) => (x <= 0 ? ERR.num() : null)),
  LOG: (args, ctx) => {
    const x = num(args, 0, ctx);
    const base = num(args, 1, ctx, 10);
    if (isError(x)) return x;
    if (isError(base)) return base;
    if (x <= 0 || base <= 0 || base === 1) return ERR.num();
    return Math.log(x) / Math.log(base);
  },
  PI: () => Math.PI,
  SQRT: unaryMath(Math.sqrt, (x) => (x < 0 ? ERR.num() : null)),
  SQRTPI: unaryMath((x) => Math.sqrt(x * Math.PI), (x) => (x < 0 ? ERR.num() : null)),
  SIGN: unaryMath(Math.sign),
  INT: unaryMath(Math.floor),
  TRUNC: (args, ctx) => {
    const x = num(args, 0, ctx);
    const digits = num(args, 1, ctx, 0);
    if (isError(x)) return x;
    if (isError(digits)) return digits;
    return roundTo(x, Math.trunc(digits), 'down');
  },
  EVEN: unaryMath((x) => Math.sign(x || 1) * Math.ceil(Math.abs(x) / 2) * 2),
  ODD: unaryMath((x) => {
    const s = Math.sign(x || 1);
    let v = Math.ceil(Math.abs(x));
    if (v % 2 === 0) v += 1;
    return s * v;
  }),
  FACT: (args, ctx) => {
    const x = num(args, 0, ctx);
    if (isError(x)) return x;
    return factorial(x);
  },
  FACTDOUBLE: (args, ctx) => {
    const x = num(args, 0, ctx);
    if (isError(x)) return x;
    if (x < 0) return ERR.num();
    let r = 1;
    for (let i = Math.trunc(x); i >= 2; i -= 2) r *= i;
    return r;
  },
  POWER: (args, ctx) => {
    const x = num(args, 0, ctx);
    const y = num(args, 1, ctx);
    if (isError(x)) return x;
    if (isError(y)) return y;
    const r = x ** y;
    return Number.isNaN(r) ? ERR.num() : r;
  },
  MOD: (args, ctx) => {
    const x = num(args, 0, ctx);
    const y = num(args, 1, ctx);
    if (isError(x)) return x;
    if (isError(y)) return y;
    if (y === 0) return ERR.div0();
    return x - y * Math.floor(x / y);
  },
  QUOTIENT: (args, ctx) => {
    const x = num(args, 0, ctx);
    const y = num(args, 1, ctx);
    if (isError(x)) return x;
    if (isError(y)) return y;
    if (y === 0) return ERR.div0();
    return Math.trunc(x / y);
  },
  GCD: (args) => {
    const list = numericList(args);
    if (isError(list)) return list;
    if (list.some((v) => v < 0)) return ERR.num();
    return list.reduce((a, b) => gcd2(a, b), 0);
  },
  LCM: (args) => {
    const list = numericList(args);
    if (isError(list)) return list;
    if (list.some((v) => v < 0)) return ERR.num();
    if (list.some((v) => Math.trunc(v) === 0)) return 0;
    return list.reduce((a, b) => Math.abs(a * Math.trunc(b)) / gcd2(a, b), 1);
  },
  COMBIN: (args, ctx) => {
    const n = num(args, 0, ctx);
    const k = num(args, 1, ctx);
    if (isError(n)) return n;
    if (isError(k)) return k;
    const nn = Math.trunc(n);
    const kk = Math.trunc(k);
    if (nn < 0 || kk < 0 || kk > nn) return ERR.num();
    return factorial(nn) / (factorial(kk) * factorial(nn - kk));
  },
  COMBINA: (args, ctx) => {
    const n = num(args, 0, ctx);
    const k = num(args, 1, ctx);
    if (isError(n)) return n;
    if (isError(k)) return k;
    const nn = Math.trunc(n);
    const kk = Math.trunc(k);
    if (nn < 0 || kk < 0) return ERR.num();
    if (nn === 0 && kk === 0) return 1;
    return factorial(nn + kk - 1) / (factorial(kk) * factorial(nn - 1));
  },
  MULTINOMIAL: (args) => {
    const list = numericList(args);
    if (isError(list)) return list;
    if (list.some((v) => v < 0)) return ERR.num();
    const total = list.reduce((a, b) => a + Math.trunc(b), 0);
    let denom = 1;
    for (const v of list) denom *= factorial(v);
    return factorial(total) / denom;
  },
  ROUND: (args, ctx) => {
    const x = num(args, 0, ctx);
    const d = num(args, 1, ctx, 0);
    if (isError(x)) return x;
    if (isError(d)) return d;
    return roundTo(x, Math.trunc(d), 'half');
  },
  ROUNDUP: (args, ctx) => {
    const x = num(args, 0, ctx);
    const d = num(args, 1, ctx, 0);
    if (isError(x)) return x;
    if (isError(d)) return d;
    return roundTo(x, Math.trunc(d), 'up');
  },
  ROUNDDOWN: (args, ctx) => {
    const x = num(args, 0, ctx);
    const d = num(args, 1, ctx, 0);
    if (isError(x)) return x;
    if (isError(d)) return d;
    return roundTo(x, Math.trunc(d), 'down');
  },
  MROUND: (args, ctx) => {
    const x = num(args, 0, ctx);
    const m = num(args, 1, ctx);
    if (isError(x)) return x;
    if (isError(m)) return m;
    if (m === 0) return 0;
    if (Math.sign(x) !== Math.sign(m) && x !== 0) return ERR.num();
    return Math.round(x / m) * m;
  },
  CEILING: (args, ctx) => ceilingImpl(args, ctx, 1),
  'CEILING.MATH': (args, ctx) => ceilingImpl(args, ctx, 1),
  'CEILING.PRECISE': (args, ctx) => ceilingImpl(args, ctx, 1),
  FLOOR: (args, ctx) => ceilingImpl(args, ctx, -1),
  'FLOOR.MATH': (args, ctx) => ceilingImpl(args, ctx, -1),
  'FLOOR.PRECISE': (args, ctx) => ceilingImpl(args, ctx, -1),
  RAND: () => Math.random(),
  RANDBETWEEN: (args, ctx) => {
    const lo = num(args, 0, ctx);
    const hi = num(args, 1, ctx);
    if (isError(lo)) return lo;
    if (isError(hi)) return hi;
    const a = Math.ceil(lo);
    const b = Math.floor(hi);
    if (b < a) return ERR.num();
    return a + Math.floor(Math.random() * (b - a + 1));
  },
  ROMAN: (args, ctx) => {
    const x = num(args, 0, ctx);
    const form = num(args, 1, ctx, 0);
    if (isError(x)) return x;
    return romanNumeral(x, isError(form) ? 0 : form);
  },
  ARABIC: (args, ctx) => {
    const s = textArg(args, 0, ctx);
    if (isError(s)) return s;
    const values = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
    let total = 0;
    let prev = 0;
    const t = s.trim().toUpperCase();
    for (let i = t.length - 1; i >= 0; i--) {
      const v = values[t[i]];
      if (!v) return ERR.value();
      total += v < prev ? -v : v;
      prev = Math.max(prev, v);
    }
    return total;
  },
  BASE: (args, ctx) => {
    const x = num(args, 0, ctx);
    const radix = num(args, 1, ctx);
    const minLen = num(args, 2, ctx, 0);
    if (isError(x)) return x;
    if (isError(radix)) return radix;
    if (x < 0 || radix < 2 || radix > 36) return ERR.num();
    return Math.trunc(x).toString(Math.trunc(radix)).toUpperCase().padStart(minLen || 0, '0');
  },
  DECIMAL: (args, ctx) => {
    const s = textArg(args, 0, ctx);
    const radix = num(args, 1, ctx);
    if (isError(s)) return s;
    if (isError(radix)) return radix;
    const v = parseInt(s, Math.trunc(radix));
    return Number.isNaN(v) ? ERR.num() : v;
  },
  SUM: aggregate((list) => list.reduce((a, b) => a + b, 0)),
  PRODUCT: aggregate((list) => (list.length ? list.reduce((a, b) => a * b, 1) : 0)),
  SUMSQ: aggregate((list) => list.reduce((a, b) => a + b * b, 0)),
  SUMPRODUCT: (args) => {
    const arrays = args.map((a) => flattenValues([a]));
    const len = arrays.length ? arrays[0].length : 0;
    if (arrays.some((a) => a.length !== len)) return ERR.value('Array sizes differ');
    let total = 0;
    for (let i = 0; i < len; i++) {
      let prod = 1;
      for (const arr of arrays) prod *= typeof arr[i] === 'number' ? arr[i] : 0;
      total += prod;
    }
    return total;
  },
  SUMX2MY2: (args) => pairedSum(args, (x, y) => x * x - y * y),
  SUMX2PY2: (args) => pairedSum(args, (x, y) => x * x + y * y),
  SUMXMY2: (args) => pairedSum(args, (x, y) => (x - y) ** 2),
  SUMIF: (args) => sumIfs(args, 'SUMIF'),
  SUMIFS: (args) => sumIfs(args, 'SUMIFS'),
  MDETERM: (args) => {
    const m = matrixOf(args[0]);
    return isError(m) ? m : determinant(m);
  },
  MINVERSE: (args) => {
    const m = matrixOf(args[0]);
    return isError(m) ? m : invertMatrix(m);
  },
  MMULT: (args) => {
    const a = matrixOf(args[0]);
    const b = matrixOf(args[1]);
    if (isError(a)) return a;
    if (isError(b)) return b;
    if (!a.length || !b.length || a[0].length !== b.length) return ERR.value('Incompatible matrices');
    const out = [];
    for (let i = 0; i < a.length; i++) {
      const row = [];
      for (let j = 0; j < b[0].length; j++) {
        let s = 0;
        for (let k = 0; k < b.length; k++) s += a[i][k] * b[k][j];
        row.push(s);
      }
      out.push(row);
    }
    return out;
  },
  GAMMA: (args, ctx) => {
    const x = num(args, 0, ctx);
    if (isError(x)) return x;
    if (x <= 0 && Number.isInteger(x)) return ERR.num();
    return gamma(x);
  },
  GAMMALN: (args, ctx) => {
    const x = num(args, 0, ctx);
    if (isError(x)) return x;
    return logGamma(x);
  },
  'GAMMALN.PRECISE': (args, ctx) => MATH_FUNCTIONS.GAMMALN(args, ctx),
};
function ceilingImpl(args, ctx, direction) {
  const x = num(args, 0, ctx);
  const sig = num(args, 1, ctx, 1);
  if (isError(x)) return x;
  if (isError(sig)) return sig;
  if (sig === 0) return 0;
  const s = Math.abs(sig);
  const q = x / s;
  const rounded = direction > 0 ? Math.ceil(q - 1e-9) : Math.floor(q + 1e-9);
  return rounded * s;
}
function pairedSum(args, fn) {
  const a = flattenValues([args[0]]);
  const b = flattenValues([args[1]]);
  if (a.length !== b.length) return ERR.value('Array sizes differ');
  let total = 0;
  for (let i = 0; i < a.length; i++) {
    if (typeof a[i] === 'number' && typeof b[i] === 'number') total += fn(a[i], b[i]);
  }
  return total;
}
function pairedNumbers(args) {
  const a = flattenValues([args[0]]);
  const b = flattenValues([args[1]]);
  const xs = [];
  const ys = [];
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (typeof a[i] === 'number' && typeof b[i] === 'number') { xs.push(a[i]); ys.push(b[i]); }
  }
  return { xs, ys };
}
export const STAT_FUNCTIONS = {
  AVERAGE: aggregate((list) => mean(list)),
  AVERAGEA: (args) => {
    const values = flattenValues(args).filter((v) => v !== null && v !== undefined && v !== '');
    if (!values.length) return ERR.div0();
    let total = 0;
    for (const v of values) {
      if (isError(v)) return v;
      total += typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : 0;
    }
    return total / values.length;
  },
  AVERAGEIF: (args) => {
    const range = flattenValues([args[0]]);
    const criteria = scalarValue(args[1]);
    const avgRange = args.length > 2 ? flattenValues([args[2]]) : range;
    let total = 0;
    let count = 0;
    for (let i = 0; i < range.length; i++) {
      if (matchesCriteria(range[i], criteria) && typeof avgRange[i] === 'number') {
        total += avgRange[i];
        count++;
      }
    }
    return count ? total / count : ERR.div0();
  },
  AVERAGEIFS: (args) => sumIfs(args, 'AVERAGEIFS'),
  COUNT: (args) => flattenValues(args).filter((v) => typeof v === 'number').length
    + args.filter((a) => typeof a === 'string' && !Number.isNaN(Number(a)) && a.trim() !== '').length,
  COUNTA: (args) => flattenValues(args).filter((v) => v !== null && v !== undefined && v !== '').length,
  COUNTBLANK: (args) => flattenValues(args).filter((v) => v === null || v === undefined || v === '').length,
  COUNTIF: (args) => countIfs(args, true),
  COUNTIFS: (args) => countIfs(args, false),
  MAX: aggregate((list) => (list.length ? Math.max(...list) : 0)),
  MIN: aggregate((list) => (list.length ? Math.min(...list) : 0)),
  MAXA: (args) => extremeA(args, true),
  MINA: (args) => extremeA(args, false),
  MAXIFS: (args) => minMaxIfs(args, true),
  MINIFS: (args) => minMaxIfs(args, false),
  MEDIAN: aggregate((list) => {
    if (!list.length) return ERR.num();
    return percentileSorted(list.slice().sort((a, b) => a - b), 0.5);
  }),
  MODE: (args) => modeImpl(args, false),
  'MODE.SNGL': (args) => modeImpl(args, false),
  'MODE.MULT': (args) => modeImpl(args, true),
  LARGE: (args, ctx) => kth(args, ctx, true),
  SMALL: (args, ctx) => kth(args, ctx, false),
  PERCENTILE: (args, ctx) => percentileImpl(args, ctx, 'inc'),
  'PERCENTILE.INC': (args, ctx) => percentileImpl(args, ctx, 'inc'),
  'PERCENTILE.EXC': (args, ctx) => percentileImpl(args, ctx, 'exc'),
  QUARTILE: (args, ctx) => quartileImpl(args, ctx, 'inc'),
  'QUARTILE.INC': (args, ctx) => quartileImpl(args, ctx, 'inc'),
  'QUARTILE.EXC': (args, ctx) => quartileImpl(args, ctx, 'exc'),
  'PERCENTRANK.INC': (args, ctx) => percentRank(args, ctx),
  PERCENTRANK: (args, ctx) => percentRank(args, ctx),
  RANK: (args, ctx) => rankImpl(args, ctx),
  'RANK.EQ': (args, ctx) => rankImpl(args, ctx),
  'RANK.AVG': (args, ctx) => rankImpl(args, ctx, true),
  STDEV: aggregate((list) => { const v = variance(list, true); return isError(v) ? v : Math.sqrt(v); }),
  'STDEV.S': aggregate((list) => { const v = variance(list, true); return isError(v) ? v : Math.sqrt(v); }),
  'STDEV.P': aggregate((list) => { const v = variance(list, false); return isError(v) ? v : Math.sqrt(v); }),
  STDEVP: aggregate((list) => { const v = variance(list, false); return isError(v) ? v : Math.sqrt(v); }),
  STDEVA: (args) => stdevA(args, true),
  STDEVPA: (args) => stdevA(args, false),
  VAR: aggregate((list) => variance(list, true)),
  'VAR.S': aggregate((list) => variance(list, true)),
  'VAR.P': aggregate((list) => variance(list, false)),
  VARP: aggregate((list) => variance(list, false)),
  VARA: (args) => varA(args, true),
  VARPA: (args) => varA(args, false),
  GEOMEAN: aggregate((list) => {
    if (!list.length || list.some((v) => v <= 0)) return ERR.num();
    return Math.exp(list.reduce((a, b) => a + Math.log(b), 0) / list.length);
  }),
  HARMEAN: aggregate((list) => {
    if (!list.length || list.some((v) => v <= 0)) return ERR.num();
    return list.length / list.reduce((a, b) => a + 1 / b, 0);
  }),
  TRIMMEAN: (args, ctx) => {
    const list = numericList([args[0]]);
    if (isError(list)) return list;
    const pct = num(args, 1, ctx);
    if (isError(pct)) return pct;
    if (pct < 0 || pct >= 1) return ERR.num();
    const sorted = list.slice().sort((a, b) => a - b);
    const cut = Math.floor(sorted.length * pct / 2);
    const kept = sorted.slice(cut, sorted.length - cut);
    return kept.length ? mean(kept) : ERR.num();
  },
  KURT: aggregate((list) => {
    const n = list.length;
    if (n < 4) return ERR.div0();
    const m = mean(list);
    const s = Math.sqrt(variance(list, true));
    if (s === 0) return ERR.div0();
    const sum4 = list.reduce((a, b) => a + ((b - m) / s) ** 4, 0);
    return n * (n + 1) / ((n - 1) * (n - 2) * (n - 3)) * sum4
      - 3 * (n - 1) ** 2 / ((n - 2) * (n - 3));
  }),
  SKEW: aggregate((list) => {
    const n = list.length;
    if (n < 3) return ERR.div0();
    const m = mean(list);
    const s = Math.sqrt(variance(list, true));
    if (s === 0) return ERR.div0();
    return n / ((n - 1) * (n - 2)) * list.reduce((a, b) => a + ((b - m) / s) ** 3, 0);
  }),
  CORREL: (args) => {
    const { xs, ys } = pairedNumbers(args);
    if (xs.length < 2) return ERR.div0();
    const mx = mean(xs);
    const my = mean(ys);
    let numSum = 0;
    let dx = 0;
    let dy = 0;
    for (let i = 0; i < xs.length; i++) {
      numSum += (xs[i] - mx) * (ys[i] - my);
      dx += (xs[i] - mx) ** 2;
      dy += (ys[i] - my) ** 2;
    }
    if (dx === 0 || dy === 0) return ERR.div0();
    return numSum / Math.sqrt(dx * dy);
  },
  'COVARIANCE.P': (args) => covariance(args, false),
  'COVARIANCE.S': (args) => covariance(args, true),
  COVAR: (args) => covariance(args, false),
  SLOPE: (args) => {
    const { xs, ys } = pairedNumbers([args[1], args[0]]);
    if (xs.length < 2) return ERR.div0();
    const mx = mean(xs);
    const my = mean(ys);
    let numSum = 0;
    let den = 0;
    for (let i = 0; i < xs.length; i++) {
      numSum += (xs[i] - mx) * (ys[i] - my);
      den += (xs[i] - mx) ** 2;
    }
    return den === 0 ? ERR.div0() : numSum / den;
  },
  INTERCEPT: (args) => {
    const slope = STAT_FUNCTIONS.SLOPE(args);
    if (isError(slope)) return slope;
    const { xs, ys } = pairedNumbers([args[1], args[0]]);
    return mean(ys) - slope * mean(xs);
  },
  RSQ: (args) => {
    const r = STAT_FUNCTIONS.CORREL(args);
    return isError(r) ? r : r * r;
  },
  FORECAST: (args, ctx) => forecastImpl(args, ctx),
  'FORECAST.LINEAR': (args, ctx) => forecastImpl(args, ctx),
  TREND: (args) => {
    const ys = flattenValues([args[0]]).filter((v) => typeof v === 'number');
    const xsArg = args.length > 1 && args[1] !== null && args[1] !== undefined
      ? flattenValues([args[1]]).filter((v) => typeof v === 'number')
      : ys.map((_, i) => i + 1);
    const newXs = args.length > 2 && args[2] !== null && args[2] !== undefined
      ? flattenValues([args[2]]).filter((v) => typeof v === 'number')
      : xsArg;
    const slope = STAT_FUNCTIONS.SLOPE([ys, xsArg]);
    const intercept = STAT_FUNCTIONS.INTERCEPT([ys, xsArg]);
    if (isError(slope)) return slope;
    if (isError(intercept)) return intercept;
    return [newXs.map((x) => intercept + slope * x)];
  },
  'NORM.S.DIST': (args, ctx) => {
    const z = num(args, 0, ctx);
    const cumulative = args.length > 1 ? scalarValue(args[1]) : true;
    if (isError(z)) return z;
    return cumulative ? normCdf(z) : normPdf(z);
  },
  NORMSDIST: (args, ctx) => {
    const z = num(args, 0, ctx);
    return isError(z) ? z : normCdf(z);
  },
  'NORM.DIST': (args, ctx) => {
    const x = num(args, 0, ctx);
    const mu = num(args, 1, ctx);
    const sigma = num(args, 2, ctx);
    const cumulative = scalarValue(args[3]);
    if (isError(x)) return x;
    if (isError(mu)) return mu;
    if (isError(sigma)) return sigma;
    if (sigma <= 0) return ERR.num();
    const z = (x - mu) / sigma;
    return cumulative ? normCdf(z) : normPdf(z) / sigma;
  },
  NORMDIST: (args, ctx) => STAT_FUNCTIONS['NORM.DIST'](args, ctx),
  'NORM.S.INV': (args, ctx) => {
    const p = num(args, 0, ctx);
    return isError(p) ? p : normInv(p);
  },
  NORMSINV: (args, ctx) => STAT_FUNCTIONS['NORM.S.INV'](args, ctx),
  'NORM.INV': (args, ctx) => {
    const p = num(args, 0, ctx);
    const mu = num(args, 1, ctx);
    const sigma = num(args, 2, ctx);
    if (isError(p)) return p;
    if (isError(mu)) return mu;
    if (isError(sigma)) return sigma;
    if (sigma <= 0) return ERR.num();
    const z = normInv(p);
    return isError(z) ? z : mu + sigma * z;
  },
  NORMINV: (args, ctx) => STAT_FUNCTIONS['NORM.INV'](args, ctx),
  'BINOM.DIST': (args, ctx) => {
    const k = Math.trunc(num(args, 0, ctx));
    const n = Math.trunc(num(args, 1, ctx));
    const p = num(args, 2, ctx);
    const cumulative = scalarValue(args[3]);
    if ([k, n, p].some(isError)) return ERR.value();
    if (p < 0 || p > 1 || k < 0 || n < 0) return ERR.num();
    const pmf = (i) => Math.exp(logGamma(n + 1) - logGamma(i + 1) - logGamma(n - i + 1)
      + i * Math.log(p || 1e-300) + (n - i) * Math.log(1 - p || 1e-300));
    if (!cumulative) return k > n ? 0 : pmf(k);
    let total = 0;
    for (let i = 0; i <= Math.min(k, n); i++) total += pmf(i);
    return total;
  },
  BINOMDIST: (args, ctx) => STAT_FUNCTIONS['BINOM.DIST'](args, ctx),
  'POISSON.DIST': (args, ctx) => {
    const k = Math.trunc(num(args, 0, ctx));
    const lambda = num(args, 1, ctx);
    const cumulative = scalarValue(args[2]);
    if (isError(k) || isError(lambda)) return ERR.value();
    if (k < 0 || lambda < 0) return ERR.num();
    const pmf = (i) => Math.exp(-lambda + i * Math.log(lambda || 1e-300) - logGamma(i + 1));
    if (!cumulative) return pmf(k);
    let total = 0;
    for (let i = 0; i <= k; i++) total += pmf(i);
    return total;
  },
  POISSON: (args, ctx) => STAT_FUNCTIONS['POISSON.DIST'](args, ctx),
  'EXPON.DIST': (args, ctx) => {
    const x = num(args, 0, ctx);
    const lambda = num(args, 1, ctx);
    const cumulative = scalarValue(args[2]);
    if (isError(x)) return x;
    if (isError(lambda)) return lambda;
    if (x < 0 || lambda <= 0) return ERR.num();
    return cumulative ? 1 - Math.exp(-lambda * x) : lambda * Math.exp(-lambda * x);
  },
  'WEIBULL.DIST': (args, ctx) => {
    const x = num(args, 0, ctx);
    const alpha = num(args, 1, ctx);
    const beta = num(args, 2, ctx);
    const cumulative = scalarValue(args[3]);
    if ([x, alpha, beta].some(isError)) return ERR.value();
    if (x < 0 || alpha <= 0 || beta <= 0) return ERR.num();
    if (cumulative) return 1 - Math.exp(-((x / beta) ** alpha));
    return alpha / beta * (x / beta) ** (alpha - 1) * Math.exp(-((x / beta) ** alpha));
  },
  'BETA.DIST': (args, ctx) => {
    const x = num(args, 0, ctx);
    const alpha = num(args, 1, ctx);
    const beta = num(args, 2, ctx);
    const cumulative = scalarValue(args[3]);
    if ([x, alpha, beta].some(isError)) return ERR.value();
    if (x < 0 || x > 1 || alpha <= 0 || beta <= 0) return ERR.num();
    if (cumulative) return betaIncomplete(x, alpha, beta);
    return Math.exp((alpha - 1) * Math.log(x || 1e-300) + (beta - 1) * Math.log(1 - x || 1e-300)
      - (logGamma(alpha) + logGamma(beta) - logGamma(alpha + beta)));
  },
  'GAMMA.DIST': (args, ctx) => {
    const x = num(args, 0, ctx);
    const alpha = num(args, 1, ctx);
    const beta = num(args, 2, ctx);
    const cumulative = scalarValue(args[3]);
    if ([x, alpha, beta].some(isError)) return ERR.value();
    if (x < 0 || alpha <= 0 || beta <= 0) return ERR.num();
    if (!cumulative) {
      return Math.exp((alpha - 1) * Math.log(x || 1e-300) - x / beta
        - logGamma(alpha) - alpha * Math.log(beta));
    }
    return gammaP(alpha, x / beta);
  },
  'CHISQ.DIST': (args, ctx) => {
    const x = num(args, 0, ctx);
    const df = num(args, 1, ctx);
    const cumulative = scalarValue(args[2]);
    if (isError(x)) return x;
    if (isError(df)) return df;
    if (x < 0 || df < 1) return ERR.num();
    if (!cumulative) {
      return Math.exp((df / 2 - 1) * Math.log(x || 1e-300) - x / 2
        - logGamma(df / 2) - (df / 2) * Math.log(2));
    }
    return gammaP(df / 2, x / 2);
  },
  'T.DIST': (args, ctx) => {
    const x = num(args, 0, ctx);
    const df = num(args, 1, ctx);
    const cumulative = scalarValue(args[2]);
    if (isError(x)) return x;
    if (isError(df)) return df;
    if (df < 1) return ERR.num();
    const pdf = Math.exp(logGamma((df + 1) / 2) - logGamma(df / 2))
      / Math.sqrt(df * Math.PI) * (1 + x * x / df) ** (-(df + 1) / 2);
    if (!cumulative) return pdf;
    const xb = df / (df + x * x);
    const ib = betaIncomplete(xb, df / 2, 0.5);
    return x >= 0 ? 1 - 0.5 * ib : 0.5 * ib;
  },
  'F.DIST': (args, ctx) => {
    const x = num(args, 0, ctx);
    const d1 = num(args, 1, ctx);
    const d2 = num(args, 2, ctx);
    const cumulative = scalarValue(args[3]);
    if ([x, d1, d2].some(isError)) return ERR.value();
    if (x < 0 || d1 < 1 || d2 < 1) return ERR.num();
    if (!cumulative) {
      return Math.exp(0.5 * (d1 * Math.log(d1 * x) + d2 * Math.log(d2)
        - (d1 + d2) * Math.log(d1 * x + d2)) - Math.log(x || 1e-300)
        - (logGamma(d1 / 2) + logGamma(d2 / 2) - logGamma((d1 + d2) / 2)));
    }
    return betaIncomplete(d1 * x / (d1 * x + d2), d1 / 2, d2 / 2);
  },
  'LOGNORM.DIST': (args, ctx) => {
    const x = num(args, 0, ctx);
    const mu = num(args, 1, ctx);
    const sigma = num(args, 2, ctx);
    const cumulative = scalarValue(args[3]);
    if ([x, mu, sigma].some(isError)) return ERR.value();
    if (x <= 0 || sigma <= 0) return ERR.num();
    const z = (Math.log(x) - mu) / sigma;
    return cumulative ? normCdf(z) : normPdf(z) / (x * sigma);
  },
  PERMUT: (args, ctx) => {
    const n = Math.trunc(num(args, 0, ctx));
    const k = Math.trunc(num(args, 1, ctx));
    if (isError(n) || isError(k)) return ERR.value();
    if (n < 0 || k < 0 || k > n) return ERR.num();
    return factorial(n) / factorial(n - k);
  },
  'PERMUTATIONA': (args, ctx) => {
    const n = num(args, 0, ctx);
    const k = num(args, 1, ctx);
    if (isError(n)) return n;
    if (isError(k)) return k;
    return n ** k;
  },
  PROB: (args, ctx) => {
    const xs = flattenValues([args[0]]);
    const ps = flattenValues([args[1]]);
    const lo = num(args, 2, ctx);
    const hi = num(args, 3, ctx, lo);
    if (isError(lo)) return lo;
    let total = 0;
    for (let i = 0; i < xs.length; i++) {
      if (typeof xs[i] === 'number' && xs[i] >= lo && xs[i] <= hi && typeof ps[i] === 'number') total += ps[i];
    }
    return total;
  },
  FREQUENCY: (args) => {
    const data = flattenValues([args[0]]).filter((v) => typeof v === 'number');
    const bins = flattenValues([args[1]]).filter((v) => typeof v === 'number').sort((a, b) => a - b);
    const counts = new Array(bins.length + 1).fill(0);
    for (const v of data) {
      let placed = false;
      for (let i = 0; i < bins.length; i++) {
        if (v <= bins[i]) { counts[i]++; placed = true; break; }
      }
      if (!placed) counts[bins.length]++;
    }
    return counts.map((c) => [c]);
  },
  SUBTOTAL: (args, ctx) => subtotalImpl(args, ctx),
  AGGREGATE: (args, ctx) => subtotalImpl(args, ctx, true),
};
function extremeA(args, wantMax) {
  const values = flattenValues(args).filter((v) => v !== null && v !== undefined && v !== '');
  if (!values.length) return 0;
  const nums = values.map((v) => (typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : 0));
  return wantMax ? Math.max(...nums) : Math.min(...nums);
}
function modeImpl(args, multi) {
  const list = numericList(args);
  if (isError(list)) return list;
  const counts = new Map();
  for (const v of list) counts.set(v, (counts.get(v) || 0) + 1);
  let best = 0;
  for (const c of counts.values()) best = Math.max(best, c);
  if (best < 2) return ERR.na();
  const modes = [...counts.entries()].filter(([, c]) => c === best).map(([v]) => v).sort((a, b) => a - b);
  return multi ? modes.map((v) => [v]) : modes[0];
}
function kth(args, ctx, largest) {
  const list = numericList([args[0]]);
  if (isError(list)) return list;
  const k = num(args, 1, ctx);
  if (isError(k)) return k;
  const sorted = list.slice().sort((a, b) => (largest ? b - a : a - b));
  const idx = Math.trunc(k) - 1;
  if (idx < 0 || idx >= sorted.length) return ERR.num();
  return sorted[idx];
}
function percentileImpl(args, ctx, kind) {
  const list = numericList([args[0]]);
  if (isError(list)) return list;
  const k = num(args, 1, ctx);
  if (isError(k)) return k;
  const sorted = list.slice().sort((a, b) => a - b);
  if (kind === 'exc') {
    if (k <= 0 || k >= 1) return ERR.num();
    const rank = k * (sorted.length + 1);
    if (rank < 1 || rank > sorted.length) return ERR.num();
    const lo = Math.floor(rank);
    const frac = rank - lo;
    if (frac === 0) return sorted[lo - 1];
    return sorted[lo - 1] + frac * (sorted[lo] - sorted[lo - 1]);
  }
  return percentileSorted(sorted, k);
}
function quartileImpl(args, ctx, kind) {
  const q = num(args, 1, ctx);
  if (isError(q)) return q;
  const qi = Math.trunc(q);
  if (qi < 0 || qi > 4) return ERR.num();
  if (kind === 'exc' && (qi === 0 || qi === 4)) return ERR.num();
  return percentileImpl([args[0], qi / 4], ctx, kind);
}
function percentRank(args, ctx) {
  const list = numericList([args[0]]);
  if (isError(list)) return list;
  const x = num(args, 1, ctx);
  const sig = num(args, 2, ctx, 3);
  if (isError(x)) return x;
  const sorted = list.slice().sort((a, b) => a - b);
  if (!sorted.length || x < sorted[0] || x > sorted[sorted.length - 1]) return ERR.na();
  let rank;
  const exact = sorted.indexOf(x);
  if (exact >= 0) rank = exact / (sorted.length - 1 || 1);
  else {
    let i = 0;
    while (sorted[i] < x) i++;
    const frac = (x - sorted[i - 1]) / (sorted[i] - sorted[i - 1]);
    rank = (i - 1 + frac) / (sorted.length - 1);
  }
  const factor = 10 ** Math.trunc(sig || 3);
  return Math.trunc(rank * factor) / factor;
}
function rankImpl(args, ctx, average = false) {
  const x = num(args, 0, ctx);
  const list = numericList([args[1]]);
  const order = num(args, 2, ctx, 0);
  if (isError(x)) return x;
  if (isError(list)) return list;
  if (!list.includes(x)) return ERR.na();
  const better = list.filter((v) => (order ? v < x : v > x)).length;
  if (!average) return better + 1;
  const ties = list.filter((v) => v === x).length;
  return better + (ties + 1) / 2;
}
function stdevA(args, sample) {
  const v = varA(args, sample);
  return isError(v) ? v : Math.sqrt(v);
}
function varA(args, sample) {
  const values = flattenValues(args).filter((v) => v !== null && v !== undefined && v !== '');
  const nums = values.map((v) => (typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : 0));
  return variance(nums, sample);
}
function covariance(args, sample) {
  const { xs, ys } = pairedNumbers(args);
  if (!xs.length || (sample && xs.length < 2)) return ERR.div0();
  const mx = mean(xs);
  const my = mean(ys);
  let total = 0;
  for (let i = 0; i < xs.length; i++) total += (xs[i] - mx) * (ys[i] - my);
  return total / (sample ? xs.length - 1 : xs.length);
}
function forecastImpl(args, ctx) {
  const x = num(args, 0, ctx);
  if (isError(x)) return x;
  const slope = STAT_FUNCTIONS.SLOPE([args[1], args[2]]);
  const intercept = STAT_FUNCTIONS.INTERCEPT([args[1], args[2]]);
  if (isError(slope)) return slope;
  if (isError(intercept)) return intercept;
  return intercept + slope * x;
}
export function gammaP(a, x) {
  if (x < 0 || a <= 0) return ERR.num();
  if (x === 0) return 0;
  if (x < a + 1) {
    let ap = a;
    let sum = 1 / a;
    let del = sum;
    for (let i = 0; i < 200; i++) {
      ap++;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-12) break;
    }
    return sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
  }
  let b = x + 1 - a;
  let c = 1e300;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 200; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = b + an / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-12) break;
  }
  return 1 - Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
}
function subtotalImpl(args, ctx, isAggregate = false) {
  const code = Math.trunc(num(args, 0, ctx));
  if (isError(code)) return code;
  const base = code > 100 ? code - 100 : code;
  const rest = isAggregate ? args.slice(2) : args.slice(1);
  const list = numericList(rest, { ignoreErrors: isAggregate });
  if (isError(list)) return list;
  switch (base) {
    case 1: return mean(list);
    case 2: return list.length;
    case 3: return flattenValues(rest).filter((v) => v !== null && v !== undefined && v !== '').length;
    case 4: return list.length ? Math.max(...list) : 0;
    case 5: return list.length ? Math.min(...list) : 0;
    case 6: return list.length ? list.reduce((a, b) => a * b, 1) : 0;
    case 7: { const v = variance(list, true); return isError(v) ? v : Math.sqrt(v); }
    case 8: { const v = variance(list, false); return isError(v) ? v : Math.sqrt(v); }
    case 9: return list.reduce((a, b) => a + b, 0);
    case 10: return variance(list, true);
    case 11: return variance(list, false);
    default: return ERR.value('Unknown subtotal code');
  }
}
