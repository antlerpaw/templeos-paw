import { assertSeries, assertPositiveInt, assertNonNegativeInt, mean, variance, std, ols, chiSquarePValue, clamp, solveLinear } from "./core.mjs";
export function autocovariance(xs, lag) {
  assertSeries(xs);
  assertNonNegativeInt(lag, "lag");
  if (lag >= xs.length) {
    throw new RangeError("lag must be < length");
  }
  const m = mean(xs);
  let acc = 0;
  for (let i = lag; i < xs.length; i++) {
    acc += (xs[i] - m) * (xs[i - lag] - m);
  }
  return acc / xs.length;
}
export function autocorrelation(xs, lag) {
  const c0 = autocovariance(xs, 0);
  if (c0 === 0) {
    return lag === 0 ? 1 : 0;
  }
  const ck = autocovariance(xs, lag);
  return ck / c0;
}
export function acf(xs, maxLag = 20) {
  assertSeries(xs);
  assertNonNegativeInt(maxLag, "maxLag");
  const limit = Math.min(maxLag, xs.length - 1);
  const out = [];
  for (let lag = 0; lag <= limit; lag++) {
    out.push(autocorrelation(xs, lag));
  }
  return out;
}
export function acfWithBounds(xs, maxLag = 20, alpha = 0.05) {
  const values = acf(xs, maxLag);
  const bound = 1.96 / Math.sqrt(xs.length);
  const rows = [];
  for (let lag = 0; lag < values.length; lag++) {
    const row = {};
    row.lag = lag;
    row.acf = values[lag];
    row.lower = -bound;
    row.upper = bound;
    row.significant = Math.abs(values[lag]) > bound && lag > 0;
    rows.push(row);
  }
  const result = {};
  result.values = values;
  result.bound = bound;
  result.alpha = alpha;
  result.rows = rows;
  return result;
}
export function pacf(xs, maxLag = 20) {
  assertSeries(xs);
  assertNonNegativeInt(maxLag, "maxLag");
  const limit = Math.min(maxLag, xs.length - 2);
  const r = acf(xs, limit);
  const out = [1];
  if (limit === 0) {
    return out;
  }
  let phiPrev = [r[1]];
  out.push(r[1]);
  for (let k = 2; k <= limit; k++) {
    let num = r[k];
    let den = 1;
    for (let j = 0; j < k - 1; j++) {
      num -= phiPrev[j] * r[k - 1 - j];
      den -= phiPrev[j] * r[j + 1];
    }
    const phiKK = den === 0 ? 0 : num / den;
    const phiNew = [];
    for (let j = 0; j < k - 1; j++) {
      phiNew.push(phiPrev[j] - phiKK * phiPrev[k - 2 - j]);
    }
    phiNew.push(phiKK);
    phiPrev = phiNew;
    out.push(phiKK);
  }
  return out;
}
export function pacfViaRegression(xs, maxLag = 10) {
  assertSeries(xs);
  const out = [1];
  const m = mean(xs);
  const centered = xs.map((v) => v - m);
  for (let k = 1; k <= maxLag; k++) {
    const X = [];
    const y = [];
    for (let t = k; t < centered.length; t++) {
      const row = [];
      for (let j = 1; j <= k; j++) {
        row.push(centered[t - j]);
      }
      X.push(row);
      y.push(centered[t]);
    }
    const fit = ols(X, y);
    out.push(fit.beta[k - 1]);
  }
  return out;
}
export function crossCorrelation(a, b, maxLag = 10) {
  assertSeries(a, "a");
  assertSeries(b, "b");
  const ma = mean(a);
  const mb = mean(b);
  const sa = std(a);
  const sb = std(b);
  const out = [];
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    let acc = 0;
    let count = 0;
    for (let t = 0; t < a.length; t++) {
      const s = t + lag;
      if (s < 0) {
        continue;
      }
      if (s >= b.length) {
        continue;
      }
      acc += (a[t] - ma) * (b[s] - mb);
      count += 1;
    }
    let value = 0;
    if (sa > 0 && sb > 0 && count > 0) {
      value = acc / (count * sa * sb);
    }
    const row = {};
    row.lag = lag;
    row.correlation = clamp(value, -1, 1);
    out.push(row);
  }
  return out;
}
export function ljungBox(xs, lags = 10, modelDf = 0) {
  assertSeries(xs);
  assertPositiveInt(lags, "lags");
  const n = xs.length;
  const r = acf(xs, lags);
  let q = 0;
  for (let k = 1; k <= lags; k++) {
    q += (r[k] * r[k]) / (n - k);
  }
  q *= n * (n + 2);
  const df = Math.max(1, lags - modelDf);
  const pValue = chiSquarePValue(q, df);
  const result = {};
  result.statistic = q;
  result.df = df;
  result.pValue = pValue;
  result.lags = lags;
  result.rejectWhiteNoise = pValue < 0.05;
  return result;
}
export function boxPierce(xs, lags = 10) {
  assertSeries(xs);
  const n = xs.length;
  const r = acf(xs, lags);
  let q = 0;
  for (let k = 1; k <= lags; k++) {
    q += r[k] * r[k];
  }
  q *= n;
  const result = {};
  result.statistic = q;
  result.df = lags;
  result.pValue = chiSquarePValue(q, lags);
  result.lags = lags;
  return result;
}
export function durbinWatson(residuals) {
  assertSeries(residuals, "residuals");
  let num = 0;
  let den = 0;
  for (let i = 0; i < residuals.length; i++) {
    den += residuals[i] * residuals[i];
    if (i > 0) {
      const d = residuals[i] - residuals[i - 1];
      num += d * d;
    }
  }
  if (den === 0) {
    return 2;
  }
  return num / den;
}
export function adfLite(xs, opts = {}) {
  assertSeries(xs);
  const trend = opts.trend ?? false;
  const maxLag = opts.maxLag ?? Math.min(5, Math.floor(Math.pow(xs.length, 1 / 3)));
  let best = null;
  for (let lag = 0; lag <= maxLag; lag++) {
    const X = [];
    const y = [];
    for (let t = lag + 1; t < xs.length; t++) {
      const row = [];
      row.push(1);
      if (trend) {
        row.push(t);
      }
      row.push(xs[t - 1]);
      for (let j = 1; j <= lag; j++) {
        row.push(xs[t - j] - xs[t - j - 1]);
      }
      X.push(row);
      y.push(xs[t] - xs[t - 1]);
    }
    if (X.length < X[0].length + 2) {
      continue;
    }
    const fit = ols(X, y);
    const gammaIdx = trend ? 2 : 1;
    const gamma = fit.beta[gammaIdx];
    const XtXInvDiag = approxXtXInvDiag(X, gammaIdx);
    const se = Math.sqrt(Math.max(fit.sigma2 * XtXInvDiag, 1e-18));
    const stat = gamma / se;
    const aic = X.length * Math.log(fit.rss / X.length) + 2 * X[0].length;
    const candidate = {};
    candidate.statistic = stat;
    candidate.gamma = gamma;
    candidate.lag = lag;
    candidate.aic = aic;
    candidate.n = X.length;
    if (best === null || aic < best.aic) {
      best = candidate;
    }
  }
  const crit = {};
  if (trend) {
    crit["1%"] = -3.96;
    crit["5%"] = -3.41;
    crit["10%"] = -3.12;
  } else {
    crit["1%"] = -3.43;
    crit["5%"] = -2.86;
    crit["10%"] = -2.57;
  }
  const result = {};
  result.statistic = best.statistic;
  result.gamma = best.gamma;
  result.lag = best.lag;
  result.aic = best.aic;
  result.criticalValues = crit;
  result.stationaryAt5 = best.statistic < crit["5%"];
  result.stationaryAt1 = best.statistic < crit["1%"];
  result.trend = trend;
  return result;
}
function approxXtXInvDiag(X, idx) {
  const p = X[0].length;
  const XtX = [];
  for (let i = 0; i < p; i++) {
    const row = [];
    for (let j = 0; j < p; j++) {
      let acc = 0;
      for (let k = 0; k < X.length; k++) {
        acc += X[k][i] * X[k][j];
      }
      if (i === j) {
        acc += 1e-8;
      }
      row.push(acc);
    }
    XtX.push(row);
  }
  const unit = new Array(p).fill(0);
  unit[idx] = 1;
  const col = solveLinear(XtX, unit);
  return col[idx];
}
export function kpssLite(xs) {
  assertSeries(xs);
  const m = mean(xs);
  const resid = xs.map((v) => v - m);
  let partial = 0;
  let sumSq = 0;
  for (let i = 0; i < resid.length; i++) {
    partial += resid[i];
    sumSq += partial * partial;
  }
  const lag = Math.floor(4 * Math.pow(xs.length / 100, 0.25));
  let lrv = autocovariance(resid, 0);
  for (let k = 1; k <= lag; k++) {
    const w = 1 - k / (lag + 1);
    lrv += 2 * w * autocovariance(resid, k);
  }
  if (lrv <= 0) {
    lrv = variance(xs);
  }
  const stat = sumSq / (xs.length * xs.length * lrv);
  const crit = {};
  crit["10%"] = 0.347;
  crit["5%"] = 0.463;
  crit["1%"] = 0.739;
  const result = {};
  result.statistic = stat;
  result.criticalValues = crit;
  result.stationaryAt5 = stat < crit["5%"];
  result.lag = lag;
  return result;
}
export function varianceRatio(xs, q = 2) {
  assertSeries(xs);
  assertPositiveInt(q, "q");
  const diffs1 = [];
  for (let i = 1; i < xs.length; i++) {
    diffs1.push(xs[i] - xs[i - 1]);
  }
  const diffsQ = [];
  for (let i = q; i < xs.length; i++) {
    diffsQ.push(xs[i] - xs[i - q]);
  }
  const v1 = variance(diffs1);
  const vq = variance(diffsQ);
  if (v1 === 0) {
    return 1;
  }
  return vq / (q * v1);
}
export function hurstExponent(xs) {
  assertSeries(xs);
  const sizes = [];
  let size = 8;
  while (size <= xs.length / 2) {
    sizes.push(size);
    size *= 2;
  }
  if (sizes.length < 2) {
    return 0.5;
  }
  const logN = [];
  const logRS = [];
  for (const n of sizes) {
    const blocks = Math.floor(xs.length / n);
    let rsSum = 0;
    let used = 0;
    for (let b = 0; b < blocks; b++) {
      const block = xs.slice(b * n, (b + 1) * n);
      const m = mean(block);
      const s = std(block);
      if (s === 0) {
        continue;
      }
      let cum = 0;
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < block.length; i++) {
        cum += block[i] - m;
        lo = Math.min(lo, cum);
        hi = Math.max(hi, cum);
      }
      rsSum += (hi - lo) / s;
      used += 1;
    }
    if (used > 0) {
      logN.push(Math.log(n));
      logRS.push(Math.log(rsSum / used));
    }
  }
  const X = logN.map((v) => [1, v]);
  const fit = ols(X, logRS);
  return clamp(fit.beta[1], 0, 1);
}
export function runsTest(xs) {
  assertSeries(xs);
  const m = mean(xs);
  let runs = 1;
  let n1 = 0;
  let n2 = 0;
  let prev = xs[0] >= m ? 1 : 0;
  if (prev === 1) {
    n1 += 1;
  } else {
    n2 += 1;
  }
  for (let i = 1; i < xs.length; i++) {
    const cur = xs[i] >= m ? 1 : 0;
    if (cur === 1) {
      n1 += 1;
    } else {
      n2 += 1;
    }
    if (cur !== prev) {
      runs += 1;
    }
    prev = cur;
  }
  const n = n1 + n2;
  const expected = (2 * n1 * n2) / n + 1;
  const varRuns = (2 * n1 * n2 * (2 * n1 * n2 - n)) / (n * n * (n - 1));
  const z = varRuns > 0 ? (runs - expected) / Math.sqrt(varRuns) : 0;
  const result = {};
  result.runs = runs;
  result.expected = expected;
  result.z = z;
  result.nAbove = n1;
  result.nBelow = n2;
  return result;
}
export function seasonalStrength(xs, period) {
  assertSeries(xs);
  assertPositiveInt(period, "period");
  if (period < 2) {
    return 0;
  }
  const trendFit = ols(xs.map((v, i) => [1, i]), xs);
  const detrended = trendFit.residuals;
  const means = new Array(period).fill(0);
  const counts = new Array(period).fill(0);
  for (let i = 0; i < detrended.length; i++) {
    means[i % period] += detrended[i];
    counts[i % period] += 1;
  }
  for (let j = 0; j < period; j++) {
    means[j] /= Math.max(counts[j], 1);
  }
  const grand = mean(detrended);
  let between = 0;
  let total = 0;
  for (let i = 0; i < detrended.length; i++) {
    between += (means[i % period] - grand) ** 2;
    total += (detrended[i] - grand) ** 2;
  }
  if (total === 0) {
    return 0;
  }
  return clamp(between / total, 0, 1);
}
export function trendStrength(xs) {
  assertSeries(xs);
  const X = xs.map((v, i) => [1, i]);
  const fit = ols(X, xs);
  const m = mean(xs);
  let ssTot = 0;
  for (let i = 0; i < xs.length; i++) {
    ssTot += (xs[i] - m) ** 2;
  }
  if (ssTot === 0) {
    return 0;
  }
  return clamp(1 - fit.rss / ssTot, 0, 1);
}
export function linearTrend(xs) {
  assertSeries(xs);
  const X = xs.map((v, i) => [1, i]);
  const fit = ols(X, xs);
  const result = {};
  result.intercept = fit.beta[0];
  result.slope = fit.beta[1];
  result.fitted = fit.fitted;
  result.residuals = fit.residuals;
  result.sigma = Math.sqrt(fit.sigma2);
  return result;
}
export function isWhiteNoise(xs, lags = 10) {
  const lb = ljungBox(xs, lags);
  return lb.pValue > 0.05;
}
export function suggestDifferencing(xs, maxD = 2) {
  assertSeries(xs);
  let current = xs.slice();
  for (let d = 0; d <= maxD; d++) {
    const adf = adfLite(current);
    if (adf.stationaryAt5) {
      return d;
    }
    const next = [];
    for (let i = 1; i < current.length; i++) {
      next.push(current[i] - current[i - 1]);
    }
    current = next;
    if (current.length < 20) {
      return d + 1;
    }
  }
  return maxD;
}
