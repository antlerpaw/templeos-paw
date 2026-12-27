import { SeededRNG } from "./rng.mjs";
import { clip, mean, stdDev } from "./linalg.mjs";
export function precisionAtK(recommended, relevant, k = 10) {
  const top = recommended.slice(0, k);
  if (top.length === 0) {
    return 0;
  }
  let hits = 0;
  for (const itemId of top) {
    if (relevant.has(String(itemId))) {
      hits += 1;
    }
  }
  return hits / top.length;
}
export function recallAtK(recommended, relevant, k = 10) {
  if (relevant.size === 0) {
    return 0;
  }
  const top = recommended.slice(0, k);
  let hits = 0;
  for (const itemId of top) {
    if (relevant.has(String(itemId))) {
      hits += 1;
    }
  }
  return hits / relevant.size;
}
export function hitRateAtK(recommended, relevant, k = 10) {
  const top = recommended.slice(0, k);
  for (const itemId of top) {
    if (relevant.has(String(itemId))) {
      return 1;
    }
  }
  return 0;
}
export function f1AtK(recommended, relevant, k = 10) {
  const precision = precisionAtK(recommended, relevant, k);
  const recall = recallAtK(recommended, relevant, k);
  if (precision + recall === 0) {
    return 0;
  }
  return (2 * precision * recall) / (precision + recall);
}
export function dcgAtK(recommended, relevance, k = 10) {
  let sum = 0;
  const top = recommended.slice(0, k);
  for (let rank = 0; rank < top.length; rank++) {
    const grade = relevance.get(String(top[rank])) ?? 0;
    const gain = Math.pow(2, grade) - 1;
    sum += gain / Math.log2(rank + 2);
  }
  return sum;
}
export function idealDcgAtK(relevance, k = 10) {
  const grades = [...relevance.values()].sort((a, b) => b - a).slice(0, k);
  let sum = 0;
  for (let rank = 0; rank < grades.length; rank++) {
    const gain = Math.pow(2, grades[rank]) - 1;
    sum += gain / Math.log2(rank + 2);
  }
  return sum;
}
export function ndcgAtK(recommended, relevance, k = 10) {
  const relevanceMap = relevance instanceof Map ? relevance : new Map([...relevance].map((itemId) => [String(itemId), 1]));
  const ideal = idealDcgAtK(relevanceMap, k);
  if (ideal === 0) {
    return 0;
  }
  return dcgAtK(recommended, relevanceMap, k) / ideal;
}
export function averagePrecisionAtK(recommended, relevant, k = 10) {
  if (relevant.size === 0) {
    return 0;
  }
  const top = recommended.slice(0, k);
  let hits = 0;
  let sum = 0;
  for (let rank = 0; rank < top.length; rank++) {
    if (relevant.has(String(top[rank]))) {
      hits += 1;
      sum += hits / (rank + 1);
    }
  }
  return sum / Math.min(relevant.size, k);
}
export function reciprocalRank(recommended, relevant) {
  for (let rank = 0; rank < recommended.length; rank++) {
    if (relevant.has(String(recommended[rank]))) {
      return 1 / (rank + 1);
    }
  }
  return 0;
}
export function meanAveragePrecision(recommendationsByUser, relevantByUser, k = 10) {
  const scores = [];
  for (const [userId, relevant] of relevantByUser.entries()) {
    const recommended = recommendationsByUser.get(userId) ?? [];
    scores.push(averagePrecisionAtK(recommended, relevant, k));
  }
  return mean(scores);
}
export function meanReciprocalRank(recommendationsByUser, relevantByUser) {
  const scores = [];
  for (const [userId, relevant] of relevantByUser.entries()) {
    const recommended = recommendationsByUser.get(userId) ?? [];
    scores.push(reciprocalRank(recommended, relevant));
  }
  return mean(scores);
}
export function rmse(predictions) {
  if (predictions.length === 0) {
    return 0;
  }
  let sum = 0;
  for (const entry of predictions) {
    const error = entry.predicted - entry.actual;
    sum += error * error;
  }
  return Math.sqrt(sum / predictions.length);
}
export function mae(predictions) {
  if (predictions.length === 0) {
    return 0;
  }
  let sum = 0;
  for (const entry of predictions) {
    sum += Math.abs(entry.predicted - entry.actual);
  }
  return sum / predictions.length;
}
export function meanSquaredError(predictions) {
  if (predictions.length === 0) {
    return 0;
  }
  let sum = 0;
  for (const entry of predictions) {
    const error = entry.predicted - entry.actual;
    sum += error * error;
  }
  return sum / predictions.length;
}
export function logLoss(samples) {
  if (samples.length === 0) {
    return 0;
  }
  let sum = 0;
  for (const sample of samples) {
    const p = clip(sample.predicted, 1e-12, 1 - 1e-12);
    sum += sample.actual * Math.log(p) + (1 - sample.actual) * Math.log(1 - p);
  }
  return -sum / samples.length;
}
export function auc(samples) {
  const positives = samples.filter((sample) => sample.actual === 1);
  const negatives = samples.filter((sample) => sample.actual === 0);
  if (positives.length === 0 || negatives.length === 0) {
    return 0.5;
  }
  let wins = 0;
  for (const positive of positives) {
    for (const negative of negatives) {
      if (positive.predicted > negative.predicted) {
        wins += 1;
      } else if (positive.predicted === negative.predicted) {
        wins += 0.5;
      }
    }
  }
  return wins / (positives.length * negatives.length);
}
export function brierScore(samples) {
  if (samples.length === 0) {
    return 0;
  }
  let sum = 0;
  for (const sample of samples) {
    const error = sample.predicted - sample.actual;
    sum += error * error;
  }
  return sum / samples.length;
}
export function catalogCoverage(recommendationsByUser, catalogSize) {
  if (catalogSize <= 0) {
    return 0;
  }
  const seen = new Set();
  for (const recommended of recommendationsByUser.values()) {
    for (const itemId of recommended) {
      seen.add(String(itemId));
    }
  }
  return seen.size / catalogSize;
}
export function intraListDiversity(recommended, similarityFn) {
  if (recommended.length < 2) {
    return 0;
  }
  let sum = 0;
  let pairs = 0;
  for (let i = 0; i < recommended.length; i++) {
    for (let j = i + 1; j < recommended.length; j++) {
      sum += 1 - similarityFn(recommended[i], recommended[j]);
      pairs += 1;
    }
  }
  return pairs === 0 ? 0 : sum / pairs;
}
export function novelty(recommended, popularity, totalInteractions) {
  if (recommended.length === 0 || totalInteractions <= 0) {
    return 0;
  }
  let sum = 0;
  for (const itemId of recommended) {
    const count = popularity.get(String(itemId)) ?? 1;
    const probability = count / totalInteractions;
    sum += -Math.log2(Math.max(probability, 1e-12));
  }
  return sum / recommended.length;
}
export function giniCoefficient(counts) {
  const sorted = [...counts].sort((a, b) => a - b);
  const n = sorted.length;
  if (n === 0) {
    return 0;
  }
  const total = sorted.reduce((sum, value) => sum + value, 0);
  if (total === 0) {
    return 0;
  }
  let weighted = 0;
  for (let i = 0; i < n; i++) {
    weighted += (i + 1) * sorted[i];
  }
  return (2 * weighted) / (n * total) - (n + 1) / n;
}
export function exposureCounts(recommendationsByUser) {
  const counts = new Map();
  for (const recommended of recommendationsByUser.values()) {
    recommended.forEach((itemId, rank) => {
      const key = String(itemId);
      const previous = counts.get(key) ?? { count: 0, weightedExposure: 0 };
      previous.count += 1;
      previous.weightedExposure += 1 / Math.log2(rank + 2);
      counts.set(key, previous);
    });
  }
  return counts;
}
export function serendipity(recommended, relevant, unexpectedness) {
  if (recommended.length === 0) {
    return 0;
  }
  let sum = 0;
  for (const itemId of recommended) {
    if (relevant.has(String(itemId))) {
      sum += unexpectedness.get(String(itemId)) ?? 0;
    }
  }
  return sum / recommended.length;
}
export function calibrationError(samples, bins = 10) {
  const bucketSums = new Array(bins).fill(0);
  const bucketActual = new Array(bins).fill(0);
  const bucketCounts = new Array(bins).fill(0);
  for (const sample of samples) {
    const index = Math.min(bins - 1, Math.floor(clip(sample.predicted, 0, 1) * bins));
    bucketSums[index] += sample.predicted;
    bucketActual[index] += sample.actual;
    bucketCounts[index] += 1;
  }
  let error = 0;
  let total = 0;
  for (let i = 0; i < bins; i++) {
    if (bucketCounts[i] === 0) {
      continue;
    }
    const predictedMean = bucketSums[i] / bucketCounts[i];
    const actualMean = bucketActual[i] / bucketCounts[i];
    error += bucketCounts[i] * Math.abs(predictedMean - actualMean);
    total += bucketCounts[i];
  }
  return total === 0 ? 0 : error / total;
}
export function evaluateRanking(recommendationsByUser, relevantByUser, options = {}) {
  const ks = options.ks ?? [5, 10, 20];
  const result = { users: relevantByUser.size };
  for (const k of ks) {
    const precisions = [];
    const recalls = [];
    const ndcgs = [];
    const maps = [];
    const hits = [];
    for (const [userId, relevant] of relevantByUser.entries()) {
      const recommended = recommendationsByUser.get(userId) ?? [];
      precisions.push(precisionAtK(recommended, relevant, k));
      recalls.push(recallAtK(recommended, relevant, k));
      ndcgs.push(ndcgAtK(recommended, relevant, k));
      maps.push(averagePrecisionAtK(recommended, relevant, k));
      hits.push(hitRateAtK(recommended, relevant, k));
    }
    result[`precision@${k}`] = mean(precisions);
    result[`recall@${k}`] = mean(recalls);
    result[`ndcg@${k}`] = mean(ndcgs);
    result[`map@${k}`] = mean(maps);
    result[`hitRate@${k}`] = mean(hits);
  }
  result.mrr = meanReciprocalRank(recommendationsByUser, relevantByUser);
  if (options.catalogSize) {
    result.coverage = catalogCoverage(recommendationsByUser, options.catalogSize);
  }
  return result;
}
export function evaluateRatings(predictions) {
  return {
    count: predictions.length,
    rmse: rmse(predictions),
    mae: mae(predictions),
    mse: meanSquaredError(predictions),
    bias: predictions.length ? mean(predictions.map((entry) => entry.predicted - entry.actual)) : 0,
  };
}
export function bootstrapConfidenceInterval(values, options = {}) {
  const iterations = options.iterations ?? 1000;
  const alpha = options.alpha ?? 0.05;
  const rng = new SeededRNG(options.seed ?? 42);
  if (values.length === 0) {
    return { mean: 0, lower: 0, upper: 0, std: 0 };
  }
  const means = [];
  for (let iter = 0; iter < iterations; iter++) {
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[rng.int(0, values.length)];
    }
    means.push(sum / values.length);
  }
  means.sort((a, b) => a - b);
  const lowerIndex = Math.floor((alpha / 2) * means.length);
  const upperIndex = Math.min(means.length - 1, Math.ceil((1 - alpha / 2) * means.length) - 1);
  return {
    mean: mean(values),
    lower: means[lowerIndex],
    upper: means[upperIndex],
    std: stdDev(values, true),
  };
}
export function pairedBootstrapDifference(valuesA, valuesB, options = {}) {
  if (valuesA.length !== valuesB.length) {
    throw new RangeError("paired bootstrap requires equal lengths");
  }
  const differences = valuesA.map((value, index) => value - valuesB[index]);
  const interval = bootstrapConfidenceInterval(differences, options);
  const positiveFraction = differences.filter((value) => value > 0).length / Math.max(1, differences.length);
  return { ...interval, positiveFraction, significant: interval.lower > 0 || interval.upper < 0 };
}
export function rankBiasedOverlap(listA, listB, persistence = 0.9, depth = null) {
  const maxDepth = depth ?? Math.max(listA.length, listB.length);
  const setA = new Set();
  const setB = new Set();
  let sum = 0;
  let weight = 1;
  for (let rank = 0; rank < maxDepth; rank++) {
    if (rank < listA.length) {
      setA.add(String(listA[rank]));
    }
    if (rank < listB.length) {
      setB.add(String(listB[rank]));
    }
    let overlap = 0;
    for (const itemId of setA) {
      if (setB.has(itemId)) {
        overlap += 1;
      }
    }
    const agreement = overlap / (rank + 1);
    sum += weight * agreement;
    weight *= persistence;
  }
  return (1 - persistence) * sum;
}
export function kendallTau(listA, listB) {
  const positionB = new Map(listB.map((itemId, index) => [String(itemId), index]));
  const common = listA.filter((itemId) => positionB.has(String(itemId)));
  if (common.length < 2) {
    return 0;
  }
  let concordant = 0;
  let discordant = 0;
  for (let i = 0; i < common.length; i++) {
    for (let j = i + 1; j < common.length; j++) {
      const orderB = positionB.get(String(common[i])) - positionB.get(String(common[j]));
      if (orderB < 0) {
        concordant += 1;
      } else if (orderB > 0) {
        discordant += 1;
      }
    }
  }
  const total = concordant + discordant;
  return total === 0 ? 0 : (concordant - discordant) / total;
}
