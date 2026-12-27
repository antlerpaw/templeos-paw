import { assertSeries, assertPositiveInt, mean, std, median, minValue, maxValue, quantile, skewness, kurtosis, mad, variance } from "./core.mjs";
import { acf, pacf, linearTrend, seasonalStrength, trendStrength } from "./stats.mjs";
import { difference, rollingMean, rollingStd } from "./transforms.mjs";
export function fft(realInput) {
  assertSeries(realInput, "input");
  const n = realInput.length;
  if (n === 1) {
    return [{ re: realInput[0], im: 0 }];
  }
  if (n % 2 !== 0) {
    return dft(realInput);
  }
  const even = [];
  const odd = [];
  for (let i = 0; i < n; i += 2) {
    even.push(realInput[i]);
    odd.push(realInput[i + 1]);
  }
  const evenF = fft(even);
  const oddF = fft(odd);
  const out = new Array(n);
  for (let k = 0; k < n / 2; k++) {
    const angle = (-2 * Math.PI * k) / n;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const tre = cos * oddF[k].re - sin * oddF[k].im;
    const tim = cos * oddF[k].im + sin * oddF[k].re;
    out[k] = { re: evenF[k].re + tre, im: evenF[k].im + tim };
    out[k + n / 2] = { re: evenF[k].re - tre, im: evenF[k].im - tim };
  }
  return out;
}
export function dft(realInput) {
  assertSeries(realInput, "input");
  const n = realInput.length;
  const out = [];
  for (let k = 0; k < n; k++) {
    let re = 0;
    let im = 0;
    for (let t = 0; t < n; t++) {
      const angle = (-2 * Math.PI * k * t) / n;
      re += realInput[t] * Math.cos(angle);
      im += realInput[t] * Math.sin(angle);
    }
    out.push({ re, im });
  }
  return out;
}
export function periodogram(xs) {
  assertSeries(xs);
  const m = mean(xs);
  const centered = xs.map((v) => v - m);
  let size = 1;
  while (size < centered.length) {
    size *= 2;
  }
  const padded = centered.concat(new Array(size - centered.length).fill(0));
  const spectrum = fft(padded);
  const rows = [];
  for (let k = 0; k <= size / 2; k++) {
    const power = (spectrum[k].re ** 2 + spectrum[k].im ** 2) / xs.length;
    const row = {};
    row.frequency = k / size;
    row.period = k === 0 ? Infinity : size / k;
    row.power = power;
    row.magnitude = Math.sqrt(spectrum[k].re ** 2 + spectrum[k].im ** 2);
    rows.push(row);
  }
  return rows;
}
export function dominantPeriods(xs, topK = 3) {
  const rows = periodogram(xs).filter((r) => r.frequency > 0);
  rows.sort((a, b) => b.power - a.power);
  return rows.slice(0, topK);
}
export function spectralEntropy(xs) {
  const rows = periodogram(xs).filter((r) => r.frequency > 0);
  let total = 0;
  for (const row of rows) {
    total += row.power;
  }
  if (total === 0) {
    return 0;
  }
  let entropy = 0;
  for (const row of rows) {
    const p = row.power / total;
    if (p > 0) {
      entropy -= p * Math.log(p);
    }
  }
  return entropy / Math.log(rows.length);
}
export function lagFeatures(xs, lags) {
  assertSeries(xs);
  const maxLag = Math.max(...lags);
  const rows = [];
  const targets = [];
  for (let t = maxLag; t < xs.length; t++) {
    const row = [];
    for (const lag of lags) {
      row.push(xs[t - lag]);
    }
    rows.push(row);
    targets.push(xs[t]);
  }
  const result = {};
  result.X = rows;
  result.y = targets;
  result.lags = lags.slice();
  result.startIndex = maxLag;
  return result;
}
export function rollingFeatures(xs, windows) {
  assertSeries(xs);
  const maxWindow = Math.max(...windows);
  const rows = [];
  const targets = [];
  for (let t = maxWindow; t < xs.length; t++) {
    const row = [];
    for (const w of windows) {
      const slice = xs.slice(t - w, t);
      row.push(mean(slice));
      row.push(std(slice));
      row.push(minValue(slice));
      row.push(maxValue(slice));
      row.push(slice[slice.length - 1] - slice[0]);
    }
    rows.push(row);
    targets.push(xs[t]);
  }
  const names = [];
  for (const w of windows) {
    names.push("mean" + w);
    names.push("std" + w);
    names.push("min" + w);
    names.push("max" + w);
    names.push("rangeChange" + w);
  }
  const result = {};
  result.X = rows;
  result.y = targets;
  result.names = names;
  result.startIndex = maxWindow;
  return result;
}
export function supervisedMatrix(xs, opts = {}) {
  assertSeries(xs);
  const lags = opts.lags ?? [1, 2, 3, 7];
  const windows = opts.windows ?? [3, 7];
  const period = opts.period ?? 0;
  const maxLag = Math.max(...lags, ...windows, period);
  const rows = [];
  const targets = [];
  const names = [];
  for (const lag of lags) {
    names.push("lag" + lag);
  }
  for (const w of windows) {
    names.push("rollingMean" + w);
    names.push("rollingStd" + w);
  }
  if (period > 0) {
    names.push("seasonalLag");
    names.push("sinSeason");
    names.push("cosSeason");
  }
  names.push("trendIndex");
  names.push("diff1");
  for (let t = maxLag; t < xs.length; t++) {
    const row = [];
    for (const lag of lags) {
      row.push(xs[t - lag]);
    }
    for (const w of windows) {
      const slice = xs.slice(t - w, t);
      row.push(mean(slice));
      row.push(std(slice));
    }
    if (period > 0) {
      row.push(xs[t - period]);
      row.push(Math.sin((2 * Math.PI * t) / period));
      row.push(Math.cos((2 * Math.PI * t) / period));
    }
    row.push(t);
    row.push(xs[t - 1] - xs[t - 2]);
    rows.push(row);
    targets.push(xs[t]);
  }
  const result = {};
  result.X = rows;
  result.y = targets;
  result.names = names;
  result.startIndex = maxLag;
  return result;
}
export function zeroCrossingRate(xs) {
  assertSeries(xs);
  const m = mean(xs);
  let crossings = 0;
  for (let i = 1; i < xs.length; i++) {
    if ((xs[i - 1] - m) * (xs[i] - m) < 0) {
      crossings += 1;
    }
  }
  return crossings / Math.max(xs.length - 1, 1);
}
export function peakCount(xs) {
  assertSeries(xs);
  let count = 0;
  const indices = [];
  for (let i = 1; i < xs.length - 1; i++) {
    if (xs[i] > xs[i - 1] && xs[i] > xs[i + 1]) {
      count += 1;
      indices.push(i);
    }
  }
  const result = {};
  result.count = count;
  result.indices = indices;
  return result;
}
export function troughCount(xs) {
  assertSeries(xs);
  let count = 0;
  const indices = [];
  for (let i = 1; i < xs.length - 1; i++) {
    if (xs[i] < xs[i - 1] && xs[i] < xs[i + 1]) {
      count += 1;
      indices.push(i);
    }
  }
  const result = {};
  result.count = count;
  result.indices = indices;
  return result;
}
export function longestRunAboveMean(xs) {
  const m = mean(xs);
  let best = 0;
  let current = 0;
  for (const v of xs) {
    if (v > m) {
      current += 1;
      best = Math.max(best, current);
    } else {
      current = 0;
    }
  }
  return best;
}
export function longestRunBelowMean(xs) {
  const m = mean(xs);
  let best = 0;
  let current = 0;
  for (const v of xs) {
    if (v < m) {
      current += 1;
      best = Math.max(best, current);
    } else {
      current = 0;
    }
  }
  return best;
}
export function entropyLite(xs, bins = 10) {
  assertSeries(xs);
  assertPositiveInt(bins, "bins");
  const lo = minValue(xs);
  const hi = maxValue(xs);
  if (lo === hi) {
    return 0;
  }
  const counts = new Array(bins).fill(0);
  for (const v of xs) {
    let idx = Math.floor(((v - lo) / (hi - lo)) * bins);
    if (idx >= bins) {
      idx = bins - 1;
    }
    counts[idx] += 1;
  }
  let entropy = 0;
  for (const c of counts) {
    if (c > 0) {
      const p = c / xs.length;
      entropy -= p * Math.log2(p);
    }
  }
  return entropy;
}
export function approximateEntropyLite(xs, m = 2, rRatio = 0.2) {
  assertSeries(xs);
  const r = rRatio * std(xs);
  function phi(mm) {
    const templates = [];
    for (let i = 0; i + mm <= xs.length; i++) {
      templates.push(xs.slice(i, i + mm));
    }
    let total = 0;
    for (let i = 0; i < templates.length; i++) {
      let matches = 0;
      for (let j = 0; j < templates.length; j++) {
        let ok = true;
        for (let k = 0; k < mm; k++) {
          if (Math.abs(templates[i][k] - templates[j][k]) > r) {
            ok = false;
            break;
          }
        }
        if (ok) {
          matches += 1;
        }
      }
      total += Math.log(matches / templates.length);
    }
    return total / templates.length;
  }
  return phi(m) - phi(m + 1);
}
export function extractFeatures(xs, opts = {}) {
  assertSeries(xs);
  const period = opts.period ?? 7;
  const acfVals = acf(xs, Math.min(10, xs.length - 1));
  const pacfVals = pacf(xs, Math.min(5, xs.length - 2));
  const trend = linearTrend(xs);
  const diffs = difference(xs, 1, 1);
  const features = {};
  features.length = xs.length;
  features.mean = mean(xs);
  features.median = median(xs);
  features.std = std(xs);
  features.variance = variance(xs);
  features.min = minValue(xs);
  features.max = maxValue(xs);
  features.range = features.max - features.min;
  features.q1 = quantile(xs, 0.25);
  features.q3 = quantile(xs, 0.75);
  features.iqr = features.q3 - features.q1;
  features.mad = mad(xs);
  features.skewness = skewness(xs);
  features.kurtosis = kurtosis(xs);
  features.trendSlope = trend.slope;
  features.trendIntercept = trend.intercept;
  features.trendStrength = trendStrength(xs);
  features.seasonalStrength = period > 1 ? seasonalStrength(xs, period) : 0;
  features.diffMean = mean(diffs);
  features.diffStd = std(diffs);
  features.zeroCrossingRate = zeroCrossingRate(xs);
  features.peakCount = peakCount(xs).count;
  features.troughCount = troughCount(xs).count;
  features.longestAboveMean = longestRunAboveMean(xs);
  features.longestBelowMean = longestRunBelowMean(xs);
  features.entropy = entropyLite(xs);
  features.spectralEntropy = spectralEntropy(xs);
  features.lastValue = xs[xs.length - 1];
  features.firstValue = xs[0];
  features.change = features.lastValue - features.firstValue;
  for (let lag = 1; lag < acfVals.length; lag++) {
    features["acf" + lag] = acfVals[lag];
  }
  for (let lag = 1; lag < pacfVals.length; lag++) {
    features["pacf" + lag] = pacfVals[lag];
  }
  const dominant = dominantPeriods(xs, 1);
  features.dominantPeriod = dominant.length > 0 ? dominant[0].period : 0;
  features.dominantPower = dominant.length > 0 ? dominant[0].power : 0;
  return features;
}
export function featureVector(xs, opts = {}) {
  const features = extractFeatures(xs, opts);
  const names = Object.keys(features).sort();
  const values = names.map((name) => features[name]);
  const result = {};
  result.names = names;
  result.values = values;
  result.features = features;
  return result;
}
export function calendarFeatures(timestamps, period = 7) {
  const rows = [];
  for (let i = 0; i < timestamps.length; i++) {
    const t = timestamps[i];
    const row = {};
    row.index = i;
    row.sinPeriod = Math.sin((2 * Math.PI * i) / period);
    row.cosPeriod = Math.cos((2 * Math.PI * i) / period);
    if (typeof t === "number") {
      const date = new Date(t);
      row.dayOfWeek = date.getUTCDay();
      row.dayOfMonth = date.getUTCDate();
      row.month = date.getUTCMonth() + 1;
      row.isWeekend = row.dayOfWeek === 0 || row.dayOfWeek === 6 ? 1 : 0;
    }
    rows.push(row);
  }
  return rows;
}
export function rollingFeatureSeries(xs, window) {
  assertSeries(xs);
  assertPositiveInt(window, "window");
  const means = rollingMean(xs, window);
  const stds = rollingStd(xs, window);
  const rows = [];
  for (let i = 0; i < xs.length; i++) {
    const row = {};
    row.index = i;
    row.value = xs[i];
    row.rollingMean = means[i];
    row.rollingStd = stds[i];
    row.deviation = means[i] === null ? null : xs[i] - means[i];
    rows.push(row);
  }
  return rows;
}
