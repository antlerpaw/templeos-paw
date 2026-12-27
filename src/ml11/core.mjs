export function assertSeries(xs, name = "series") {
  if (!Array.isArray(xs)) {
    throw new TypeError(name + " must be an array");
  }
  if (xs.length === 0) {
    throw new RangeError(name + " must not be empty");
  }
  for (let i = 0; i < xs.length; i++) {
    if (typeof xs[i] !== "number") {
      throw new TypeError(name + "[" + i + "] must be a number");
    }
    if (!Number.isFinite(xs[i])) {
      throw new RangeError(name + "[" + i + "] must be finite");
    }
  }
  return xs;
}
export function assertSameLength(a, b) {
  assertSeries(a, "a");
  assertSeries(b, "b");
  if (a.length !== b.length) {
    throw new RangeError("series lengths differ");
  }
  return true;
}
export function assertPositiveInt(v, name) {
  if (!Number.isInteger(v)) {
    throw new TypeError(name + " must be an integer");
  }
  if (v <= 0) {
    throw new RangeError(name + " must be positive");
  }
  return v;
}
export function assertNonNegativeInt(v, name) {
  if (!Number.isInteger(v)) {
    throw new TypeError(name + " must be an integer");
  }
  if (v < 0) {
    throw new RangeError(name + " must be non-negative");
  }
  return v;
}
export function assertFinite(v, name) {
  if (typeof v !== "number") {
    throw new TypeError(name + " must be a number");
  }
  if (!Number.isFinite(v)) {
    throw new RangeError(name + " must be finite");
  }
  return v;
}
export function clamp(v, lo, hi) {
  assertFinite(v, "value");
  assertFinite(lo, "lo");
  assertFinite(hi, "hi");
  if (lo > hi) {
    throw new RangeError("lo must not exceed hi");
  }
  if (v < lo) {
    return lo;
  }
  if (v > hi) {
    return hi;
  }
  return v;
}
export function sum(xs) {
  assertSeries(xs);
  let total = 0;
  for (let i = 0; i < xs.length; i++) {
    total += xs[i];
  }
  return total;
}
export function mean(xs) {
  assertSeries(xs);
  let total = 0;
  for (let i = 0; i < xs.length; i++) {
    total += xs[i];
  }
  return total / xs.length;
}
export function minValue(xs) {
  assertSeries(xs);
  let best = xs[0];
  for (let i = 1; i < xs.length; i++) {
    if (xs[i] < best) {
      best = xs[i];
    }
  }
  return best;
}
export function maxValue(xs) {
  assertSeries(xs);
  let best = xs[0];
  for (let i = 1; i < xs.length; i++) {
    if (xs[i] > best) {
      best = xs[i];
    }
  }
  return best;
}
export function rangeValue(xs) {
  const lo = minValue(xs);
  const hi = maxValue(xs);
  return hi - lo;
}
export function sortedCopy(xs) {
  assertSeries(xs);
  const out = xs.slice();
  out.sort((a, b) => a - b);
  return out;
}
export function median(xs) {
  const s = sortedCopy(xs);
  const n = s.length;
  const mid = Math.floor(n / 2);
  if (n % 2 === 1) {
    return s[mid];
  }
  return (s[mid - 1] + s[mid]) / 2;
}
export function quantile(xs, q) {
  assertFinite(q, "q");
  if (q < 0) {
    throw new RangeError("q must be >= 0");
  }
  if (q > 1) {
    throw new RangeError("q must be <= 1");
  }
  const s = sortedCopy(xs);
  if (s.length === 1) {
    return s[0];
  }
  const pos = q * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) {
    return s[lo];
  }
  const frac = pos - lo;
  return s[lo] * (1 - frac) + s[hi] * frac;
}
export function percentile(xs, p) {
  assertFinite(p, "p");
  return quantile(xs, p / 100);
}
export function variance(xs, sample = false) {
  assertSeries(xs);
  const m = mean(xs);
  let acc = 0;
  for (let i = 0; i < xs.length; i++) {
    const d = xs[i] - m;
    acc += d * d;
  }
  if (sample) {
    if (xs.length < 2) {
      return 0;
    }
    return acc / (xs.length - 1);
  }
  return acc / xs.length;
}
export function std(xs, sample = false) {
  const v = variance(xs, sample);
  return Math.sqrt(v);
}
export function covariance(a, b, sample = false) {
  assertSameLength(a, b);
  const ma = mean(a);
  const mb = mean(b);
  let acc = 0;
  for (let i = 0; i < a.length; i++) {
    acc += (a[i] - ma) * (b[i] - mb);
  }
  if (sample) {
    if (a.length < 2) {
      return 0;
    }
    return acc / (a.length - 1);
  }
  return acc / a.length;
}
export function correlation(a, b) {
  const cov = covariance(a, b);
  const sa = std(a);
  const sb = std(b);
  if (sa === 0) {
    return 0;
  }
  if (sb === 0) {
    return 0;
  }
  return clamp(cov / (sa * sb), -1, 1);
}
export function skewness(xs) {
  const m = mean(xs);
  const s = std(xs);
  if (s === 0) {
    return 0;
  }
  let acc = 0;
  for (let i = 0; i < xs.length; i++) {
    const z = (xs[i] - m) / s;
    acc += z * z * z;
  }
  return acc / xs.length;
}
export function kurtosis(xs, excess = true) {
  const m = mean(xs);
  const s = std(xs);
  if (s === 0) {
    return 0;
  }
  let acc = 0;
  for (let i = 0; i < xs.length; i++) {
    const z = (xs[i] - m) / s;
    acc += z * z * z * z;
  }
  const k = acc / xs.length;
  if (excess) {
    return k - 3;
  }
  return k;
}
export function mad(xs) {
  const med = median(xs);
  const devs = [];
  for (let i = 0; i < xs.length; i++) {
    devs.push(Math.abs(xs[i] - med));
  }
  return median(devs);
}
export function iqr(xs) {
  const q1 = quantile(xs, 0.25);
  const q3 = quantile(xs, 0.75);
  return q3 - q1;
}
export function rootMeanSquare(xs) {
  assertSeries(xs);
  let acc = 0;
  for (let i = 0; i < xs.length; i++) {
    acc += xs[i] * xs[i];
  }
  return Math.sqrt(acc / xs.length);
}
export function zscores(xs) {
  const m = mean(xs);
  const s = std(xs);
  const out = [];
  for (let i = 0; i < xs.length; i++) {
    if (s === 0) {
      out.push(0);
    } else {
      out.push((xs[i] - m) / s);
    }
  }
  return out;
}
export function normalize(xs) {
  return zscores(xs);
}
export function minMaxScale(xs, lo = 0, hi = 1) {
  const mn = minValue(xs);
  const mx = maxValue(xs);
  const span = mx - mn;
  const out = [];
  for (let i = 0; i < xs.length; i++) {
    if (span === 0) {
      out.push(lo);
    } else {
      out.push(lo + ((xs[i] - mn) / span) * (hi - lo));
    }
  }
  return out;
}
export function describe(xs) {
  assertSeries(xs);
  const result = {};
  result.count = xs.length;
  result.mean = mean(xs);
  result.median = median(xs);
  result.min = minValue(xs);
  result.max = maxValue(xs);
  result.range = result.max - result.min;
  result.variance = variance(xs);
  result.std = std(xs);
  result.sampleVariance = variance(xs, true);
  result.sampleStd = std(xs, true);
  result.q1 = quantile(xs, 0.25);
  result.q3 = quantile(xs, 0.75);
  result.iqr = result.q3 - result.q1;
  result.mad = mad(xs);
  result.skewness = skewness(xs);
  result.kurtosis = kurtosis(xs);
  result.rms = rootMeanSquare(xs);
  result.sum = sum(xs);
  return result;
}
export class Rng {
  constructor(seed = 42) {
    this.state = seed >>> 0;
    if (this.state === 0) {
      this.state = 2654435769;
    }
    this.spare = null;
  }
  nextUint() {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    return this.state;
  }
  next() {
    const v = this.nextUint();
    return v / 4294967296;
  }
  uniform(lo = 0, hi = 1) {
    assertFinite(lo, "lo");
    assertFinite(hi, "hi");
    const u = this.next();
    return lo + u * (hi - lo);
  }
  int(lo, hi) {
    assertFinite(lo, "lo");
    assertFinite(hi, "hi");
    const span = hi - lo + 1;
    const u = this.next();
    return lo + Math.floor(u * span);
  }
  normal(mu = 0, sigma = 1) {
    if (this.spare !== null) {
      const v = this.spare;
      this.spare = null;
      return mu + sigma * v;
    }
    let u = 0;
    let v = 0;
    let s = 0;
    do {
      u = this.next() * 2 - 1;
      v = this.next() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const mul = Math.sqrt((-2 * Math.log(s)) / s);
    this.spare = v * mul;
    return mu + sigma * u * mul;
  }
  exponential(rate = 1) {
    assertFinite(rate, "rate");
    if (rate <= 0) {
      throw new RangeError("rate must be positive");
    }
    const u = 1 - this.next();
    return -Math.log(u) / rate;
  }
  choice(xs) {
    if (!Array.isArray(xs)) {
      throw new TypeError("xs must be an array");
    }
    if (xs.length === 0) {
      throw new RangeError("xs must not be empty");
    }
    const idx = this.int(0, xs.length - 1);
    return xs[idx];
  }
  shuffle(xs) {
    const out = xs.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(0, i);
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
  normals(n, mu = 0, sigma = 1) {
    assertPositiveInt(n, "n");
    const out = [];
    for (let i = 0; i < n; i++) {
      out.push(this.normal(mu, sigma));
    }
    return out;
  }
  uniforms(n, lo = 0, hi = 1) {
    assertPositiveInt(n, "n");
    const out = [];
    for (let i = 0; i < n; i++) {
      out.push(this.uniform(lo, hi));
    }
    return out;
  }
}
export function makeRng(seed = 42) {
  return new Rng(seed);
}
export function normalCdf(z) {
  assertFinite(z, "z");
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const poly = (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t;
  const erf = 1 - poly * Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
}
export function normalPdf(z, mu = 0, sigma = 1) {
  assertFinite(z, "z");
  assertFinite(sigma, "sigma");
  if (sigma <= 0) {
    throw new RangeError("sigma must be positive");
  }
  const d = (z - mu) / sigma;
  const coef = 1 / (sigma * Math.sqrt(2 * Math.PI));
  return coef * Math.exp(-0.5 * d * d);
}
export function normalQuantile(p) {
  assertFinite(p, "p");
  if (p <= 0) {
    throw new RangeError("p must be > 0");
  }
  if (p >= 1) {
    throw new RangeError("p must be < 1");
  }
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285984469534e2, 1.383577518672690e2, -3.066479806614716e1, 2.506628277459239e0];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838e0, -2.549732539343734e0, 4.374664141464968e0, 2.938163982698783e0];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996e0, 3.754408661907416e0];
  const plow = 0.02425;
  const phigh = 1 - plow;
  let q = 0;
  let r = 0;
  if (p < plow) {
    q = Math.sqrt(-2 * Math.log(p));
    const num = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]);
    const den = ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    return num / den;
  }
  if (p <= phigh) {
    q = p - 0.5;
    r = q * q;
    const num = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q;
    const den = (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
    return num / den;
  }
  q = Math.sqrt(-2 * Math.log(1 - p));
  const num2 = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]);
  const den2 = ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  return -num2 / den2;
}
export function gammaLn(x) {
  assertFinite(x, "x");
  if (x <= 0) {
    throw new RangeError("x must be positive");
  }
  const cof = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.001208650973866179, -0.000005395239384953];
  let y = x;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) {
    y += 1;
    ser += cof[j] / y;
  }
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}
export function gammaP(a, x) {
  assertFinite(a, "a");
  assertFinite(x, "x");
  if (x < 0) {
    throw new RangeError("x must be >= 0");
  }
  if (x === 0) {
    return 0;
  }
  if (x < a + 1) {
    let ap = a;
    let del = 1 / a;
    let total = del;
    for (let n = 0; n < 200; n++) {
      ap += 1;
      del *= x / ap;
      total += del;
      if (Math.abs(del) < Math.abs(total) * 1e-12) {
        break;
      }
    }
    return total * Math.exp(-x + a * Math.log(x) - gammaLn(a));
  }
  let b = x + 1 - a;
  let c = 1e300;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 200; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-300) {
      d = 1e-300;
    }
    c = b + an / c;
    if (Math.abs(c) < 1e-300) {
      c = 1e-300;
    }
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-12) {
      break;
    }
  }
  const q = Math.exp(-x + a * Math.log(x) - gammaLn(a)) * h;
  return 1 - q;
}
export function chiSquareCdf(x, df) {
  assertPositiveInt(df, "df");
  if (x <= 0) {
    return 0;
  }
  return gammaP(df / 2, x / 2);
}
export function chiSquarePValue(x, df) {
  const cdf = chiSquareCdf(x, df);
  return clamp(1 - cdf, 0, 1);
}
export function solveLinear(A, b) {
  const n = b.length;
  const M = [];
  for (let i = 0; i < n; i++) {
    const row = A[i].slice();
    row.push(b[i]);
    M.push(row);
  }
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) {
        pivot = r;
      }
    }
    if (Math.abs(M[pivot][col]) < 1e-12) {
      M[col][col] += 1e-8;
      pivot = col;
    }
    const tmpRow = M[col];
    M[col] = M[pivot];
    M[pivot] = tmpRow;
    const div = M[col][col];
    for (let j = col; j <= n; j++) {
      M[col][j] /= div;
    }
    for (let r = 0; r < n; r++) {
      if (r === col) {
        continue;
      }
      const factor = M[r][col];
      if (factor === 0) {
        continue;
      }
      for (let j = col; j <= n; j++) {
        M[r][j] -= factor * M[col][j];
      }
    }
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(M[i][n]);
  }
  return out;
}
export function ols(X, y, ridge = 1e-8) {
  const n = X.length;
  const p = X[0].length;
  const XtX = [];
  for (let i = 0; i < p; i++) {
    const row = [];
    for (let j = 0; j < p; j++) {
      let acc = 0;
      for (let k = 0; k < n; k++) {
        acc += X[k][i] * X[k][j];
      }
      if (i === j) {
        acc += ridge;
      }
      row.push(acc);
    }
    XtX.push(row);
  }
  const Xty = [];
  for (let i = 0; i < p; i++) {
    let acc = 0;
    for (let k = 0; k < n; k++) {
      acc += X[k][i] * y[k];
    }
    Xty.push(acc);
  }
  const beta = solveLinear(XtX, Xty);
  const fitted = [];
  const residuals = [];
  for (let k = 0; k < n; k++) {
    let pred = 0;
    for (let j = 0; j < p; j++) {
      pred += X[k][j] * beta[j];
    }
    fitted.push(pred);
    residuals.push(y[k] - pred);
  }
  let rss = 0;
  for (let k = 0; k < n; k++) {
    rss += residuals[k] * residuals[k];
  }
  const result = {};
  result.beta = beta;
  result.fitted = fitted;
  result.residuals = residuals;
  result.rss = rss;
  result.sigma2 = n > p ? rss / (n - p) : rss / n;
  result.n = n;
  result.p = p;
  return result;
}
export function nelderMead(fn, x0, opts = {}) {
  const step = opts.step ?? 0.1;
  const maxIter = opts.maxIter ?? 500;
  const tol = opts.tol ?? 1e-8;
  const n = x0.length;
  let simplex = [];
  simplex.push(x0.slice());
  for (let i = 0; i < n; i++) {
    const p = x0.slice();
    p[i] += step;
    simplex.push(p);
  }
  let vals = simplex.map((p) => fn(p));
  for (let iter = 0; iter < maxIter; iter++) {
    const order = vals.map((v, i) => i);
    order.sort((a, b) => vals[a] - vals[b]);
    simplex = order.map((i) => simplex[i]);
    vals = order.map((i) => vals[i]);
    let spread = 0;
    for (let i = 1; i < vals.length; i++) {
      spread = Math.max(spread, Math.abs(vals[i] - vals[0]));
    }
    if (spread < tol) {
      break;
    }
    const centroid = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        centroid[j] += simplex[i][j] / n;
      }
    }
    const worst = simplex[n];
    const reflected = centroid.map((c, j) => c + (c - worst[j]));
    const fr = fn(reflected);
    if (fr < vals[0]) {
      const expanded = centroid.map((c, j) => c + 2 * (c - worst[j]));
      const fe = fn(expanded);
      if (fe < fr) {
        simplex[n] = expanded;
        vals[n] = fe;
      } else {
        simplex[n] = reflected;
        vals[n] = fr;
      }
      continue;
    }
    if (fr < vals[n - 1]) {
      simplex[n] = reflected;
      vals[n] = fr;
      continue;
    }
    const contracted = centroid.map((c, j) => c + 0.5 * (worst[j] - c));
    const fc = fn(contracted);
    if (fc < vals[n]) {
      simplex[n] = contracted;
      vals[n] = fc;
      continue;
    }
    const best = simplex[0];
    for (let i = 1; i <= n; i++) {
      simplex[i] = simplex[i].map((v, j) => best[j] + 0.5 * (v - best[j]));
      vals[i] = fn(simplex[i]);
    }
  }
  const order2 = vals.map((v, i) => i);
  order2.sort((a, b) => vals[a] - vals[b]);
  const result = {};
  result.x = simplex[order2[0]];
  result.value = vals[order2[0]];
  return result;
}
