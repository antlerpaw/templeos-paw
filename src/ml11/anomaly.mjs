import { assertSeries, mean, median, std, mad, quantile, Rng } from "./core.mjs";
import { stlLite } from "./decomposition.mjs";
import { rollingMean, rollingStd } from "./transforms.mjs";
function toResult(scores, threshold, method) {
  const indices = [];
  const flags = [];
  for (let i = 0; i < scores.length; i++) {
    const flag = scores[i] > threshold;
    flags.push(flag);
    if (flag) {
      indices.push(i);
    }
  }
  const result = {};
  result.scores = scores;
  result.flags = flags;
  result.indices = indices;
  result.threshold = threshold;
  result.method = method;
  result.count = indices.length;
  return result;
}
export function zscoreAnomalies(xs, threshold = 3) {
  assertSeries(xs);
  const m = mean(xs);
  const s = std(xs);
  const scores = xs.map((v) => (s === 0 ? 0 : Math.abs(v - m) / s));
  return toResult(scores, threshold, "zscore");
}
export function modifiedZscoreAnomalies(xs, threshold = 3.5) {
  assertSeries(xs);
  const med = median(xs);
  const m = mad(xs);
  const scores = xs.map((v) => {
    if (m === 0) {
      return v === med ? 0 : Infinity;
    }
    return Math.abs((0.6745 * (v - med)) / m);
  });
  return toResult(scores, threshold, "modified-zscore");
}
export function iqrAnomalies(xs, k = 1.5) {
  assertSeries(xs);
  const q1 = quantile(xs, 0.25);
  const q3 = quantile(xs, 0.75);
  const spread = q3 - q1;
  const lo = q1 - k * spread;
  const hi = q3 + k * spread;
  const scores = xs.map((v) => {
    if (v < lo) {
      return lo - v;
    }
    if (v > hi) {
      return v - hi;
    }
    return 0;
  });
  const result = toResult(scores, 0, "iqr");
  result.lowerBound = lo;
  result.upperBound = hi;
  result.q1 = q1;
  result.q3 = q3;
  return result;
}
export function rollingZscoreAnomalies(xs, window = 20, threshold = 3) {
  assertSeries(xs);
  const means = rollingMean(xs, window);
  const stds = rollingStd(xs, window);
  const scores = [];
  for (let i = 0; i < xs.length; i++) {
    if (means[i] === null || stds[i] === null || stds[i] === 0) {
      scores.push(0);
    } else {
      scores.push(Math.abs(xs[i] - means[i]) / stds[i]);
    }
  }
  return toResult(scores, threshold, "rolling-zscore");
}
export function residualAnomalies(xs, fitted, threshold = 3) {
  assertSeries(xs);
  assertSeries(fitted, "fitted");
  const resid = xs.map((v, i) => v - fitted[i]);
  const m = mean(resid);
  const s = std(resid);
  const scores = resid.map((v) => (s === 0 ? 0 : Math.abs(v - m) / s));
  const result = toResult(scores, threshold, "residual");
  result.residuals = resid;
  return result;
}
export function stlAnomalies(xs, period, threshold = 3) {
  assertSeries(xs);
  const dec = stlLite(xs, period);
  const resid = dec.remainder;
  const med = median(resid);
  const m = mad(resid);
  const scores = resid.map((v) => {
    if (m === 0) {
      return Math.abs(v - med);
    }
    return Math.abs((0.6745 * (v - med)) / m);
  });
  const result = toResult(scores, threshold, "stl-residual");
  result.decomposition = dec;
  result.residuals = resid;
  return result;
}
export function ewmaAnomalies(xs, alpha = 0.2, threshold = 3) {
  assertSeries(xs);
  let level = xs[0];
  let varianceEst = 0;
  const scores = [0];
  for (let i = 1; i < xs.length; i++) {
    const err = xs[i] - level;
    varianceEst = alpha * err * err + (1 - alpha) * varianceEst;
    const sigma = Math.sqrt(varianceEst) || 1e-9;
    scores.push(Math.abs(err) / sigma);
    level = alpha * xs[i] + (1 - alpha) * level;
  }
  return toResult(scores, threshold, "ewma");
}
export function isolationLiteScores(xs, opts = {}) {
  assertSeries(xs);
  const trees = opts.trees ?? 50;
  const subsample = Math.min(opts.subsample ?? 64, xs.length);
  const seed = opts.seed ?? 42;
  const rng = new Rng(seed);
  const pathSums = new Array(xs.length).fill(0);
  for (let t = 0; t < trees; t++) {
    const idx = [];
    const pool = xs.map((v, i) => i);
    const shuffled = rng.shuffle(pool);
    for (let i = 0; i < subsample; i++) {
      idx.push(shuffled[i]);
    }
    const sampleValues = idx.map((i) => xs[i]);
    const tree = buildIsolationTree(sampleValues, 0, Math.ceil(Math.log2(Math.max(subsample, 2))), rng);
    for (let i = 0; i < xs.length; i++) {
      pathSums[i] += isolationPathLength(tree, xs[i], 0);
    }
  }
  const avgPath = pathSums.map((v) => v / trees);
  const c = averagePathLength(subsample);
  const scores = avgPath.map((p) => Math.pow(2, -p / c));
  return scores;
}
function buildIsolationTree(values, depth, maxDepth, rng) {
  const node = {};
  node.size = values.length;
  node.split = null;
  node.left = null;
  node.right = null;
  if (values.length <= 1 || depth >= maxDepth) {
    return node;
  }
  let lo = values[0];
  let hi = values[0];
  for (const v of values) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  if (lo === hi) {
    return node;
  }
  const split = rng.uniform(lo, hi);
  const leftVals = values.filter((v) => v < split);
  const rightVals = values.filter((v) => v >= split);
  if (leftVals.length === 0 || rightVals.length === 0) {
    return node;
  }
  node.split = split;
  node.left = buildIsolationTree(leftVals, depth + 1, maxDepth, rng);
  node.right = buildIsolationTree(rightVals, depth + 1, maxDepth, rng);
  return node;
}
function isolationPathLength(node, value, depth) {
  if (node.split === null) {
    return depth + averagePathLength(node.size);
  }
  if (value < node.split) {
    return isolationPathLength(node.left, value, depth + 1);
  }
  return isolationPathLength(node.right, value, depth + 1);
}
function averagePathLength(n) {
  if (n <= 1) {
    return 0;
  }
  const euler = 0.5772156649;
  return 2 * (Math.log(n - 1) + euler) - (2 * (n - 1)) / n;
}
export function isolationAnomalies(xs, threshold = 0.65, opts = {}) {
  const scores = isolationLiteScores(xs, opts);
  return toResult(scores, threshold, "isolation-lite");
}
export function hampelFilter(xs, window = 7, threshold = 3) {
  assertSeries(xs);
  const half = Math.floor(window / 2);
  const cleaned = xs.slice();
  const scores = new Array(xs.length).fill(0);
  const indices = [];
  for (let i = 0; i < xs.length; i++) {
    const start = Math.max(0, i - half);
    const end = Math.min(xs.length, i + half + 1);
    const slice = xs.slice(start, end);
    const med = median(slice);
    const m = mad(slice);
    let score = 0;
    if (m > 0) {
      score = Math.abs(xs[i] - med) / (1.4826 * m);
    } else if (xs[i] !== med) {
      score = Infinity;
    }
    scores[i] = score;
    if (score > threshold) {
      cleaned[i] = med;
      indices.push(i);
    }
  }
  const result = {};
  result.cleaned = cleaned;
  result.scores = scores;
  result.indices = indices;
  result.method = "hampel";
  return result;
}
export function detectAnomalies(xs, opts = {}) {
  const method = opts.method ?? "modified-zscore";
  if (method === "zscore") {
    return zscoreAnomalies(xs, opts.threshold ?? 3);
  }
  if (method === "iqr") {
    return iqrAnomalies(xs, opts.k ?? 1.5);
  }
  if (method === "rolling") {
    return rollingZscoreAnomalies(xs, opts.window ?? 20, opts.threshold ?? 3);
  }
  if (method === "stl") {
    return stlAnomalies(xs, opts.period ?? 7, opts.threshold ?? 3);
  }
  if (method === "ewma") {
    return ewmaAnomalies(xs, opts.alpha ?? 0.2, opts.threshold ?? 3);
  }
  if (method === "isolation") {
    return isolationAnomalies(xs, opts.threshold ?? 0.65, opts);
  }
  return modifiedZscoreAnomalies(xs, opts.threshold ?? 3.5);
}
export function contextualAnomalies(xs, period, threshold = 3) {
  assertSeries(xs);
  const scores = new Array(xs.length).fill(0);
  for (let j = 0; j < period; j++) {
    const vals = [];
    const idx = [];
    for (let i = j; i < xs.length; i += period) {
      vals.push(xs[i]);
      idx.push(i);
    }
    const med = median(vals);
    const m = mad(vals);
    for (let k = 0; k < idx.length; k++) {
      if (m === 0) {
        scores[idx[k]] = Math.abs(vals[k] - med);
      } else {
        scores[idx[k]] = Math.abs((0.6745 * (vals[k] - med)) / m);
      }
    }
  }
  return toResult(scores, threshold, "contextual-seasonal");
}
export function collectiveAnomalies(xs, window = 5, threshold = 3) {
  assertSeries(xs);
  const means = rollingMean(xs, window);
  const valid = means.filter((v) => v !== null);
  const m = mean(valid);
  const s = std(valid);
  const scores = means.map((v) => {
    if (v === null || s === 0) {
      return 0;
    }
    return Math.abs(v - m) / s;
  });
  return toResult(scores, threshold, "collective-rolling-mean");
}
