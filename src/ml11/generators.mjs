import { assertPositiveInt, Rng } from "./core.mjs";
import { simulateArma, simulateArima } from "./arima.mjs";
export function whiteNoise(n, seed = 42, sigma = 1, mu = 0) {
  assertPositiveInt(n, "n");
  const rng = new Rng(seed);
  return rng.normals(n, mu, sigma);
}
export function randomWalk(n, seed = 42, sigma = 1, drift = 0, start = 0) {
  assertPositiveInt(n, "n");
  const rng = new Rng(seed);
  const out = [];
  let level = start;
  for (let i = 0; i < n; i++) {
    level += drift + rng.normal(0, sigma);
    out.push(level);
  }
  return out;
}
export function trendSeries(n, intercept = 0, slope = 0.1, sigma = 1, seed = 42) {
  assertPositiveInt(n, "n");
  const rng = new Rng(seed);
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(intercept + slope * i + rng.normal(0, sigma));
  }
  return out;
}
export function seasonalSeries(n, period = 7, amplitude = 5, seed = 42, sigma = 1, base = 10, slope = 0) {
  assertPositiveInt(n, "n");
  assertPositiveInt(period, "period");
  const rng = new Rng(seed);
  const out = [];
  for (let i = 0; i < n; i++) {
    const seasonal = amplitude * Math.sin((2 * Math.PI * i) / period);
    out.push(base + slope * i + seasonal + rng.normal(0, sigma));
  }
  return out;
}
export function trendSeasonalSeries(n, opts = {}) {
  const period = opts.period ?? 12;
  const amplitude = opts.amplitude ?? 5;
  const base = opts.base ?? 50;
  const slope = opts.slope ?? 0.2;
  const sigma = opts.sigma ?? 1;
  const seed = opts.seed ?? 42;
  const rng = new Rng(seed);
  const out = [];
  for (let i = 0; i < n; i++) {
    const seasonal = amplitude * Math.sin((2 * Math.PI * i) / period);
    const seasonal2 = amplitude * 0.3 * Math.cos((4 * Math.PI * i) / period);
    out.push(base + slope * i + seasonal + seasonal2 + rng.normal(0, sigma));
  }
  return out;
}
export function arSeries(phi, n, seed = 42, sigma = 1, mu = 0) {
  const rng = new Rng(seed);
  return simulateArma(phi, [], n, rng, { sigma, mu });
}
export function maSeries(theta, n, seed = 42, sigma = 1, mu = 0) {
  const rng = new Rng(seed);
  return simulateArma([], theta, n, rng, { sigma, mu });
}
export function armaSeries(phi, theta, n, seed = 42, sigma = 1, mu = 0) {
  const rng = new Rng(seed);
  return simulateArma(phi, theta, n, rng, { sigma, mu });
}
export function arimaSeries(phi, d, theta, n, seed = 42, sigma = 1) {
  const rng = new Rng(seed);
  return simulateArima(phi, d, theta, n, rng, { sigma });
}
export function levelShiftSeries(n, shiftAt, shiftSize = 10, seed = 42, sigma = 1, base = 0) {
  assertPositiveInt(n, "n");
  const rng = new Rng(seed);
  const out = [];
  for (let i = 0; i < n; i++) {
    const level = i >= shiftAt ? base + shiftSize : base;
    out.push(level + rng.normal(0, sigma));
  }
  return out;
}
export function multiLevelShiftSeries(n, shifts, seed = 42, sigma = 1, base = 0) {
  assertPositiveInt(n, "n");
  const rng = new Rng(seed);
  const sorted = shifts.slice().sort((a, b) => a.at - b.at);
  const out = [];
  for (let i = 0; i < n; i++) {
    let level = base;
    for (const shift of sorted) {
      if (i >= shift.at) {
        level += shift.size;
      }
    }
    out.push(level + rng.normal(0, sigma));
  }
  return out;
}
export function anomalySeries(n, anomalyIndices, magnitude = 15, seed = 42, sigma = 1, base = 0) {
  assertPositiveInt(n, "n");
  const rng = new Rng(seed);
  const set = new Set(anomalyIndices);
  const out = [];
  for (let i = 0; i < n; i++) {
    let v = base + rng.normal(0, sigma);
    if (set.has(i)) {
      v += magnitude;
    }
    out.push(v);
  }
  const result = {};
  result.series = out;
  result.anomalyIndices = anomalyIndices.slice();
  return result;
}
export function seasonalAnomalySeries(n, period, anomalyIndices, opts = {}) {
  const baseSeries = seasonalSeries(n, period, opts.amplitude ?? 5, opts.seed ?? 42, opts.sigma ?? 0.5, opts.base ?? 20, opts.slope ?? 0);
  const magnitude = opts.magnitude ?? 15;
  for (const idx of anomalyIndices) {
    baseSeries[idx] += magnitude;
  }
  const result = {};
  result.series = baseSeries;
  result.anomalyIndices = anomalyIndices.slice();
  result.period = period;
  return result;
}
export function intermittentSeries(n, prob = 0.3, seed = 42, meanDemand = 5) {
  assertPositiveInt(n, "n");
  const rng = new Rng(seed);
  const out = [];
  for (let i = 0; i < n; i++) {
    if (rng.next() < prob) {
      out.push(Math.max(1, Math.round(rng.normal(meanDemand, 1.5))));
    } else {
      out.push(0);
    }
  }
  return out;
}
export function heteroscedasticSeries(n, seed = 42) {
  assertPositiveInt(n, "n");
  const rng = new Rng(seed);
  const out = [];
  for (let i = 0; i < n; i++) {
    const sigma = 0.5 + (3 * i) / n;
    out.push(rng.normal(0, sigma));
  }
  return out;
}
export function garchLiteSeries(n, seed = 42, omega = 0.1, alpha = 0.15, beta = 0.8) {
  assertPositiveInt(n, "n");
  const rng = new Rng(seed);
  const out = [];
  let varianceEst = omega / Math.max(1 - alpha - beta, 0.01);
  let prevEps = 0;
  for (let i = 0; i < n; i++) {
    varianceEst = omega + alpha * prevEps * prevEps + beta * varianceEst;
    const eps = rng.normal(0, Math.sqrt(varianceEst));
    out.push(eps);
    prevEps = eps;
  }
  return out;
}
export function sineWave(n, period = 20, amplitude = 1, phase = 0) {
  assertPositiveInt(n, "n");
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(amplitude * Math.sin((2 * Math.PI * i) / period + phase));
  }
  return out;
}
export function generateSeries(kind, n, opts = {}) {
  const seed = opts.seed ?? 42;
  if (kind === "white-noise") {
    return whiteNoise(n, seed, opts.sigma ?? 1);
  }
  if (kind === "random-walk") {
    return randomWalk(n, seed, opts.sigma ?? 1, opts.drift ?? 0);
  }
  if (kind === "trend") {
    return trendSeries(n, opts.base ?? 0, opts.slope ?? 0.1, opts.sigma ?? 1, seed);
  }
  if (kind === "seasonal") {
    return seasonalSeries(n, opts.period ?? 7, opts.amplitude ?? 5, seed, opts.sigma ?? 1, opts.base ?? 10, opts.slope ?? 0);
  }
  if (kind === "trend-seasonal") {
    return trendSeasonalSeries(n, opts);
  }
  if (kind === "ar") {
    return arSeries(opts.phi ?? [0.7], n, seed, opts.sigma ?? 1, opts.mu ?? 0);
  }
  if (kind === "arma") {
    return armaSeries(opts.phi ?? [0.6], opts.theta ?? [0.3], n, seed, opts.sigma ?? 1, opts.mu ?? 0);
  }
  if (kind === "level-shift") {
    return levelShiftSeries(n, opts.shiftAt ?? Math.floor(n / 2), opts.shiftSize ?? 10, seed, opts.sigma ?? 1);
  }
  if (kind === "intermittent") {
    return intermittentSeries(n, opts.prob ?? 0.3, seed);
  }
  throw new RangeError("unknown series kind: " + kind);
}
