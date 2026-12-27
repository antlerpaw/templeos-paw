import { SeededRNG, createRNG, stratifiedIndices } from "./rng.mjs";
import { choleskyWithJitter, identity, matMul, transpose, validateDataset } from "./linalg.mjs";
export function resolveCounts(nSamples, weights) {
  if (!Number.isInteger(nSamples) || nSamples <= 0) throw new RangeError("nSamples must be positive");
  const total = weights.reduce((a, b) => a + b, 0);
  if (!(total > 0)) throw new RangeError("weights must sum to positive");
  const raw = weights.map((weight) => (weight / total) * nSamples);
  const counts = raw.map((value) => Math.floor(value));
  let remaining = nSamples - counts.reduce((a, b) => a + b, 0);
  const order = raw.map((value, index) => ({ fraction: value - Math.floor(value), index })).sort((a, b) => b.fraction - a.fraction);
  let cursor = 0;
  while (remaining > 0) {
    counts[order[cursor % order.length].index]++;
    remaining--;
    cursor++;
  }
  return counts;
}
export function sampleMultivariateNormal(rng, mean, covariance) {
  const { lower } = choleskyWithJitter(covariance);
  const z = mean.map(() => rng.gaussian());
  return mean.map((value, i) => value + lower[i].reduce((sum, entry, j) => sum + entry * z[j], 0));
}
export function randomCenters(rng, centers, dimension, centerBox = [-10, 10], minSeparation = 0) {
  const result = [];
  let attempts = 0;
  while (result.length < centers && attempts < centers * 500) {
    attempts++;
    const candidate = Array.from({ length: dimension }, () => rng.uniform(centerBox[0], centerBox[1]));
    const separated = result.every((existing) => {
      const distance = Math.sqrt(existing.reduce((sum, value, j) => sum + (value - candidate[j]) ** 2, 0));
      return distance >= minSeparation;
    });
    if (separated || attempts > centers * 200) result.push(candidate);
  }
  return result;
}
export function makeBlobs(options = {}) {
  const {
    nSamples = 300,
    centers = 3,
    dimension = 2,
    clusterStd = 1,
    centerBox = [-10, 10],
    weights = null,
    shuffle = true,
    seed = 42,
    centerPositions = null,
    minSeparation = 0,
  } = options;
  const rng = createRNG(seed);
  const centerList = centerPositions ?? randomCenters(rng, centers, dimension, centerBox, minSeparation);
  const stds = Array.isArray(clusterStd) ? clusterStd : new Array(centerList.length).fill(clusterStd);
  const counts = resolveCounts(nSamples, weights ?? new Array(centerList.length).fill(1));
  const data = [];
  const labels = [];
  centerList.forEach((center, label) => {
    for (let i = 0; i < counts[label]; i++) {
      data.push(center.map((value) => value + rng.gaussian(0, stds[label])));
      labels.push(label);
    }
  });
  if (shuffle) shufflePaired(data, labels, rng);
  return { data, labels, centers: centerList.map((row) => [...row]), counts };
}
export function makeAnisotropicBlobs(options = {}) {
  const { nSamples = 300, seed = 42, transformation = [[0.6, -0.6], [-0.4, 0.8]] } = options;
  const base = makeBlobs({ ...options, nSamples, seed, shuffle: false, dimension: transformation.length });
  const data = matMul(base.data, transpose(transformation));
  const rng = createRNG(seed).fork("anisotropic-shuffle");
  shufflePaired(data, base.labels, rng);
  return { data, labels: base.labels, centers: matMul(base.centers, transpose(transformation)), transformation };
}
export function makeVariedVariances(options = {}) {
  const stds = options.clusterStd ?? [0.4, 1.2, 2.4];
  return makeBlobs({ ...options, centers: stds.length, clusterStd: stds });
}
export function makeUnbalancedBlobs(options = {}) {
  const weights = options.weights ?? [0.7, 0.2, 0.1];
  return makeBlobs({ ...options, centers: weights.length, weights });
}
export function makeGaussianMixtureData(options = {}) {
  const {
    nSamples = 400,
    weights = [0.4, 0.35, 0.25],
    means = [[0, 0], [5, 5], [-5, 5]],
    covariances = null,
    seed = 42,
    shuffle = true,
  } = options;
  const rng = createRNG(seed);
  const dimension = means[0].length;
  const covs = covariances ?? means.map((_, index) => {
    const matrix = identity(dimension);
    const scale = 0.7 + index * 0.35;
    for (let i = 0; i < dimension; i++) matrix[i][i] = scale;
    if (dimension > 1) {
      matrix[0][1] = 0.25 * (index - 1);
      matrix[1][0] = matrix[0][1];
    }
    return matrix;
  });
  const counts = resolveCounts(nSamples, weights);
  const data = [];
  const labels = [];
  means.forEach((mean, label) => {
    for (let i = 0; i < counts[label]; i++) {
      data.push(sampleMultivariateNormal(rng, mean, covs[label]));
      labels.push(label);
    }
  });
  if (shuffle) shufflePaired(data, labels, rng);
  return { data, labels, weights: [...weights], means, covariances: covs, counts };
}
export function makeMoons(options = {}) {
  const { nSamples = 300, noise = 0.08, seed = 42, shuffle = true } = options;
  const rng = createRNG(seed);
  const counts = resolveCounts(nSamples, [1, 1]);
  const data = [];
  const labels = [];
  for (let i = 0; i < counts[0]; i++) {
    const angle = rng.uniform(0, Math.PI);
    data.push([Math.cos(angle), Math.sin(angle)]);
    labels.push(0);
  }
  for (let i = 0; i < counts[1]; i++) {
    const angle = rng.uniform(0, Math.PI);
    data.push([1 - Math.cos(angle), 0.5 - Math.sin(angle)]);
    labels.push(1);
  }
  addGaussianNoise(data, noise, rng);
  if (shuffle) shufflePaired(data, labels, rng);
  return { data, labels };
}
export function makeCircles(options = {}) {
  const { nSamples = 300, noise = 0.05, factor = 0.45, seed = 42, shuffle = true } = options;
  if (factor <= 0 || factor >= 1) throw new RangeError("factor must be in (0,1)");
  const rng = createRNG(seed);
  const counts = resolveCounts(nSamples, [1, 1]);
  const data = [];
  const labels = [];
  for (let i = 0; i < counts[0]; i++) {
    const angle = rng.uniform(0, 2 * Math.PI);
    data.push([Math.cos(angle), Math.sin(angle)]);
    labels.push(0);
  }
  for (let i = 0; i < counts[1]; i++) {
    const angle = rng.uniform(0, 2 * Math.PI);
    data.push([factor * Math.cos(angle), factor * Math.sin(angle)]);
    labels.push(1);
  }
  addGaussianNoise(data, noise, rng);
  if (shuffle) shufflePaired(data, labels, rng);
  return { data, labels };
}
export function makeRings(options = {}) {
  const { nSamples = 450, radii = [1, 2.2, 3.6], noise = 0.07, seed = 42 } = options;
  const rng = createRNG(seed);
  const counts = resolveCounts(nSamples, radii.map(() => 1));
  const data = [];
  const labels = [];
  radii.forEach((radius, label) => {
    for (let i = 0; i < counts[label]; i++) {
      const angle = rng.uniform(0, 2 * Math.PI);
      data.push([radius * Math.cos(angle), radius * Math.sin(angle)]);
      labels.push(label);
    }
  });
  addGaussianNoise(data, noise, rng);
  shufflePaired(data, labels, rng);
  return { data, labels, radii: [...radii] };
}
export function makeSpirals(options = {}) {
  const { nSamples = 400, arms = 2, noise = 0.06, turns = 2.2, seed = 42 } = options;
  const rng = createRNG(seed);
  const counts = resolveCounts(nSamples, new Array(arms).fill(1));
  const data = [];
  const labels = [];
  for (let arm = 0; arm < arms; arm++) {
    for (let i = 0; i < counts[arm]; i++) {
      const t = rng.next();
      const angle = t * turns * 2 * Math.PI + (arm * 2 * Math.PI) / arms;
      const radius = 0.25 + t * 2.4;
      data.push([radius * Math.cos(angle), radius * Math.sin(angle)]);
      labels.push(arm);
    }
  }
  addGaussianNoise(data, noise, rng);
  shufflePaired(data, labels, rng);
  return { data, labels };
}
export function makeCheckerboard(options = {}) {
  const { nSamples = 400, squares = 3, noise = 0.03, seed = 42 } = options;
  const rng = createRNG(seed);
  const data = [];
  const labels = [];
  for (let i = 0; i < nSamples; i++) {
    const cellX = rng.randint(0, squares);
    const cellY = rng.randint(0, squares);
    data.push([cellX + rng.next(), cellY + rng.next()]);
    labels.push((cellX + cellY) % 2);
  }
  addGaussianNoise(data, noise, rng);
  shufflePaired(data, labels, rng);
  return { data, labels };
}
export function makeSwissRollClusters(options = {}) {
  const { nSamples = 500, clusters = 3, noise = 0.08, seed = 42 } = options;
  const rng = createRNG(seed);
  const counts = resolveCounts(nSamples, new Array(clusters).fill(1));
  const data = [];
  const labels = [];
  for (let label = 0; label < clusters; label++) {
    for (let i = 0; i < counts[label]; i++) {
      const t = 1.5 * Math.PI * (1 + 2 * rng.next());
      const height = rng.uniform(0, 8) + label * 0.4;
      data.push([t * Math.cos(t) / 4, height, t * Math.sin(t) / 4]);
      labels.push(label);
    }
  }
  addGaussianNoise(data, noise, rng);
  shufflePaired(data, labels, rng);
  return { data, labels };
}
export function makeHighDimensionalBlobs(options = {}) {
  const { dimension = 24, informative = 6, redundant = 4, noiseFeatures = null, seed = 42 } = options;
  const rng = createRNG(seed);
  const base = makeBlobs({ ...options, dimension: informative, shuffle: false, seed: rng.fork("base").seed });
  const data = base.data.map((row) => {
    const expanded = [...row];
    for (let i = 0; i < redundant; i++) {
      const a = row[i % informative];
      const b = row[(i + 1) % informative];
      expanded.push(0.7 * a + 0.3 * b + rng.gaussian(0, 0.05));
    }
    const noiseCount = noiseFeatures ?? Math.max(0, dimension - informative - redundant);
    for (let i = 0; i < noiseCount; i++) expanded.push(rng.gaussian(0, 1));
    return expanded.slice(0, dimension);
  });
  shufflePaired(data, base.labels, rng);
  return { data, labels: base.labels, centers: base.centers, informative, redundant };
}
export function makeDensityClusters(options = {}) {
  const {
    seed = 42,
    denseCount = 220,
    sparseCount = 120,
    noiseCount = 40,
    denseStd = 0.28,
    sparseStd = 1.15,
  } = options;
  const rng = createRNG(seed);
  const data = [];
  const labels = [];
  for (let i = 0; i < denseCount; i++) {
    data.push([rng.gaussian(0, denseStd), rng.gaussian(0, denseStd)]);
    labels.push(0);
  }
  for (let i = 0; i < sparseCount; i++) {
    data.push([rng.gaussian(5, sparseStd), rng.gaussian(0, sparseStd)]);
    labels.push(1);
  }
  for (let i = 0; i < noiseCount; i++) {
    data.push([rng.uniform(-4, 9), rng.uniform(-4, 4)]);
    labels.push(-1);
  }
  shufflePaired(data, labels, rng);
  return { data, labels };
}
export function makeHierarchicalData(options = {}) {
  const { seed = 42, nSamples = 360, leafStd = 0.32 } = options;
  const leafCenters = [[0, 0], [1.4, 0], [7, 0], [8.4, 0], [3.5, 7], [4.9, 7]];
  const result = makeBlobs({ nSamples, centerPositions: leafCenters, clusterStd: leafStd, seed });
  const parentLabels = result.labels.map((label) => Math.floor(label / 2));
  return { data: result.data, labels: result.labels, parentLabels, centers: leafCenters };
}
export function addOutliers(dataset, options = {}) {
  const { count = 20, low = -12, high = 12, seed = 99, label = -1 } = options;
  const rng = createRNG(seed);
  const dimension = dataset.data[0].length;
  const data = dataset.data.map((row) => [...row]);
  const labels = [...dataset.labels];
  for (let i = 0; i < count; i++) {
    data.push(Array.from({ length: dimension }, () => rng.uniform(low, high)));
    labels.push(label);
  }
  shufflePaired(data, labels, rng);
  return { ...dataset, data, labels };
}
export function addGaussianNoise(data, noise, rng) {
  if (noise <= 0) return data;
  for (const row of data) {
    for (let j = 0; j < row.length; j++) row[j] += rng.gaussian(0, noise);
  }
  return data;
}
export function shufflePaired(data, labels, rng = new SeededRNG(42)) {
  for (let i = data.length - 1; i > 0; i--) {
    const j = rng.randint(0, i + 1);
    [data[i], data[j]] = [data[j], data[i]];
    [labels[i], labels[j]] = [labels[j], labels[i]];
  }
  return { data, labels };
}
export function trainTestSplit(data, labels, options = {}) {
  const { testFraction = 0.25, seed = 42, stratify = true } = options;
  validateDataset(data);
  const rng = createRNG(seed);
  let testIndices;
  let trainIndices;
  if (stratify && labels) {
    const split = stratifiedIndices(labels, testFraction, rng);
    testIndices = split.selected;
    trainIndices = split.remaining;
  } else {
    const shuffled = rng.permutation(data.length);
    const testCount = Math.round(data.length * testFraction);
    testIndices = shuffled.slice(0, testCount);
    trainIndices = shuffled.slice(testCount);
  }
  return {
    trainData: trainIndices.map((index) => [...data[index]]),
    trainLabels: labels ? trainIndices.map((index) => labels[index]) : null,
    testData: testIndices.map((index) => [...data[index]]),
    testLabels: labels ? testIndices.map((index) => labels[index]) : null,
    trainIndices,
    testIndices,
  };
}
export function bootstrapSample(data, labels = null, seed = 42) {
  const rng = createRNG(seed);
  const indices = Array.from({ length: data.length }, () => rng.randint(0, data.length));
  return {
    data: indices.map((index) => [...data[index]]),
    labels: labels ? indices.map((index) => labels[index]) : null,
    indices,
    uniqueIndices: [...new Set(indices)].sort((a, b) => a - b),
  };
}
export function subsample(data, labels = null, options = {}) {
  const { fraction = 0.8, seed = 42 } = options;
  const rng = createRNG(seed);
  const count = Math.max(1, Math.floor(data.length * fraction));
  const indices = rng.sample(data.map((_, index) => index), count).sort((a, b) => a - b);
  return {
    data: indices.map((index) => [...data[index]]),
    labels: labels ? indices.map((index) => labels[index]) : null,
    indices,
  };
}
export function makeTimeSeriesClusters(options = {}) {
  const { nSeries = 90, length = 32, clusters = 3, noise = 0.12, seed = 42 } = options;
  const rng = createRNG(seed);
  const counts = resolveCounts(nSeries, new Array(clusters).fill(1));
  const data = [];
  const labels = [];
  for (let label = 0; label < clusters; label++) {
    for (let i = 0; i < counts[label]; i++) {
      const phase = rng.gaussian(0, 0.15);
      const amplitude = 1 + rng.gaussian(0, 0.08);
      const series = [];
      for (let t = 0; t < length; t++) {
        const x = t / length;
        let value;
        if (label === 0) value = amplitude * Math.sin(2 * Math.PI * x + phase);
        else if (label === 1) value = amplitude * Math.sin(4 * Math.PI * x + phase) * 0.7 + x;
        else value = amplitude * Math.exp(-3 * x) * Math.cos(6 * Math.PI * x + phase);
        series.push(value + rng.gaussian(0, noise));
      }
      data.push(series);
      labels.push(label);
    }
  }
  shufflePaired(data, labels, rng);
  return { data, labels };
}
