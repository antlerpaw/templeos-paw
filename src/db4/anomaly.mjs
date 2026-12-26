import { mean, median, percentile, stddev } from './aggregates.mjs';
export function zScores(values) {
  const avg = mean(values);
  const sd = stddev(values);
  if (avg === null || !sd) {
    return values.map(() => 0);
  }
  return values.map((value) => (value - avg) / sd);
}
export function detectZScore(points, options = {}) {
  const threshold = options.threshold ?? 3;
  const window = options.window ?? null;
  const anomalies = [];
  for (let i = 0; i < points.length; i += 1) {
    const start = window ? Math.max(0, i - window) : 0;
    const history = points.slice(start, i).map((point) => point.value);
    if (history.length < 3) {
      continue;
    }
    const avg = mean(history);
    const sd = stddev(history);
    if (!sd) {
      continue;
    }
    const score = (points[i].value - avg) / sd;
    if (Math.abs(score) >= threshold) {
      anomalies.push({
        ts: points[i].ts,
        value: points[i].value,
        expected: avg,
        score,
        method: 'zscore',
      });
    }
  }
  return anomalies;
}
export function detectEWMA(points, options = {}) {
  const alpha = options.alpha ?? 0.3;
  const threshold = options.threshold ?? 3;
  const anomalies = [];
  let ewma = null;
  let ewmaVar = 0;
  for (let i = 0; i < points.length; i += 1) {
    const value = points[i].value;
    if (ewma === null) {
      ewma = value;
      continue;
    }
    const diff = value - ewma;
    const sd = Math.sqrt(ewmaVar);
    if (i >= 3 && sd > 0 && Math.abs(diff) >= threshold * sd) {
      anomalies.push({
        ts: points[i].ts,
        value,
        expected: ewma,
        score: diff / sd,
        method: 'ewma',
      });
    }
    ewmaVar = (1 - alpha) * (ewmaVar + alpha * diff * diff);
    ewma = alpha * value + (1 - alpha) * ewma;
  }
  return anomalies;
}
export function detectIQR(points, options = {}) {
  const factor = options.factor ?? 1.5;
  const values = points.map((point) => point.value);
  const q1 = percentile(values, 25);
  const q3 = percentile(values, 75);
  if (q1 === null || q3 === null) {
    return [];
  }
  const iqr = q3 - q1;
  const low = q1 - factor * iqr;
  const high = q3 + factor * iqr;
  const med = median(values);
  return points
    .filter((point) => point.value < low || point.value > high)
    .map((point) => ({
      ts: point.ts,
      value: point.value,
      expected: med,
      score: iqr === 0 ? 0 : (point.value - med) / iqr,
      method: 'iqr',
    }));
}
export function detectMAD(points, options = {}) {
  const threshold = options.threshold ?? 3.5;
  const values = points.map((point) => point.value);
  const med = median(values);
  if (med === null) {
    return [];
  }
  const deviations = values.map((value) => Math.abs(value - med));
  const mad = median(deviations);
  if (!mad) {
    return [];
  }
  const anomalies = [];
  for (const point of points) {
    const score = (0.6745 * (point.value - med)) / mad;
    if (Math.abs(score) >= threshold) {
      anomalies.push({
        ts: point.ts,
        value: point.value,
        expected: med,
        score,
        method: 'mad',
      });
    }
  }
  return anomalies;
}
export function detectCusum(points, options = {}) {
  const drift = options.drift ?? 0.5;
  const threshold = options.threshold ?? 5;
  const values = points.map((point) => point.value);
  const avg = mean(values);
  const sd = stddev(values);
  if (avg === null || !sd) {
    return [];
  }
  const anomalies = [];
  let upper = 0;
  let lower = 0;
  for (const point of points) {
    const standardized = (point.value - avg) / sd;
    upper = Math.max(0, upper + standardized - drift);
    lower = Math.min(0, lower + standardized + drift);
    if (upper > threshold || lower < -threshold) {
      anomalies.push({
        ts: point.ts,
        value: point.value,
        expected: avg,
        score: upper > threshold ? upper : lower,
        method: 'cusum',
      });
      upper = 0;
      lower = 0;
    }
  }
  return anomalies;
}
export function detectAnomalies(points, options = {}) {
  const method = options.method ?? 'zscore';
  if (method === 'zscore') {
    return detectZScore(points, options);
  }
  if (method === 'ewma') {
    return detectEWMA(points, options);
  }
  if (method === 'iqr') {
    return detectIQR(points, options);
  }
  if (method === 'mad') {
    return detectMAD(points, options);
  }
  if (method === 'cusum') {
    return detectCusum(points, options);
  }
  throw new RangeError(`unknown anomaly method ${method}`);
}
export function sesForecast(values, steps, alpha = 0.3) {
  if (values.length === 0) {
    return [];
  }
  let level = values[0];
  for (let i = 1; i < values.length; i += 1) {
    level = alpha * values[i] + (1 - alpha) * level;
  }
  return Array.from({ length: steps }, () => level);
}
export function holtForecast(values, steps, options = {}) {
  const alpha = options.alpha ?? 0.4;
  const beta = options.beta ?? 0.2;
  if (values.length === 0) {
    return [];
  }
  if (values.length === 1) {
    return Array.from({ length: steps }, () => values[0]);
  }
  let level = values[0];
  let trend = values[1] - values[0];
  for (let i = 1; i < values.length; i += 1) {
    const previousLevel = level;
    level = alpha * values[i] + (1 - alpha) * (level + trend);
    trend = beta * (level - previousLevel) + (1 - beta) * trend;
  }
  const out = [];
  for (let step = 1; step <= steps; step += 1) {
    out.push(level + step * trend);
  }
  return out;
}
export function holtWinters(values, steps, options = {}) {
  const period = options.period ?? 7;
  const alpha = options.alpha ?? 0.4;
  const beta = options.beta ?? 0.1;
  const gamma = options.gamma ?? 0.3;
  if (values.length < period * 2) {
    return holtForecast(values, steps, { alpha, beta });
  }
  const firstSeason = values.slice(0, period);
  const secondSeason = values.slice(period, period * 2);
  let level = mean(firstSeason);
  let trend = (mean(secondSeason) - mean(firstSeason)) / period;
  const seasonal = firstSeason.map((value) => value - level);
  for (let i = 0; i < values.length; i += 1) {
    const seasonIndex = i % period;
    const previousLevel = level;
    const previousTrend = trend;
    level =
      alpha * (values[i] - seasonal[seasonIndex]) +
      (1 - alpha) * (level + trend);
    trend = beta * (level - previousLevel) + (1 - beta) * previousTrend;
    seasonal[seasonIndex] =
      gamma * (values[i] - level) + (1 - gamma) * seasonal[seasonIndex];
  }
  const out = [];
  for (let step = 1; step <= steps; step += 1) {
    const seasonIndex = (values.length + step - 1) % period;
    out.push(level + step * trend + seasonal[seasonIndex]);
  }
  return out;
}
export function forecastPoints(points, options = {}) {
  const steps = options.steps ?? 10;
  const method = options.method ?? 'holt-winters';
  const values = points.map((point) => point.value);
  if (points.length === 0) {
    return [];
  }
  const stepMs =
    options.stepMs ??
    (points.length > 1
      ? points[points.length - 1].ts - points[points.length - 2].ts
      : 1000);
  let predicted;
  if (method === 'ses') {
    predicted = sesForecast(values, steps, options.alpha);
  } else if (method === 'holt') {
    predicted = holtForecast(values, steps, options);
  } else if (method === 'holt-winters') {
    predicted = holtWinters(values, steps, options);
  } else {
    throw new RangeError(`unknown forecast method ${method}`);
  }
  const residuals = [];
  for (let i = 1; i < values.length; i += 1) {
    residuals.push(values[i] - values[i - 1]);
  }
  const residualSd = stddev(residuals) ?? 0;
  const lastTs = points[points.length - 1].ts;
  return predicted.map((value, index) => {
    const horizon = index + 1;
    const margin = 1.96 * residualSd * Math.sqrt(horizon);
    return {
      ts: lastTs + horizon * stepMs,
      value,
      lower: value - margin,
      upper: value + margin,
    };
  });
}
export function linearRegression(points) {
  if (points.length < 2) {
    return null;
  }
  const origin = points[0].ts;
  const xs = points.map((point) => (point.ts - origin) / 1000);
  const ys = points.map((point) => point.value);
  const avgX = mean(xs);
  const avgY = mean(ys);
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < xs.length; i += 1) {
    numerator += (xs[i] - avgX) * (ys[i] - avgY);
    denominator += (xs[i] - avgX) ** 2;
  }
  const slope = denominator === 0 ? 0 : numerator / denominator;
  const intercept = avgY - slope * avgX;
  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < xs.length; i += 1) {
    const predicted = intercept + slope * xs[i];
    ssRes += (ys[i] - predicted) ** 2;
    ssTot += (ys[i] - avgY) ** 2;
  }
  return {
    slopePerSecond: slope,
    intercept,
    origin,
    r2: ssTot === 0 ? 1 : 1 - ssRes / ssTot,
    predict(ts) {
      return intercept + slope * ((ts - origin) / 1000);
    },
  };
}
export function changepoints(points, options = {}) {
  const window = options.window ?? 10;
  const threshold = options.threshold ?? 3;
  const out = [];
  for (let i = window; i + window <= points.length; i += 1) {
    const before = points.slice(i - window, i).map((point) => point.value);
    const after = points.slice(i, i + window).map((point) => point.value);
    const pooled = stddev([...before, ...after]) || 1;
    const score = Math.abs(mean(after) - mean(before)) / pooled;
    if (score >= threshold) {
      out.push({ ts: points[i].ts, score, before: mean(before), after: mean(after) });
      i += window - 1;
    }
  }
  return out;
}
