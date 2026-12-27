import { Ratings } from './data.mjs';
import { Rng, clamp } from './rng.mjs';
import { mean } from './linalg.mjs';
export class PopularityModel {
  constructor({ shrinkage = 10, decayHalfLifeDays = null } = {}) {
    this.shrinkage = shrinkage;
    this.decayHalfLifeDays = decayHalfLifeDays;
    this.name = 'popularity';
  }
  fit(ratings, { now = null } = {}) {
    this.data = ratings instanceof Ratings ? ratings : new Ratings(ratings);
    this.scores = new Map();
    const reference = now ?? Math.max(...this.data.records.map((r) => r.timestamp ?? 0), 0);
    for (const item of this.data.items.toId) {
      const rs = this.data.itemRatings(item);
      let weightedSum = 0, weightTotal = 0;
      for (const r of rs) {
        let w = 1;
        if (this.decayHalfLifeDays && r.timestamp) {
          const ageDays = (reference - r.timestamp) / 86400;
          w = Math.pow(0.5, ageDays / this.decayHalfLifeDays);
        }
        weightedSum += w * r.rating;
        weightTotal += w;
      }
      const bayesian = (weightedSum + this.shrinkage * this.data.globalMean) / (weightTotal + this.shrinkage);
      this.scores.set(item, { bayesian, count: rs.length, mean: this.data.itemMean(item), weightedCount: weightTotal });
    }
    this.ranked = [...this.scores.entries()]
      .map(([item, s]) => ({ item, score: s.bayesian, count: s.count }))
      .sort((a, b) => b.score - a.score);
    return this;
  }
  predict(user, item) {
    return this.scores.get(item)?.bayesian ?? this.data.globalMean;
  }
  recommend(user, n = 10, { excludeSeen = true } = {}) {
    const seen = excludeSeen && user !== null ? this.data.userItems(user) : new Set();
    return this.ranked.filter((r) => !seen.has(r.item)).slice(0, n)
      .map(({ item, score }) => ({ item, score }));
  }
  trending(n = 10) {
    return [...this.scores.entries()]
      .map(([item, s]) => ({ item, score: s.weightedCount }))
      .sort((a, b) => b.score - a.score).slice(0, n);
  }
  mostRated(n = 10) {
    return [...this.scores.entries()]
      .map(([item, s]) => ({ item, score: s.count }))
      .sort((a, b) => b.score - a.score).slice(0, n);
  }
}
export class TrendingModel {
  constructor({ halfLifeDays = 7 } = {}) {
    this.halfLifeDays = halfLifeDays;
    this.name = 'trending';
  }
  fit(events, { now = null } = {}) {
    const list = Array.isArray(events) ? events : events.records;
    const reference = now ?? Math.max(...list.map((e) => e.timestamp ?? 0), 0);
    this.scores = new Map();
    this.seen = new Map();
    for (const e of list) {
      const ageDays = e.timestamp ? (reference - e.timestamp) / 86400 : 0;
      const w = Math.pow(0.5, ageDays / this.halfLifeDays) * (e.count ?? e.rating ?? 1);
      this.scores.set(e.item, (this.scores.get(e.item) ?? 0) + w);
      if (!this.seen.has(e.user)) this.seen.set(e.user, new Set());
      this.seen.get(e.user).add(e.item);
    }
    this.ranked = [...this.scores.entries()].map(([item, score]) => ({ item, score })).sort((a, b) => b.score - a.score);
    return this;
  }
  recommend(user, n = 10) {
    const seen = this.seen.get(user) ?? new Set();
    return this.ranked.filter((r) => !seen.has(r.item)).slice(0, n);
  }
  predict(user, item) { return this.scores.get(item) ?? 0; }
}
export class ColdStartHandler {
  constructor({ popularity, content = null, demographic = null, minRatings = 5, explorationRate = 0.1, seed = 42 } = {}) {
    this.popularity = popularity;
    this.content = content;
    this.demographic = demographic;
    this.minRatings = minRatings;
    this.explorationRate = explorationRate;
    this.rng = new Rng(seed);
    this.name = 'cold-start';
  }
  classify(user, data) {
    const count = data ? data.userCount(user) : 0;
    if (count === 0) return 'new';
    if (count < this.minRatings) return 'cold';
    return 'warm';
  }
  recommendForNewUser(n = 10, { profile = null, segment = null } = {}) {
    if (profile && this.content) return this.content.recommend(null, n, { excludeSeen: false, profile });
    if (segment && this.demographic) {
      const list = this.demographic.recommendForSegment(segment, n);
      if (list.length) return list;
    }
    return this.popularity.recommend(null, n, { excludeSeen: false });
  }
  recommend(user, data, model, n = 10, opts = {}) {
    const kind = this.classify(user, data);
    if (kind === 'new') return this.recommendForNewUser(n, opts);
    if (kind === 'cold') {
      const warm = model.recommend(user, n * 2);
      const pop = this.popularity.recommend(user, n * 2);
      const alpha = data.userCount(user) / this.minRatings;
      const combined = new Map();
      warm.forEach(({ item }, idx) => combined.set(item, (combined.get(item) ?? 0) + alpha / (idx + 1)));
      pop.forEach(({ item }, idx) => combined.set(item, (combined.get(item) ?? 0) + (1 - alpha) / (idx + 1)));
      return [...combined.entries()].map(([item, score]) => ({ item, score }))
        .sort((a, b) => b.score - a.score).slice(0, n);
    }
    return model.recommend(user, n);
  }
  onboardingQuestions(items, n = 5, { strategy = 'diverse-popular' } = {}) {
    if (strategy === 'popular') return this.popularity.recommend(null, n, { excludeSeen: false });
    if (strategy === 'random') {
      return this.rng.sample(items, Math.min(n, items.length)).map((item) => ({ item, score: 0 }));
    }
    const popular = this.popularity.recommend(null, Math.max(n * 4, 20), { excludeSeen: false });
    if (!this.content) return popular.slice(0, n);
    const selected = [];
    const pool = [...popular];
    while (selected.length < n && pool.length) {
      let bestIdx = 0, bestScore = -Infinity;
      pool.forEach((cand, idx) => {
        const sims = selected.map((s) => {
          const a = this.content.itemVectors.get(cand.item);
          const b = this.content.itemVectors.get(s.item);
          return a && b ? a.dot(b) : 0;
        });
        const score = 1 / (idx + 1) - (sims.length ? Math.max(...sims) : 0);
        if (score > bestScore) { bestScore = score; bestIdx = idx; }
      });
      selected.push(pool.splice(bestIdx, 1)[0]);
    }
    return selected;
  }
  exploreExploit(ranked, catalog, n = 10) {
    const out = [];
    const pool = [...ranked];
    const unseen = catalog.filter((i) => !ranked.some((r) => r.item === i));
    while (out.length < n && (pool.length || unseen.length)) {
      if (unseen.length && this.rng.bool(this.explorationRate)) {
        const idx = this.rng.int(unseen.length);
        out.push({ item: unseen.splice(idx, 1)[0], score: 0, explored: true });
      } else if (pool.length) {
        out.push({ ...pool.shift(), explored: false });
      } else {
        out.push({ item: unseen.shift(), score: 0, explored: true });
      }
    }
    return out;
  }
}
export class DemographicModel {
  constructor({ shrinkage = 10 } = {}) {
    this.shrinkage = shrinkage;
    this.name = 'demographic';
  }
  fit(ratings, userSegments) {
    this.data = ratings instanceof Ratings ? ratings : new Ratings(ratings);
    this.userSegments = userSegments;
    this.segmentScores = new Map();
    const accum = new Map();
    for (const r of this.data.records) {
      const segment = userSegments.get(r.user) ?? userSegments[r.user] ?? 'unknown';
      if (!accum.has(segment)) accum.set(segment, new Map());
      const row = accum.get(segment);
      if (!row.has(r.item)) row.set(r.item, { sum: 0, count: 0 });
      const cell = row.get(r.item);
      cell.sum += r.rating;
      cell.count++;
    }
    for (const [segment, row] of accum) {
      const scores = new Map();
      for (const [item, cell] of row) {
        scores.set(item, (cell.sum + this.shrinkage * this.data.globalMean) / (cell.count + this.shrinkage));
      }
      this.segmentScores.set(segment, scores);
    }
    this.global = new PopularityModel({ shrinkage: this.shrinkage }).fit(this.data);
    return this;
  }
  segmentOf(user) {
    return this.userSegments.get(user) ?? this.userSegments[user] ?? 'unknown';
  }
  predict(user, item) {
    const scores = this.segmentScores.get(this.segmentOf(user));
    return scores?.get(item) ?? this.global.predict(user, item);
  }
  recommendForSegment(segment, n = 10) {
    const scores = this.segmentScores.get(segment);
    if (!scores) return this.global.recommend(null, n, { excludeSeen: false });
    return [...scores.entries()].map(([item, score]) => ({ item, score }))
      .sort((a, b) => b.score - a.score).slice(0, n);
  }
  recommend(user, n = 10) {
    const seen = this.data.userItems(user);
    return this.recommendForSegment(this.segmentOf(user), n * 3)
      .filter((r) => !seen.has(r.item)).slice(0, n);
  }
}
export function estimateItemColdStartScore(item, contentModel, popularityModel, { contentWeight = 0.7 } = {}) {
  const neighbors = contentModel ? contentModel.similarItems(item, 10) : [];
  if (!neighbors.length) return popularityModel?.predict(null, item) ?? 3.5;
  let num = 0, den = 0;
  for (const { item: neighbor, score } of neighbors) {
    num += Math.max(0, score) * (popularityModel?.predict(null, neighbor) ?? 3.5);
    den += Math.max(0, score);
  }
  const contentEstimate = den ? num / den : 3.5;
  const popEstimate = popularityModel?.predict(null, item) ?? contentEstimate;
  return clamp(contentWeight * contentEstimate + (1 - contentWeight) * popEstimate, 1, 5);
}
export function userActivityTier(count) {
  if (count === 0) return 'new';
  if (count < 5) return 'cold';
  if (count < 20) return 'casual';
  if (count < 100) return 'active';
  return 'power';
}
export function segmentUsersByActivity(ratings) {
  const data = ratings instanceof Ratings ? ratings : new Ratings(ratings);
  const segments = new Map();
  for (const user of data.users.toId) segments.set(user, userActivityTier(data.userCount(user)));
  return segments;
}
export function meanRatingBySegment(ratings, segments) {
  const data = ratings instanceof Ratings ? ratings : new Ratings(ratings);
  const groups = new Map();
  for (const r of data.records) {
    const segment = segments.get(r.user) ?? 'unknown';
    if (!groups.has(segment)) groups.set(segment, []);
    groups.get(segment).push(r.rating);
  }
  return new Map([...groups.entries()].map(([s, rs]) => [s, { mean: mean(rs), count: rs.length }]));
}
