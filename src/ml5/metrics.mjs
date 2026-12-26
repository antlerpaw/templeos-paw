import { Rng } from './rng.mjs';
import {
  columnMeans, covarianceMatrix, euclidean, squaredDistance, matMulRaw,
  transposeRaw, trace, matrixSqrtSymmetric, jacobiEigen, median, mean, argmax,
} from './utils.mjs';
export function nearestCenterAssignments(samples, centers) {
  return samples.map((sample) => {
    let best = 0;
    let bestDistance = Infinity;
    centers.forEach((center, index) => {
      const distance = squaredDistance(sample, center);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = index;
      }
    });
    return { index: best, distance: Math.sqrt(bestDistance) };
  });
}
export function modeCoverage(samples, centers, options = {}) {
  const assignments = nearestCenterAssignments(samples, centers);
  const counts = new Array(centers.length).fill(0);
  let withinRadius = 0;
  const radius = options.radius ?? Infinity;
  for (const assignment of assignments) {
    counts[assignment.index] += 1;
    if (assignment.distance <= radius) withinRadius += 1;
  }
  const covered = counts.filter((count) => count > 0).length;
  const proportions = counts.map((count) => count / samples.length);
  let entropy = 0;
  for (const p of proportions) if (p > 0) entropy -= p * Math.log(p);
  const expected = samples.length / centers.length;
  let chiSquare = 0;
  for (const count of counts) chiSquare += ((count - expected) ** 2) / expected;
  return {
    counts,
    proportions,
    coveredModes: covered,
    totalModes: centers.length,
    coverage: covered / centers.length,
    entropy,
    maxEntropy: Math.log(centers.length),
    normalizedEntropy: entropy / Math.log(centers.length),
    chiSquare,
    withinRadiusFraction: withinRadius / samples.length,
    meanNearestDistance: mean(assignments.map((entry) => entry.distance)),
  };
}
export function frechetDistance(realRows, fakeRows, options = {}) {
  const eps = options.eps ?? 1e-6;
  const muReal = columnMeans(realRows);
  const muFake = columnMeans(fakeRows);
  const covReal = covarianceMatrix(realRows, eps);
  const covFake = covarianceMatrix(fakeRows, eps);
  const sqrtReal = matrixSqrtSymmetric(covReal);
  const middle = matMulRaw(matMulRaw(sqrtReal, covFake), sqrtReal);
  const symmetricMiddle = middle.map((row, i) => {
    return row.map((value, j) => 0.5 * (value + middle[j][i]));
  });
  const { values } = jacobiEigen(symmetricMiddle);
  let traceSqrt = 0;
  for (const value of values) traceSqrt += Math.sqrt(Math.max(value, 0));
  let meanTerm = 0;
  for (let i = 0; i < muReal.length; i++) meanTerm += (muReal[i] - muFake[i]) ** 2;
  const result = meanTerm + trace(covReal) + trace(covFake) - 2 * traceSqrt;
  return Math.max(0, result);
}
export function fidLike(realRows, fakeRows, featureFn = null, options = {}) {
  const realFeatures = featureFn ? realRows.map(featureFn) : realRows;
  const fakeFeatures = featureFn ? fakeRows.map(featureFn) : fakeRows;
  return frechetDistance(realFeatures, fakeFeatures, options);
}
export function randomProjectionFeatures(rows, outputDim, rng) {
  const inputDim = rows[0].length;
  const projection = [];
  for (let i = 0; i < inputDim; i++) {
    const row = [];
    for (let j = 0; j < outputDim; j++) row.push(rng.gaussian(0, 1 / Math.sqrt(inputDim)));
    projection.push(row);
  }
  return matMulRaw(rows, projection);
}
function pairwiseDistances(a, b) {
  const out = [];
  for (const rowA of a) {
    for (const rowB of b) out.push(euclidean(rowA, rowB));
  }
  return out;
}
export function mmdRbf(realRows, fakeRows, options = {}) {
  const distances = pairwiseDistances(realRows, fakeRows).filter((value) => value > 0);
  const bandwidth = options.bandwidth || median(distances) || 1;
  const kernel = (a, b) => Math.exp(-squaredDistance(a, b) / (2 * bandwidth * bandwidth));
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (const a of realRows) for (const b of realRows) xx += kernel(a, b);
  for (const a of fakeRows) for (const b of fakeRows) yy += kernel(a, b);
  for (const a of realRows) for (const b of fakeRows) xy += kernel(a, b);
  xx /= realRows.length * realRows.length;
  yy /= fakeRows.length * fakeRows.length;
  xy /= realRows.length * fakeRows.length;
  return { mmdSquared: Math.max(0, xx + yy - 2 * xy), mmd: Math.sqrt(Math.max(0, xx + yy - 2 * xy)), bandwidth };
}
export function slicedWasserstein(realRows, fakeRows, options = {}) {
  const rng = options.rng || new Rng(109);
  const projections = options.projections ?? 32;
  const dim = realRows[0].length;
  let total = 0;
  for (let p = 0; p < projections; p++) {
    const direction = Array.from({ length: dim }, () => rng.gaussian());
    const norm = Math.sqrt(direction.reduce((sum, v) => sum + v * v, 0)) || 1;
    const unit = direction.map((value) => value / norm);
    const realProjected = realRows
      .map((row) => row.reduce((sum, value, i) => sum + value * unit[i], 0))
      .sort((a, b) => a - b);
    const fakeProjected = fakeRows
      .map((row) => row.reduce((sum, value, i) => sum + value * unit[i], 0))
      .sort((a, b) => a - b);
    const count = Math.min(realProjected.length, fakeProjected.length);
    let sum = 0;
    for (let i = 0; i < count; i++) {
      const realIndex = Math.floor((i / count) * realProjected.length);
      const fakeIndex = Math.floor((i / count) * fakeProjected.length);
      sum += Math.abs(realProjected[realIndex] - fakeProjected[fakeIndex]);
    }
    total += sum / count;
  }
  return total / projections;
}
function kthNearestDistances(rows, k) {
  return rows.map((row, index) => {
    const distances = [];
    rows.forEach((other, otherIndex) => {
      if (index !== otherIndex) distances.push(euclidean(row, other));
    });
    distances.sort((a, b) => a - b);
    return distances[Math.min(k - 1, distances.length - 1)];
  });
}
export function precisionRecall(realRows, fakeRows, k = 3) {
  const realRadii = kthNearestDistances(realRows, k);
  const fakeRadii = kthNearestDistances(fakeRows, k);
  let precise = 0;
  for (const fake of fakeRows) {
    let inside = false;
    realRows.forEach((real, index) => {
      if (euclidean(fake, real) <= realRadii[index]) inside = true;
    });
    if (inside) precise += 1;
  }
  let recalled = 0;
  for (const real of realRows) {
    let inside = false;
    fakeRows.forEach((fake, index) => {
      if (euclidean(real, fake) <= fakeRadii[index]) inside = true;
    });
    if (inside) recalled += 1;
  }
  return {
    precision: precise / fakeRows.length,
    recall: recalled / realRows.length,
  };
}
export function nearestNeighborStats(samples, reference) {
  const distances = samples.map((sample) => {
    let best = Infinity;
    for (const row of reference) best = Math.min(best, euclidean(sample, row));
    return best;
  });
  const sorted = [...distances].sort((a, b) => a - b);
  return {
    mean: mean(distances),
    median: median(distances),
    min: sorted[0],
    max: sorted[sorted.length - 1],
    p90: sorted[Math.floor(0.9 * (sorted.length - 1))],
  };
}
export function pairwiseDiversity(samples, maxPairs = 2000, rng = new Rng(113)) {
  const distances = [];
  const pairs = Math.min(maxPairs, (samples.length * (samples.length - 1)) / 2);
  let attempts = 0;
  while (distances.length < pairs && attempts < pairs * 4) {
    attempts += 1;
    const a = rng.integer(0, samples.length);
    const b = rng.integer(0, samples.length);
    if (a === b) continue;
    distances.push(euclidean(samples[a], samples[b]));
  }
  return {
    meanPairwiseDistance: mean(distances),
    medianPairwiseDistance: median(distances),
    minPairwiseDistance: Math.min(...distances),
  };
}
export function discriminatorAuc(realScores, fakeScores) {
  const combined = [
    ...realScores.map((score) => ({ score, label: 1 })),
    ...fakeScores.map((score) => ({ score, label: 0 })),
  ].sort((a, b) => a.score - b.score);
  let rankSum = 0;
  let i = 0;
  while (i < combined.length) {
    let j = i;
    while (j < combined.length && combined[j].score === combined[i].score) j++;
    const averageRank = (i + 1 + j) / 2;
    for (let k = i; k < j; k++) if (combined[k].label === 1) rankSum += averageRank;
    i = j;
  }
  const positives = realScores.length;
  const negatives = fakeScores.length;
  return (rankSum - (positives * (positives + 1)) / 2) / (positives * negatives);
}
export function calibrationError(probabilities, labels, bins = 10) {
  const bucketCounts = new Array(bins).fill(0);
  const bucketProb = new Array(bins).fill(0);
  const bucketLabel = new Array(bins).fill(0);
  probabilities.forEach((probability, index) => {
    const bucket = Math.min(bins - 1, Math.floor(probability * bins));
    bucketCounts[bucket] += 1;
    bucketProb[bucket] += probability;
    bucketLabel[bucket] += labels[index];
  });
  let error = 0;
  for (let bucket = 0; bucket < bins; bucket++) {
    if (!bucketCounts[bucket]) continue;
    const avgProb = bucketProb[bucket] / bucketCounts[bucket];
    const avgLabel = bucketLabel[bucket] / bucketCounts[bucket];
    error += (bucketCounts[bucket] / probabilities.length) * Math.abs(avgProb - avgLabel);
  }
  return error;
}
export function inceptionScoreLike(probabilityRows, splits = 1) {
  const scores = [];
  const splitSize = Math.floor(probabilityRows.length / splits);
  for (let split = 0; split < splits; split++) {
    const rows = probabilityRows.slice(split * splitSize, (split + 1) * splitSize);
    const marginal = columnMeans(rows);
    let klTotal = 0;
    for (const row of rows) {
      let kl = 0;
      row.forEach((p, index) => {
        if (p > 0) kl += p * Math.log(p / Math.max(marginal[index], 1e-12));
      });
      klTotal += kl;
    }
    scores.push(Math.exp(klTotal / rows.length));
  }
  return { mean: mean(scores), splits: scores };
}
export function classBalance(labels, classes) {
  const counts = new Array(classes).fill(0);
  for (const label of labels) counts[label] += 1;
  const proportions = counts.map((count) => count / labels.length);
  let entropy = 0;
  for (const p of proportions) if (p > 0) entropy -= p * Math.log(p);
  return { counts, proportions, entropy, normalizedEntropy: entropy / Math.log(classes) };
}
export function conditionalAccuracy(samples, labels, centers) {
  let correct = 0;
  samples.forEach((sample, index) => {
    let best = 0;
    let bestDistance = Infinity;
    centers.forEach((center, centerIndex) => {
      const distance = squaredDistance(sample, center);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = centerIndex;
      }
    });
    if (best === labels[index]) correct += 1;
  });
  return correct / samples.length;
}
export function evaluateSamples(realRows, fakeRows, options = {}) {
  const rng = options.rng || new Rng(127);
  const report = {
    fidLike: fidLike(realRows, fakeRows, options.featureFn || null),
    mmd: mmdRbf(realRows.slice(0, 128), fakeRows.slice(0, 128)).mmd,
    slicedWasserstein: slicedWasserstein(realRows, fakeRows, { rng, projections: 16 }),
    nearestNeighbor: nearestNeighborStats(fakeRows, realRows),
    diversity: pairwiseDiversity(fakeRows, 500, rng),
    realMean: columnMeans(realRows),
    fakeMean: columnMeans(fakeRows),
  };
  if (options.centers) report.modeCoverage = modeCoverage(fakeRows, options.centers, options);
  if (options.precisionRecall) {
    report.precisionRecall = precisionRecall(
      realRows.slice(0, 128),
      fakeRows.slice(0, 128),
      options.k ?? 3,
    );
  }
  return report;
}
export function classifierAgreement(probabilityRows, labels) {
  let correct = 0;
  probabilityRows.forEach((row, index) => {
    if (argmax(row) === labels[index]) correct += 1;
  });
  return correct / labels.length;
}
export { transposeRaw };
