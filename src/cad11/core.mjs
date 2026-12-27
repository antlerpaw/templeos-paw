export const G = 9.80665;
export const RHO_WATER_20C = 998.2;
export const NU_WATER_20C = 1.004e-6;
export const ATM_PRESSURE_PA = 101325;
export class HydraulicsError extends Error {
  constructor(message, code = "HYDRAULICS") {
    super(message);
    this.name = "HydraulicsError";
    this.code = code;
  }
}
export function requireFinite(value, name) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new HydraulicsError(`${name} must be a finite number, got ${value}`, "VALIDATION");
  }
  return value;
}
export function requirePositive(value, name) {
  requireFinite(value, name);
  if (value <= 0) throw new HydraulicsError(`${name} must be > 0, got ${value}`, "VALIDATION");
  return value;
}
export function requireNonNegative(value, name) {
  requireFinite(value, name);
  if (value < 0) throw new HydraulicsError(`${name} must be >= 0, got ${value}`, "VALIDATION");
  return value;
}
export function requireRange(value, name, lo, hi) {
  requireFinite(value, name);
  if (value < lo || value > hi) {
    throw new HydraulicsError(`${name}=${value} outside [${lo}, ${hi}]`, "VALIDATION");
  }
  return value;
}
export function clamp(value, lo, hi) {
  requireFinite(value, "value");
  return Math.min(hi, Math.max(lo, value));
}
export function signPow(value, exponent) {
  requireFinite(value, "value");
  requireFinite(exponent, "exponent");
  return Math.sign(value) * Math.abs(value) ** exponent;
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function approxEqual(a, b, relTol = 1e-9, absTol = 1e-12) {
  return Math.abs(a - b) <= Math.max(absTol, relTol * Math.max(Math.abs(a), Math.abs(b)));
}
export const units = Object.freeze({
  mmToM: (v) => v / 1000,
  mToMm: (v) => v * 1000,
  inchToM: (v) => v * 0.0254,
  ftToM: (v) => v * 0.3048,
  mToFt: (v) => v / 0.3048,
  litresPerSecToM3s: (v) => v / 1000,
  m3sToLitresPerSec: (v) => v * 1000,
  m3hToM3s: (v) => v / 3600,
  m3sToM3h: (v) => v * 3600,
  gpmToM3s: (v) => v * 6.30901964e-5,
  m3sToGpm: (v) => v / 6.30901964e-5,
  barToPa: (v) => v * 1e5,
  paToBar: (v) => v / 1e5,
  psiToPa: (v) => v * 6894.757293168,
  paToPsi: (v) => v / 6894.757293168,
  headMToPa: (h, rho = RHO_WATER_20C) => rho * G * h,
  paToHeadM: (p, rho = RHO_WATER_20C) => p / (rho * G),
  kwToHp: (v) => v / 0.745699872,
  hpToKw: (v) => v * 0.745699872,
});
export function waterDensity(temperatureC) {
  requireRange(temperatureC, "temperatureC", 0, 100);
  const t = temperatureC;
  const rho = 999.842594 + 6.793952e-2 * t - 9.09529e-3 * t ** 2;
  const rho2 = rho + 1.001685e-4 * t ** 3 - 1.120083e-6 * t ** 4 + 6.536332e-9 * t ** 5;
  return rho2;
}
export function waterDynamicViscosity(temperatureC) {
  requireRange(temperatureC, "temperatureC", 0, 100);
  const kelvin = temperatureC + 273.15;
  return 2.414e-5 * 10 ** (247.8 / (kelvin - 140));
}
export function waterKinematicViscosity(temperatureC) {
  return waterDynamicViscosity(temperatureC) / waterDensity(temperatureC);
}
export function waterVapourPressurePa(temperatureC) {
  requireRange(temperatureC, "temperatureC", 0, 100);
  const t = temperatureC;
  const exponent = (17.625 * t) / (t + 243.04);
  return 610.94 * Math.exp(exponent);
}
export function waterBulkModulusPa(temperatureC = 20) {
  requireRange(temperatureC, "temperatureC", 0, 60);
  return 2.15e9 + 4.5e6 * (temperatureC - 20) - 8e4 * (temperatureC - 20) ** 2;
}
export function fluidProperties(temperatureC = 20, overrides = {}) {
  const rho = overrides.density ?? waterDensity(temperatureC);
  const nu = overrides.kinematicViscosity ?? waterKinematicViscosity(temperatureC);
  requirePositive(rho, "density");
  requirePositive(nu, "kinematicViscosity");
  return Object.freeze({
    temperatureC,
    density: rho,
    kinematicViscosity: nu,
    dynamicViscosity: rho * nu,
    specificWeight: rho * G,
    vapourPressurePa: overrides.vapourPressurePa ?? waterVapourPressurePa(temperatureC),
    bulkModulusPa: overrides.bulkModulusPa ?? waterBulkModulusPa(temperatureC),
  });
}
export function bisect(fn, lo, hi, options = {}) {
  const tol = options.tol ?? 1e-12;
  const maxIter = options.maxIter ?? 200;
  let a = lo;
  let b = hi;
  let fa = fn(a);
  let fb = fn(b);
  requireFinite(fa, "f(lo)");
  requireFinite(fb, "f(hi)");
  if (fa === 0) return { root: a, iterations: 0, residual: 0, converged: true };
  if (fb === 0) return { root: b, iterations: 0, residual: 0, converged: true };
  if (Math.sign(fa) === Math.sign(fb)) {
    throw new HydraulicsError(`bisect: f(${lo})=${fa} and f(${hi})=${fb} same sign`, "NO_BRACKET");
  }
  let mid = a;
  let fmid = fa;
  for (let i = 1; i <= maxIter; i++) {
    mid = 0.5 * (a + b);
    fmid = fn(mid);
    if (Math.abs(fmid) < tol || 0.5 * (b - a) < tol) {
      return { root: mid, iterations: i, residual: fmid, converged: true };
    }
    if (Math.sign(fmid) === Math.sign(fa)) {
      a = mid;
      fa = fmid;
    } else {
      b = mid;
      fb = fmid;
    }
  }
  return { root: mid, iterations: maxIter, residual: fmid, converged: Math.abs(fmid) < tol * 100 };
}
export function brent(fn, lo, hi, options = {}) {
  const tol = options.tol ?? 1e-13;
  const maxIter = options.maxIter ?? 100;
  let a = lo;
  let b = hi;
  let fa = fn(a);
  let fb = fn(b);
  if (Math.sign(fa) === Math.sign(fb)) {
    throw new HydraulicsError("brent: root not bracketed", "NO_BRACKET");
  }
  if (Math.abs(fa) < Math.abs(fb)) {
    [a, b] = [b, a];
    [fa, fb] = [fb, fa];
  }
  let c = a;
  let fc = fa;
  let d = b - a;
  let e = d;
  for (let i = 1; i <= maxIter; i++) {
    if (fb === 0 || Math.abs(b - a) < tol) {
      return { root: b, iterations: i, residual: fb, converged: true };
    }
    if (Math.sign(fa) === Math.sign(fb)) {
      a = c;
      fa = fc;
      e = b - a;
      d = e;
    }
    if (Math.abs(fa) < Math.abs(fb)) {
      c = b;
      b = a;
      a = c;
      fc = fb;
      fb = fa;
      fa = fc;
    }
    const tolAct = 2 * Number.EPSILON * Math.abs(b) + 0.5 * tol;
    const mid = 0.5 * (a - b);
    if (Math.abs(mid) <= tolAct) {
      return { root: b, iterations: i, residual: fb, converged: true };
    }
    if (Math.abs(e) >= tolAct && Math.abs(fc) > Math.abs(fb)) {
      const s = fb / fc;
      let p;
      let q;
      if (a === c) {
        p = 2 * mid * s;
        q = 1 - s;
      } else {
        q = fc / fa;
        const r = fb / fa;
        p = s * (2 * mid * q * (q - r) - (b - c) * (r - 1));
        q = (q - 1) * (r - 1) * (s - 1);
      }
      if (p > 0) q = -q;
      p = Math.abs(p);
      const bound1 = 3 * mid * q - Math.abs(tolAct * q);
      const bound2 = Math.abs(e * q);
      if (2 * p < Math.min(bound1, bound2)) {
        e = d;
        d = p / q;
      } else {
        d = mid;
        e = d;
      }
    } else {
      d = mid;
      e = d;
    }
    c = b;
    fc = fb;
    b += Math.abs(d) > tolAct ? d : Math.sign(mid) * tolAct;
    fb = fn(b);
  }
  return { root: b, iterations: maxIter, residual: fb, converged: false };
}
export function newton(fn, derivative, x0, options = {}) {
  const tol = options.tol ?? 1e-12;
  const maxIter = options.maxIter ?? 60;
  let x = x0;
  for (let i = 1; i <= maxIter; i++) {
    const f = fn(x);
    const df = derivative(x);
    if (!Number.isFinite(f) || !Number.isFinite(df) || df === 0) {
      throw new HydraulicsError(`newton failed at x=${x}, f=${f}, df=${df}`, "DIVERGED");
    }
    const step = f / df;
    x -= step;
    if (Math.abs(step) < tol * Math.max(1, Math.abs(x))) {
      return { root: x, iterations: i, residual: fn(x), converged: true };
    }
  }
  return { root: x, iterations: maxIter, residual: fn(x), converged: false };
}
export function secant(fn, x0, x1, options = {}) {
  const tol = options.tol ?? 1e-12;
  const maxIter = options.maxIter ?? 80;
  let a = x0;
  let b = x1;
  let fa = fn(a);
  let fb = fn(b);
  for (let i = 1; i <= maxIter; i++) {
    if (fb === fa) throw new HydraulicsError("secant: equal function values", "DIVERGED");
    const x = b - (fb * (b - a)) / (fb - fa);
    const fx = fn(x);
    if (Math.abs(fx) < tol || Math.abs(x - b) < tol) {
      return { root: x, iterations: i, residual: fx, converged: true };
    }
    a = b;
    fa = fb;
    b = x;
    fb = fx;
  }
  return { root: b, iterations: maxIter, residual: fb, converged: false };
}
export function fixedPoint(fn, x0, options = {}) {
  const tol = options.tol ?? 1e-13;
  const maxIter = options.maxIter ?? 500;
  const damping = options.damping ?? 1;
  let x = x0;
  for (let i = 1; i <= maxIter; i++) {
    const next = x + damping * (fn(x) - x);
    if (!Number.isFinite(next)) throw new HydraulicsError("fixedPoint diverged", "DIVERGED");
    if (Math.abs(next - x) < tol * Math.max(1, Math.abs(next))) {
      return { root: next, iterations: i, residual: next - x, converged: true };
    }
    x = next;
  }
  return { root: x, iterations: maxIter, residual: fn(x) - x, converged: false };
}
export function numericDerivative(fn, x, h = 1e-6) {
  const step = h * Math.max(1, Math.abs(x));
  return (fn(x + step) - fn(x - step)) / (2 * step);
}
export function integrateSimpson(fn, a, b, intervals = 200) {
  requirePositive(intervals, "intervals");
  const n = intervals % 2 === 0 ? intervals : intervals + 1;
  const h = (b - a) / n;
  let sum = fn(a) + fn(b);
  for (let i = 1; i < n; i++) {
    sum += (i % 2 === 0 ? 2 : 4) * fn(a + i * h);
  }
  return (h / 3) * sum;
}
export function integrateTrapezoid(xs, ys) {
  if (xs.length !== ys.length || xs.length < 2) {
    throw new HydraulicsError("integrateTrapezoid needs equal arrays, length>=2", "VALIDATION");
  }
  let sum = 0;
  for (let i = 1; i < xs.length; i++) {
    sum += 0.5 * (ys[i] + ys[i - 1]) * (xs[i] - xs[i - 1]);
  }
  return sum;
}
export function linearInterpolate(xs, ys, x) {
  if (xs.length !== ys.length || xs.length < 2) {
    throw new HydraulicsError("linearInterpolate needs equal arrays, length>=2", "VALIDATION");
  }
  if (x <= xs[0]) {
    const slope = (ys[1] - ys[0]) / (xs[1] - xs[0]);
    return ys[0] + slope * (x - xs[0]);
  }
  for (let i = 1; i < xs.length; i++) {
    if (x <= xs[i]) {
      const t = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
      return lerp(ys[i - 1], ys[i], t);
    }
  }
  const n = xs.length;
  const slope = (ys[n - 1] - ys[n - 2]) / (xs[n - 1] - xs[n - 2]);
  return ys[n - 1] + slope * (x - xs[n - 1]);
}
export function monotoneCubicInterpolate(xs, ys, x) {
  const n = xs.length;
  if (n !== ys.length || n < 3) throw new HydraulicsError("monotone cubic needs >=3 points", "VALIDATION");
  const h = [];
  const delta = [];
  for (let i = 0; i < n - 1; i++) {
    h.push(xs[i + 1] - xs[i]);
    if (h[i] <= 0) throw new HydraulicsError("xs must be strictly increasing", "VALIDATION");
    delta.push((ys[i + 1] - ys[i]) / h[i]);
  }
  const m = new Array(n).fill(0);
  m[0] = delta[0];
  m[n - 1] = delta[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (delta[i - 1] * delta[i] <= 0) {
      m[i] = 0;
    } else {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      m[i] = (w1 + w2) / (w1 / delta[i - 1] + w2 / delta[i]);
    }
  }
  let i = 0;
  while (i < n - 2 && x > xs[i + 1]) i++;
  const t = (x - xs[i]) / h[i];
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return h00 * ys[i] + h10 * h[i] * m[i] + h01 * ys[i + 1] + h11 * h[i] * m[i + 1];
}
export function polyEval(coeffs, x) {
  let result = 0;
  for (let i = coeffs.length - 1; i >= 0; i--) result = result * x + coeffs[i];
  return result;
}
export function polyDerivative(coeffs) {
  const out = [];
  for (let i = 1; i < coeffs.length; i++) out.push(i * coeffs[i]);
  return out.length ? out : [0];
}
export function solveLinearSystem(matrix, rhs) {
  const n = rhs.length;
  if (matrix.length !== n) throw new HydraulicsError("matrix/rhs size mismatch", "VALIDATION");
  const a = matrix.map((row, i) => {
    if (row.length !== n) throw new HydraulicsError("matrix must be square", "VALIDATION");
    return [...row, rhs[i]];
  });
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    }
    if (Math.abs(a[pivot][col]) < 1e-14) {
      throw new HydraulicsError("singular matrix in solveLinearSystem", "SINGULAR");
    }
    if (pivot !== col) [a[col], a[pivot]] = [a[pivot], a[col]];
    for (let r = col + 1; r < n; r++) {
      const factor = a[r][col] / a[col][col];
      for (let c = col; c <= n; c++) a[r][c] -= factor * a[col][c];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = a[r][n];
    for (let c = r + 1; c < n; c++) sum -= a[r][c] * x[c];
    x[r] = sum / a[r][r];
  }
  return x;
}
export function leastSquaresPolynomial(xs, ys, degree) {
  if (xs.length !== ys.length || xs.length <= degree) {
    throw new HydraulicsError("least squares needs more points than degree", "VALIDATION");
  }
  const size = degree + 1;
  const normal = Array.from({ length: size }, () => new Array(size).fill(0));
  const rhs = new Array(size).fill(0);
  for (let k = 0; k < xs.length; k++) {
    const powers = [1];
    for (let p = 1; p < 2 * degree + 1; p++) powers.push(powers[p - 1] * xs[k]);
    for (let i = 0; i < size; i++) {
      rhs[i] += ys[k] * powers[i];
      for (let j = 0; j < size; j++) normal[i][j] += powers[i + j];
    }
  }
  const coeffs = solveLinearSystem(normal, rhs);
  let ssRes = 0;
  let ssTot = 0;
  const mean = ys.reduce((s, v) => s + v, 0) / ys.length;
  for (let k = 0; k < xs.length; k++) {
    ssRes += (ys[k] - polyEval(coeffs, xs[k])) ** 2;
    ssTot += (ys[k] - mean) ** 2;
  }
  return { coeffs, rSquared: ssTot === 0 ? 1 : 1 - ssRes / ssTot, rmse: Math.sqrt(ssRes / xs.length) };
}
export function rk4Step(deriv, t, y, dt) {
  const k1 = deriv(t, y);
  const k2 = deriv(t + dt / 2, y.map((v, i) => v + (dt / 2) * k1[i]));
  const k3 = deriv(t + dt / 2, y.map((v, i) => v + (dt / 2) * k2[i]));
  const k4 = deriv(t + dt, y.map((v, i) => v + dt * k3[i]));
  return y.map((v, i) => v + (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
}
export function integrateOde(deriv, t0, y0, tEnd, dt) {
  requirePositive(dt, "dt");
  if (tEnd < t0) throw new HydraulicsError("tEnd must be >= t0", "VALIDATION");
  const times = [t0];
  const states = [[...y0]];
  let t = t0;
  let y = [...y0];
  while (t < tEnd - 1e-12) {
    const step = Math.min(dt, tEnd - t);
    y = rk4Step(deriv, t, y, step);
    t += step;
    times.push(t);
    states.push([...y]);
  }
  return { times, states };
}
export function statistics(values) {
  if (!values.length) throw new HydraulicsError("statistics of empty array", "VALIDATION");
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  const quantile = (q) => {
    const pos = q * (sorted.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return lerp(sorted[lo], sorted[hi], pos - lo);
  };
  return {
    count: values.length,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    mean,
    stdDev: Math.sqrt(variance),
    median: quantile(0.5),
    p90: quantile(0.9),
    p95: quantile(0.95),
    sum: values.reduce((s, v) => s + v, 0),
  };
}
export function circleArea(diameter) {
  requirePositive(diameter, "diameter");
  return (Math.PI * diameter ** 2) / 4;
}
export function velocityFromFlow(flow, diameter) {
  requireFinite(flow, "flow");
  return flow / circleArea(diameter);
}
export function flowFromVelocity(velocity, diameter) {
  requireFinite(velocity, "velocity");
  return velocity * circleArea(diameter);
}
export function reynoldsNumber(velocity, diameter, nu = NU_WATER_20C) {
  requirePositive(diameter, "diameter");
  requirePositive(nu, "nu");
  return (Math.abs(velocity) * diameter) / nu;
}
export function flowRegime(reynolds) {
  requireNonNegative(reynolds, "reynolds");
  if (reynolds < 2300) return "laminar";
  if (reynolds < 4000) return "transitional";
  return "turbulent";
}
export function velocityHead(velocity) {
  requireFinite(velocity, "velocity");
  return velocity ** 2 / (2 * G);
}
export function bernoulliHead({ elevation = 0, pressurePa = 0, velocity = 0, density = RHO_WATER_20C }) {
  return elevation + pressurePa / (density * G) + velocityHead(velocity);
}
export function pressureFromHead(head, elevation = 0, velocity = 0, density = RHO_WATER_20C) {
  return (head - elevation - velocityHead(velocity)) * density * G;
}
export function roundTo(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
export function formatNumber(value, digits = 4) {
  if (!Number.isFinite(value)) return String(value);
  if (value !== 0 && (Math.abs(value) < 1e-4 || Math.abs(value) >= 1e7)) {
    return value.toExponential(digits - 1);
  }
  return value.toFixed(digits).replace(/\.?0+$/, "");
}
