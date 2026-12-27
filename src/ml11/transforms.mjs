import { assertSeries, assertPositiveInt, assertFinite, mean, std, median, ols } from "./core.mjs";
export function difference(xs, lag = 1, order = 1) {
  assertSeries(xs);
  assertPositiveInt(lag, "lag");
  assertPositiveInt(order, "order");
  let current = xs.slice();
  for (let o = 0; o < order; o++) {
    const next = [];
    for (let i = lag; i < current.length; i++) {
      next.push(current[i] - current[i - lag]);
    }
    current = next;
    if (current.length === 0) {
      throw new RangeError("differencing removed all points");
    }
  }
  return current;
}
export function seasonalDifference(xs, period) {
  return difference(xs, period, 1);
}
export function logTransform(xs, offset = 0) {
  assertSeries(xs);
  const out = [];
  for (let i = 0; i < xs.length; i++) {
    const v = xs[i] + offset;
    if (v <= 0) {
      throw new RangeError("log requires positive values");
    }
    out.push(Math.log(v));
  }
  return out;
}
export function expTransform(xs, offset = 0) {
  assertSeries(xs);
  const out = [];
  for (let i = 0; i < xs.length; i++) {
    out.push(Math.exp(xs[i]) - offset);
  }
  return out;
}
export function sqrtTransform(xs) {
  assertSeries(xs);
  const out = [];
  for (let i = 0; i < xs.length; i++) {
    if (xs[i] < 0) {
      throw new RangeError("sqrt requires non-negative values");
    }
    out.push(Math.sqrt(xs[i]));
  }
  return out;
}
export function boxCox(xs, lambda) {
  assertSeries(xs);
  assertFinite(lambda, "lambda");
  const out = [];
  for (let i = 0; i < xs.length; i++) {
    if (xs[i] <= 0) {
      throw new RangeError("boxCox requires positive values");
    }
    if (Math.abs(lambda) < 1e-10) {
      out.push(Math.log(xs[i]));
    } else {
      out.push((Math.pow(xs[i], lambda) - 1) / lambda);
    }
  }
  return out;
}
export function inverseBoxCox(xs, lambda) {
  assertSeries(xs);
  assertFinite(lambda, "lambda");
  const out = [];
  for (let i = 0; i < xs.length; i++) {
    if (Math.abs(lambda) < 1e-10) {
      out.push(Math.exp(xs[i]));
    } else {
      const base = lambda * xs[i] + 1;
      if (base <= 0) {
        throw new RangeError("inverse boxCox base must be positive");
      }
      out.push(Math.pow(base, 1 / lambda));
    }
  }
  return out;
}
export function yeoJohnson(xs, lambda) {
  assertSeries(xs);
  const out = [];
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    let v = 0;
    if (x >= 0 && Math.abs(lambda) > 1e-10) {
      v = (Math.pow(x + 1, lambda) - 1) / lambda;
    } else if (x >= 0) {
      v = Math.log(x + 1);
    } else if (Math.abs(lambda - 2) > 1e-10) {
      v = -((Math.pow(-x + 1, 2 - lambda) - 1) / (2 - lambda));
    } else {
      v = -Math.log(-x + 1);
    }
    out.push(v);
  }
  return out;
}
export function pctChange(xs, lag = 1) {
  assertSeries(xs);
  assertPositiveInt(lag, "lag");
  const out = [];
  for (let i = lag; i < xs.length; i++) {
    if (xs[i - lag] === 0) {
      out.push(0);
    } else {
      out.push((xs[i] - xs[i - lag]) / Math.abs(xs[i - lag]));
    }
  }
  return out;
}
export function logReturns(xs) {
  assertSeries(xs);
  const out = [];
  for (let i = 1; i < xs.length; i++) {
    if (xs[i] <= 0 || xs[i - 1] <= 0) {
      throw new RangeError("logReturns requires positive values");
    }
    out.push(Math.log(xs[i] / xs[i - 1]));
  }
  return out;
}
export function cumulativeSum(xs, start = 0) {
  assertSeries(xs);
  const out = [];
  let acc = start;
  for (let i = 0; i < xs.length; i++) {
    acc += xs[i];
    out.push(acc);
  }
  return out;
}
export function cumulativeProduct(xs, start = 1) {
  assertSeries(xs);
  const out = [];
  let acc = start;
  for (let i = 0; i < xs.length; i++) {
    acc *= xs[i];
    out.push(acc);
  }
  return out;
}
export function detrendLinear(xs) {
  assertSeries(xs);
  const X = xs.map((v, i) => [1, i]);
  const fit = ols(X, xs);
  const result = {};
  result.detrended = fit.residuals;
  result.trend = fit.fitted;
  result.intercept = fit.beta[0];
  result.slope = fit.beta[1];
  return result;
}
export function detrendMean(xs) {
  const m = mean(xs);
  return xs.map((v) => v - m);
}
export function deseasonalize(xs, period) {
  assertSeries(xs);
  assertPositiveInt(period, "period");
  const indices = seasonalIndices(xs, period);
  const out = [];
  for (let i = 0; i < xs.length; i++) {
    out.push(xs[i] - indices[i % period]);
  }
  const result = {};
  result.deseasonalized = out;
  result.indices = indices;
  return result;
}
export function seasonalIndices(xs, period) {
  assertSeries(xs);
  assertPositiveInt(period, "period");
  const sums = new Array(period).fill(0);
  const counts = new Array(period).fill(0);
  for (let i = 0; i < xs.length; i++) {
    sums[i % period] += xs[i];
    counts[i % period] += 1;
  }
  const grand = mean(xs);
  const out = [];
  for (let j = 0; j < period; j++) {
    const avg = counts[j] > 0 ? sums[j] / counts[j] : grand;
    out.push(avg - grand);
  }
  const adj = mean(out);
  for (let j = 0; j < period; j++) {
    out[j] -= adj;
  }
  return out;
}
export function seasonalIndicesMultiplicative(xs, period) {
  assertSeries(xs);
  assertPositiveInt(period, "period");
  const sums = new Array(period).fill(0);
  const counts = new Array(period).fill(0);
  for (let i = 0; i < xs.length; i++) {
    sums[i % period] += xs[i];
    counts[i % period] += 1;
  }
  const grand = mean(xs);
  const out = [];
  for (let j = 0; j < period; j++) {
    const avg = counts[j] > 0 ? sums[j] / counts[j] : grand;
    out.push(grand === 0 ? 1 : avg / grand);
  }
  const adj = mean(out);
  for (let j = 0; j < period; j++) {
    out[j] /= adj;
  }
  return out;
}
export function rollingMean(xs, window, center = false) {
  assertSeries(xs);
  assertPositiveInt(window, "window");
  const out = new Array(xs.length).fill(null);
  for (let i = 0; i < xs.length; i++) {
    let start = 0;
    let end = 0;
    if (center) {
      const half = Math.floor(window / 2);
      start = i - half;
      end = start + window;
    } else {
      end = i + 1;
      start = end - window;
    }
    if (start < 0) {
      continue;
    }
    if (end > xs.length) {
      continue;
    }
    let acc = 0;
    for (let j = start; j < end; j++) {
      acc += xs[j];
    }
    out[i] = acc / window;
  }
  return out;
}
export function rollingStd(xs, window) {
  assertSeries(xs);
  assertPositiveInt(window, "window");
  const out = new Array(xs.length).fill(null);
  for (let i = window - 1; i < xs.length; i++) {
    const slice = xs.slice(i - window + 1, i + 1);
    out[i] = std(slice);
  }
  return out;
}
export function rollingMin(xs, window) {
  assertSeries(xs);
  const out = new Array(xs.length).fill(null);
  for (let i = window - 1; i < xs.length; i++) {
    let best = xs[i];
    for (let j = i - window + 1; j <= i; j++) {
      best = Math.min(best, xs[j]);
    }
    out[i] = best;
  }
  return out;
}
export function rollingMax(xs, window) {
  assertSeries(xs);
  const out = new Array(xs.length).fill(null);
  for (let i = window - 1; i < xs.length; i++) {
    let best = xs[i];
    for (let j = i - window + 1; j <= i; j++) {
      best = Math.max(best, xs[j]);
    }
    out[i] = best;
  }
  return out;
}
export function rollingMedian(xs, window) {
  assertSeries(xs);
  const out = new Array(xs.length).fill(null);
  for (let i = window - 1; i < xs.length; i++) {
    const slice = xs.slice(i - window + 1, i + 1);
    out[i] = median(slice);
  }
  return out;
}
export function rollingSum(xs, window) {
  assertSeries(xs);
  const out = new Array(xs.length).fill(null);
  let acc = 0;
  for (let i = 0; i < xs.length; i++) {
    acc += xs[i];
    if (i >= window) {
      acc -= xs[i - window];
    }
    if (i >= window - 1) {
      out[i] = acc;
    }
  }
  return out;
}
export function ewm(xs, alpha) {
  assertSeries(xs);
  assertFinite(alpha, "alpha");
  if (alpha <= 0 || alpha > 1) {
    throw new RangeError("alpha must be in (0,1]");
  }
  const out = [];
  let level = xs[0];
  out.push(level);
  for (let i = 1; i < xs.length; i++) {
    level = alpha * xs[i] + (1 - alpha) * level;
    out.push(level);
  }
  return out;
}
export function lagSeries(xs, lag, fill = null) {
  assertSeries(xs);
  assertPositiveInt(lag, "lag");
  const out = [];
  for (let i = 0; i < xs.length; i++) {
    if (i < lag) {
      out.push(fill);
    } else {
      out.push(xs[i - lag]);
    }
  }
  return out;
}
export function leadSeries(xs, lead, fill = null) {
  assertSeries(xs);
  assertPositiveInt(lead, "lead");
  const out = [];
  for (let i = 0; i < xs.length; i++) {
    if (i + lead >= xs.length) {
      out.push(fill);
    } else {
      out.push(xs[i + lead]);
    }
  }
  return out;
}
export function fillMissing(xs, method = "linear") {
  const out = xs.slice();
  const known = [];
  for (let i = 0; i < xs.length; i++) {
    if (typeof xs[i] === "number" && Number.isFinite(xs[i])) {
      known.push(i);
    }
  }
  if (known.length === 0) {
    throw new RangeError("no known values to fill from");
  }
  for (let i = 0; i < xs.length; i++) {
    if (typeof xs[i] === "number" && Number.isFinite(xs[i])) {
      continue;
    }
    if (method === "forward") {
      let prev = known[0];
      for (const k of known) {
        if (k < i) {
          prev = k;
        }
      }
      out[i] = xs[prev];
    } else if (method === "backward") {
      let nxt = known[known.length - 1];
      for (let k = known.length - 1; k >= 0; k--) {
        if (known[k] > i) {
          nxt = known[k];
        }
      }
      out[i] = xs[nxt];
    } else if (method === "mean") {
      const vals = known.map((k) => xs[k]);
      out[i] = mean(vals);
    } else {
      let prev = null;
      let nxt = null;
      for (const k of known) {
        if (k < i) {
          prev = k;
        }
        if (k > i && nxt === null) {
          nxt = k;
        }
      }
      if (prev === null) {
        out[i] = xs[nxt];
      } else if (nxt === null) {
        out[i] = xs[prev];
      } else {
        const frac = (i - prev) / (nxt - prev);
        out[i] = xs[prev] * (1 - frac) + xs[nxt] * frac;
      }
    }
  }
  return out;
}
export function winsorize(xs, lowerQ = 0.01, upperQ = 0.99) {
  assertSeries(xs);
  const sorted = xs.slice().sort((a, b) => a - b);
  const loIdx = Math.floor(lowerQ * (sorted.length - 1));
  const hiIdx = Math.floor(upperQ * (sorted.length - 1));
  const lo = sorted[loIdx];
  const hi = sorted[hiIdx];
  const out = [];
  for (let i = 0; i < xs.length; i++) {
    out.push(Math.min(hi, Math.max(lo, xs[i])));
  }
  return out;
}
export function clipSeries(xs, lo, hi) {
  assertSeries(xs);
  const out = [];
  for (let i = 0; i < xs.length; i++) {
    out.push(Math.min(hi, Math.max(lo, xs[i])));
  }
  return out;
}
export function aggregate(xs, factor, method = "mean") {
  assertSeries(xs);
  assertPositiveInt(factor, "factor");
  const out = [];
  for (let i = 0; i < xs.length; i += factor) {
    const slice = xs.slice(i, i + factor);
    if (method === "sum") {
      out.push(slice.reduce((a, b) => a + b, 0));
    } else if (method === "last") {
      out.push(slice[slice.length - 1]);
    } else if (method === "first") {
      out.push(slice[0]);
    } else if (method === "median") {
      out.push(median(slice));
    } else {
      out.push(mean(slice));
    }
  }
  return out;
}
export function interpolateUpsample(xs, factor) {
  assertSeries(xs);
  assertPositiveInt(factor, "factor");
  const out = [];
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < factor; j++) {
      const frac = j / factor;
      out.push(xs[i] * (1 - frac) + xs[i + 1] * frac);
    }
  }
  out.push(xs[xs.length - 1]);
  return out;
}
export function fourierTerms(n, period, harmonics = 2, start = 0) {
  assertPositiveInt(n, "n");
  assertPositiveInt(period, "period");
  assertPositiveInt(harmonics, "harmonics");
  const rows = [];
  for (let i = 0; i < n; i++) {
    const t = start + i;
    const row = [];
    for (let k = 1; k <= harmonics; k++) {
      const angle = (2 * Math.PI * k * t) / period;
      row.push(Math.sin(angle));
      row.push(Math.cos(angle));
    }
    rows.push(row);
  }
  return rows;
}
export function timeIndex(n, start = 0) {
  assertPositiveInt(n, "n");
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(start + i);
  }
  return out;
}
