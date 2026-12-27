import { mean, std, ridgeSolve } from './linalg.mjs';
import { clamp } from './rng.mjs';
export function normalizeScores(list, method = 'minmax') {
  if (!list.length) return [];
  const scores = list.map((r) => r.score);
  if (method === 'zscore') {
    const mu = mean(scores), sd = std(scores) || 1;
    return list.map((r) => ({ ...r, score: (r.score - mu) / sd }));
  }
  if (method === 'rank') {
    const sorted = [...list].sort((a, b) => b.score - a.score);
    const rankOf = new Map(sorted.map((r, i) => [r.item, 1 - i / Math.max(1, sorted.length)]));
    return list.map((r) => ({ ...r, score: rankOf.get(r.item) }));
  }
  const lo = Math.min(...scores), hi = Math.max(...scores);
  const range = hi - lo || 1;
  return list.map((r) => ({ ...r, score: (r.score - lo) / range }));
}
export class WeightedHybrid {
  constructor(models, { weights = null, normalize = 'minmax' } = {}) {
    this.models = models;
    this.weights = weights ?? models.map(() => 1 / models.length);
    this.normalize = normalize;
    this.name = 'weighted-hybrid';
  }
  fit(ratings, extra = {}) {
    for (const model of this.models) {
      if (model.name === 'content-tfidf' && extra.items) model.fit(extra.items, ratings);
      else model.fit(ratings);
    }
    this.data = ratings;
    return this;
  }
  predict(user, item) {
    let sum = 0, wsum = 0;
    this.models.forEach((model, idx) => {
      if (typeof model.predict !== 'function') return;
      sum += this.weights[idx] * model.predict(user, item);
      wsum += this.weights[idx];
    });
    return wsum ? sum / wsum : 0;
  }
  recommend(user, n = 10, { candidatePool = 100 } = {}) {
    const combined = new Map();
    this.models.forEach((model, idx) => {
      const list = normalizeScores(model.recommend(user, candidatePool), this.normalize);
      for (const { item, score } of list) {
        combined.set(item, (combined.get(item) ?? 0) + this.weights[idx] * score);
      }
    });
    return [...combined.entries()]
      .map(([item, score]) => ({ item, score }))
      .sort((a, b) => b.score - a.score)
      .slice(0, n);
  }
  setWeights(weights) { this.weights = weights; return this; }
}
export function reciprocalRankFusion(rankedLists, { k = 60, weights = null } = {}) {
  const scores = new Map();
  rankedLists.forEach((list, listIdx) => {
    const w = weights ? weights[listIdx] : 1;
    list.forEach((entry, rank) => {
      const item = typeof entry === 'object' ? entry.item : entry;
      scores.set(item, (scores.get(item) ?? 0) + w / (k + rank + 1));
    });
  });
  return [...scores.entries()].map(([item, score]) => ({ item, score })).sort((a, b) => b.score - a.score);
}
export function bordaFusion(rankedLists, weights = null) {
  const scores = new Map();
  rankedLists.forEach((list, listIdx) => {
    const w = weights ? weights[listIdx] : 1;
    list.forEach((entry, rank) => {
      const item = typeof entry === 'object' ? entry.item : entry;
      scores.set(item, (scores.get(item) ?? 0) + w * (list.length - rank));
    });
  });
  return [...scores.entries()].map(([item, score]) => ({ item, score })).sort((a, b) => b.score - a.score);
}
export function combSum(rankedLists) {
  const scores = new Map();
  for (const list of rankedLists) {
    for (const { item, score } of normalizeScores(list)) {
      scores.set(item, (scores.get(item) ?? 0) + score);
    }
  }
  return [...scores.entries()].map(([item, score]) => ({ item, score })).sort((a, b) => b.score - a.score);
}
export function combMnz(rankedLists) {
  const scores = new Map();
  const counts = new Map();
  for (const list of rankedLists) {
    for (const { item, score } of normalizeScores(list)) {
      scores.set(item, (scores.get(item) ?? 0) + score);
      counts.set(item, (counts.get(item) ?? 0) + 1);
    }
  }
  return [...scores.entries()]
    .map(([item, score]) => ({ item, score: score * counts.get(item) }))
    .sort((a, b) => b.score - a.score);
}
export class RankFusionHybrid {
  constructor(models, { method = 'rrf', weights = null } = {}) {
    this.models = models; this.method = method; this.weights = weights;
    this.name = 'rank-fusion-hybrid';
  }
  fit(ratings, extra = {}) {
    for (const model of this.models) {
      if (model.name === 'content-tfidf' && extra.items) model.fit(extra.items, ratings);
      else model.fit(ratings);
    }
    return this;
  }
  recommend(user, n = 10, { candidatePool = 100 } = {}) {
    const lists = this.models.map((m) => m.recommend(user, candidatePool));
    let fused;
    if (this.method === 'borda') fused = bordaFusion(lists, this.weights);
    else if (this.method === 'combsum') fused = combSum(lists);
    else if (this.method === 'combmnz') fused = combMnz(lists);
    else fused = reciprocalRankFusion(lists, { weights: this.weights });
    return fused.slice(0, n);
  }
  predict(user, item) {
    const preds = this.models.filter((m) => m.predict).map((m) => m.predict(user, item));
    return preds.length ? mean(preds) : 0;
  }
}
export class SwitchingHybrid {
  constructor({ primary, fallback, minUserRatings = 5, minItemRatings = 3 } = {}) {
    this.primary = primary; this.fallback = fallback;
    this.minUserRatings = minUserRatings; this.minItemRatings = minItemRatings;
    this.name = 'switching-hybrid';
  }
  fit(ratings, extra = {}) {
    this.data = ratings;
    this.primary.fit(ratings);
    if (this.fallback.name === 'content-tfidf' && extra.items) this.fallback.fit(extra.items, ratings);
    else this.fallback.fit(ratings);
    return this;
  }
  _isCold(user, item = null) {
    const userCold = this.data.userCount(user) < this.minUserRatings;
    const itemCold = item !== null && this.data.itemCount(item) < this.minItemRatings;
    return userCold || itemCold;
  }
  predict(user, item) {
    return this._isCold(user, item) ? this.fallback.predict(user, item) : this.primary.predict(user, item);
  }
  recommend(user, n = 10) {
    return this._isCold(user) ? this.fallback.recommend(user, n) : this.primary.recommend(user, n);
  }
}
export class CascadeHybrid {
  constructor(models, { poolMultiplier = 10 } = {}) {
    this.models = models;
    this.poolMultiplier = poolMultiplier;
    this.name = 'cascade-hybrid';
  }
  fit(ratings, extra = {}) {
    for (const model of this.models) {
      if (model.name === 'content-tfidf' && extra.items) model.fit(extra.items, ratings);
      else model.fit(ratings);
    }
    return this;
  }
  recommend(user, n = 10) {
    let candidates = this.models[0].recommend(user, n * this.poolMultiplier).map((r) => r.item);
    for (let stage = 1; stage < this.models.length; stage++) {
      const model = this.models[stage];
      const scored = candidates.map((item) => ({
        item,
        score: typeof model.predict === 'function' ? model.predict(user, item) : 0,
      }));
      scored.sort((a, b) => b.score - a.score);
      const keep = stage === this.models.length - 1 ? n : Math.max(n, Math.floor(candidates.length / 2));
      candidates = scored.slice(0, keep).map((r) => r.item);
      if (stage === this.models.length - 1) return scored.slice(0, n);
    }
    return candidates.slice(0, n).map((item) => ({ item, score: 0 }));
  }
}
export class StackingHybrid {
  constructor(models, { lambda = 1 } = {}) {
    this.models = models;
    this.lambda = lambda;
    this.name = 'stacking-hybrid';
    this.coef = null;
    this.intercept = 0;
  }
  fit(ratings, extra = {}) {
    for (const model of this.models) {
      if (model.name === 'content-tfidf' && extra.items) model.fit(extra.items, ratings);
      else model.fit(ratings);
    }
    this.data = ratings;
    return this;
  }
  fitMeta(validationRecords) {
    const X = [];
    const y = [];
    for (const r of validationRecords) {
      X.push([1, ...this.models.map((m) => m.predict(r.user, r.item))]);
      y.push(r.rating);
    }
    const coef = ridgeSolve(X, y, this.lambda);
    this.intercept = coef[0];
    this.coef = coef.slice(1);
    return this;
  }
  predict(user, item) {
    if (!this.coef) return mean(this.models.map((m) => m.predict(user, item)));
    let pred = this.intercept;
    this.models.forEach((model, idx) => { pred += this.coef[idx] * model.predict(user, item); });
    return clamp(pred, this.data?.minRating ?? 1, this.data?.maxRating ?? 5);
  }
  recommend(user, n = 10, { candidatePool = 100 } = {}) {
    const pool = new Set();
    for (const model of this.models) {
      for (const { item } of model.recommend(user, candidatePool)) pool.add(item);
    }
    return [...pool]
      .map((item) => ({ item, score: this.predict(user, item) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, n);
  }
}
export function mmrRerank(ranked, similarityFn, { lambda = 0.7, n = 10 } = {}) {
  const pool = normalizeScores(ranked);
  const selected = [];
  const remaining = [...pool];
  while (selected.length < n && remaining.length) {
    let bestIdx = 0, bestScore = -Infinity;
    remaining.forEach((cand, idx) => {
      const maxSim = selected.length
        ? Math.max(...selected.map((s) => similarityFn(cand.item, s.item)))
        : 0;
      const score = lambda * cand.score - (1 - lambda) * maxSim;
      if (score > bestScore) { bestScore = score; bestIdx = idx; }
    });
    selected.push(remaining.splice(bestIdx, 1)[0]);
  }
  return selected;
}
export function diversityRerank(ranked, itemFeatures, { lambda = 0.7, n = 10 } = {}) {
  const sim = (a, b) => {
    const fa = itemFeatures.get(a) ?? new Set();
    const fb = itemFeatures.get(b) ?? new Set();
    let inter = 0;
    for (const x of fa) if (fb.has(x)) inter++;
    const union = fa.size + fb.size - inter;
    return union ? inter / union : 0;
  };
  return mmrRerank(ranked, sim, { lambda, n });
}
