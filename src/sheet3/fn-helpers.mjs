import {
  ERR, isError, isRange, to2D, flattenValues, scalarValue, toNumber, toBool, toText,
  numericList, matchesCriteria, compareValues, wildcardToRegExp,
} from './values.mjs';
export { ERR, isError, isRange, to2D, flattenValues, scalarValue, toNumber, toBool, toText, numericList, matchesCriteria, compareValues, wildcardToRegExp };
export function num(args, i, ctx, fallback = undefined) {
  if (i >= args.length || args[i] === undefined || args[i] === null) {
    return fallback === undefined ? ERR.value('Missing argument') : fallback;
  }
  return toNumber(args[i], ctx);
}
export function nums(args, ctx, opts) {
  const list = numericList(args, opts);
  return list;
}
export function textArg(args, i, ctx, fallback = undefined) {
  if (i >= args.length || args[i] === undefined || args[i] === null) {
    return fallback === undefined ? ERR.value('Missing argument') : fallback;
  }
  return toText(args[i], ctx);
}
export function boolArg(args, i, ctx, fallback = undefined) {
  if (i >= args.length || args[i] === undefined || args[i] === null) {
    return fallback === undefined ? ERR.value('Missing argument') : fallback;
  }
  return toBool(args[i], ctx);
}
export function guardNumbers(values) {
  for (const v of values) if (isError(v)) return v;
  return null;
}
export function unaryMath(fn, domain) {
  return (args, ctx) => {
    const x = num(args, 0, ctx);
    if (isError(x)) return x;
    if (domain) {
      const bad = domain(x);
      if (bad) return bad;
    }
    const y = fn(x);
    return Number.isNaN(y) || !Number.isFinite(y) ? ERR.num() : y;
  };
}
export function matrixOf(arg) {
  const m = to2D(arg);
  const out = [];
  for (const row of m) {
    const r = [];
    for (const v of row) {
      const n = toNumber(v);
      if (isError(n)) return n;
      r.push(n);
    }
    out.push(r);
  }
  return out;
}
export function criteriaPairs(args, start) {
  const pairs = [];
  for (let i = start; i + 1 < args.length; i += 2) {
    pairs.push({ range: flattenValues([args[i]]), criteria: scalarValue(args[i + 1]) });
  }
  return pairs;
}
export function rowMatches(pairs, index) {
  for (const p of pairs) {
    if (!matchesCriteria(p.range[index], p.criteria)) return false;
  }
  return true;
}
export function sortValues(values, order = 1) {
  return values.slice().sort((a, b) => {
    const c = compareValues(a, b);
    return (isError(c) ? 0 : c) * order;
  });
}
export function percentileSorted(sorted, k) {
  if (!sorted.length) return ERR.num('Empty data');
  if (k < 0 || k > 1) return ERR.num('Percentile out of range');
  const rank = k * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
}
export function mean(list) {
  return list.length ? list.reduce((a, b) => a + b, 0) / list.length : ERR.div0();
}
export function variance(list, sample) {
  if (sample && list.length < 2) return ERR.div0();
  if (!list.length) return ERR.div0();
  const m = mean(list);
  const ss = list.reduce((a, b) => a + (b - m) ** 2, 0);
  return ss / (sample ? list.length - 1 : list.length);
}
export function gamma(x) {
  const coeff = [0.9999999999998099, 676.5203681218851, -1259.1392167224028,
    771.3234287776531, -176.6150291621406, 12.507343278686905,
    -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.PI / (Math.sin(Math.PI * x) * gamma(1 - x));
  const z = x - 1;
  let acc = coeff[0];
  for (let i = 1; i < coeff.length; i++) acc += coeff[i] / (z + i);
  const t = z + coeff.length - 1.5;
  return Math.sqrt(2 * Math.PI) * t ** (z + 0.5) * Math.exp(-t) * acc;
}
export function logGamma(x) {
  if (x <= 0) return ERR.num();
  return Math.log(Math.abs(gamma(x)));
}
export function erf(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}
export function normCdf(x) {
  return 0.5 * (1 + erf(x / Math.SQRT2));
}
export function normPdf(x) {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}
export function normInv(p) {
  if (p <= 0 || p >= 1) return ERR.num();
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285984469534e2, 1.383577518672690e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pLow = 0.02425;
  let q;
  let r;
  if (p < pLow) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
      / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p <= 1 - pLow) {
    q = p - 0.5;
    r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q
      / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
    / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}
export function betaIncomplete(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b)
    + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return bt * betaContinued(x, a, b) / a;
  return 1 - bt * betaContinued(1 - x, b, a) / b;
}
function betaContinued(x, a, b) {
  const maxIter = 200;
  const eps = 3e-12;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - qab * x / qap;
  if (Math.abs(d) < 1e-30) d = 1e-30;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= maxIter; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < eps) break;
  }
  return h;
}
export function factorial(n) {
  if (n < 0) return ERR.num();
  let r = 1;
  for (let i = 2; i <= Math.floor(n); i++) r *= i;
  return r;
}
export function gcd2(a, b) {
  a = Math.abs(Math.trunc(a));
  b = Math.abs(Math.trunc(b));
  while (b) { const t = a % b; a = b; b = t; }
  return a;
}
export function roundTo(x, digits, mode) {
  const factor = 10 ** digits;
  if (mode === 'up') return Math.sign(x) * Math.ceil(Math.abs(x) * factor - 1e-9) / factor;
  if (mode === 'down') return Math.trunc(x * factor) / factor;
  return Math.sign(x) * Math.round(Math.abs(x) * factor + 1e-9) / factor;
}
