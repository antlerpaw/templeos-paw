import { clip, mean } from "./linalg.mjs";
export function cosineSimilarity(mapA, mapB) {
  let numerator = 0;
  let normA = 0;
  let normB = 0;
  for (const [key, value] of mapA.entries()) {
    normA += value * value;
    if (mapB.has(key)) {
      numerator += value * mapB.get(key);
    }
  }
  for (const value of mapB.values()) {
    normB += value * value;
  }
  const denom = Math.sqrt(normA * normB);
  return denom === 0 ? 0 : numerator / denom;
}
export function pearsonSimilarity(mapA, mapB) {
  const common = [];
  for (const key of mapA.keys()) {
    if (mapB.has(key)) {
      common.push(key);
    }
  }
  if (common.length < 2) {
    return 0;
  }
  const valuesA = common.map((key) => mapA.get(key));
  const valuesB = common.map((key) => mapB.get(key));
  const meanA = mean(valuesA);
  const meanB = mean(valuesB);
  let numerator = 0;
  let denomA = 0;
  let denomB = 0;
  for (let i = 0; i < common.length; i++) {
    const da = valuesA[i] - meanA;
    const db = valuesB[i] - meanB;
    numerator += da * db;
    denomA += da * da;
    denomB += db * db;
  }
  const denom = Math.sqrt(denomA * denomB);
  return denom === 0 ? 0 : numerator / denom;
}
export function adjustedCosineSimilarity(mapA, mapB, userMeans) {
  let numerator = 0;
  let denomA = 0;
  let denomB = 0;
  for (const [userId, ratingA] of mapA.entries()) {
    if (!mapB.has(userId)) {
      continue;
    }
    const userMean = userMeans.get(userId) ?? 0;
    const centeredA = ratingA - userMean;
    const centeredB = mapB.get(userId) - userMean;
    numerator += centeredA * centeredB;
    denomA += centeredA * centeredA;
    denomB += centeredB * centeredB;
  }
  const denom = Math.sqrt(denomA * denomB);
  return denom === 0 ? 0 : numerator / denom;
}
export function jaccardSimilarity(setA, setB) {
  if (setA.size === 0 && setB.size === 0) {
    return 0;
  }
  let intersection = 0;
  for (const value of setA) {
    if (setB.has(value)) {
      intersection += 1;
    }
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}
export function overlapCoefficient(setA, setB) {
  const denom = Math.min(setA.size, setB.size);
  if (denom === 0) {
    return 0;
  }
  let intersection = 0;
  for (const value of setA) {
    if (setB.has(value)) {
      intersection += 1;
    }
  }
  return intersection / denom;
}
export function shrinkage(similarity, commonCount, shrinkageFactor = 10) {
  if (commonCount <= 0) {
    return 0;
  }
  return similarity * (commonCount / (commonCount + shrinkageFactor));
}
export function significanceWeighting(similarity, commonCount, threshold = 50) {
  const factor = Math.min(commonCount, threshold) / threshold;
  return similarity * factor;
}
function buildMaps(store) {
  const userRatings = new Map();
  const itemRatings = new Map();
  for (const record of store.interactions) {
    if (!userRatings.has(record.userId)) {
      userRatings.set(record.userId, new Map());
    }
    if (!itemRatings.has(record.itemId)) {
      itemRatings.set(record.itemId, new Map());
    }
    userRatings.get(record.userId).set(record.itemId, record.rating);
    itemRatings.get(record.itemId).set(record.userId, record.rating);
  }
  return { userRatings, itemRatings };
}
export class UserBasedCF {
  constructor(options = {}) {
    this.neighbors = options.neighbors ?? 30;
    this.similarityName = options.similarity ?? "pearson";
    this.shrinkageFactor = options.shrinkage ?? 10;
    this.minCommon = options.minCommon ?? 2;
    this.store = null;
    this.userRatings = new Map();
    this.similarityCache = new Map();
  }
  fit(store) {
    this.store = store;
    const maps = buildMaps(store);
    this.userRatings = maps.userRatings;
    this.itemRatings = maps.itemRatings;
    this.similarityCache.clear();
    return this;
  }
  similarity(userA, userB) {
    const key = userA < userB ? `${userA}|${userB}` : `${userB}|${userA}`;
    if (this.similarityCache.has(key)) {
      return this.similarityCache.get(key);
    }
    const mapA = this.userRatings.get(String(userA)) ?? new Map();
    const mapB = this.userRatings.get(String(userB)) ?? new Map();
    let common = 0;
    for (const itemId of mapA.keys()) {
      if (mapB.has(itemId)) {
        common += 1;
      }
    }
    let value = 0;
    if (common >= this.minCommon) {
      if (this.similarityName === "cosine") {
        value = cosineSimilarity(mapA, mapB);
      } else if (this.similarityName === "jaccard") {
        value = jaccardSimilarity(new Set(mapA.keys()), new Set(mapB.keys()));
      } else {
        value = pearsonSimilarity(mapA, mapB);
      }
      value = shrinkage(value, common, this.shrinkageFactor);
    }
    this.similarityCache.set(key, value);
    return value;
  }
  nearestNeighbors(userId, count = this.neighbors) {
    const scored = [];
    for (const otherId of this.userRatings.keys()) {
      if (otherId === String(userId)) {
        continue;
      }
      const sim = this.similarity(userId, otherId);
      if (sim > 0) {
        scored.push({ userId: otherId, similarity: sim });
      }
    }
    scored.sort((a, b) => b.similarity - a.similarity);
    return scored.slice(0, count);
  }
  predict(userId, itemId) {
    const targetMean = this.store ? this.store.userMean(userId) : 0;
    let numerator = 0;
    let denominator = 0;
    for (const neighbor of this.nearestNeighbors(userId)) {
      const neighborRatings = this.userRatings.get(neighbor.userId);
      if (!neighborRatings || !neighborRatings.has(String(itemId))) {
        continue;
      }
      const neighborMean = this.store.userMean(neighbor.userId);
      numerator += neighbor.similarity * (neighborRatings.get(String(itemId)) - neighborMean);
      denominator += Math.abs(neighbor.similarity);
    }
    if (denominator === 0) {
      const itemMean = this.store ? this.store.itemMean(itemId) : targetMean;
      return clip((targetMean + itemMean) / 2, 1, 5);
    }
    return clip(targetMean + numerator / denominator, 1, 5);
  }
  recommend(userId, k = 10, excludeSeen = true) {
    const seen = excludeSeen && this.store ? this.store.userItemSet(userId) : new Set();
    const scores = new Map();
    const weights = new Map();
    const targetMean = this.store ? this.store.userMean(userId) : 0;
    for (const neighbor of this.nearestNeighbors(userId)) {
      const neighborMean = this.store.userMean(neighbor.userId);
      const ratings = this.userRatings.get(neighbor.userId) ?? new Map();
      for (const [itemId, rating] of ratings.entries()) {
        if (seen.has(itemId)) {
          continue;
        }
        const contribution = neighbor.similarity * (rating - neighborMean);
        scores.set(itemId, (scores.get(itemId) ?? 0) + contribution);
        weights.set(itemId, (weights.get(itemId) ?? 0) + Math.abs(neighbor.similarity));
      }
    }
    const ranked = [...scores.entries()].map(([itemId, score]) => ({
      itemId,
      score: targetMean + score / Math.max(weights.get(itemId), 1e-9),
    }));
    ranked.sort((a, b) => b.score - a.score || a.itemId.localeCompare(b.itemId));
    return ranked.slice(0, k);
  }
  explain(userId, itemId) {
    const contributors = [];
    for (const neighbor of this.nearestNeighbors(userId)) {
      const ratings = this.userRatings.get(neighbor.userId);
      if (ratings && ratings.has(String(itemId))) {
        contributors.push({
          userId: neighbor.userId,
          similarity: neighbor.similarity,
          rating: ratings.get(String(itemId)),
        });
      }
    }
    return { userId: String(userId), itemId: String(itemId), contributors };
  }
}
export class ItemBasedCF {
  constructor(options = {}) {
    this.neighbors = options.neighbors ?? 30;
    this.similarityName = options.similarity ?? "adjustedCosine";
    this.shrinkageFactor = options.shrinkage ?? 10;
    this.minCommon = options.minCommon ?? 2;
    this.store = null;
    this.userRatings = new Map();
    this.itemRatings = new Map();
    this.similarityCache = new Map();
    this.userMeans = new Map();
  }
  fit(store) {
    this.store = store;
    const maps = buildMaps(store);
    this.userRatings = maps.userRatings;
    this.itemRatings = maps.itemRatings;
    this.userMeans = new Map();
    for (const userId of this.userRatings.keys()) {
      this.userMeans.set(userId, store.userMean(userId));
    }
    this.similarityCache.clear();
    this.precomputeSimilarities();
    return this;
  }
  rawSimilarity(itemA, itemB) {
    const mapA = this.itemRatings.get(String(itemA)) ?? new Map();
    const mapB = this.itemRatings.get(String(itemB)) ?? new Map();
    let common = 0;
    for (const userId of mapA.keys()) {
      if (mapB.has(userId)) {
        common += 1;
      }
    }
    if (common < this.minCommon) {
      return 0;
    }
    let value = 0;
    if (this.similarityName === "cosine") {
      value = cosineSimilarity(mapA, mapB);
    } else if (this.similarityName === "jaccard") {
      value = jaccardSimilarity(new Set(mapA.keys()), new Set(mapB.keys()));
    } else if (this.similarityName === "pearson") {
      value = pearsonSimilarity(mapA, mapB);
    } else {
      value = adjustedCosineSimilarity(mapA, mapB, this.userMeans);
    }
    return shrinkage(value, common, this.shrinkageFactor);
  }
  precomputeSimilarities() {
    const itemIds = [...this.itemRatings.keys()];
    this.neighborMap = new Map();
    for (const itemId of itemIds) {
      const scored = [];
      for (const otherId of itemIds) {
        if (otherId === itemId) {
          continue;
        }
        const sim = this.rawSimilarity(itemId, otherId);
        if (sim > 0) {
          scored.push({ itemId: otherId, similarity: sim });
        }
      }
      scored.sort((a, b) => b.similarity - a.similarity);
      this.neighborMap.set(itemId, scored.slice(0, this.neighbors));
    }
  }
  similarity(itemA, itemB) {
    return this.rawSimilarity(itemA, itemB);
  }
  similarItems(itemId, k = 10) {
    return (this.neighborMap?.get(String(itemId)) ?? []).slice(0, k);
  }
  predict(userId, itemId) {
    const ratings = this.userRatings.get(String(userId)) ?? new Map();
    let numerator = 0;
    let denominator = 0;
    for (const [ratedItemId, rating] of ratings.entries()) {
      const sim = this.rawSimilarity(itemId, ratedItemId);
      if (sim <= 0) {
        continue;
      }
      numerator += sim * rating;
      denominator += Math.abs(sim);
    }
    if (denominator === 0) {
      return this.store ? clip(this.store.itemMean(itemId), 1, 5) : 3;
    }
    return clip(numerator / denominator, 1, 5);
  }
  recommend(userId, k = 10, excludeSeen = true) {
    const ratings = this.userRatings.get(String(userId)) ?? new Map();
    const seen = excludeSeen ? new Set(ratings.keys()) : new Set();
    const scores = new Map();
    const weights = new Map();
    const userMean = this.store ? this.store.userMean(userId) : 3;
    for (const [ratedItemId, rating] of ratings.entries()) {
      const centered = rating - userMean;
      for (const neighbor of this.similarItems(ratedItemId, this.neighbors)) {
        if (seen.has(neighbor.itemId)) {
          continue;
        }
        scores.set(neighbor.itemId, (scores.get(neighbor.itemId) ?? 0) + neighbor.similarity * centered);
        weights.set(neighbor.itemId, (weights.get(neighbor.itemId) ?? 0) + Math.abs(neighbor.similarity));
      }
    }
    const ranked = [...scores.entries()].map(([itemId, score]) => ({
      itemId,
      score: userMean + score / Math.max(weights.get(itemId), 1e-9),
    }));
    ranked.sort((a, b) => b.score - a.score || a.itemId.localeCompare(b.itemId));
    return ranked.slice(0, k);
  }
  explain(userId, itemId) {
    const ratings = this.userRatings.get(String(userId)) ?? new Map();
    const contributors = [];
    for (const [ratedItemId, rating] of ratings.entries()) {
      const sim = this.rawSimilarity(itemId, ratedItemId);
      if (sim > 0) {
        contributors.push({ itemId: ratedItemId, similarity: sim, rating });
      }
    }
    contributors.sort((a, b) => b.similarity - a.similarity);
    return { userId: String(userId), itemId: String(itemId), contributors };
  }
  toJSON() {
    const neighbors = {};
    for (const [itemId, list] of (this.neighborMap ?? new Map()).entries()) {
      neighbors[itemId] = list;
    }
    return { type: "ItemBasedCF", neighbors };
  }
}
export class SlopeOne {
  constructor() {
    this.deviations = new Map();
    this.counts = new Map();
    this.store = null;
  }
  fit(store) {
    this.store = store;
    const maps = buildMaps(store);
    this.userRatings = maps.userRatings;
    for (const ratings of maps.userRatings.values()) {
      const entries = [...ratings.entries()];
      for (const [itemA, ratingA] of entries) {
        for (const [itemB, ratingB] of entries) {
          if (itemA === itemB) {
            continue;
          }
          const key = `${itemA}|${itemB}`;
          this.deviations.set(key, (this.deviations.get(key) ?? 0) + (ratingA - ratingB));
          this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
        }
      }
    }
    for (const [key, total] of this.deviations.entries()) {
      this.deviations.set(key, total / this.counts.get(key));
    }
    return this;
  }
  predict(userId, itemId) {
    const ratings = this.userRatings?.get(String(userId)) ?? new Map();
    let numerator = 0;
    let denominator = 0;
    for (const [ratedItemId, rating] of ratings.entries()) {
      const key = `${itemId}|${ratedItemId}`;
      if (!this.deviations.has(key)) {
        continue;
      }
      const count = this.counts.get(key);
      numerator += (this.deviations.get(key) + rating) * count;
      denominator += count;
    }
    if (denominator === 0) {
      return this.store ? clip(this.store.itemMean(itemId), 1, 5) : 3;
    }
    return clip(numerator / denominator, 1, 5);
  }
  recommend(userId, k = 10) {
    const seen = this.store ? this.store.userItemSet(userId) : new Set();
    const ranked = [];
    for (const itemId of this.store.items.toId) {
      if (seen.has(itemId)) {
        continue;
      }
      ranked.push({ itemId, score: this.predict(userId, itemId) });
    }
    ranked.sort((a, b) => b.score - a.score);
    return ranked.slice(0, k);
  }
}
export class CooccurrenceRecommender {
  constructor(options = {}) {
    this.normalizeBy = options.normalizeBy ?? "jaccard";
    this.store = null;
  }
  fit(store) {
    this.store = store;
    const maps = buildMaps(store);
    this.userRatings = maps.userRatings;
    this.itemUsers = new Map();
    for (const [itemId, ratings] of maps.itemRatings.entries()) {
      this.itemUsers.set(itemId, new Set(ratings.keys()));
    }
    return this;
  }
  itemSimilarity(itemA, itemB) {
    const setA = this.itemUsers.get(String(itemA)) ?? new Set();
    const setB = this.itemUsers.get(String(itemB)) ?? new Set();
    if (this.normalizeBy === "cosine") {
      let intersection = 0;
      for (const userId of setA) {
        if (setB.has(userId)) {
          intersection += 1;
        }
      }
      const denom = Math.sqrt(setA.size * setB.size);
      return denom === 0 ? 0 : intersection / denom;
    }
    if (this.normalizeBy === "overlap") {
      return overlapCoefficient(setA, setB);
    }
    return jaccardSimilarity(setA, setB);
  }
  recommend(userId, k = 10) {
    const ratings = this.userRatings.get(String(userId)) ?? new Map();
    const seen = new Set(ratings.keys());
    const scores = new Map();
    for (const [ratedItemId, rating] of ratings.entries()) {
      for (const candidateId of this.itemUsers.keys()) {
        if (seen.has(candidateId)) {
          continue;
        }
        const sim = this.itemSimilarity(ratedItemId, candidateId);
        if (sim > 0) {
          scores.set(candidateId, (scores.get(candidateId) ?? 0) + sim * rating);
        }
      }
    }
    const ranked = [...scores.entries()].map(([itemId, score]) => ({ itemId, score }));
    ranked.sort((a, b) => b.score - a.score);
    return ranked.slice(0, k);
  }
  similarItems(itemId, k = 10) {
    const ranked = [];
    for (const candidateId of this.itemUsers.keys()) {
      if (candidateId === String(itemId)) {
        continue;
      }
      ranked.push({ itemId: candidateId, similarity: this.itemSimilarity(itemId, candidateId) });
    }
    ranked.sort((a, b) => b.similarity - a.similarity);
    return ranked.slice(0, k);
  }
}
