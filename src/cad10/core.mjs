export const GAMMA_WATER = 9.81;
export const GAMMA_WATER_SI = 9.80665;
export const GRAVITY = 9.80665;
export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;
export function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}
export function requireFinite(value, name) {
  if (!isFiniteNumber(value)) {
    throw new TypeError(name + " must be a finite number");
  }
  return value;
}
export function requirePositive(value, name) {
  requireFinite(value, name);
  if (value <= 0) {
    throw new RangeError(name + " must be > 0");
  }
  return value;
}
export function requireNonNegative(value, name) {
  requireFinite(value, name);
  if (value < 0) {
    throw new RangeError(name + " must be >= 0");
  }
  return value;
}
export function requireRange(value, name, low, high) {
  requireFinite(value, name);
  if (value < low || value > high) {
    throw new RangeError(name + " must be in [" + low + ", " + high + "]");
  }
  return value;
}
export function requireArray(value, name, minLength = 1) {
  if (!Array.isArray(value)) {
    throw new TypeError(name + " must be an array");
  }
  if (value.length < minLength) {
    throw new RangeError(name + " needs at least " + minLength + " items");
  }
  return value;
}
export function requireObject(value, name) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(name + " must be an object");
  }
  return value;
}
export function optionalNumber(value, fallback, name) {
  if (value === undefined || value === null) {
    return fallback;
  }
  return requireFinite(value, name);
}
export function clamp(value, low, high) {
  requireFinite(value, "value");
  requireFinite(low, "low");
  requireFinite(high, "high");
  if (low > high) {
    throw new RangeError("low must be <= high");
  }
  if (value < low) {
    return low;
  }
  if (value > high) {
    return high;
  }
  return value;
}
export function degToRad(degrees) {
  return requireFinite(degrees, "degrees") * DEG;
}
export function radToDeg(radians) {
  return requireFinite(radians, "radians") * RAD;
}
export function sinDeg(degrees) {
  return Math.sin(degToRad(degrees));
}
export function cosDeg(degrees) {
  return Math.cos(degToRad(degrees));
}
export function tanDeg(degrees) {
  return Math.tan(degToRad(degrees));
}
export function asinDeg(value) {
  requireRange(value, "value", -1, 1);
  return radToDeg(Math.asin(value));
}
export function atanDeg(value) {
  return radToDeg(Math.atan(requireFinite(value, "value")));
}
export function atan2Deg(y, x) {
  requireFinite(y, "y");
  requireFinite(x, "x");
  return radToDeg(Math.atan2(y, x));
}
export function log10(value) {
  requirePositive(value, "value");
  return Math.log10(value);
}
export function safeLog10Ratio(numerator, denominator) {
  requirePositive(numerator, "numerator");
  requirePositive(denominator, "denominator");
  return Math.log10(numerator / denominator);
}
export function roundTo(value, digits = 3) {
  requireFinite(value, "value");
  requireRange(digits, "digits", 0, 12);
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
export function approxEqual(a, b, tolerance = 1e-9) {
  requireFinite(a, "a");
  requireFinite(b, "b");
  requireNonNegative(tolerance, "tolerance");
  return Math.abs(a - b) <= tolerance;
}
export function relativeError(actual, expected) {
  requireFinite(actual, "actual");
  requireFinite(expected, "expected");
  if (expected === 0) {
    return Math.abs(actual);
  }
  return Math.abs(actual - expected) / Math.abs(expected);
}
export function sum(values) {
  requireArray(values, "values", 0);
  let total = 0;
  for (const value of values) {
    total += requireFinite(value, "values[]");
  }
  return total;
}
export function mean(values) {
  requireArray(values, "values", 1);
  return sum(values) / values.length;
}
export function minValue(values) {
  requireArray(values, "values", 1);
  let result = Infinity;
  for (const value of values) {
    result = Math.min(result, requireFinite(value, "values[]"));
  }
  return result;
}
export function maxValue(values) {
  requireArray(values, "values", 1);
  let result = -Infinity;
  for (const value of values) {
    result = Math.max(result, requireFinite(value, "values[]"));
  }
  return result;
}
export function variance(values, sample = false) {
  requireArray(values, "values", sample ? 2 : 1);
  const avg = mean(values);
  let acc = 0;
  for (const value of values) {
    const diff = value - avg;
    acc += diff * diff;
  }
  const divisor = sample ? values.length - 1 : values.length;
  return acc / divisor;
}
export function standardDeviation(values, sample = false) {
  return Math.sqrt(variance(values, sample));
}
export function median(values) {
  requireArray(values, "values", 1);
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}
export function percentile(values, p) {
  requireArray(values, "values", 1);
  requireRange(p, "p", 0, 100);
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) {
    return sorted[0];
  }
  const rank = (p / 100) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  if (low === high) {
    return sorted[low];
  }
  const frac = rank - low;
  return sorted[low] * (1 - frac) + sorted[high] * frac;
}
export function characteristicValue(values, factor = 1.645) {
  requireArray(values, "values", 2);
  requireNonNegative(factor, "factor");
  const avg = mean(values);
  const sd = standardDeviation(values, true);
  return avg - factor * sd / Math.sqrt(values.length);
}
export function linearInterpolate(x, x0, y0, x1, y1) {
  requireFinite(x, "x");
  requireFinite(x0, "x0");
  requireFinite(y0, "y0");
  requireFinite(x1, "x1");
  requireFinite(y1, "y1");
  if (x1 === x0) {
    throw new RangeError("x1 must differ from x0");
  }
  const t = (x - x0) / (x1 - x0);
  return y0 + t * (y1 - y0);
}
export function interpolateTable(table, x, xKey = "x", yKey = "y") {
  requireArray(table, "table", 2);
  requireFinite(x, "x");
  const rows = [...table].sort((a, b) => a[xKey] - b[xKey]);
  for (const row of rows) {
    requireFinite(row[xKey], "table x");
    requireFinite(row[yKey], "table y");
  }
  if (x <= rows[0][xKey]) {
    return rows[0][yKey];
  }
  const last = rows[rows.length - 1];
  if (x >= last[xKey]) {
    return last[yKey];
  }
  for (let i = 1; i < rows.length; i++) {
    if (x <= rows[i][xKey]) {
      return linearInterpolate(x, rows[i - 1][xKey], rows[i - 1][yKey], rows[i][xKey], rows[i][yKey]);
    }
  }
  return last[yKey];
}
export function logInterpolateTable(table, x, xKey = "x", yKey = "y") {
  requirePositive(x, "x");
  requireArray(table, "table", 2);
  const rows = [...table].sort((a, b) => a[xKey] - b[xKey]);
  for (const row of rows) {
    requirePositive(row[xKey], "table x");
    requireFinite(row[yKey], "table y");
  }
  if (x <= rows[0][xKey]) {
    return rows[0][yKey];
  }
  const last = rows[rows.length - 1];
  if (x >= last[xKey]) {
    return last[yKey];
  }
  for (let i = 1; i < rows.length; i++) {
    if (x <= rows[i][xKey]) {
      const lx = Math.log10(x);
      const lx0 = Math.log10(rows[i - 1][xKey]);
      const lx1 = Math.log10(rows[i][xKey]);
      return linearInterpolate(lx, lx0, rows[i - 1][yKey], lx1, rows[i][yKey]);
    }
  }
  return last[yKey];
}
export function integrateTrapezoid(points) {
  requireArray(points, "points", 2);
  const rows = [...points].sort((a, b) => a.x - b.x);
  let area = 0;
  for (let i = 1; i < rows.length; i++) {
    const dx = rows[i].x - rows[i - 1].x;
    const avgY = (rows[i].y + rows[i - 1].y) / 2;
    area += dx * avgY;
  }
  return area;
}
export function integrateSimpson(fn, a, b, intervals = 100) {
  if (typeof fn !== "function") {
    throw new TypeError("fn must be a function");
  }
  requireFinite(a, "a");
  requireFinite(b, "b");
  requirePositive(intervals, "intervals");
  let n = Math.floor(intervals);
  if (n % 2 === 1) {
    n += 1;
  }
  const h = (b - a) / n;
  let total = fn(a) + fn(b);
  for (let i = 1; i < n; i++) {
    const weight = i % 2 === 0 ? 2 : 4;
    total += weight * fn(a + i * h);
  }
  return total * h / 3;
}
export function solveBisection(fn, low, high, tolerance = 1e-10, maxIter = 200) {
  if (typeof fn !== "function") {
    throw new TypeError("fn must be a function");
  }
  requireFinite(low, "low");
  requireFinite(high, "high");
  requirePositive(tolerance, "tolerance");
  let flo = fn(low);
  let fhi = fn(high);
  if (flo === 0) {
    return low;
  }
  if (fhi === 0) {
    return high;
  }
  if (flo * fhi > 0) {
    throw new RangeError("function does not bracket a root");
  }
  for (let i = 0; i < maxIter; i++) {
    const mid = (low + high) / 2;
    const fmid = fn(mid);
    if (Math.abs(fmid) < tolerance || (high - low) / 2 < tolerance) {
      return mid;
    }
    if (flo * fmid < 0) {
      high = mid;
      fhi = fmid;
    } else {
      low = mid;
      flo = fmid;
    }
  }
  return (low + high) / 2;
}
export function linearRegression(points) {
  requireArray(points, "points", 2);
  const xs = points.map((p) => requireFinite(p.x, "point.x"));
  const ys = points.map((p) => requireFinite(p.y, "point.y"));
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < points.length; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  if (sxx === 0) {
    throw new RangeError("x values must vary");
  }
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  const r2 = syy === 0 ? 1 : (sxy * sxy) / (sxx * syy);
  return { slope, intercept, r2, n: points.length };
}
export function quadraticRegression(points) {
  requireArray(points, "points", 3);
  let sx = 0;
  let sx2 = 0;
  let sx3 = 0;
  let sx4 = 0;
  let sy = 0;
  let sxy = 0;
  let sx2y = 0;
  for (const p of points) {
    const x = requireFinite(p.x, "point.x");
    const y = requireFinite(p.y, "point.y");
    sx += x;
    sx2 += x * x;
    sx3 += x ** 3;
    sx4 += x ** 4;
    sy += y;
    sxy += x * y;
    sx2y += x * x * y;
  }
  const n = points.length;
  const matrix = [[sx4, sx3, sx2, sx2y], [sx3, sx2, sx, sxy], [sx2, sx, n, sy]];
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(matrix[row][col]) > Math.abs(matrix[pivot][col])) {
        pivot = row;
      }
    }
    if (Math.abs(matrix[pivot][col]) < 1e-14) {
      throw new RangeError("quadratic fit is singular");
    }
    const tmp = matrix[col];
    matrix[col] = matrix[pivot];
    matrix[pivot] = tmp;
    const divisor = matrix[col][col];
    for (let j = col; j < 4; j++) {
      matrix[col][j] /= divisor;
    }
    for (let row = 0; row < 3; row++) {
      if (row === col) {
        continue;
      }
      const factor = matrix[row][col];
      for (let j = col; j < 4; j++) {
        matrix[row][j] -= factor * matrix[col][j];
      }
    }
  }
  const a = matrix[0][3];
  const b = matrix[1][3];
  const c = matrix[2][3];
  let ssRes = 0;
  let ssTot = 0;
  const my = sy / n;
  for (const p of points) {
    const predicted = a * p.x * p.x + b * p.x + c;
    ssRes += (p.y - predicted) ** 2;
    ssTot += (p.y - my) ** 2;
  }
  const r2 = ssTot === 0 ? 1 : 1 - ssRes / ssTot;
  return { a, b, c, r2, n };
}
export function kPaToPsf(kpa) {
  return requireFinite(kpa, "kpa") * 20.885434273;
}
export function psfToKPa(psf) {
  return requireFinite(psf, "psf") / 20.885434273;
}
export function kNPerM3ToPcf(value) {
  return requireFinite(value, "value") * 6.36588;
}
export function pcfToKNPerM3(value) {
  return requireFinite(value, "value") / 6.36588;
}
export function metresToFeet(value) {
  return requireFinite(value, "value") * 3.280839895;
}
export function feetToMetres(value) {
  return requireFinite(value, "value") / 3.280839895;
}
export function mmToInches(value) {
  return requireFinite(value, "value") / 25.4;
}
export function inchesToMm(value) {
  return requireFinite(value, "value") * 25.4;
}
export function permeabilityMPerSecToMPerDay(value) {
  return requireFinite(value, "value") * 86400;
}
export function permeabilityMPerDayToMPerSec(value) {
  return requireFinite(value, "value") / 86400;
}
export function cvM2PerYearToM2PerSec(value) {
  return requireFinite(value, "value") / (365.25 * 86400);
}
export function cvM2PerSecToM2PerYear(value) {
  return requireFinite(value, "value") * 365.25 * 86400;
}
export function factorOfSafety(resisting, driving) {
  requireNonNegative(resisting, "resisting");
  requirePositive(driving, "driving");
  return resisting / driving;
}
export function utilization(applied, capacity) {
  requireNonNegative(applied, "applied");
  requirePositive(capacity, "capacity");
  return applied / capacity;
}
export function checkLimit(value, limit, name = "check") {
  requireFinite(value, name);
  requireFinite(limit, "limit");
  const ratio = limit === 0 ? Infinity : value / limit;
  return { name, value, limit, ratio, passes: value <= limit, margin: limit - value };
}
export function weightedAverage(values, weights) {
  requireArray(values, "values", 1);
  requireArray(weights, "weights", 1);
  if (values.length !== weights.length) {
    throw new RangeError("values and weights length mismatch");
  }
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < values.length; i++) {
    numerator += requireFinite(values[i], "values[]") * requireNonNegative(weights[i], "weights[]");
    denominator += weights[i];
  }
  requirePositive(denominator, "sum of weights");
  return numerator / denominator;
}
