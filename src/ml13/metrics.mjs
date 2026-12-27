import { columnMeans, euclidean, pairwiseDistances, squaredEuclidean, validateDataset } from "./linalg.mjs";
export function uniqueLabels(labels) {
  return [...new Set(labels)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
export function clusterIndices(labels) {
  const groups = new Map();
  labels.forEach((label, index) => {
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(index);
  });
  return groups;
}
export function clusterSizes(labels) {
  const sizes = {};
  for (const [label, indices] of clusterIndices(labels)) sizes[label] = indices.length;
  return sizes;
}
export function noiseRatio(labels, noiseLabel = -1) {
  return labels.filter((label) => label === noiseLabel).length / labels.length;
}
export function centroidsOf(data, labels) {
  validateDataset(data);
  const groups = clusterIndices(labels);
  const result = new Map();
  for (const [label, indices] of groups) {
    const centroid = new Array(data[0].length).fill(0);
    for (const index of indices) for (let j = 0; j < centroid.length; j++) centroid[j] += data[index][j] / indices.length;
    result.set(label, centroid);
  }
  return result;
}
export function inertia(data, labels, centroids = null) {
  const centers = centroids ?? centroidsOf(data, labels);
  let total = 0;
  data.forEach((row, index) => {
    const center = centers instanceof Map ? centers.get(labels[index]) : centers[labels[index]];
    if (center) total += squaredEuclidean(row, center);
  });
  return total;
}
export function withinClusterScatter(data, labels) {
  return inertia(data, labels);
}
export function betweenClusterScatter(data, labels) {
  const overall = columnMeans(data);
  const centers = centroidsOf(data, labels);
  let total = 0;
  for (const [label, indices] of clusterIndices(labels)) {
    total += indices.length * squaredEuclidean(centers.get(label), overall);
  }
  return total;
}
export function totalScatter(data) {
  const overall = columnMeans(data);
  return data.reduce((sum, row) => sum + squaredEuclidean(row, overall), 0);
}
export function rSquared(data, labels) {
  const total = totalScatter(data);
  return total === 0 ? 1 : betweenClusterScatter(data, labels) / total;
}
export function silhouetteSamples(data, labels, metric = "euclidean") {
  validateDataset(data);
  const groups = clusterIndices(labels);
  const validLabels = [...groups.keys()].filter((label) => label !== -1);
  if (validLabels.length < 2) throw new RangeError("silhouette requires at least two non-noise clusters");
  const distances = pairwiseDistances(data, null, metric);
  return data.map((_, index) => {
    const own = groups.get(labels[index]);
    if (labels[index] === -1 || own.length <= 1) return 0;
    let a = 0;
    for (const other of own) if (other !== index) a += distances[index][other];
    a /= own.length - 1;
    let b = Infinity;
    for (const label of validLabels) {
      if (label === labels[index]) continue;
      const indices = groups.get(label);
      const meanDistance = indices.reduce((sum, other) => sum + distances[index][other], 0) / indices.length;
      b = Math.min(b, meanDistance);
    }
    const denominator = Math.max(a, b);
    return denominator === 0 ? 0 : (b - a) / denominator;
  });
}
export function silhouetteScore(data, labels, metric = "euclidean") {
  const samples = silhouetteSamples(data, labels, metric);
  const included = samples.filter((_, index) => labels[index] !== -1);
  return included.reduce((a, b) => a + b, 0) / included.length;
}
export function silhouetteByCluster(data, labels, metric = "euclidean") {
  const samples = silhouetteSamples(data, labels, metric);
  const result = {};
  for (const [label, indices] of clusterIndices(labels)) {
    result[label] = indices.reduce((sum, index) => sum + samples[index], 0) / indices.length;
  }
  return result;
}
export function daviesBouldinScore(data, labels) {
  const groups = clusterIndices(labels);
  const valid = [...groups.keys()].filter((label) => label !== -1);
  if (valid.length < 2) throw new RangeError("Davies-Bouldin requires at least two clusters");
  const centers = centroidsOf(data, labels);
  const scatter = new Map();
  for (const label of valid) {
    const indices = groups.get(label);
    scatter.set(label, indices.reduce((sum, index) => sum + euclidean(data[index], centers.get(label)), 0) / indices.length);
  }
  let total = 0;
  for (const label of valid) {
    let worst = 0;
    for (const other of valid) {
      if (other === label) continue;
      const separation = euclidean(centers.get(label), centers.get(other));
      const ratio = separation === 0 ? Infinity : (scatter.get(label) + scatter.get(other)) / separation;
      worst = Math.max(worst, ratio);
    }
    total += worst;
  }
  return total / valid.length;
}
export function calinskiHarabaszScore(data, labels) {
  const groups = clusterIndices(labels);
  const valid = [...groups.keys()].filter((label) => label !== -1);
  const included = data.filter((_, index) => labels[index] !== -1);
  const includedLabels = labels.filter((label) => label !== -1);
  if (valid.length < 2 || included.length <= valid.length) throw new RangeError("Calinski-Harabasz requires 2 <= k < n");
  const between = betweenClusterScatter(included, includedLabels);
  const within = withinClusterScatter(included, includedLabels);
  if (within === 0) return Infinity;
  return (between / (valid.length - 1)) / (within / (included.length - valid.length));
}
export function dunnIndex(data, labels, metric = "euclidean") {
  const groups = clusterIndices(labels);
  const valid = [...groups.keys()].filter((label) => label !== -1);
  if (valid.length < 2) throw new RangeError("Dunn requires at least two clusters");
  const distances = pairwiseDistances(data, null, metric);
  let minInter = Infinity;
  let maxIntra = 0;
  for (let a = 0; a < valid.length; a++) {
    for (let b = a + 1; b < valid.length; b++) {
      for (const i of groups.get(valid[a])) {
        for (const j of groups.get(valid[b])) minInter = Math.min(minInter, distances[i][j]);
      }
    }
  }
  for (const label of valid) {
    const indices = groups.get(label);
    for (let a = 0; a < indices.length; a++) {
      for (let b = a + 1; b < indices.length; b++) maxIntra = Math.max(maxIntra, distances[indices[a]][indices[b]]);
    }
  }
  return maxIntra === 0 ? Infinity : minInter / maxIntra;
}
export function rmsstd(data, labels) {
  const included = data.filter((_, index) => labels[index] !== -1);
  const includedLabels = labels.filter((label) => label !== -1);
  const k = uniqueLabels(includedLabels).length;
  const denominator = included[0].length * (included.length - k);
  return denominator <= 0 ? 0 : Math.sqrt(withinClusterScatter(included, includedLabels) / denominator);
}
export function xieBeniIndex(data, labels) {
  const centers = [...centroidsOf(data, labels).entries()].filter(([label]) => label !== -1).map(([, center]) => center);
  if (centers.length < 2) throw new RangeError("Xie-Beni requires at least two clusters");
  let minSeparation = Infinity;
  for (let i = 0; i < centers.length; i++) {
    for (let j = i + 1; j < centers.length; j++) minSeparation = Math.min(minSeparation, squaredEuclidean(centers[i], centers[j]));
  }
  return withinClusterScatter(data, labels) / (data.length * minSeparation);
}
export function contingencyMatrix(trueLabels, predictedLabels) {
  assertSameLabelLength(trueLabels, predictedLabels);
  const trueValues = uniqueLabels(trueLabels);
  const predictedValues = uniqueLabels(predictedLabels);
  const trueIndex = new Map(trueValues.map((label, index) => [label, index]));
  const predictedIndex = new Map(predictedValues.map((label, index) => [label, index]));
  const matrix = Array.from({ length: trueValues.length }, () => new Array(predictedValues.length).fill(0));
  trueLabels.forEach((label, index) => {
    matrix[trueIndex.get(label)][predictedIndex.get(predictedLabels[index])]++;
  });
  return { matrix, trueValues, predictedValues };
}
export function pairCounts(trueLabels, predictedLabels) {
  assertSameLabelLength(trueLabels, predictedLabels);
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  for (let i = 0; i < trueLabels.length; i++) {
    for (let j = i + 1; j < trueLabels.length; j++) {
      const sameTrue = trueLabels[i] === trueLabels[j];
      const samePredicted = predictedLabels[i] === predictedLabels[j];
      if (sameTrue && samePredicted) tp++;
      else if (!sameTrue && samePredicted) fp++;
      else if (sameTrue && !samePredicted) fn++;
      else tn++;
    }
  }
  return { tp, fp, fn, tn, total: tp + fp + fn + tn };
}
export function randIndex(trueLabels, predictedLabels) {
  const counts = pairCounts(trueLabels, predictedLabels);
  return counts.total === 0 ? 1 : (counts.tp + counts.tn) / counts.total;
}
export function adjustedRandIndex(trueLabels, predictedLabels) {
  const { matrix } = contingencyMatrix(trueLabels, predictedLabels);
  const n = trueLabels.length;
  if (n < 2) return 1;
  const choose2 = (value) => (value * (value - 1)) / 2;
  let sumCells = 0;
  const rowSums = matrix.map((row) => row.reduce((a, b) => a + b, 0));
  const colSums = matrix[0].map((_, col) => matrix.reduce((sum, row) => sum + row[col], 0));
  for (const row of matrix) for (const value of row) sumCells += choose2(value);
  const sumRows = rowSums.reduce((sum, value) => sum + choose2(value), 0);
  const sumCols = colSums.reduce((sum, value) => sum + choose2(value), 0);
  const expected = (sumRows * sumCols) / choose2(n);
  const maximum = 0.5 * (sumRows + sumCols);
  if (maximum === expected) return sumCells === maximum ? 1 : 0;
  return (sumCells - expected) / (maximum - expected);
}
export function pairwisePrecisionRecallF1(trueLabels, predictedLabels) {
  const { tp, fp, fn } = pairCounts(trueLabels, predictedLabels);
  const precision = tp + fp === 0 ? 1 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 1 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { precision, recall, f1 };
}
export function entropy(labels) {
  const counts = clusterIndices(labels);
  let total = 0;
  for (const indices of counts.values()) {
    const probability = indices.length / labels.length;
    total -= probability * Math.log(probability);
  }
  return total;
}
export function mutualInformation(trueLabels, predictedLabels) {
  const { matrix } = contingencyMatrix(trueLabels, predictedLabels);
  const n = trueLabels.length;
  const rowSums = matrix.map((row) => row.reduce((a, b) => a + b, 0));
  const colSums = matrix[0].map((_, col) => matrix.reduce((sum, row) => sum + row[col], 0));
  let total = 0;
  matrix.forEach((row, i) => row.forEach((value, j) => {
    if (value > 0) total += (value / n) * Math.log((value * n) / (rowSums[i] * colSums[j]));
  }));
  return total;
}
export function normalizedMutualInformation(trueLabels, predictedLabels, average = "arithmetic") {
  const mi = mutualInformation(trueLabels, predictedLabels);
  const hTrue = entropy(trueLabels);
  const hPredicted = entropy(predictedLabels);
  if (hTrue === 0 && hPredicted === 0) return 1;
  if (average === "geometric") return mi / Math.sqrt(hTrue * hPredicted);
  if (average === "min") return mi / Math.min(hTrue, hPredicted);
  if (average === "max") return mi / Math.max(hTrue, hPredicted);
  return (2 * mi) / (hTrue + hPredicted);
}
export function homogeneityCompletenessVMeasure(trueLabels, predictedLabels) {
  const mi = mutualInformation(trueLabels, predictedLabels);
  const hTrue = entropy(trueLabels);
  const hPredicted = entropy(predictedLabels);
  const homogeneity = hPredicted === 0 ? 1 : mi / hPredicted;
  const completeness = hTrue === 0 ? 1 : mi / hTrue;
  const vMeasure = homogeneity + completeness === 0 ? 0 : (2 * homogeneity * completeness) / (homogeneity + completeness);
  return { homogeneity, completeness, vMeasure };
}
export function purityScore(trueLabels, predictedLabels) {
  const { matrix } = contingencyMatrix(trueLabels, predictedLabels);
  let correct = 0;
  for (let col = 0; col < matrix[0].length; col++) {
    correct += Math.max(...matrix.map((row) => row[col]));
  }
  return correct / trueLabels.length;
}
export function fowlkesMallowsIndex(trueLabels, predictedLabels) {
  const { precision, recall } = pairwisePrecisionRecallF1(trueLabels, predictedLabels);
  return Math.sqrt(precision * recall);
}
export function jaccardIndex(trueLabels, predictedLabels) {
  const { tp, fp, fn } = pairCounts(trueLabels, predictedLabels);
  return tp + fp + fn === 0 ? 1 : tp / (tp + fp + fn);
}
export function evaluateClustering(data, labels, trueLabels = null) {
  const validCount = uniqueLabels(labels.filter((label) => label !== -1)).length;
  const result = {
    nClusters: validCount,
    sizes: clusterSizes(labels),
    noiseRatio: noiseRatio(labels),
    inertia: validCount > 0 ? inertia(data, labels) : null,
    rSquared: validCount > 0 ? rSquared(data, labels) : null,
    silhouette: null,
    daviesBouldin: null,
    calinskiHarabasz: null,
    dunn: null,
  };
  if (validCount >= 2 && validCount < data.length) {
    result.silhouette = silhouetteScore(data, labels);
    result.daviesBouldin = daviesBouldinScore(data, labels);
    result.calinskiHarabasz = calinskiHarabaszScore(data, labels);
    result.dunn = dunnIndex(data, labels);
  }
  if (trueLabels) {
    result.adjustedRandIndex = adjustedRandIndex(trueLabels, labels);
    result.normalizedMutualInformation = normalizedMutualInformation(trueLabels, labels);
    result.purity = purityScore(trueLabels, labels);
    result.homogeneityCompleteness = homogeneityCompletenessVMeasure(trueLabels, labels);
    result.pairwise = pairwisePrecisionRecallF1(trueLabels, labels);
  }
  return result;
}
export function elbowKnee(ks, inertias) {
  if (ks.length !== inertias.length || ks.length < 3) throw new RangeError("elbow requires at least three points");
  const x1 = ks[0];
  const y1 = inertias[0];
  const x2 = ks[ks.length - 1];
  const y2 = inertias[inertias.length - 1];
  const denominator = Math.hypot(y2 - y1, x2 - x1);
  let bestIndex = 0;
  let bestDistance = -Infinity;
  ks.forEach((x, index) => {
    const distance = Math.abs((y2 - y1) * x - (x2 - x1) * inertias[index] + x2 * y1 - y2 * x1) / denominator;
    if (distance > bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  });
  return { k: ks[bestIndex], index: bestIndex, distance: bestDistance };
}
export function assertSameLabelLength(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) {
    throw new TypeError("label arrays must be non-empty and equal length");
  }
}
