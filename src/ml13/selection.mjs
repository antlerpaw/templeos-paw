import { createRNG } from "./rng.mjs";
import { PCA, columnMeans, pairwiseDistances, validateDataset } from "./linalg.mjs";
import { KMeans } from "./kmeans.mjs";
import { GaussianMixture } from "./gmm.mjs";
import { AgglomerativeClustering } from "./hierarchical.mjs";
import { adjustedRandIndex, calinskiHarabaszScore, daviesBouldinScore, elbowKnee, evaluateClustering, inertia, silhouetteScore } from "./metrics.mjs";
import { bootstrapSample, subsample } from "./generators.mjs";
export function evaluateKRange(data, options = {}) {
  validateDataset(data);
  const ks = options.ks ?? Array.from({ length: (options.maxK ?? 8) - (options.minK ?? 2) + 1 }, (_, index) => (options.minK ?? 2) + index);
  const seed = options.seed ?? 42;
  const results = ks.map((k) => {
    const model = new KMeans({ k, seed, nInit: options.nInit ?? 3 }).fit(data);
    return {
      k,
      inertia: model.inertia_,
      silhouette: k >= 2 && k < data.length ? silhouetteScore(data, model.labels_) : null,
      daviesBouldin: k >= 2 ? daviesBouldinScore(data, model.labels_) : null,
      calinskiHarabasz: k >= 2 && k < data.length ? calinskiHarabaszScore(data, model.labels_) : null,
      labels: model.labels_,
      model,
    };
  });
  const elbow = results.length >= 3 ? elbowKnee(results.map((r) => r.k), results.map((r) => r.inertia)) : null;
  const bySilhouette = [...results].filter((r) => r.silhouette !== null).sort((a, b) => b.silhouette - a.silhouette)[0] ?? null;
  const byDaviesBouldin = [...results].filter((r) => r.daviesBouldin !== null).sort((a, b) => a.daviesBouldin - b.daviesBouldin)[0] ?? null;
  const byCalinski = [...results].filter((r) => r.calinskiHarabasz !== null).sort((a, b) => b.calinskiHarabasz - a.calinskiHarabasz)[0] ?? null;
  return { results, elbow, bySilhouette, byDaviesBouldin, byCalinski };
}
export function gapStatistic(data, options = {}) {
  validateDataset(data);
  const ks = options.ks ?? [1, 2, 3, 4, 5, 6];
  const references = options.references ?? 10;
  const seed = options.seed ?? 42;
  const rng = createRNG(seed);
  const pca = new PCA(data[0].length).fit(data);
  const projected = pca.transform(data);
  const mins = projected[0].map((_, j) => Math.min(...projected.map((row) => row[j])));
  const maxs = projected[0].map((_, j) => Math.max(...projected.map((row) => row[j])));
  const results = ks.map((k) => {
    const model = new KMeans({ k, seed, nInit: 3 }).fit(data);
    const logW = Math.log(Math.max(model.inertia_, 1e-300));
    const referenceLogW = [];
    for (let reference = 0; reference < references; reference++) {
      const referenceProjected = Array.from({ length: data.length }, () => mins.map((low, j) => rng.uniform(low, maxs[j])));
      const referenceData = pca.inverseTransform(referenceProjected);
      const referenceModel = new KMeans({ k, seed: rng.fork(`gap-${k}-${reference}`).seed, nInit: 2 }).fit(referenceData);
      referenceLogW.push(Math.log(Math.max(referenceModel.inertia_, 1e-300)));
    }
    const meanReference = referenceLogW.reduce((a, b) => a + b, 0) / references;
    const sd = Math.sqrt(referenceLogW.reduce((sum, value) => sum + (value - meanReference) ** 2, 0) / references);
    const gap = meanReference - logW;
    const standardError = sd * Math.sqrt(1 + 1 / references);
    return { k, inertia: model.inertia_, logW, meanReferenceLogW: meanReference, gap, standardError, labels: model.labels_ };
  });
  let suggestedK = results[results.length - 1].k;
  for (let i = 0; i < results.length - 1; i++) {
    if (results[i].gap >= results[i + 1].gap - results[i + 1].standardError) {
      suggestedK = results[i].k;
      break;
    }
  }
  return { results, suggestedK };
}
export function consensusClustering(data, options = {}) {
  validateDataset(data);
  const k = options.k ?? 3;
  const runs = options.runs ?? 20;
  const fraction = options.fraction ?? 0.8;
  const seed = options.seed ?? 42;
  const rng = createRNG(seed);
  const n = data.length;
  const coAssociation = Array.from({ length: n }, () => new Array(n).fill(0));
  const coSampled = Array.from({ length: n }, () => new Array(n).fill(0));
  const runLabels = [];
  for (let run = 0; run < runs; run++) {
    const sample = subsample(data, null, { fraction, seed: rng.fork(`consensus-${run}`).seed });
    const model = new KMeans({ k, seed: rng.fork(`consensus-model-${run}`).seed, nInit: 2 }).fit(sample.data);
    const fullLabels = new Array(n).fill(-1);
    sample.indices.forEach((originalIndex, position) => {
      fullLabels[originalIndex] = model.labels_[position];
    });
    runLabels.push(fullLabels);
    for (let i = 0; i < sample.indices.length; i++) {
      for (let j = 0; j < sample.indices.length; j++) {
        const a = sample.indices[i];
        const b = sample.indices[j];
        coSampled[a][b]++;
        if (model.labels_[i] === model.labels_[j]) coAssociation[a][b]++;
      }
    }
  }
  const consensusMatrix = coAssociation.map((row, i) => row.map((value, j) => (coSampled[i][j] === 0 ? 0 : value / coSampled[i][j])));
  const distanceMatrix = consensusMatrix.map((row, i) => row.map((value, j) => (i === j ? 0 : 1 - value)));
  const labels = hierarchicalFromDistances(distanceMatrix, k);
  const ambiguity = consensusAmbiguity(consensusMatrix);
  return { labels, consensusMatrix, distanceMatrix, runLabels, ambiguity, pac: proportionAmbiguousPairs(consensusMatrix) };
}
export function hierarchicalFromDistances(distanceMatrix, k) {
  const n = distanceMatrix.length;
  let clusters = Array.from({ length: n }, (_, index) => [index]);
  const clusterDistance = (left, right) => {
    let total = 0;
    for (const i of left) for (const j of right) total += distanceMatrix[i][j];
    return total / (left.length * right.length);
  };
  while (clusters.length > k) {
    let bestPair = null;
    let bestDistance = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        const distance = clusterDistance(clusters[i], clusters[j]);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestPair = [i, j];
        }
      }
    }
    const [left, right] = bestPair;
    const merged = [...clusters[left], ...clusters[right]];
    clusters = clusters.filter((_, index) => index !== left && index !== right);
    clusters.push(merged);
  }
  const labels = new Array(n);
  clusters.forEach((members, label) => members.forEach((index) => {
    labels[index] = label;
  }));
  return labels;
}
export function consensusAmbiguity(consensusMatrix) {
  let total = 0;
  let count = 0;
  for (let i = 0; i < consensusMatrix.length; i++) {
    for (let j = i + 1; j < consensusMatrix.length; j++) {
      const value = consensusMatrix[i][j];
      total += 4 * value * (1 - value);
      count++;
    }
  }
  return count === 0 ? 0 : total / count;
}
export function proportionAmbiguousPairs(consensusMatrix, low = 0.1, high = 0.9) {
  let ambiguous = 0;
  let count = 0;
  for (let i = 0; i < consensusMatrix.length; i++) {
    for (let j = i + 1; j < consensusMatrix.length; j++) {
      if (consensusMatrix[i][j] > low && consensusMatrix[i][j] < high) ambiguous++;
      count++;
    }
  }
  return count === 0 ? 0 : ambiguous / count;
}
export function bootstrapStability(data, options = {}) {
  const k = options.k ?? 3;
  const runs = options.runs ?? 12;
  const seed = options.seed ?? 42;
  const rng = createRNG(seed);
  const baseline = new KMeans({ k, seed, nInit: 3 }).fit(data);
  const scores = [];
  const labelSets = [];
  for (let run = 0; run < runs; run++) {
    const sample = bootstrapSample(data, null, rng.fork(`bootstrap-${run}`).seed);
    const model = new KMeans({ k, seed: rng.fork(`bootstrap-model-${run}`).seed, nInit: 2 }).fit(sample.data);
    const predicted = model.predict(data);
    scores.push(adjustedRandIndex(baseline.labels_, predicted));
    labelSets.push(predicted);
  }
  const meanScore = scores.reduce((a, b) => a + b, 0) / scores.length;
  const sd = Math.sqrt(scores.reduce((sum, value) => sum + (value - meanScore) ** 2, 0) / scores.length);
  return { baselineLabels: baseline.labels_, scores, mean: meanScore, std: sd, labelSets };
}
export function predictionStrength(data, options = {}) {
  const ks = options.ks ?? [2, 3, 4, 5];
  const seed = options.seed ?? 42;
  const rng = createRNG(seed);
  const indices = rng.permutation(data.length);
  const half = Math.floor(data.length / 2);
  const trainIndices = indices.slice(0, half);
  const testIndices = indices.slice(half);
  const train = trainIndices.map((index) => data[index]);
  const test = testIndices.map((index) => data[index]);
  const results = ks.map((k) => {
    const trainModel = new KMeans({ k, seed, nInit: 3 }).fit(train);
    const testModel = new KMeans({ k, seed: rng.fork(`ps-${k}`).seed, nInit: 3 }).fit(test);
    const predictedTest = trainModel.predict(test);
    let minimum = 1;
    for (let cluster = 0; cluster < k; cluster++) {
      const members = test.map((_, index) => index).filter((index) => testModel.labels_[index] === cluster);
      if (members.length < 2) continue;
      let same = 0;
      let pairs = 0;
      for (let i = 0; i < members.length; i++) {
        for (let j = i + 1; j < members.length; j++) {
          pairs++;
          if (predictedTest[members[i]] === predictedTest[members[j]]) same++;
        }
      }
      minimum = Math.min(minimum, pairs === 0 ? 1 : same / pairs);
    }
    return { k, predictionStrength: minimum };
  });
  const suggested = [...results].reverse().find((result) => result.predictionStrength >= 0.8);
  return { results, suggestedK: suggested?.k ?? results[0].k };
}
export function compareAlgorithms(data, options = {}) {
  const k = options.k ?? 3;
  const seed = options.seed ?? 42;
  const candidates = [];
  const add = (name, labels, extra = {}) => {
    candidates.push({ name, labels, ...extra, evaluation: safeEvaluate(data, labels, options.trueLabels ?? null) });
  };
  const kmeans = new KMeans({ k, seed }).fit(data);
  add("kmeans", kmeans.labels_, { inertia: kmeans.inertia_ });
  const gmm = new GaussianMixture({ k, seed }).fit(data);
  add("gmm-full", gmm.labels_, { bic: gmm.bic(data), aic: gmm.aic(data) });
  for (const linkage of ["ward", "average", "complete", "single"]) {
    const model = new AgglomerativeClustering({ k, linkage }).fit(data);
    add(`hierarchical-${linkage}`, model.labels_, { copheneticCorrelation: model.copheneticCorrelation(data) });
  }
  candidates.sort((a, b) => (b.evaluation.silhouette ?? -Infinity) - (a.evaluation.silhouette ?? -Infinity));
  return candidates;
}
export function safeEvaluate(data, labels, trueLabels = null) {
  try {
    return evaluateClustering(data, labels, trueLabels);
  } catch (error) {
    return { error: error.message, silhouette: null };
  }
}
export function dipStatisticLite(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const empirical = sorted.map((_, index) => (index + 1) / n);
  const uniform = sorted.map((value) => {
    const min = sorted[0];
    const max = sorted[n - 1];
    return max === min ? 0.5 : (value - min) / (max - min);
  });
  return Math.max(...empirical.map((value, index) => Math.abs(value - uniform[index]))) / 2;
}
export function clusterSeparationReport(data, labels) {
  const centers = new Map();
  labels.forEach((label, index) => {
    if (!centers.has(label)) centers.set(label, []);
    centers.get(label).push(index);
  });
  const centroids = [...centers.entries()].map(([label, indices]) => ({
    label,
    size: indices.length,
    centroid: data[0].map((_, j) => indices.reduce((sum, index) => sum + data[index][j], 0) / indices.length),
    radius: 0,
  }));
  for (const entry of centroids) {
    const indices = centers.get(entry.label);
    entry.radius = Math.sqrt(indices.reduce((sum, index) => sum + data[index].reduce((inner, value, j) => inner + (value - entry.centroid[j]) ** 2, 0), 0) / indices.length);
  }
  const pairwise = [];
  for (let i = 0; i < centroids.length; i++) {
    for (let j = i + 1; j < centroids.length; j++) {
      const distance = Math.sqrt(centroids[i].centroid.reduce((sum, value, dimension) => sum + (value - centroids[j].centroid[dimension]) ** 2, 0));
      pairwise.push({ left: centroids[i].label, right: centroids[j].label, distance, overlapRatio: (centroids[i].radius + centroids[j].radius) / Math.max(distance, 1e-12) });
    }
  }
  return { centroids, pairwise, overallInertia: inertia(data, labels), dataCentroid: columnMeans(data), pairwiseDistances: pairwiseDistances(centroids.map((entry) => entry.centroid)) };
}
