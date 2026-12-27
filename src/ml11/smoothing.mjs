import { assertSeries, assertPositiveInt, mean, std, normalQuantile, clamp } from "./core.mjs";
function sseOf(residuals) {
  let acc = 0;
  for (let i = 0; i < residuals.length; i++) {
    acc += residuals[i] * residuals[i];
  }
  return acc;
}
function gridSearchAlpha(xs, fitFn) {
  let best = null;
  for (let a = 0.05; a < 1; a += 0.05) {
    const fit = fitFn(xs, a);
    if (best === null || fit.sse < best.sse) {
      best = fit;
    }
  }
  return best;
}
export function sesFit(xs, alpha = null) {
  assertSeries(xs);
  if (alpha === null) {
    return gridSearchAlpha(xs, (data, a) => sesFit(data, a));
  }
  let level = xs[0];
  const fitted = [level];
  const residuals = [0];
  for (let i = 1; i < xs.length; i++) {
    fitted.push(level);
    residuals.push(xs[i] - level);
    level = alpha * xs[i] + (1 - alpha) * level;
  }
  const result = {};
  result.model = "ses";
  result.alpha = alpha;
  result.level = level;
  result.fitted = fitted;
  result.residuals = residuals;
  result.sse = sseOf(residuals.slice(1));
  result.sigma = Math.sqrt(result.sse / Math.max(1, xs.length - 1));
  result.n = xs.length;
  result.last = xs[xs.length - 1];
  return result;
}
export function sesForecast(model, horizon) {
  assertPositiveInt(horizon, "horizon");
  const out = [];
  for (let h = 0; h < horizon; h++) {
    out.push(model.level);
  }
  return out;
}
export function holtFit(xs, alpha = null, beta = null, phi = 1) {
  assertSeries(xs);
  if (alpha === null || beta === null) {
    let best = null;
    for (let a = 0.1; a < 1; a += 0.1) {
      for (let b = 0.05; b < 0.9; b += 0.1) {
        const fit = holtFit(xs, a, b, phi);
        if (best === null || fit.sse < best.sse) {
          best = fit;
        }
      }
    }
    return best;
  }
  let level = xs[0];
  let trend = xs.length > 1 ? xs[1] - xs[0] : 0;
  const fitted = [level];
  const residuals = [0];
  for (let i = 1; i < xs.length; i++) {
    const pred = level + phi * trend;
    fitted.push(pred);
    residuals.push(xs[i] - pred);
    const prevLevel = level;
    level = alpha * xs[i] + (1 - alpha) * (level + phi * trend);
    trend = beta * (level - prevLevel) + (1 - beta) * phi * trend;
  }
  const result = {};
  result.model = phi < 1 ? "damped-holt" : "holt";
  result.alpha = alpha;
  result.beta = beta;
  result.phi = phi;
  result.level = level;
  result.trend = trend;
  result.fitted = fitted;
  result.residuals = residuals;
  result.sse = sseOf(residuals.slice(1));
  result.sigma = Math.sqrt(result.sse / Math.max(1, xs.length - 2));
  result.n = xs.length;
  return result;
}
export function dampedHoltFit(xs, alpha = null, beta = null, phi = 0.9) {
  if (alpha !== null && beta !== null) {
    return holtFit(xs, alpha, beta, phi);
  }
  let best = null;
  for (const p of [0.8, 0.85, 0.9, 0.95, 0.98]) {
    const fit = holtFit(xs, null, null, p);
    if (best === null || fit.sse < best.sse) {
      best = fit;
    }
  }
  return best;
}
export function holtForecast(model, horizon) {
  assertPositiveInt(horizon, "horizon");
  const phi = model.phi ?? 1;
  const out = [];
  let dampSum = 0;
  for (let h = 1; h <= horizon; h++) {
    dampSum += Math.pow(phi, h);
    out.push(model.level + dampSum * model.trend);
  }
  return out;
}
export function holtWintersFit(xs, period, opts = {}) {
  assertSeries(xs);
  assertPositiveInt(period, "period");
  if (xs.length < 2 * period) {
    throw new RangeError("need at least two seasonal cycles");
  }
  const type = opts.type ?? "additive";
  if (opts.alpha === undefined) {
    let best = null;
    for (const a of [0.1, 0.3, 0.5, 0.7]) {
      for (const b of [0.05, 0.1, 0.3]) {
        for (const g of [0.1, 0.3, 0.5, 0.7]) {
          const fit = holtWintersFit(xs, period, { alpha: a, beta: b, gamma: g, type });
          if (best === null || fit.sse < best.sse) {
            best = fit;
          }
        }
      }
    }
    return best;
  }
  const alpha = opts.alpha;
  const beta = opts.beta ?? 0.1;
  const gamma = opts.gamma ?? 0.3;
  const firstCycle = xs.slice(0, period);
  const secondCycle = xs.slice(period, 2 * period);
  let level = mean(firstCycle);
  let trend = (mean(secondCycle) - mean(firstCycle)) / period;
  const seasonal = [];
  for (let j = 0; j < period; j++) {
    if (type === "multiplicative") {
      seasonal.push(level === 0 ? 1 : xs[j] / level);
    } else {
      seasonal.push(xs[j] - level);
    }
  }
  const fitted = [];
  const residuals = [];
  for (let i = 0; i < xs.length; i++) {
    const sIdx = i % period;
    let pred = 0;
    if (type === "multiplicative") {
      pred = (level + trend) * seasonal[sIdx];
    } else {
      pred = level + trend + seasonal[sIdx];
    }
    fitted.push(pred);
    residuals.push(xs[i] - pred);
    const prevLevel = level;
    const prevTrend = trend;
    if (type === "multiplicative") {
      const denom = seasonal[sIdx] === 0 ? 1 : seasonal[sIdx];
      level = alpha * (xs[i] / denom) + (1 - alpha) * (level + trend);
      trend = beta * (level - prevLevel) + (1 - beta) * prevTrend;
      const levelTrend = level + trend;
      seasonal[sIdx] = gamma * (levelTrend === 0 ? 1 : xs[i] / levelTrend) + (1 - gamma) * seasonal[sIdx];
    } else {
      level = alpha * (xs[i] - seasonal[sIdx]) + (1 - alpha) * (level + trend);
      trend = beta * (level - prevLevel) + (1 - beta) * prevTrend;
      seasonal[sIdx] = gamma * (xs[i] - level) + (1 - gamma) * seasonal[sIdx];
    }
  }
  const result = {};
  result.model = "holt-winters";
  result.type = type;
  result.period = period;
  result.alpha = alpha;
  result.beta = beta;
  result.gamma = gamma;
  result.level = level;
  result.trend = trend;
  result.seasonal = seasonal;
  result.fitted = fitted;
  result.residuals = residuals;
  result.sse = sseOf(residuals.slice(period));
  result.sigma = Math.sqrt(result.sse / Math.max(1, xs.length - period));
  result.n = xs.length;
  return result;
}
export function holtWintersForecast(model, horizon) {
  assertPositiveInt(horizon, "horizon");
  const out = [];
  for (let h = 1; h <= horizon; h++) {
    const sIdx = (model.n + h - 1) % model.period;
    if (model.type === "multiplicative") {
      out.push((model.level + h * model.trend) * model.seasonal[sIdx]);
    } else {
      out.push(model.level + h * model.trend + model.seasonal[sIdx]);
    }
  }
  return out;
}
export function naiveForecast(xs, horizon) {
  assertSeries(xs);
  assertPositiveInt(horizon, "horizon");
  const last = xs[xs.length - 1];
  const out = [];
  for (let h = 0; h < horizon; h++) {
    out.push(last);
  }
  return out;
}
export function seasonalNaiveForecast(xs, period, horizon) {
  assertSeries(xs);
  assertPositiveInt(period, "period");
  assertPositiveInt(horizon, "horizon");
  if (xs.length < period) {
    throw new RangeError("series shorter than period");
  }
  const out = [];
  for (let h = 0; h < horizon; h++) {
    const idx = xs.length - period + (h % period);
    out.push(xs[idx]);
  }
  return out;
}
export function meanForecast(xs, horizon) {
  assertSeries(xs);
  const m = mean(xs);
  const out = [];
  for (let h = 0; h < horizon; h++) {
    out.push(m);
  }
  return out;
}
export function driftForecast(xs, horizon) {
  assertSeries(xs);
  assertPositiveInt(horizon, "horizon");
  const n = xs.length;
  const slope = n > 1 ? (xs[n - 1] - xs[0]) / (n - 1) : 0;
  const out = [];
  for (let h = 1; h <= horizon; h++) {
    out.push(xs[n - 1] + slope * h);
  }
  return out;
}
export function thetaForecast(xs, horizon) {
  assertSeries(xs);
  assertPositiveInt(horizon, "horizon");
  const ses = sesFit(xs);
  const drift = driftForecast(xs, horizon);
  const sesF = sesForecast(ses, horizon);
  const out = [];
  for (let h = 0; h < horizon; h++) {
    out.push(0.5 * sesF[h] + 0.5 * drift[h]);
  }
  return out;
}
export function crostonForecast(xs, horizon, alpha = 0.1) {
  assertSeries(xs);
  assertPositiveInt(horizon, "horizon");
  let demand = null;
  let interval = null;
  let sinceLast = 1;
  for (let i = 0; i < xs.length; i++) {
    if (xs[i] > 0) {
      if (demand === null) {
        demand = xs[i];
        interval = sinceLast;
      } else {
        demand = alpha * xs[i] + (1 - alpha) * demand;
        interval = alpha * sinceLast + (1 - alpha) * interval;
      }
      sinceLast = 1;
    } else {
      sinceLast += 1;
    }
  }
  const rate = demand === null ? 0 : demand / Math.max(interval, 1);
  const out = [];
  for (let h = 0; h < horizon; h++) {
    out.push(rate);
  }
  return out;
}
export function forecastIntervals(point, sigma, level = 0.95, growth = 1) {
  assertSeries(point, "point");
  const z = normalQuantile(0.5 + level / 2);
  const lower = [];
  const upper = [];
  for (let h = 0; h < point.length; h++) {
    const width = z * sigma * Math.sqrt(1 + growth * h * 0.1);
    lower.push(point[h] - width);
    upper.push(point[h] + width);
  }
  const result = {};
  result.point = point.slice();
  result.lower = lower;
  result.upper = upper;
  result.level = level;
  result.sigma = sigma;
  return result;
}
export function smoothingForecast(xs, horizon, opts = {}) {
  assertSeries(xs);
  assertPositiveInt(horizon, "horizon");
  const method = opts.method ?? "auto";
  const period = opts.period ?? 1;
  let model = null;
  let point = null;
  if (method === "ses") {
    model = sesFit(xs);
    point = sesForecast(model, horizon);
  } else if (method === "holt") {
    model = holtFit(xs);
    point = holtForecast(model, horizon);
  } else if (method === "damped") {
    model = dampedHoltFit(xs);
    point = holtForecast(model, horizon);
  } else if (method === "holt-winters" || (method === "auto" && period > 1)) {
    model = holtWintersFit(xs, period, opts);
    point = holtWintersForecast(model, horizon);
  } else if (method === "naive") {
    point = naiveForecast(xs, horizon);
    model = { model: "naive", sigma: std(xs) };
  } else if (method === "seasonal-naive") {
    point = seasonalNaiveForecast(xs, period, horizon);
    model = { model: "seasonal-naive", sigma: std(xs) };
  } else if (method === "theta") {
    point = thetaForecast(xs, horizon);
    model = { model: "theta", sigma: std(xs) };
  } else {
    const candidates = [];
    const ses = sesFit(xs);
    candidates.push({ model: ses, point: sesForecast(ses, horizon) });
    const holt = holtFit(xs);
    candidates.push({ model: holt, point: holtForecast(holt, horizon) });
    const damped = dampedHoltFit(xs);
    candidates.push({ model: damped, point: holtForecast(damped, horizon) });
    candidates.sort((a, b) => a.model.sse - b.model.sse);
    model = candidates[0].model;
    point = candidates[0].point;
  }
  const sigma = model.sigma ?? std(xs);
  const intervals = forecastIntervals(point, sigma, opts.level ?? 0.95);
  const result = {};
  result.model = model;
  result.point = point;
  result.lower = intervals.lower;
  result.upper = intervals.upper;
  result.level = intervals.level;
  return result;
}
export function etsAic(model) {
  const n = model.n ?? 0;
  const k = model.model === "holt-winters" ? 6 : model.model === "ses" ? 2 : 4;
  if (n === 0 || model.sse === undefined) {
    return Infinity;
  }
  return n * Math.log(model.sse / n) + 2 * k;
}
export function clampForecast(point, lo = null, hi = null) {
  const out = [];
  for (let i = 0; i < point.length; i++) {
    let v = point[i];
    if (lo !== null) {
      v = Math.max(lo, v);
    }
    if (hi !== null) {
      v = Math.min(hi, v);
    }
    out.push(v);
  }
  return out;
}
export function ensembleForecast(forecasts, weights = null) {
  if (!Array.isArray(forecasts) || forecasts.length === 0) {
    throw new RangeError("forecasts must be non-empty");
  }
  const horizon = forecasts[0].length;
  const w = weights ?? forecasts.map(() => 1 / forecasts.length);
  let wSum = 0;
  for (const v of w) {
    wSum += v;
  }
  const out = new Array(horizon).fill(0);
  for (let m = 0; m < forecasts.length; m++) {
    for (let h = 0; h < horizon; h++) {
      out[h] += (w[m] / wSum) * forecasts[m][h];
    }
  }
  return out;
}
export function medianEnsemble(forecasts) {
  const horizon = forecasts[0].length;
  const out = [];
  for (let h = 0; h < horizon; h++) {
    const vals = forecasts.map((f) => f[h]).sort((a, b) => a - b);
    const mid = Math.floor(vals.length / 2);
    if (vals.length % 2 === 1) {
      out.push(vals[mid]);
    } else {
      out.push((vals[mid - 1] + vals[mid]) / 2);
    }
  }
  return out;
}
