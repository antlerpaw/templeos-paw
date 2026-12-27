import { SeededRNG } from "./rng.mjs";
import { clip, mean, softmax } from "./linalg.mjs";
export function normalizeScores(ranking, method = "minmax") {
  if (ranking.length === 0) {
    return [];
  }
  const scores = ranking.map((entry) => entry.score);
  if (method === "zscore") {
    const mu = mean(scores);
    const variance = mean(scores.map((score) => (score - mu) * (score - mu)));
    const sigma = Math.sqrt(variance) || 1;
    return ranking.map((entry) => ({ ...entry, normalizedScore: (entry.score - mu) / sigma }));
  }
  if (method === "softmax") {
    const probabilities = softmax(scores);
    return ranking.map((entry, index) => ({ ...entry, normalizedScore: probabilities[index] }));
  }
  if (method === "rank") {
    return ranking.map((entry, index) => ({
      ...entry,
      normalizedScore: 1 - index / Math.max(1, ranking.length),
    }));
  }
  const minScore = Math.min(...scores);
  const maxScore = Math.max(...scores);
  const span = Math.max(maxScore - minScore, 1e-9);
  return ranking.map((entry) => ({
    ...entry,
    normalizedScore: (entry.score - minScore) / span,
  }));
}
export function blendRankings(rankings, weights, k = 10, method = "minmax") {
  const scores = new Map();
  const sources = new Map();
  rankings.forEach((ranking, rankingIndex) => {
    const weight = weights[rankingIndex] ?? 0;
    const normalized = normalizeScores(ranking, method);
    for (const entry of normalized) {
      const itemId = String(entry.itemId);
      scores.set(itemId, (scores.get(itemId) ?? 0) + weight * entry.normalizedScore);
      if (!sources.has(itemId)) {
        sources.set(itemId, []);
      }
      sources.get(itemId).push(rankingIndex);
    }
  });
  const ranked = [...scores.entries()].map(([itemId, score]) => ({
    itemId,
    score,
    sources: sources.get(itemId),
  }));
  ranked.sort((a, b) => b.score - a.score || a.itemId.localeCompare(b.itemId));
  return ranked.slice(0, k);
}
export function reciprocalRankFusion(rankings, k = 10, constant = 60, weights = null) {
  const scores = new Map();
  rankings.forEach((ranking, rankingIndex) => {
    const weight = weights?.[rankingIndex] ?? 1;
    ranking.forEach((entry, rank) => {
      const itemId = String(entry.itemId);
      const contribution = weight / (constant + rank + 1);
      scores.set(itemId, (scores.get(itemId) ?? 0) + contribution);
    });
  });
  const ranked = [...scores.entries()].map(([itemId, score]) => ({ itemId, score }));
  ranked.sort((a, b) => b.score - a.score);
  return ranked.slice(0, k);
}
export function bordaCount(rankings, k = 10) {
  const scores = new Map();
  for (const ranking of rankings) {
    ranking.forEach((entry, rank) => {
      const itemId = String(entry.itemId);
      scores.set(itemId, (scores.get(itemId) ?? 0) + (ranking.length - rank));
    });
  }
  const ranked = [...scores.entries()].map(([itemId, score]) => ({ itemId, score }));
  ranked.sort((a, b) => b.score - a.score);
  return ranked.slice(0, k);
}
export function maximalMarginalRelevance(candidates, similarityFn, k = 10, lambda = 0.7) {
  const remaining = [...candidates];
  const selected = [];
  const normalized = normalizeScores(candidates, "minmax");
  const relevance = new Map(normalized.map((entry) => [String(entry.itemId), entry.normalizedScore]));
  while (selected.length < k && remaining.length > 0) {
    let bestIndex = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i];
      let maxSimilarity = 0;
      for (const chosen of selected) {
        maxSimilarity = Math.max(maxSimilarity, similarityFn(candidate.itemId, chosen.itemId));
      }
      const mmrScore = lambda * relevance.get(String(candidate.itemId)) - (1 - lambda) * maxSimilarity;
      if (mmrScore > bestScore) {
        bestScore = mmrScore;
        bestIndex = i;
      }
    }
    const [chosen] = remaining.splice(bestIndex, 1);
    selected.push({ ...chosen, mmrScore: bestScore });
  }
  return selected;
}
export function greedyDeterminantalPointProcess(candidates, kernelFn, k = 10) {
  const selected = [];
  const remaining = [...candidates];
  while (selected.length < k && remaining.length > 0) {
    let bestIndex = 0;
    let bestGain = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i];
      let gain = kernelFn(candidate.itemId, candidate.itemId);
      for (const chosen of selected) {
        gain -= Math.pow(kernelFn(candidate.itemId, chosen.itemId), 2);
      }
      gain += 0.01 * candidate.score;
      if (gain > bestGain) {
        bestGain = gain;
        bestIndex = i;
      }
    }
    const [chosen] = remaining.splice(bestIndex, 1);
    selected.push({ ...chosen, dppGain: bestGain });
  }
  return selected;
}
export function calibratedRerank(candidates, targetDistribution, itemCategory, k = 10, lambda = 0.5) {
  const selected = [];
  const remaining = [...candidates];
  const categoryCounts = new Map();
  while (selected.length < k && remaining.length > 0) {
    let bestIndex = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i];
      const category = itemCategory.get(String(candidate.itemId)) ?? "unknown";
      const currentShare = (categoryCounts.get(category) ?? 0) / Math.max(1, selected.length + 1);
      const targetShare = targetDistribution.get(category) ?? 0;
      const calibrationPenalty = Math.abs(currentShare - targetShare);
      const score = (1 - lambda) * candidate.score - lambda * calibrationPenalty;
      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }
    const [chosen] = remaining.splice(bestIndex, 1);
    const category = itemCategory.get(String(chosen.itemId)) ?? "unknown";
    categoryCounts.set(category, (categoryCounts.get(category) ?? 0) + 1);
    selected.push({ ...chosen, calibratedScore: bestScore });
  }
  return selected;
}
export function fairnessRerank(candidates, itemGroup, targetShares, k = 10) {
  const selected = [];
  const remaining = [...candidates];
  const groupCounts = new Map();
  while (selected.length < k && remaining.length > 0) {
    const position = selected.length + 1;
    let bestIndex = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i];
      const group = itemGroup.get(String(candidate.itemId)) ?? "unknown";
      const desiredCount = (targetShares.get(group) ?? 0) * position;
      const currentCount = groupCounts.get(group) ?? 0;
      const deficit = desiredCount - currentCount;
      const score = candidate.score + 0.5 * deficit;
      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }
    const [chosen] = remaining.splice(bestIndex, 1);
    const group = itemGroup.get(String(chosen.itemId)) ?? "unknown";
    groupCounts.set(group, (groupCounts.get(group) ?? 0) + 1);
    selected.push(chosen);
  }
  return selected;
}
export function applyBusinessRules(candidates, rules = {}) {
  const boosted = new Set((rules.boost ?? []).map(String));
  const buried = new Set((rules.bury ?? []).map(String));
  const blocked = new Set((rules.block ?? []).map(String));
  const boostAmount = rules.boostAmount ?? 0.5;
  const buryAmount = rules.buryAmount ?? 0.5;
  const adjusted = [];
  for (const candidate of candidates) {
    const itemId = String(candidate.itemId);
    if (blocked.has(itemId)) {
      continue;
    }
    let score = candidate.score;
    if (boosted.has(itemId)) {
      score += boostAmount;
    }
    if (buried.has(itemId)) {
      score -= buryAmount;
    }
    if (rules.maxPerCategory && rules.itemCategory) {
      adjusted.push({ ...candidate, score });
    } else {
      adjusted.push({ ...candidate, score });
    }
  }
  adjusted.sort((a, b) => b.score - a.score);
  if (rules.maxPerCategory && rules.itemCategory) {
    const counts = new Map();
    const filtered = [];
    for (const candidate of adjusted) {
      const category = rules.itemCategory.get(String(candidate.itemId)) ?? "unknown";
      const count = counts.get(category) ?? 0;
      if (count >= rules.maxPerCategory) {
        continue;
      }
      counts.set(category, count + 1);
      filtered.push(candidate);
    }
    return filtered;
  }
  return adjusted;
}
export function deduplicateRanking(ranking) {
  const seen = new Set();
  const result = [];
  for (const entry of ranking) {
    const itemId = String(entry.itemId);
    if (seen.has(itemId)) {
      continue;
    }
    seen.add(itemId);
    result.push(entry);
  }
  return result;
}
export function filterSeen(ranking, seenItemIds) {
  const seen = new Set([...seenItemIds].map(String));
  return ranking.filter((entry) => !seen.has(String(entry.itemId)));
}
export function candidateUnion(rankings, maxCandidates = 500) {
  const candidates = new Map();
  for (const ranking of rankings) {
    for (const entry of ranking) {
      const itemId = String(entry.itemId);
      if (!candidates.has(itemId)) {
        candidates.set(itemId, { itemId, sources: 0, bestRank: Infinity });
      }
      const candidate = candidates.get(itemId);
      candidate.sources += 1;
    }
    ranking.forEach((entry, rank) => {
      const candidate = candidates.get(String(entry.itemId));
      candidate.bestRank = Math.min(candidate.bestRank, rank);
    });
  }
  const result = [...candidates.values()];
  result.sort((a, b) => b.sources - a.sources || a.bestRank - b.bestRank);
  return result.slice(0, maxCandidates);
}
export class LambdaRankLite {
  constructor(dimension, options = {}) {
    this.dimension = dimension;
    this.learningRate = options.learningRate ?? 0.01;
    this.epochs = options.epochs ?? 30;
    this.seed = options.seed ?? 42;
    const rng = new SeededRNG(this.seed);
    this.weights = rng.normalVector(dimension, 0, 0.05);
    this.history = [];
  }
  score(features) {
    let total = 0;
    for (let d = 0; d < this.dimension; d++) {
      total += this.weights[d] * (features[d] ?? 0);
    }
    return total;
  }
  rank(items) {
    const ranked = items.map((item) => ({
      itemId: String(item.itemId),
      score: this.score(item.features),
      features: item.features,
    }));
    ranked.sort((a, b) => b.score - a.score);
    return ranked;
  }
  fit(queries) {
    const rng = new SeededRNG(this.seed + 10);
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      let totalLoss = 0;
      let pairs = 0;
      for (const query of rng.shuffle(queries)) {
        const items = query.items;
        for (let i = 0; i < items.length; i++) {
          for (let j = 0; j < items.length; j++) {
            if (items[i].relevance <= items[j].relevance) {
              continue;
            }
            const scoreI = this.score(items[i].features);
            const scoreJ = this.score(items[j].features);
            const diff = clip(scoreI - scoreJ, -30, 30);
            const coefficient = 1 / (1 + Math.exp(diff));
            const deltaNdcg = Math.abs(items[i].relevance - items[j].relevance);
            const lambdaValue = coefficient * deltaNdcg;
            totalLoss += -Math.log(1 / (1 + Math.exp(-diff)) + 1e-12);
            pairs += 1;
            for (let d = 0; d < this.dimension; d++) {
              const gradient = lambdaValue * ((items[i].features[d] ?? 0) - (items[j].features[d] ?? 0));
              this.weights[d] += this.learningRate * gradient;
            }
          }
        }
      }
      this.history.push({ epoch, loss: totalLoss / Math.max(1, pairs), pairs });
    }
    return this;
  }
}
export class PointwiseRanker {
  constructor(dimension, options = {}) {
    this.dimension = dimension;
    this.learningRate = options.learningRate ?? 0.01;
    this.epochs = options.epochs ?? 50;
    this.regularization = options.regularization ?? 0.001;
    const rng = new SeededRNG(options.seed ?? 42);
    this.weights = rng.normalVector(dimension, 0, 0.05);
    this.bias = 0;
    this.history = [];
  }
  predict(features) {
    let total = this.bias;
    for (let d = 0; d < this.dimension; d++) {
      total += this.weights[d] * (features[d] ?? 0);
    }
    return 1 / (1 + Math.exp(-clip(total, -30, 30)));
  }
  fit(samples) {
    const rng = new SeededRNG(123);
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      let totalLoss = 0;
      for (const sample of rng.shuffle(samples)) {
        const prediction = this.predict(sample.features);
        const error = prediction - sample.label;
        totalLoss += -(sample.label * Math.log(Math.max(prediction, 1e-12)) + (1 - sample.label) * Math.log(Math.max(1 - prediction, 1e-12)));
        this.bias -= this.learningRate * error;
        for (let d = 0; d < this.dimension; d++) {
          const gradient = error * (sample.features[d] ?? 0) + this.regularization * this.weights[d];
          this.weights[d] -= this.learningRate * gradient;
        }
      }
      this.history.push({ epoch, loss: totalLoss / Math.max(1, samples.length) });
    }
    return this;
  }
  rank(items) {
    const ranked = items.map((item) => ({
      itemId: String(item.itemId),
      score: this.predict(item.features),
    }));
    ranked.sort((a, b) => b.score - a.score);
    return ranked;
  }
}
export function slateDiversity(slate, similarityFn) {
  if (slate.length < 2) {
    return 0;
  }
  let sum = 0;
  let pairs = 0;
  for (let i = 0; i < slate.length; i++) {
    for (let j = i + 1; j < slate.length; j++) {
      sum += 1 - similarityFn(slate[i].itemId, slate[j].itemId);
      pairs += 1;
    }
  }
  return sum / pairs;
}
export function expectedSlateReward(slate, clickProbabilities, positionBias = null) {
  let total = 0;
  slate.forEach((entry, rank) => {
    const bias = positionBias?.[rank] ?? 1 / Math.log2(rank + 2);
    const probability = clickProbabilities.get(String(entry.itemId)) ?? entry.score ?? 0;
    total += bias * probability;
  });
  return total;
}
export function optimizeSlate(candidates, clickProbabilities, similarityFn, k = 10, diversityWeight = 0.2) {
  const selected = [];
  const remaining = [...candidates];
  while (selected.length < k && remaining.length > 0) {
    let bestIndex = 0;
    let bestObjective = -Infinity;
    const position = selected.length;
    const bias = 1 / Math.log2(position + 2);
    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i];
      const probability = clickProbabilities.get(String(candidate.itemId)) ?? candidate.score;
      let diversityBonus = 0;
      if (selected.length > 0) {
        let similaritySum = 0;
        for (const chosen of selected) {
          similaritySum += similarityFn(candidate.itemId, chosen.itemId);
        }
        diversityBonus = 1 - similaritySum / selected.length;
      }
      const objective = bias * probability + diversityWeight * diversityBonus;
      if (objective > bestObjective) {
        bestObjective = objective;
        bestIndex = i;
      }
    }
    const [chosen] = remaining.splice(bestIndex, 1);
    selected.push({ ...chosen, slateObjective: bestObjective });
  }
  return selected;
}
export function explorationBonus(count, total, coefficient = 0.1) {
  return coefficient * Math.sqrt(Math.log(Math.max(2, total)) / Math.max(1, count));
}
export function applyExploration(candidates, impressionCounts, totalImpressions, coefficient = 0.1) {
  const adjusted = candidates.map((candidate) => {
    const count = impressionCounts.get(String(candidate.itemId)) ?? 0;
    const bonus = explorationBonus(count, totalImpressions, coefficient);
    return { ...candidate, score: candidate.score + bonus, explorationBonus: bonus };
  });
  adjusted.sort((a, b) => b.score - a.score);
  return adjusted;
}
export function cascadeClickModel(slate, attractiveness) {
  const clickProbabilities = [];
  let survival = 1;
  for (const entry of slate) {
    const attraction = clip(attractiveness.get(String(entry.itemId)) ?? 0, 0, 1);
    clickProbabilities.push(survival * attraction);
    survival *= 1 - attraction;
  }
  return clickProbabilities;
}
