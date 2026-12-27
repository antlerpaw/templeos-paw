// Descriptive statistics, robust estimators and score transforms.
import { assertMatrix, columnMeans, covarianceMatrix } from "./linalg.mjs";

export function sum(values) {
  let total = 0;
  for (const v of values) total += v;
  return total;
}

export function mean(values) {
  if (values.length === 0) throw new RangeError("mean of empty array");
  return sum(values) / values.length;
}

export function variance(values, sample = true) {
  if (values.length === 0) throw new RangeError("variance of empty array");
  const m = mean(values);
  let total = 0;
  for (const v of values) total += (v - m) * (v - m);
  const denom = sample ? Math.max(1, values.length - 1) : values.length;
  return total / denom;
}

export function sd(values, sample = true) {
  return Math.sqrt(variance(values, sample));
}

export function sortedCopy(values) {
  return values.slice().sort((a, b) => a - b);
}

export function quantile(values, q) {
  if (values.length === 0) throw new RangeError("quantile of empty array");
  if (q < 0 || q > 1) throw new RangeError("q must lie in [0, 1]");
  const sorted = sortedCopy(values);
  if (sorted.length === 1) return sorted[0];
  const position = q * (sorted.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const fraction = position - lower;
  return sorted[lower] * (1 - fraction) + sorted[upper] * fraction;
}

export function median(values) {
  return quantile(values, 0.5);
}

export function mad(values, consistency = 1.4826) {
  const center = median(values);
  const deviations = values.map((v) => Math.abs(v - center));
  return consistency * median(deviations);
}

export function iqr(values) {
  return quantile(values, 0.75) - quantile(values, 0.25);
}

export function trimmedMean(values, proportion = 0.1) {
  const sorted = sortedCopy(values);
  const cut = Math.floor(sorted.length * proportion);
  const kept = sorted.slice(cut, sorted.length - cut || undefined);
  return mean(kept.length ? kept : sorted);
}

export function winsorize(values, proportion = 0.05) {
  const low = quantile(values, proportion);
  const high = quantile(values, 1 - proportion);
  return values.map((v) => Math.min(high, Math.max(low, v)));
}

export function skewness(values) {
  const m = mean(values);
  const s = sd(values, false);
  if (s === 0) return 0;
  let total = 0;
  for (const v of values) total += Math.pow((v - m) / s, 3);
  return total / values.length;
}

export function kurtosis(values, excess = true) {
  const m = mean(values);
  const s = sd(values, false);
  if (s === 0) return 0;
  let total = 0;
  for (const v of values) total += Math.pow((v - m) / s, 4);
  const raw = total / values.length;
  return excess ? raw - 3 : raw;
}

export function moments(values, order = 4) {
  const m = mean(values);
  const out = [];
  for (let k = 1; k <= order; k++) {
    let total = 0;
    for (const v of values) total += Math.pow(v - m, k);
    out.push(total / values.length);
  }
  return out;
}

export function minMax(values) {
  let low = Infinity;
  let high = -Infinity;
  for (const v of values) {
    if (v < low) low = v;
    if (v > high) high = v;
  }
  return { min: low, max: high, range: high - low };
}

export function ranks(values, averageTies = true) {
  const order = values
    .map((value, index) => ({ value, index }))
    .sort((a, b) => a.value - b.value);
  const out = new Array(values.length);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1].value === order[i].value) {
      j += 1;
    }
    const rank = averageTies ? (i + j) / 2 + 1 : i + 1;
    for (let k = i; k <= j; k++) out[order[k].index] = rank;
    i = j + 1;
  }
  return out;
}

export function percentileRanks(values) {
  const r = ranks(values);
  return r.map((rank) => (rank - 0.5) / values.length);
}

export function ecdfValue(sortedValues, x) {
  let low = 0;
  let high = sortedValues.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sortedValues[mid] <= x) low = mid + 1;
    else high = mid;
  }
  return low / sortedValues.length;
}

export function erf(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t -
      0.284496736) *
      t +
      0.254829592) *
      t *
      Math.exp(-ax * ax);
  return sign * y;
}

export function normalPdf(x, meanValue = 0, sdValue = 1) {
  const z = (x - meanValue) / sdValue;
  return Math.exp(-0.5 * z * z) / (sdValue * Math.sqrt(2 * Math.PI));
}

export function normalCdf(x, meanValue = 0, sdValue = 1) {
  return 0.5 * (1 + erf((x - meanValue) / (sdValue * Math.SQRT2)));
}

export function normalQuantile(p) {
  if (p <= 0 || p >= 1) throw new RangeError("p must lie in (0, 1)");
  // Acklam's rational approximation, refined by one Newton step.
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
    1.383577518672690e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
    6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996,
    3.754408661907416];
  const pLow = 0.02425;
  let x;
  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (p <= 1 - pLow) {
    const q = p - 0.5;
    const r = q * q;
    x = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const error = normalCdf(x) - p;
  return x - error / Math.max(normalPdf(x), 1e-12);
}

export function chiSquareCdfApprox(x, df) {
  // Wilson-Hilferty transform.
  if (x <= 0) return 0;
  const z =
    (Math.pow(x / df, 1 / 3) - (1 - 2 / (9 * df))) /
    Math.sqrt(2 / (9 * df));
  return normalCdf(z);
}

export function pearson(a, b) {
  const ma = mean(a);
  const mb = mean(b);
  let numerator = 0;
  let denomA = 0;
  let denomB = 0;
  for (let i = 0; i < a.length; i++) {
    numerator += (a[i] - ma) * (b[i] - mb);
    denomA += (a[i] - ma) * (a[i] - ma);
    denomB += (b[i] - mb) * (b[i] - mb);
  }
  const denom = Math.sqrt(denomA * denomB);
  return denom === 0 ? 0 : numerator / denom;
}

export function spearman(a, b) {
  return pearson(ranks(a), ranks(b));
}

export function kendallTau(a, b) {
  let concordant = 0;
  let discordant = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = i + 1; j < a.length; j++) {
      const sign = Math.sign(a[i] - a[j]) * Math.sign(b[i] - b[j]);
      if (sign > 0) concordant += 1;
      else if (sign < 0) discordant += 1;
    }
  }
  const total = concordant + discordant;
  return total === 0 ? 0 : (concordant - discordant) / total;
}

export function histogram(values, bins = 10) {
  const { min, max } = minMax(values);
  const width = max === min ? 1 : (max - min) / bins;
  const counts = new Array(bins).fill(0);
  for (const v of values) {
    let index = Math.floor((v - min) / width);
    if (index >= bins) index = bins - 1;
    if (index < 0) index = 0;
    counts[index] += 1;
  }
  const edges = [];
  for (let i = 0; i <= bins; i++) edges.push(min + i * width);
  return { counts, edges, width, min, max };
}

export function kdeDensity(values, x, bandwidth = null) {
  const h = bandwidth ?? Math.max(1e-9, 1.06 * (sd(values) || 1) *
    Math.pow(values.length, -0.2));
  let total = 0;
  for (const v of values) total += normalPdf((x - v) / h);
  return total / (values.length * h);
}

export function entropyFromCounts(counts) {
  const total = sum(counts);
  if (total === 0) return 0;
  let entropy = 0;
  for (const count of counts) {
    if (count === 0) continue;
    const p = count / total;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

export function columnStats(X) {
  const { dim } = assertMatrix(X);
  const stats = [];
  for (let j = 0; j < dim; j++) {
    const column = X.map((row) => row[j]);
    stats.push({
      mean: mean(column),
      sd: sd(column),
      median: median(column),
      mad: mad(column),
      min: Math.min(...column),
      max: Math.max(...column),
      q1: quantile(column, 0.25),
      q3: quantile(column, 0.75),
      skewness: skewness(column),
      kurtosis: kurtosis(column),
    });
  }
  return stats;
}

export function robustLocationScale(X) {
  const { dim } = assertMatrix(X);
  const location = [];
  const scale = [];
  for (let j = 0; j < dim; j++) {
    const column = X.map((row) => row[j]);
    location.push(median(column));
    const spread = mad(column);
    scale.push(spread > 0 ? spread : sd(column) || 1);
  }
  return { location, scale };
}

export function robustStandardize(X, location = null, scale = null) {
  const fitted = location && scale ? { location, scale } : robustLocationScale(X);
  return X.map((row) =>
    row.map((v, j) => (v - fitted.location[j]) / (fitted.scale[j] || 1)),
  );
}

export function ledoitWolfShrinkage(X) {
  // Simplified Ledoit-Wolf style shrinkage intensity estimate.
  const { n, dim } = assertMatrix(X);
  const means = columnMeans(X);
  const cov = covarianceMatrix(X, means);
  let targetScale = 0;
  for (let i = 0; i < dim; i++) targetScale += cov[i][i];
  targetScale /= dim;
  let distanceSq = 0;
  for (let i = 0; i < dim; i++) {
    for (let j = 0; j < dim; j++) {
      const target = i === j ? targetScale : 0;
      distanceSq += (cov[i][j] - target) * (cov[i][j] - target);
    }
  }
  let varianceSum = 0;
  for (const row of X) {
    for (let i = 0; i < dim; i++) {
      for (let j = 0; j < dim; j++) {
        const product = (row[i] - means[i]) * (row[j] - means[j]);
        varianceSum += (product - cov[i][j]) * (product - cov[i][j]);
      }
    }
  }
  varianceSum /= n * n;
  if (distanceSq === 0) return 1;
  return Math.min(1, Math.max(0, varianceSum / distanceSq));
}

export function zScores(values) {
  const m = mean(values);
  const s = sd(values) || 1;
  return values.map((v) => (v - m) / s);
}

export function robustZScores(values) {
  const center = median(values);
  const spread = mad(values) || sd(values) || 1;
  return values.map((v) => (v - center) / spread);
}

export function minMaxNormalize(values) {
  const { min, max } = minMax(values);
  const range = max - min || 1;
  return values.map((v) => (v - min) / range);
}

export function sigmoidScores(values, center = null, scale = null) {
  const c = center ?? median(values);
  const s = scale ?? (mad(values) || sd(values) || 1);
  return values.map((v) => 1 / (1 + Math.exp(-(v - c) / s)));
}

export function contaminationThreshold(scores, contamination = 0.1) {
  if (contamination <= 0 || contamination >= 1) {
    throw new RangeError("contamination must lie in (0, 1)");
  }
  return quantile(scores, 1 - contamination);
}

export function labelsFromScores(scores, threshold) {
  return scores.map((score) => (score >= threshold ? 1 : 0));
}

export function describeScores(scores) {
  return {
    n: scores.length,
    mean: mean(scores),
    sd: sd(scores),
    median: median(scores),
    min: Math.min(...scores),
    max: Math.max(...scores),
    q90: quantile(scores, 0.9),
    q95: quantile(scores, 0.95),
    q99: quantile(scores, 0.99),
  };
}
