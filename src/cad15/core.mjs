export const G = 9.80665;
export const RHO_WATER = 998.2;
export const NU_WATER_20C = 1.004e-6;
export const MU_WATER_20C = 1.002e-3;
export const GAMMA_WATER = RHO_WATER * G;
export const ATM_PRESSURE_PA = 101325;
export const SECONDS_PER_DAY = 86400;
export const MM_PER_INCH = 25.4;
export function isNum(x) {
  return typeof x === 'number' && Number.isFinite(x);
}
export function assertNum(x, name) {
  if (!isNum(x)) throw new TypeError(`${name} must be a finite number`);
  return x;
}
export function assertPositive(x, name) {
  assertNum(x, name);
  if (x <= 0) throw new RangeError(`${name} must be > 0, got ${x}`);
  return x;
}
export function assertNonNegative(x, name) {
  assertNum(x, name);
  if (x < 0) throw new RangeError(`${name} must be >= 0, got ${x}`);
  return x;
}
export function assertRange(x, lo, hi, name) {
  assertNum(x, name);
  if (x < lo || x > hi) throw new RangeError(`${name}=${x} outside [${lo}, ${hi}]`);
  return x;
}
export function assertArray(a, name, minLen = 1) {
  if (!Array.isArray(a) || a.length < minLen) {
    throw new TypeError(`${name} must be an array with at least ${minLen} items`);
  }
  for (let i = 0; i < a.length; i++) assertNum(a[i], `${name}[${i}]`);
  return a;
}
export function assertIncreasing(a, name) {
  assertArray(a, name, 2);
  for (let i = 1; i < a.length; i++) {
    if (!(a[i] > a[i - 1])) throw new RangeError(`${name} must be strictly increasing at ${i}`);
  }
  return a;
}
export function clamp(x, lo, hi) {
  assertNum(x, 'x');
  assertNum(lo, 'lo');
  assertNum(hi, 'hi');
  if (lo > hi) throw new RangeError('lo must be <= hi');
  return Math.min(hi, Math.max(lo, x));
}
export function lerp(a, b, t) {
  assertNum(a, 'a');
  assertNum(b, 'b');
  assertNum(t, 't');
  return a + (b - a) * t;
}
export function deg2rad(d) {
  return assertNum(d, 'deg') * Math.PI / 180;
}
export function rad2deg(r) {
  return assertNum(r, 'rad') * 180 / Math.PI;
}
export function roundTo(x, digits = 3) {
  assertNum(x, 'x');
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}
export function formatNum(x, digits = 3) {
  if (!isNum(x)) return 'n/a';
  if (x !== 0 && (Math.abs(x) >= 1e6 || Math.abs(x) < 1e-3)) return x.toExponential(digits);
  return x.toFixed(digits);
}
export function linspace(a, b, n) {
  assertNum(a, 'a');
  assertNum(b, 'b');
  if (!Number.isInteger(n) || n < 2) throw new RangeError('n must be an integer >= 2');
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = a + (b - a) * i / (n - 1);
  out[n - 1] = b;
  return out;
}
export function sum(a) {
  assertArray(a, 'a', 0);
  let s = 0;
  for (const v of a) s += v;
  return s;
}
export function mean(a) {
  assertArray(a, 'a');
  return sum(a) / a.length;
}
export function variance(a, sample = false) {
  assertArray(a, 'a', sample ? 2 : 1);
  const m = mean(a);
  let s = 0;
  for (const v of a) s += (v - m) ** 2;
  return s / (a.length - (sample ? 1 : 0));
}
export function stdDev(a, sample = false) {
  return Math.sqrt(variance(a, sample));
}
export function sortedCopy(a) {
  assertArray(a, 'a');
  return [...a].sort((x, y) => x - y);
}
export function quantile(a, q) {
  assertRange(q, 0, 1, 'q');
  const s = sortedCopy(a);
  if (s.length === 1) return s[0];
  const pos = q * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return s[lo];
  return lerp(s[lo], s[hi], pos - lo);
}
export function median(a) {
  return quantile(a, 0.5);
}
export function argMax(a) {
  assertArray(a, 'a');
  let idx = 0;
  for (let i = 1; i < a.length; i++) if (a[i] > a[idx]) idx = i;
  return idx;
}
export function argMin(a) {
  assertArray(a, 'a');
  let idx = 0;
  for (let i = 1; i < a.length; i++) if (a[i] < a[idx]) idx = i;
  return idx;
}
export function peakOf(a) {
  const i = argMax(a);
  return { index: i, value: a[i] };
}
export function interp1(xs, ys, x) {
  assertIncreasing(xs, 'xs');
  assertArray(ys, 'ys', xs.length);
  if (ys.length !== xs.length) throw new RangeError('xs and ys length mismatch');
  assertNum(x, 'x');
  if (x <= xs[0]) return ys[0];
  if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }
  const t = (x - xs[lo]) / (xs[hi] - xs[lo]);
  return lerp(ys[lo], ys[hi], t);
}
export function interpExtrap(xs, ys, x) {
  assertIncreasing(xs, 'xs');
  assertArray(ys, 'ys', xs.length);
  if (x < xs[0]) {
    const slope = (ys[1] - ys[0]) / (xs[1] - xs[0]);
    return ys[0] + slope * (x - xs[0]);
  }
  if (x > xs[xs.length - 1]) {
    const n = xs.length;
    const slope = (ys[n - 1] - ys[n - 2]) / (xs[n - 1] - xs[n - 2]);
    return ys[n - 1] + slope * (x - xs[n - 1]);
  }
  return interp1(xs, ys, x);
}
export function inverseInterp(xs, ys, y) {
  assertArray(xs, 'xs', 2);
  assertArray(ys, 'ys', xs.length);
  const increasing = ys[ys.length - 1] > ys[0];
  for (let i = 1; i < ys.length; i++) {
    if (increasing && !(ys[i] > ys[i - 1])) throw new RangeError('ys must be monotonic');
    if (!increasing && !(ys[i] < ys[i - 1])) throw new RangeError('ys must be monotonic');
  }
  return interp1(increasing ? ys : [...ys].reverse(), increasing ? xs : [...xs].reverse(), y);
}
export function trapz(xs, ys) {
  assertIncreasing(xs, 'xs');
  assertArray(ys, 'ys', xs.length);
  let s = 0;
  for (let i = 1; i < xs.length; i++) s += 0.5 * (ys[i] + ys[i - 1]) * (xs[i] - xs[i - 1]);
  return s;
}
export function cumulativeTrapz(xs, ys) {
  assertIncreasing(xs, 'xs');
  assertArray(ys, 'ys', xs.length);
  const out = [0];
  for (let i = 1; i < xs.length; i++) {
    out.push(out[i - 1] + 0.5 * (ys[i] + ys[i - 1]) * (xs[i] - xs[i - 1]));
  }
  return out;
}
export function simpson(f, a, b, n = 100) {
  if (typeof f !== 'function') throw new TypeError('f must be a function');
  assertNum(a, 'a');
  assertNum(b, 'b');
  if (!Number.isInteger(n) || n < 2 || n % 2 !== 0) throw new RangeError('n must be even >= 2');
  const h = (b - a) / n;
  let s = f(a) + f(b);
  for (let i = 1; i < n; i++) s += (i % 2 === 0 ? 2 : 4) * f(a + i * h);
  return s * h / 3;
}
export function derivative(f, x, h = 1e-6) {
  assertPositive(h, 'h');
  return (f(x + h) - f(x - h)) / (2 * h);
}
export function bisect(f, a, b, tol = 1e-10, maxIter = 200) {
  assertNum(a, 'a');
  assertNum(b, 'b');
  assertPositive(tol, 'tol');
  let fa = f(a);
  let fb = f(b);
  if (!isNum(fa) || !isNum(fb)) throw new RangeError('f returned non-finite at bracket ends');
  if (fa === 0) return a;
  if (fb === 0) return b;
  if (fa * fb > 0) throw new RangeError(`no sign change on [${a}, ${b}]: ${fa}, ${fb}`);
  for (let i = 0; i < maxIter; i++) {
    const mid = 0.5 * (a + b);
    const fm = f(mid);
    if (Math.abs(fm) < tol || 0.5 * (b - a) < tol) return mid;
    if (fa * fm < 0) {
      b = mid;
      fb = fm;
    } else {
      a = mid;
      fa = fm;
    }
  }
  return 0.5 * (a + b);
}
export function newton(f, x0, tol = 1e-10, maxIter = 100) {
  assertNum(x0, 'x0');
  let x = x0;
  for (let i = 0; i < maxIter; i++) {
    const fx = f(x);
    if (Math.abs(fx) < tol) return x;
    const d = derivative(f, x, Math.max(1e-7, Math.abs(x) * 1e-7));
    if (d === 0 || !isNum(d)) throw new RangeError('zero derivative in newton');
    const next = x - fx / d;
    if (!isNum(next)) throw new RangeError('newton diverged');
    if (Math.abs(next - x) < tol) return next;
    x = next;
  }
  throw new RangeError('newton did not converge');
}
export function goldenMin(f, a, b, tol = 1e-9, maxIter = 300) {
  assertNum(a, 'a');
  assertNum(b, 'b');
  const gr = (Math.sqrt(5) - 1) / 2;
  let c = b - gr * (b - a);
  let d = a + gr * (b - a);
  for (let i = 0; i < maxIter && b - a > tol; i++) {
    if (f(c) < f(d)) {
      b = d;
      d = c;
      c = b - gr * (b - a);
    } else {
      a = c;
      c = d;
      d = a + gr * (b - a);
    }
  }
  const x = 0.5 * (a + b);
  return { x, fx: f(x) };
}
export function rk4Step(f, t, y, h) {
  assertNum(t, 't');
  assertNum(y, 'y');
  assertNum(h, 'h');
  const k1 = f(t, y);
  const k2 = f(t + h / 2, y + h * k1 / 2);
  const k3 = f(t + h / 2, y + h * k2 / 2);
  const k4 = f(t + h, y + h * k3);
  return y + h * (k1 + 2 * k2 + 2 * k3 + k4) / 6;
}
export function rk4Integrate(f, t0, y0, tEnd, steps) {
  assertNum(t0, 't0');
  assertNum(y0, 'y0');
  assertNum(tEnd, 'tEnd');
  if (!Number.isInteger(steps) || steps < 1) throw new RangeError('steps must be >= 1');
  const h = (tEnd - t0) / steps;
  const ts = [t0];
  const ys = [y0];
  let y = y0;
  for (let i = 0; i < steps; i++) {
    y = rk4Step(f, t0 + i * h, y, h);
    ts.push(t0 + (i + 1) * h);
    ys.push(y);
  }
  return { t: ts, y: ys };
}
export function solveTridiag(a, b, c, d) {
  const n = b.length;
  assertArray(b, 'b');
  assertArray(d, 'd', n);
  if (a.length !== n - 1 || c.length !== n - 1) throw new RangeError('tridiag size mismatch');
  const cp = new Array(n - 1);
  const dp = new Array(n);
  cp[0] = c[0] / b[0];
  dp[0] = d[0] / b[0];
  for (let i = 1; i < n; i++) {
    const m = b[i] - a[i - 1] * cp[i - 1];
    if (Math.abs(m) < 1e-14) throw new RangeError('singular tridiagonal system');
    if (i < n - 1) cp[i] = c[i] / m;
    dp[i] = (d[i] - a[i - 1] * dp[i - 1]) / m;
  }
  const x = new Array(n);
  x[n - 1] = dp[n - 1];
  for (let i = n - 2; i >= 0; i--) x[i] = dp[i] - cp[i] * x[i + 1];
  return x;
}
export function solveLinear(A, b) {
  if (!Array.isArray(A) || A.length === 0) throw new TypeError('A must be non-empty matrix');
  const n = A.length;
  assertArray(b, 'b', n);
  const M = A.map((row, i) => {
    assertArray(row, `A[${i}]`, n);
    return [...row, b[i]];
  });
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-14) throw new RangeError('singular matrix');
    if (piv !== col) [M[col], M[piv]] = [M[piv], M[col]];
    for (let r = col + 1; r < n; r++) {
      const factor = M[r][col] / M[col][col];
      for (let k = col; k <= n; k++) M[r][k] -= factor * M[col][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i][n];
    for (let k = i + 1; k < n; k++) s -= M[i][k] * x[k];
    x[i] = s / M[i][i];
  }
  return x;
}
export function mulberry32(seed) {
  if (!Number.isInteger(seed)) throw new TypeError('seed must be integer');
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function normalSample(rng, mu = 0, sigma = 1) {
  if (typeof rng !== 'function') throw new TypeError('rng must be function');
  assertPositive(sigma, 'sigma');
  let u = 0;
  while (u === 0) u = rng();
  const v = rng();
  return mu + sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
export function movingAverage(a, window) {
  assertArray(a, 'a');
  if (!Number.isInteger(window) || window < 1) throw new RangeError('window >= 1');
  const out = new Array(a.length);
  let acc = 0;
  for (let i = 0; i < a.length; i++) {
    acc += a[i];
    if (i >= window) acc -= a[i - window];
    out[i] = acc / Math.min(i + 1, window);
  }
  return out;
}
export function convolve(a, b) {
  assertArray(a, 'a');
  assertArray(b, 'b');
  const out = new Array(a.length + b.length - 1).fill(0);
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) out[i + j] += a[i] * b[j];
  }
  return out;
}
export function diffSeries(a) {
  assertArray(a, 'a', 2);
  const out = [];
  for (let i = 1; i < a.length; i++) out.push(a[i] - a[i - 1]);
  return out;
}
export function relativeError(approx, exact) {
  assertNum(approx, 'approx');
  assertNum(exact, 'exact');
  if (exact === 0) return Math.abs(approx);
  return Math.abs(approx - exact) / Math.abs(exact);
}
export function approxEqual(a, b, tol = 1e-9) {
  return Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
}
export function waterDensity(tempC) {
  assertRange(tempC, 0, 100, 'tempC');
  const t = tempC;
  return 999.84 + 0.0673 * t - 0.00908 * t ** 2 + 0.0001 * t ** 3;
}
export function waterViscosity(tempC) {
  assertRange(tempC, 0, 100, 'tempC');
  return 2.414e-5 * 10 ** (247.8 / (tempC + 273.15 - 140));
}
export function kinematicViscosity(tempC) {
  return waterViscosity(tempC) / waterDensity(tempC);
}
export function vapourPressurePa(tempC) {
  assertRange(tempC, -30, 100, 'tempC');
  return 610.94 * Math.exp(17.625 * tempC / (tempC + 243.04));
}
export function saturationDeficit(tempC, relativeHumidity) {
  assertRange(relativeHumidity, 0, 1, 'relativeHumidity');
  return vapourPressurePa(tempC) * (1 - relativeHumidity);
}
