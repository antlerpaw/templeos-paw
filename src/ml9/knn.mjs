import { Ratings } from './data.mjs';
import { SIMILARITIES, adjustedCosine, topNeighbors } from './similarity.mjs';
import { clamp } from './rng.mjs';
export class UserKNN {
  constructor({ k = 20, metric = 'pearson', shrinkage = 10, minCommon = 2, minSim = 0, weighted = true } = {}) {
    this.k = k; this.metric = metric; this.shrinkage = shrinkage;
    this.minCommon = minCommon; this.minSim = minSim; this.weighted = weighted;
    this.name = 'user-knn';
  }
  fit(ratings) {
    this.data = ratings instanceof Ratings ? ratings : new Ratings(ratings);
    this.vectors = new Map();
    for (const user of this.data.users.toId) this.vectors.set(user, this.data.userVector(user));
    const fn = SIMILARITIES[this.metric];
    if (!fn) throw new Error(`unknown metric ${this.metric}`);
    this.sims = new Map();
    const users = this.data.users.toId;
    for (const u of users) this.sims.set(u, new Map());
    for (let i = 0; i < users.length; i++) {
      for (let j = i + 1; j < users.length; j++) {
        const a = this.vectors.get(users[i]);
        const b = this.vectors.get(users[j]);
        let common = 0;
        for (const key of a.keys()) if (b.has(key)) common++;
        const sim = common < this.minCommon ? 0 : fn(a, b, { shrinkage: this.shrinkage, minCommon: this.minCommon });
        this.sims.get(users[i]).set(users[j], sim);
        this.sims.get(users[j]).set(users[i], sim);
      }
    }
    this.neighbors = new Map();
    for (const u of users) this.neighbors.set(u, topNeighbors(this.sims.get(u), this.k, { minSim: this.minSim, exclude: u }));
    return this;
  }
  similarity(a, b) { return this.sims?.get(a)?.get(b) ?? 0; }
  predict(user, item) {
    if (!this.data) throw new Error('UserKNN not fitted');
    const own = this.data.ratingOf(user, item);
    if (own !== null) return own;
    const mu = this.data.userMean(user);
    let num = 0, den = 0, used = 0;
    for (const { id: other, sim } of this.neighbors.get(user) ?? []) {
      const r = this.data.ratingOf(other, item);
      if (r === null) continue;
      const w = this.weighted ? sim : 1;
      num += w * (r - this.data.userMean(other));
      den += Math.abs(w);
      used++;
    }
    if (den === 0 || used === 0) {
      if (this.data.itemCount(item) > 0 && this.data.userCount(user) > 0) {
        return clamp(mu + this.data.itemMean(item) - this.data.globalMean, this.data.minRating, this.data.maxRating);
      }
      return this.data.itemCount(item) ? this.data.itemMean(item) : mu;
    }
    return clamp(mu + num / den, this.data.minRating, this.data.maxRating);
  }
  scoreAll(user, candidates = null) {
    const seen = this.data.userItems(user);
    const pool = candidates ?? this.data.items.toId.filter((i) => !seen.has(i));
    return pool.map((item) => ({ item, score: this.predict(user, item) })).sort((a, b) => b.score - a.score);
  }
  recommend(user, n = 10, { excludeSeen = true } = {}) {
    const seen = excludeSeen ? this.data.userItems(user) : new Set();
    const candidates = this.data.items.toId.filter((i) => !seen.has(i));
    const scored = new Map(candidates.map((i) => [i, 0]));
    const weightSum = new Map(candidates.map((i) => [i, 0]));
    const mu = this.data.userMean(user);
    for (const { id: other, sim } of this.neighbors.get(user) ?? []) {
      const otherMean = this.data.userMean(other);
      for (const r of this.data.userRatings(other)) {
        if (seen.has(r.item) || !scored.has(r.item)) continue;
        scored.set(r.item, scored.get(r.item) + sim * (r.rating - otherMean));
        weightSum.set(r.item, weightSum.get(r.item) + Math.abs(sim));
      }
    }
    return candidates
      .map((item) => ({
        item,
        score: weightSum.get(item) > 0
          ? clamp(mu + scored.get(item) / weightSum.get(item), this.data.minRating, this.data.maxRating)
          : this.predict(user, item),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, n);
  }
  explain(user, item, top = 5) {
    const contributions = [];
    for (const { id: other, sim } of this.neighbors.get(user) ?? []) {
      const r = this.data.ratingOf(other, item);
      if (r === null) continue;
      contributions.push({ neighbor: other, sim, rating: r, contribution: sim * (r - this.data.userMean(other)) });
    }
    contributions.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
    return { user, item, prediction: this.predict(user, item), neighbors: contributions.slice(0, top) };
  }
  toJSON() {
    return {
      type: 'user-knn', k: this.k, metric: this.metric, shrinkage: this.shrinkage,
      records: this.data.records,
    };
  }
  static fromJSON(obj) {
    return new UserKNN({ k: obj.k, metric: obj.metric, shrinkage: obj.shrinkage }).fit(new Ratings(obj.records));
  }
}
export class ItemKNN {
  constructor({ k = 20, metric = 'adjusted-cosine', shrinkage = 10, minCommon = 2, minSim = 0 } = {}) {
    this.k = k; this.metric = metric; this.shrinkage = shrinkage;
    this.minCommon = minCommon; this.minSim = minSim;
    this.name = 'item-knn';
  }
  fit(ratings) {
    this.data = ratings instanceof Ratings ? ratings : new Ratings(ratings);
    this.vectors = new Map();
    for (const item of this.data.items.toId) this.vectors.set(item, this.data.itemVector(item));
    const userMeans = new Map(this.data.users.toId.map((u) => [u, this.data.userMean(u)]));
    this.sims = new Map();
    const items = this.data.items.toId;
    for (const i of items) this.sims.set(i, new Map());
    for (let a = 0; a < items.length; a++) {
      for (let b = a + 1; b < items.length; b++) {
        const va = this.vectors.get(items[a]);
        const vb = this.vectors.get(items[b]);
        let common = 0;
        for (const key of va.keys()) if (vb.has(key)) common++;
        let sim = 0;
        if (common >= this.minCommon) {
          if (this.metric === 'adjusted-cosine') sim = adjustedCosine(va, vb, userMeans, { shrinkage: this.shrinkage });
          else {
            const fn = SIMILARITIES[this.metric];
            if (!fn) throw new Error(`unknown metric ${this.metric}`);
            sim = fn(va, vb, { shrinkage: this.shrinkage, minCommon: this.minCommon });
          }
        }
        this.sims.get(items[a]).set(items[b], sim);
        this.sims.get(items[b]).set(items[a], sim);
      }
    }
    this.neighbors = new Map();
    for (const i of items) this.neighbors.set(i, topNeighbors(this.sims.get(i), this.k, { minSim: this.minSim, exclude: i }));
    return this;
  }
  similarity(a, b) { return this.sims?.get(a)?.get(b) ?? 0; }
  similarItems(item, n = 10) { return (this.neighbors.get(item) ?? []).slice(0, n).map(({ id, sim }) => ({ item: id, score: sim })); }
  predict(user, item) {
    if (!this.data) throw new Error('ItemKNN not fitted');
    const own = this.data.ratingOf(user, item);
    if (own !== null) return own;
    let num = 0, den = 0;
    const itemMean = this.data.itemMean(item);
    for (const { id: other, sim } of this.neighbors.get(item) ?? []) {
      const r = this.data.ratingOf(user, other);
      if (r === null) continue;
      num += sim * (r - this.data.itemMean(other));
      den += Math.abs(sim);
    }
    if (den === 0) {
      if (this.data.userCount(user) > 0 && this.data.itemCount(item) > 0) {
        return clamp(this.data.userMean(user) + itemMean - this.data.globalMean, this.data.minRating, this.data.maxRating);
      }
      return this.data.itemCount(item) ? itemMean : this.data.userMean(user);
    }
    return clamp(itemMean + num / den, this.data.minRating, this.data.maxRating);
  }
  recommend(user, n = 10, { excludeSeen = true } = {}) {
    const seen = excludeSeen ? this.data.userItems(user) : new Set();
    const scores = new Map();
    const weights = new Map();
    for (const r of this.data.userRatings(user)) {
      for (const { id: cand, sim } of this.neighbors.get(r.item) ?? []) {
        if (seen.has(cand)) continue;
        scores.set(cand, (scores.get(cand) ?? 0) + sim * (r.rating - this.data.itemMean(r.item)));
        weights.set(cand, (weights.get(cand) ?? 0) + Math.abs(sim));
      }
    }
    const ranked = [...scores.entries()].map(([item, s]) => ({
      item,
      score: clamp(this.data.itemMean(item) + s / (weights.get(item) || 1), this.data.minRating, this.data.maxRating),
    }));
    ranked.sort((a, b) => b.score - a.score);
    if (ranked.length < n) {
      const have = new Set(ranked.map((r) => r.item));
      const fallback = this.data.items.toId
        .filter((i) => !seen.has(i) && !have.has(i))
        .map((item) => ({ item, score: this.predict(user, item) }))
        .sort((a, b) => b.score - a.score);
      ranked.push(...fallback);
    }
    return ranked.slice(0, n);
  }
  explain(user, item, top = 5) {
    const contributions = [];
    for (const { id: other, sim } of this.neighbors.get(item) ?? []) {
      const r = this.data.ratingOf(user, other);
      if (r === null) continue;
      contributions.push({ neighborItem: other, sim, rating: r, contribution: sim * (r - this.data.itemMean(other)) });
    }
    contributions.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
    return { user, item, prediction: this.predict(user, item), neighbors: contributions.slice(0, top) };
  }
  toJSON() {
    return { type: 'item-knn', k: this.k, metric: this.metric, shrinkage: this.shrinkage, records: this.data.records };
  }
  static fromJSON(obj) {
    return new ItemKNN({ k: obj.k, metric: obj.metric, shrinkage: obj.shrinkage }).fit(new Ratings(obj.records));
  }
}
export class SlopeOne {
  constructor() { this.name = 'slope-one'; }
  fit(ratings) {
    this.data = ratings instanceof Ratings ? ratings : new Ratings(ratings);
    this.dev = new Map();
    this.count = new Map();
    for (const user of this.data.users.toId) {
      const rs = this.data.userRatings(user);
      for (const a of rs) {
        if (!this.dev.has(a.item)) { this.dev.set(a.item, new Map()); this.count.set(a.item, new Map()); }
        for (const b of rs) {
          if (a.item === b.item) continue;
          const row = this.dev.get(a.item);
          const crow = this.count.get(a.item);
          row.set(b.item, (row.get(b.item) ?? 0) + (a.rating - b.rating));
          crow.set(b.item, (crow.get(b.item) ?? 0) + 1);
        }
      }
    }
    for (const [item, row] of this.dev) {
      for (const [other, sum] of row) row.set(other, sum / this.count.get(item).get(other));
    }
    return this;
  }
  deviation(item, other) { return this.dev?.get(item)?.get(other) ?? null; }
  predict(user, item) {
    let num = 0, den = 0;
    for (const r of this.data.userRatings(user)) {
      const d = this.deviation(item, r.item);
      if (d === null) continue;
      const c = this.count.get(item).get(r.item);
      num += c * (d + r.rating);
      den += c;
    }
    if (den === 0) return this.data.itemCount(item) ? this.data.itemMean(item) : this.data.userMean(user);
    return clamp(num / den, this.data.minRating, this.data.maxRating);
  }
  recommend(user, n = 10) {
    const seen = this.data.userItems(user);
    return this.data.items.toId
      .filter((i) => !seen.has(i))
      .map((item) => ({ item, score: this.predict(user, item) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, n);
  }
}
export class BaselineModel {
  constructor({ userShrinkage = 10, itemShrinkage = 10 } = {}) {
    this.userShrinkage = userShrinkage;
    this.itemShrinkage = itemShrinkage;
    this.name = 'baseline';
  }
  fit(ratings) {
    this.data = ratings instanceof Ratings ? ratings : new Ratings(ratings);
    this.mu = this.data.globalMean;
    this.itemBias = new Map();
    this.userBias = new Map();
    for (const item of this.data.items.toId) {
      const rs = this.data.itemRatings(item);
      const sum = rs.reduce((s, r) => s + (r.rating - this.mu), 0);
      this.itemBias.set(item, sum / (rs.length + this.itemShrinkage));
    }
    for (const user of this.data.users.toId) {
      const rs = this.data.userRatings(user);
      const sum = rs.reduce((s, r) => s + (r.rating - this.mu - (this.itemBias.get(r.item) ?? 0)), 0);
      this.userBias.set(user, sum / (rs.length + this.userShrinkage));
    }
    return this;
  }
  predict(user, item) {
    return clamp(this.mu + (this.userBias.get(user) ?? 0) + (this.itemBias.get(item) ?? 0), this.data.minRating, this.data.maxRating);
  }
  recommend(user, n = 10) {
    const seen = this.data.userItems(user);
    return this.data.items.toId
      .filter((i) => !seen.has(i))
      .map((item) => ({ item, score: this.predict(user, item) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, n);
  }
}
