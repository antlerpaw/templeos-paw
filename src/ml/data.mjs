import { ensureRng } from "./rng.mjs";

export function xorDataset() {
  return {
    X: [[0, 0], [0, 1], [1, 0], [1, 1]],
    y: [0, 1, 1, 0],
  };
}
export function andDataset() {
  return { X: [[0, 0], [0, 1], [1, 0], [1, 1]], y: [0, 0, 0, 1] };
}
export function orDataset() {
  return { X: [[0, 0], [0, 1], [1, 0], [1, 1]], y: [0, 1, 1, 1] };
}
export function spiralDataset(samplesPerClass = 100, classes = 3, options = {}) {
  const rng = ensureRng(options.seed ?? 42);
  const noise = options.noise ?? 0.15;
  const turns = options.turns ?? 1.6;
  const X = [];
  const y = [];
  for (let c = 0; c < classes; c++) {
    for (let i = 0; i < samplesPerClass; i++) {
      const t = i / Math.max(1, samplesPerClass - 1);
      const angle = turns * 2 * Math.PI * t + (c * 2 * Math.PI) / classes;
      const radius = 0.15 + 0.85 * t;
      const jitter = rng.gaussian(0, noise * 0.12);
      const angleJitter = rng.gaussian(0, noise * 0.25);
      X.push([
        (radius + jitter) * Math.cos(angle + angleJitter),
        (radius + jitter) * Math.sin(angle + angleJitter),
      ]);
      y.push(c);
    }
  }
  const order = rng.permutation(X.length);
  return { X: order.map((i) => X[i]), y: order.map((i) => y[i]) };
}
export function moonsDataset(samples = 200, options = {}) {
  const rng = ensureRng(options.seed ?? 42);
  const noise = options.noise ?? 0.08;
  const X = [];
  const y = [];
  const half = Math.floor(samples / 2);
  for (let i = 0; i < half; i++) {
    const angle = Math.PI * (i / Math.max(1, half - 1));
    X.push([
      Math.cos(angle) + rng.gaussian(0, noise),
      Math.sin(angle) + rng.gaussian(0, noise),
    ]);
    y.push(0);
  }
  for (let i = 0; i < samples - half; i++) {
    const angle = Math.PI * (i / Math.max(1, samples - half - 1));
    X.push([
      1 - Math.cos(angle) + rng.gaussian(0, noise),
      0.5 - Math.sin(angle) + rng.gaussian(0, noise),
    ]);
    y.push(1);
  }
  const order = rng.permutation(X.length);
  return { X: order.map((i) => X[i]), y: order.map((i) => y[i]) };
}
export function blobsDataset(samplesPerClass = 60, centers = [[-2, -2], [2, 2], [2, -2]], options = {}) {
  const rng = ensureRng(options.seed ?? 42);
  const std = options.std ?? 0.7;
  const X = [];
  const y = [];
  centers.forEach((center, label) => {
    for (let i = 0; i < samplesPerClass; i++) {
      X.push(center.map((c) => c + rng.gaussian(0, std)));
      y.push(label);
    }
  });
  const order = rng.permutation(X.length);
  return { X: order.map((i) => X[i]), y: order.map((i) => y[i]) };
}
export function circlesDataset(samples = 200, options = {}) {
  const rng = ensureRng(options.seed ?? 42);
  const noise = options.noise ?? 0.05;
  const factor = options.factor ?? 0.45;
  const X = [];
  const y = [];
  const half = Math.floor(samples / 2);
  for (let i = 0; i < half; i++) {
    const angle = (2 * Math.PI * i) / half;
    X.push([Math.cos(angle) + rng.gaussian(0, noise), Math.sin(angle) + rng.gaussian(0, noise)]);
    y.push(0);
  }
  for (let i = 0; i < samples - half; i++) {
    const angle = (2 * Math.PI * i) / (samples - half);
    X.push([
      factor * Math.cos(angle) + rng.gaussian(0, noise),
      factor * Math.sin(angle) + rng.gaussian(0, noise),
    ]);
    y.push(1);
  }
  const order = rng.permutation(X.length);
  return { X: order.map((i) => X[i]), y: order.map((i) => y[i]) };
}
export function syntheticClassification(samples = 300, features = 5, classes = 3, options = {}) {
  const rng = ensureRng(options.seed ?? 42);
  const separation = options.separation ?? 1.6;
  const informative = Math.min(features, options.informative ?? features);
  const centers = [];
  for (let c = 0; c < classes; c++) {
    const center = new Array(features).fill(0);
    for (let j = 0; j < informative; j++) center[j] = rng.gaussian(0, separation);
    centers.push(center);
  }
  const X = [];
  const y = [];
  for (let i = 0; i < samples; i++) {
    const label = i % classes;
    const row = centers[label].map((center) => center + rng.gaussian(0, 1));
    X.push(row);
    y.push(label);
  }
  const order = rng.permutation(samples);
  return { X: order.map((i) => X[i]), y: order.map((i) => y[i]), centers };
}
export function syntheticRegression(samples = 200, features = 4, options = {}) {
  const rng = ensureRng(options.seed ?? 42);
  const noise = options.noise ?? 0.3;
  const coefficients = Array.from({ length: features }, () => rng.gaussian(0, 1.5));
  const intercept = rng.gaussian(0, 0.5);
  const X = [];
  const y = [];
  for (let i = 0; i < samples; i++) {
    const row = Array.from({ length: features }, () => rng.gaussian(0, 1));
    let target = intercept + rng.gaussian(0, noise);
    for (let j = 0; j < features; j++) target += row[j] * coefficients[j];
    X.push(row);
    y.push(target);
  }
  return { X, y, coefficients, intercept };
}
export function sineRegression(samples = 120, options = {}) {
  const rng = ensureRng(options.seed ?? 42);
  const noise = options.noise ?? 0.05;
  const X = [];
  const y = [];
  for (let i = 0; i < samples; i++) {
    const x = rng.range(-Math.PI, Math.PI);
    X.push([x]);
    y.push(Math.sin(x) + 0.3 * Math.cos(2 * x) + rng.gaussian(0, noise));
  }
  return { X, y };
}
export function trainTestSplit(X, y, options = {}) {
  const testRatio = options.testRatio ?? 0.25;
  if (testRatio <= 0 || testRatio >= 1) throw new RangeError("testRatio in (0,1)");
  if (X.length !== y.length) throw new RangeError("X/y length mismatch");
  const rng = ensureRng(options.seed ?? 42);
  let order;
  if (options.stratify) {
    const byClass = new Map();
    y.forEach((label, index) => {
      if (!byClass.has(label)) byClass.set(label, []);
      byClass.get(label).push(index);
    });
    order = [];
    const testIndices = [];
    for (const indices of byClass.values()) {
      const shuffled = rng.shuffle(indices);
      const testCount = Math.max(1, Math.round(indices.length * testRatio));
      testIndices.push(...shuffled.slice(0, testCount));
      order.push(...shuffled.slice(testCount));
    }
    return {
      XTrain: order.map((i) => X[i]),
      yTrain: order.map((i) => y[i]),
      XTest: testIndices.map((i) => X[i]),
      yTest: testIndices.map((i) => y[i]),
    };
  }
  order = rng.permutation(X.length);
  const testCount = Math.round(X.length * testRatio);
  const testIndices = order.slice(0, testCount);
  const trainIndices = order.slice(testCount);
  return {
    XTrain: trainIndices.map((i) => X[i]),
    yTrain: trainIndices.map((i) => y[i]),
    XTest: testIndices.map((i) => X[i]),
    yTest: testIndices.map((i) => y[i]),
  };
}
export function kFoldIndices(n, folds = 5, seed = 42) {
  if (folds < 2 || folds > n) throw new RangeError("folds must lie in [2,n]");
  const rng = ensureRng(seed);
  const order = rng.permutation(n);
  const result = [];
  const baseSize = Math.floor(n / folds);
  const remainder = n % folds;
  let start = 0;
  for (let fold = 0; fold < folds; fold++) {
    const size = baseSize + (fold < remainder ? 1 : 0);
    const test = order.slice(start, start + size);
    const testSet = new Set(test);
    const train = order.filter((i) => !testSet.has(i));
    result.push({ train, test });
    start += size;
  }
  return result;
}
export function batchIterator(X, y, options = {}) {
  const batchSize = options.batchSize ?? 32;
  const shuffle = options.shuffle ?? true;
  const rng = ensureRng(options.seed ?? 42);
  const dropLast = options.dropLast ?? false;
  if (batchSize <= 0) throw new RangeError("batchSize must be positive");
  const order = shuffle ? rng.permutation(X.length) : X.map((_, i) => i);
  const batches = [];
  for (let start = 0; start < order.length; start += batchSize) {
    const indices = order.slice(start, start + batchSize);
    if (dropLast && indices.length < batchSize) continue;
    batches.push({
      indices,
      X: indices.map((i) => X[i]),
      y: y ? indices.map((i) => y[i]) : null,
    });
  }
  return batches;
}
export class StandardScaler {
  constructor() {
    this.mean = null;
    this.scale = null;
  }
  fit(X) {
    const features = X[0].length;
    this.mean = new Array(features).fill(0);
    for (const row of X) for (let j = 0; j < features; j++) this.mean[j] += row[j];
    for (let j = 0; j < features; j++) this.mean[j] /= X.length;
    const variance = new Array(features).fill(0);
    for (const row of X) {
      for (let j = 0; j < features; j++) variance[j] += (row[j] - this.mean[j]) ** 2;
    }
    this.scale = variance.map((v) => {
      const std = Math.sqrt(v / X.length);
      return std === 0 ? 1 : std;
    });
    return this;
  }
  transform(X) {
    if (!this.mean) throw new Error("scaler is not fitted");
    return X.map((row) => row.map((v, j) => (v - this.mean[j]) / this.scale[j]));
  }
  fitTransform(X) {
    return this.fit(X).transform(X);
  }
  inverseTransform(X) {
    if (!this.mean) throw new Error("scaler is not fitted");
    return X.map((row) => row.map((v, j) => v * this.scale[j] + this.mean[j]));
  }
}
export class MinMaxScaler {
  constructor(rangeMin = 0, rangeMax = 1) {
    this.rangeMin = rangeMin;
    this.rangeMax = rangeMax;
    this.min = null;
    this.max = null;
  }
  fit(X) {
    const features = X[0].length;
    this.min = new Array(features).fill(Infinity);
    this.max = new Array(features).fill(-Infinity);
    for (const row of X) {
      for (let j = 0; j < features; j++) {
        this.min[j] = Math.min(this.min[j], row[j]);
        this.max[j] = Math.max(this.max[j], row[j]);
      }
    }
    return this;
  }
  transform(X) {
    if (!this.min) throw new Error("scaler is not fitted");
    const span = this.rangeMax - this.rangeMin;
    return X.map((row) => row.map((v, j) => {
      const denom = this.max[j] - this.min[j] || 1;
      return this.rangeMin + ((v - this.min[j]) / denom) * span;
    }));
  }
  fitTransform(X) {
    return this.fit(X).transform(X);
  }
}
export function oneHot(labels, classes) {
  return labels.map((label) => {
    if (label < 0 || label >= classes) throw new RangeError("label out of range");
    const row = new Array(classes).fill(0);
    row[label] = 1;
    return row;
  });
}
export function labelEncode(values) {
  const classes = [...new Set(values)].sort();
  const index = new Map(classes.map((value, i) => [value, i]));
  return { labels: values.map((v) => index.get(v)), classes };
}
export function normalizeRows(X, norm = "l2") {
  return X.map((row) => {
    let denom;
    if (norm === "l2") denom = Math.sqrt(row.reduce((s, v) => s + v * v, 0));
    else if (norm === "l1") denom = row.reduce((s, v) => s + Math.abs(v), 0);
    else if (norm === "max") denom = Math.max(...row.map(Math.abs));
    else throw new RangeError(`unknown norm ${norm}`);
    const safe = denom === 0 ? 1 : denom;
    return row.map((v) => v / safe);
  });
}
export function polynomialFeatures(X, degree = 2, includeBias = false) {
  if (degree < 1) throw new RangeError("degree must be positive");
  return X.map((row) => {
    const out = includeBias ? [1] : [];
    const build = (start, remaining, product) => {
      if (remaining === 0) {
        out.push(product);
        return;
      }
      for (let j = start; j < row.length; j++) build(j, remaining - 1, product * row[j]);
    };
    for (let d = 1; d <= degree; d++) build(0, d, 1);
    return out;
  });
}
export function addGaussianNoise(X, std = 0.05, seed = 42) {
  const rng = ensureRng(seed);
  return X.map((row) => row.map((v) => v + rng.gaussian(0, std)));
}
export function classCounts(y) {
  const counts = new Map();
  for (const label of y) counts.set(label, (counts.get(label) ?? 0) + 1);
  return Object.fromEntries([...counts.entries()].sort((a, b) => a[0] - b[0]));
}
export function balanceByOversampling(X, y, seed = 42) {
  const rng = ensureRng(seed);
  const byClass = new Map();
  y.forEach((label, index) => {
    if (!byClass.has(label)) byClass.set(label, []);
    byClass.get(label).push(index);
  });
  const maxCount = Math.max(...[...byClass.values()].map((v) => v.length));
  const indices = [];
  for (const members of byClass.values()) {
    indices.push(...members);
    while (indices.filter((i) => members.includes(i)).length < maxCount) {
      indices.push(rng.choice(members));
    }
  }
  const order = rng.shuffle(indices);
  return { X: order.map((i) => X[i]), y: order.map((i) => y[i]) };
}
export function datasetStats(X) {
  const features = X[0].length;
  const mean = new Array(features).fill(0);
  const min = new Array(features).fill(Infinity);
  const max = new Array(features).fill(-Infinity);
  for (const row of X) {
    for (let j = 0; j < features; j++) {
      mean[j] += row[j];
      min[j] = Math.min(min[j], row[j]);
      max[j] = Math.max(max[j], row[j]);
    }
  }
  for (let j = 0; j < features; j++) mean[j] /= X.length;
  const std = new Array(features).fill(0);
  for (const row of X) {
    for (let j = 0; j < features; j++) std[j] += (row[j] - mean[j]) ** 2;
  }
  for (let j = 0; j < features; j++) std[j] = Math.sqrt(std[j] / X.length);
  return { samples: X.length, features, mean, std, min, max };
}
