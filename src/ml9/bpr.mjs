import { Ratings, IdMap } from './data.mjs';
import { Rng, sigmoid } from './rng.mjs';
import { dot, zeros, randomMatrix } from './linalg.mjs';
import { auc } from './metrics.mjs';
export class BPRModel {
  constructor({
    factors = 32, epochs = 30, lr = 0.05, reg = 0.01, regBias = 0.01,
    seed = 42, negativeSampling = 'uniform', popularityExponent = 0.75,
    samplesPerEpoch = null, useBias = true,
  } = {}) {
    Object.assign(this, { factors, epochs, lr, reg, regBias, seed, negativeSampling, popularityExponent, samplesPerEpoch, useBias });
    this.name = 'bpr';
    this.history = [];
  }
  fit(ratings, { threshold = null } = {}) {
    const records = ratings instanceof Ratings ? ratings.records : ratings;
    this.users = new IdMap();
    this.items = new IdMap();
    this.positiveByUser = new Map();
    this.seenByUser = new Map();
    const positives = [];
    for (const r of records) {
      const user = r.user ?? r.userId;
      const item = r.item ?? r.itemId;
      const value = r.rating ?? r.count ?? 1;
      this.users.add(user);
      this.items.add(item);
      if (!this.seenByUser.has(user)) this.seenByUser.set(user, new Set());
      this.seenByUser.get(user).add(item);
      if (threshold === null || value >= threshold) {
        if (!this.positiveByUser.has(user)) this.positiveByUser.set(user, new Set());
        if (!this.positiveByUser.get(user).has(item)) {
          this.positiveByUser.get(user).add(item);
          positives.push([user, item]);
        }
      }
    }
    this.positives = positives;
    const rng = new Rng(this.seed);
    this.P = randomMatrix(this.users.size, this.factors, rng, 0.1);
    this.Q = randomMatrix(this.items.size, this.factors, rng, 0.1);
    this.itemBias = zeros(this.items.size);
    const popularity = new Array(this.items.size).fill(0);
    for (const [, item] of positives) popularity[this.items.index(item)]++;
    this.popularityWeights = popularity.map((c) => Math.pow(c + 1, this.popularityExponent));
    const samples = this.samplesPerEpoch ?? positives.length;
    const usersWithPositives = [...this.positiveByUser.keys()].filter((u) => this.positiveByUser.get(u).size > 0);
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      let loss = 0, correct = 0, drawn = 0;
      for (let s = 0; s < samples; s++) {
        const user = rng.choice(usersWithPositives);
        const posItems = [...this.positiveByUser.get(user)];
        const posItem = rng.choice(posItems);
        const negItem = this._sampleNegative(user, rng);
        if (negItem === null) continue;
        const result = this._update(user, posItem, negItem);
        loss += result.loss;
        if (result.margin > 0) correct++;
        drawn++;
      }
      this.history.push({
        epoch,
        loss: drawn ? loss / drawn : 0,
        pairwiseAccuracy: drawn ? correct / drawn : 0,
      });
    }
    return this;
  }
  _sampleNegative(user, rng) {
    const seen = this.seenByUser.get(user) ?? new Set();
    if (seen.size >= this.items.size) return null;
    for (let attempt = 0; attempt < 100; attempt++) {
      let candidate;
      if (this.negativeSampling === 'popularity') {
        candidate = this.items.id(rng.weightedChoice(
          Array.from({ length: this.items.size }, (_, i) => i),
          this.popularityWeights,
        ));
      } else if (this.negativeSampling === 'hard') {
        const pool = rng.sampleIndices(this.items.size, Math.min(20, this.items.size))
          .map((i) => this.items.id(i))
          .filter((item) => !seen.has(item));
        if (!pool.length) continue;
        candidate = pool.reduce((best, item) => (this.score(user, item) > this.score(user, best) ? item : best), pool[0]);
      } else {
        candidate = this.items.id(rng.int(this.items.size));
      }
      if (!seen.has(candidate)) return candidate;
    }
    for (const item of this.items.toId) if (!seen.has(item)) return item;
    return null;
  }
  _update(user, posItem, negItem) {
    const u = this.users.index(user);
    const i = this.items.index(posItem);
    const j = this.items.index(negItem);
    const pu = this.P[u], qi = this.Q[i], qj = this.Q[j];
    const margin = dot(pu, qi) - dot(pu, qj) + (this.useBias ? this.itemBias[i] - this.itemBias[j] : 0);
    const grad = 1 - sigmoid(margin);
    const loss = -Math.log(sigmoid(margin) + 1e-12);
    for (let f = 0; f < this.factors; f++) {
      const pf = pu[f], qif = qi[f], qjf = qj[f];
      pu[f] += this.lr * (grad * (qif - qjf) - this.reg * pf);
      qi[f] += this.lr * (grad * pf - this.reg * qif);
      qj[f] += this.lr * (-grad * pf - this.reg * qjf);
    }
    if (this.useBias) {
      this.itemBias[i] += this.lr * (grad - this.regBias * this.itemBias[i]);
      this.itemBias[j] += this.lr * (-grad - this.regBias * this.itemBias[j]);
    }
    return { loss, margin };
  }
  score(user, item) {
    const u = this.users.index(user);
    const i = this.items.index(item);
    if (u < 0 || i < 0) return 0;
    return dot(this.P[u], this.Q[i]) + (this.useBias ? this.itemBias[i] : 0);
  }
  predict(user, item) { return sigmoid(this.score(user, item)); }
  recommend(user, n = 10, { excludeSeen = true } = {}) {
    const seen = excludeSeen ? (this.seenByUser.get(user) ?? new Set()) : new Set();
    return this.items.toId.filter((i) => !seen.has(i))
      .map((item) => ({ item, score: this.score(user, item) }))
      .sort((a, b) => b.score - a.score).slice(0, n);
  }
  similarItems(item, n = 10) {
    const i = this.items.index(item);
    if (i < 0) return [];
    const qi = this.Q[i];
    const nq = Math.sqrt(dot(qi, qi)) || 1;
    return this.items.toId.filter((o) => o !== item)
      .map((other) => {
        const qo = this.Q[this.items.index(other)];
        return { item: other, score: dot(qi, qo) / (nq * (Math.sqrt(dot(qo, qo)) || 1)) };
      })
      .sort((a, b) => b.score - a.score).slice(0, n);
  }
  pairwiseAuc(testPositives, { negativesPerPositive = 10, seed = 123 } = {}) {
    const rng = new Rng(seed);
    const scores = [], labels = [];
    for (const [user, item] of testPositives) {
      scores.push(this.score(user, item));
      labels.push(1);
      for (let t = 0; t < negativesPerPositive; t++) {
        const neg = this._sampleNegative(user, rng);
        if (neg !== null) {
          scores.push(this.score(user, neg));
          labels.push(0);
        }
      }
    }
    return auc(scores, labels);
  }
  toJSON() {
    return {
      type: 'bpr', factors: this.factors, useBias: this.useBias,
      users: this.users.toJSON(), items: this.items.toJSON(),
      P: this.P, Q: this.Q, itemBias: this.itemBias,
      seen: [...this.seenByUser.entries()].map(([u, s]) => [u, [...s]]),
    };
  }
  static fromJSON(obj) {
    const model = new BPRModel({ factors: obj.factors, useBias: obj.useBias });
    model.users = IdMap.fromJSON(obj.users);
    model.items = IdMap.fromJSON(obj.items);
    model.P = obj.P; model.Q = obj.Q; model.itemBias = obj.itemBias;
    model.seenByUser = new Map(obj.seen.map(([u, s]) => [u, new Set(s)]));
    model.positiveByUser = new Map(model.seenByUser);
    return model;
  }
}
export class WARPModel {
  constructor({ factors = 32, epochs = 20, lr = 0.05, reg = 0.01, seed = 42, maxTrials = 50 } = {}) {
    Object.assign(this, { factors, epochs, lr, reg, seed, maxTrials });
    this.name = 'warp';
    this.history = [];
  }
  fit(ratings, opts = {}) {
    const bpr = new BPRModel({ factors: this.factors, epochs: 0, lr: this.lr, reg: this.reg, seed: this.seed });
    bpr.fit(ratings, opts);
    this.users = bpr.users; this.items = bpr.items;
    this.P = bpr.P; this.Q = bpr.Q; this.itemBias = bpr.itemBias;
    this.seenByUser = bpr.seenByUser;
    this.positiveByUser = bpr.positiveByUser;
    this._bpr = bpr;
    const rng = new Rng(this.seed + 5);
    const usersWithPositives = [...this.positiveByUser.keys()];
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      let updates = 0, totalWeight = 0;
      for (const user of usersWithPositives) {
        for (const posItem of this.positiveByUser.get(user)) {
          let trials = 0, negItem = null;
          while (trials < this.maxTrials) {
            trials++;
            const cand = bpr._sampleNegative(user, rng);
            if (cand === null) break;
            if (this.score(user, cand) > this.score(user, posItem) - 1) { negItem = cand; break; }
          }
          if (negItem === null) continue;
          const approxRank = Math.max(1, Math.floor((this.items.size - 1) / trials));
          const weight = Math.log(approxRank + 1);
          const savedLr = bpr.lr;
          bpr.lr = this.lr * weight;
          bpr._update(user, posItem, negItem);
          bpr.lr = savedLr;
          updates++;
          totalWeight += weight;
        }
      }
      this.history.push({ epoch, updates, meanWeight: updates ? totalWeight / updates : 0 });
    }
    return this;
  }
  score(user, item) { return this._bpr.score(user, item); }
  predict(user, item) { return sigmoid(this.score(user, item)); }
  recommend(user, n = 10) { return this._bpr.recommend(user, n); }
}
export class PairwiseLogisticMF {
  constructor({ factors = 16, epochs = 20, lr = 0.05, reg = 0.01, seed = 42, negativesPerPositive = 3 } = {}) {
    Object.assign(this, { factors, epochs, lr, reg, seed, negativesPerPositive });
    this.name = 'pairwise-logistic';
    this.history = [];
  }
  fit(ratings, opts = {}) {
    const inner = new BPRModel({
      factors: this.factors, epochs: 0, lr: this.lr, reg: this.reg, seed: this.seed,
    });
    inner.fit(ratings, opts);
    this.users = inner.users; this.items = inner.items;
    this.P = inner.P; this.Q = inner.Q; this.itemBias = inner.itemBias;
    this.seenByUser = inner.seenByUser;
    this.positiveByUser = inner.positiveByUser;
    this._inner = inner;
    const rng = new Rng(this.seed + 11);
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      let loss = 0, count = 0;
      for (const [user, posItem] of inner.positives) {
        for (let t = 0; t < this.negativesPerPositive; t++) {
          const neg = inner._sampleNegative(user, rng);
          if (neg === null) continue;
          const result = inner._update(user, posItem, neg);
          loss += result.loss;
          count++;
        }
      }
      this.history.push({ epoch, loss: count ? loss / count : 0 });
    }
    return this;
  }
  score(user, item) { return this._inner.score(user, item); }
  predict(user, item) { return sigmoid(this.score(user, item)); }
  recommend(user, n = 10) { return this._inner.recommend(user, n); }
}
