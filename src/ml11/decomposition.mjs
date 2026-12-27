import { assertSeries, assertPositiveInt, mean, median } from "./core.mjs";
import { rollingMean, seasonalIndices } from "./transforms.mjs";
export function movingAverageTrend(xs, period) {
  assertSeries(xs);
  assertPositiveInt(period, "period");
  if (period % 2 === 1) {
    return rollingMean(xs, period, true);
  }
  const first = rollingMean(xs, period, true);
  const filled = first.map((v) => (v === null ? NaN : v));
  const out = new Array(xs.length).fill(null);
  for (let i = 0; i < xs.length; i++) {
    const a = filled[i];
    const b = i + 1 < xs.length ? filled[i + 1] : NaN;
    if (Number.isFinite(a) && Number.isFinite(b)) {
      out[i] = (a + b) / 2;
    }
  }
  return out;
}
export function classicalDecomposition(xs, period, type = "additive") {
  assertSeries(xs);
  assertPositiveInt(period, "period");
  if (period < 2) {
    throw new RangeError("period must be >= 2");
  }
  const trendRaw = movingAverageTrend(xs, period);
  const trend = fillTrendEdges(trendRaw, xs);
  const detrended = [];
  for (let i = 0; i < xs.length; i++) {
    if (type === "multiplicative") {
      detrended.push(trend[i] === 0 ? 1 : xs[i] / trend[i]);
    } else {
      detrended.push(xs[i] - trend[i]);
    }
  }
  const rawSeasonal = [];
  for (let j = 0; j < period; j++) {
    const vals = [];
    for (let i = j; i < xs.length; i += period) {
      vals.push(detrended[i]);
    }
    rawSeasonal.push(mean(vals));
  }
  const seasonalPattern = [];
  if (type === "multiplicative") {
    const adj = mean(rawSeasonal);
    for (let j = 0; j < period; j++) {
      seasonalPattern.push(rawSeasonal[j] / adj);
    }
  } else {
    const adj = mean(rawSeasonal);
    for (let j = 0; j < period; j++) {
      seasonalPattern.push(rawSeasonal[j] - adj);
    }
  }
  const seasonal = [];
  const remainder = [];
  const deseasonalized = [];
  for (let i = 0; i < xs.length; i++) {
    const s = seasonalPattern[i % period];
    seasonal.push(s);
    if (type === "multiplicative") {
      remainder.push(xs[i] / (trend[i] * s));
      deseasonalized.push(xs[i] / s);
    } else {
      remainder.push(xs[i] - trend[i] - s);
      deseasonalized.push(xs[i] - s);
    }
  }
  const result = {};
  result.trend = trend;
  result.seasonal = seasonal;
  result.seasonalPattern = seasonalPattern;
  result.remainder = remainder;
  result.deseasonalized = deseasonalized;
  result.period = period;
  result.type = type;
  result.observed = xs.slice();
  return result;
}
function fillTrendEdges(trendRaw, xs) {
  const out = trendRaw.slice();
  let firstKnown = -1;
  let lastKnown = -1;
  for (let i = 0; i < out.length; i++) {
    if (out[i] !== null && Number.isFinite(out[i])) {
      if (firstKnown === -1) {
        firstKnown = i;
      }
      lastKnown = i;
    }
  }
  if (firstKnown === -1) {
    const m = mean(xs);
    return xs.map(() => m);
  }
  for (let i = 0; i < firstKnown; i++) {
    out[i] = out[firstKnown];
  }
  for (let i = lastKnown + 1; i < out.length; i++) {
    out[i] = out[lastKnown];
  }
  for (let i = firstKnown; i <= lastKnown; i++) {
    if (out[i] === null) {
      out[i] = xs[i];
    }
  }
  return out;
}
export function loessSmooth(xs, span = 0.3, degree = 1, robustIter = 2) {
  assertSeries(xs);
  const n = xs.length;
  const window = Math.max(degree + 2, Math.floor(span * n));
  let weights = new Array(n).fill(1);
  let fitted = xs.slice();
  for (let iter = 0; iter <= robustIter; iter++) {
    fitted = loessPass(xs, window, degree, weights);
    const resid = xs.map((v, i) => Math.abs(v - fitted[i]));
    const s = 6 * median(resid) + 1e-12;
    weights = resid.map((r) => {
      const u = r / s;
      if (u >= 1) {
        return 0;
      }
      const t = 1 - u * u;
      return t * t;
    });
  }
  return fitted;
}
function loessPass(xs, window, degree, robustWeights) {
  const n = xs.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const half = Math.floor(window / 2);
    let start = Math.max(0, i - half);
    let end = Math.min(n, start + window);
    start = Math.max(0, end - window);
    const maxDist = Math.max(Math.abs(i - start), Math.abs(end - 1 - i), 1);
    let sw = 0;
    let swx = 0;
    let swy = 0;
    let swxx = 0;
    let swxy = 0;
    for (let j = start; j < end; j++) {
      const u = Math.abs(j - i) / (maxDist + 1);
      const tricube = Math.pow(1 - Math.pow(u, 3), 3);
      const w = tricube * robustWeights[j];
      const dx = j - i;
      sw += w;
      swx += w * dx;
      swy += w * xs[j];
      swxx += w * dx * dx;
      swxy += w * dx * xs[j];
    }
    if (degree === 0 || sw === 0) {
      out.push(sw === 0 ? xs[i] : swy / sw);
      continue;
    }
    const det = sw * swxx - swx * swx;
    if (Math.abs(det) < 1e-14) {
      out.push(swy / sw);
      continue;
    }
    const intercept = (swy * swxx - swx * swxy) / det;
    out.push(intercept);
  }
  return out;
}
export function stlLite(xs, period, opts = {}) {
  assertSeries(xs);
  assertPositiveInt(period, "period");
  const iterations = opts.iterations ?? 3;
  const trendSpan = opts.trendSpan ?? 0.3;
  const seasonalSpan = opts.seasonalSpan ?? 0.7;
  let trend = loessSmooth(xs, trendSpan, 1, 1);
  let seasonalPattern = new Array(period).fill(0);
  let seasonal = new Array(xs.length).fill(0);
  let remainder = xs.slice();
  for (let iter = 0; iter < iterations; iter++) {
    const detrended = xs.map((v, i) => v - trend[i]);
    const newPattern = [];
    for (let j = 0; j < period; j++) {
      const vals = [];
      const idx = [];
      for (let i = j; i < xs.length; i += period) {
        vals.push(detrended[i]);
        idx.push(i);
      }
      if (vals.length >= 3) {
        const smoothed = loessSmooth(vals, seasonalSpan, 1, 1);
        newPattern.push(mean(smoothed));
      } else {
        newPattern.push(mean(vals));
      }
    }
    const adj = mean(newPattern);
    seasonalPattern = newPattern.map((v) => v - adj);
    seasonal = xs.map((v, i) => seasonalPattern[i % period]);
    const deseasonalized = xs.map((v, i) => v - seasonal[i]);
    trend = loessSmooth(deseasonalized, trendSpan, 1, 2);
    remainder = xs.map((v, i) => v - trend[i] - seasonal[i]);
  }
  const result = {};
  result.trend = trend;
  result.seasonal = seasonal;
  result.seasonalPattern = seasonalPattern;
  result.remainder = remainder;
  result.deseasonalized = xs.map((v, i) => v - seasonal[i]);
  result.period = period;
  result.type = "stl-lite";
  result.observed = xs.slice();
  return result;
}
export function decompose(xs, period, method = "stl") {
  if (method === "classical") {
    return classicalDecomposition(xs, period, "additive");
  }
  if (method === "classical-multiplicative") {
    return classicalDecomposition(xs, period, "multiplicative");
  }
  return stlLite(xs, period);
}
export function seasonalAdjust(xs, period, method = "stl") {
  const dec = decompose(xs, period, method);
  return dec.deseasonalized;
}
export function trendCycle(xs, period) {
  const dec = stlLite(xs, period);
  return dec.trend;
}
export function remainderSeries(xs, period) {
  const dec = stlLite(xs, period);
  return dec.remainder;
}
export function decompositionForecast(xs, period, horizon, method = "stl") {
  assertPositiveInt(horizon, "horizon");
  const dec = decompose(xs, period, method);
  const n = xs.length;
  const lastTrend = dec.trend[n - 1];
  const prevTrend = dec.trend[Math.max(0, n - period - 1)];
  const slope = period > 0 ? (lastTrend - prevTrend) / period : 0;
  const out = [];
  for (let h = 1; h <= horizon; h++) {
    const trendPart = lastTrend + slope * h;
    const seasonalPart = dec.seasonalPattern[(n + h - 1) % period];
    if (dec.type === "multiplicative") {
      out.push(trendPart * seasonalPart);
    } else {
      out.push(trendPart + seasonalPart);
    }
  }
  return out;
}
export function hpFilter(xs, lambda = 1600) {
  assertSeries(xs);
  const n = xs.length;
  if (n < 3) {
    return { trend: xs.slice(), cycle: xs.map(() => 0), lambda };
  }
  let trend = xs.slice();
  for (let iter = 0; iter < 200; iter++) {
    const next = trend.slice();
    for (let i = 0; i < n; i++) {
      let penalty = 0;
      let coef = 1;
      if (i >= 2) {
        penalty += lambda * (trend[i] - 2 * trend[i - 1] + trend[i - 2]);
      }
      if (i >= 1 && i < n - 1) {
        penalty += lambda * (-2) * (trend[i + 1] - 2 * trend[i] + trend[i - 1]);
      }
      if (i < n - 2) {
        penalty += lambda * (trend[i + 2] - 2 * trend[i + 1] + trend[i]);
      }
      coef = 1 + lambda * 6;
      next[i] = trend[i] - (trend[i] - xs[i] + penalty) / coef;
    }
    let delta = 0;
    for (let i = 0; i < n; i++) {
      delta = Math.max(delta, Math.abs(next[i] - trend[i]));
    }
    trend = next;
    if (delta < 1e-9) {
      break;
    }
  }
  const cycle = xs.map((v, i) => v - trend[i]);
  const result = {};
  result.trend = trend;
  result.cycle = cycle;
  result.lambda = lambda;
  return result;
}
export function baxterKingLite(xs, period = 8, leads = 3) {
  assertSeries(xs);
  const weights = [];
  const omegaLow = (2 * Math.PI) / 32;
  const omegaHigh = (2 * Math.PI) / period;
  let sumW = 0;
  for (let j = -leads; j <= leads; j++) {
    let w = 0;
    if (j === 0) {
      w = (omegaHigh - omegaLow) / Math.PI;
    } else {
      w = (Math.sin(j * omegaHigh) - Math.sin(j * omegaLow)) / (j * Math.PI);
    }
    weights.push(w);
    sumW += w;
  }
  const adj = sumW / weights.length;
  for (let j = 0; j < weights.length; j++) {
    weights[j] -= adj;
  }
  const cycle = new Array(xs.length).fill(0);
  for (let i = leads; i < xs.length - leads; i++) {
    let acc = 0;
    for (let j = -leads; j <= leads; j++) {
      acc += weights[j + leads] * xs[i + j];
    }
    cycle[i] = acc;
  }
  const trend = xs.map((v, i) => v - cycle[i]);
  const result = {};
  result.trend = trend;
  result.cycle = cycle;
  result.weights = weights;
  return result;
}
export function seasonalNaiveDecomp(xs, period) {
  const indices = seasonalIndices(xs, period);
  const seasonal = xs.map((v, i) => indices[i % period]);
  const deseasonalized = xs.map((v, i) => v - seasonal[i]);
  const trend = rollingMean(deseasonalized, Math.min(period, xs.length), true);
  const filledTrend = fillTrendEdges(trend, deseasonalized);
  const remainder = xs.map((v, i) => v - filledTrend[i] - seasonal[i]);
  const result = {};
  result.trend = filledTrend;
  result.seasonal = seasonal;
  result.seasonalPattern = indices;
  result.remainder = remainder;
  result.deseasonalized = deseasonalized;
  result.period = period;
  result.type = "seasonal-naive";
  result.observed = xs.slice();
  return result;
}
