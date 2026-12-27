import { Ratings, IdMap } from './data.mjs';
import { Rng, clamp, sigmoid } from './rng.mjs';
import { dot, zeros, gramMatrix, solveLinear, addInPlace, randomMatrix } from './linalg.mjs';
export class MatrixFactorization {
  constructor({
    factors = 16, epochs = 30, lr = 0.01, reg = 0.02, regBias = 0.01,
    seed = 42, initSd = 0.1, lrDecay = 0.95, useBias = true, verbose = false,
  } = {}) {
    Object.assign(this, { factors, epochs, lr, reg, regBias, seed, initSd, lrDecay, useBias, verbose });
    this.name = 'mf-sgd';
    this.history = [];
  }
  fit(ratings, { validation = null, earlyStoppingPatience = 0 } = {}) {
    this.data = ratings instanceof Ratings ? ratings : new Ratings(ratings);
    const rng = new Rng(this.seed);
    this.mu = this.data.globalMean;
    this.P = randomMatrix(this.data.numUsers, this.factors, rng, this.initSd);
    this.Q = randomMatrix(this.data.numItems, this.factors, rng, this.initSd);
    this.bu = zeros(this.data.numUsers);
    this.bi = zeros(this.data.numItems);
    const indexed = this.data.indexed();
    let bestVal = Infinity, patience = 0, bestSnapshot = null;
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      const order = rng.shuffle(indexed);
      const lr = this.lr * Math.pow(this.lrDecay, epoch);
      let se = 0;
      for (const { u, i, rating } of order) {
        const pred = this._predictIdx(u, i);
        const err = rating - pred;
        se += err * err;
        if (this.useBias) {
          this.bu[u] += lr * (err - this.regBias * this.bu[u]);
          this.bi[i] += lr * (err - this.regBias * this.bi[i]);
        }
        const pu = this.P[u], qi = this.Q[i];
        for (let f = 0; f < this.factors; f++) {
          const pf = pu[f], qf = qi[f];
          pu[f] += lr * (err * qf - this.reg * pf);
          qi[f] += lr * (err * pf - this.reg * qf);
        }
      }
      const trainRmse = Math.sqrt(se / Math.max(1, order.length));
      const entry = { epoch, trainRmse, lr };
      if (validation) {
        const valRecords = validation instanceof Ratings ? validation.records : validation;
        let vse = 0, vn = 0;
        for (const r of valRecords) {
          const e = r.rating - this.predict(r.user, r.item);
          vse += e * e; vn++;
        }
        entry.valRmse = Math.sqrt(vse / Math.max(1, vn));
        if (entry.valRmse < bestVal - 1e-6) {
          bestVal = entry.valRmse;
          patience = 0;
          bestSnapshot = this._snapshot();
        } else if (earlyStoppingPatience > 0 && ++patience >= earlyStoppingPatience) {
          this.history.push(entry);
          break;
        }
      }
      this.history.push(entry);
      if (this.verbose) console.log(`epoch ${epoch} rmse ${trainRmse.toFixed(4)}`);
    }
    if (bestSnapshot && earlyStoppingPatience > 0) this._restore(bestSnapshot);
    return this;
  }
  _snapshot() {
    return {
      P: this.P.map((r) => [...r]), Q: this.Q.map((r) => [...r]),
      bu: [...this.bu], bi: [...this.bi],
    };
  }
  _restore(s) { this.P = s.P; this.Q = s.Q; this.bu = s.bu; this.bi = s.bi; }
  _predictIdx(u, i) {
    let pred = this.mu;
    if (this.useBias) pred += this.bu[u] + this.bi[i];
    pred += dot(this.P[u], this.Q[i]);
    return pred;
  }
  predict(user, item) {
    const u = this.data.users.index(user);
    const i = this.data.items.index(item);
    if (u < 0 && i < 0) return this.mu;
    if (u < 0) return clamp(this.mu + (this.useBias ? this.bi[i] : 0), this.data.minRating, this.data.maxRating);
    if (i < 0) return clamp(this.mu + (this.useBias ? this.bu[u] : 0), this.data.minRating, this.data.maxRating);
    return clamp(this._predictIdx(u, i), this.data.minRating, this.data.maxRating);
  }
  rawScore(user, item) {
    const u = this.data.users.index(user);
    const i = this.data.items.index(item);
    if (u < 0 || i < 0) return this.predict(user, item);
    return this._predictIdx(u, i);
  }
  userFactors(user) {
    const u = this.data.users.index(user);
    return u < 0 ? null : [...this.P[u]];
  }
  itemFactors(item) {
    const i = this.data.items.index(item);
    return i < 0 ? null : [...this.Q[i]];
  }
  similarItems(item, n = 10) {
    const i = this.data.items.index(item);
    if (i < 0) return [];
    const qi = this.Q[i];
    const nq = Math.sqrt(dot(qi, qi)) || 1;
    return this.data.items.toId
      .filter((other) => other !== item)
      .map((other) => {
        const qo = this.Q[this.data.items.index(other)];
        const no = Math.sqrt(dot(qo, qo)) || 1;
        return { item: other, score: dot(qi, qo) / (nq * no) };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, n);
  }
  recommend(user, n = 10, { excludeSeen = true } = {}) {
    const seen = excludeSeen ? this.data.userItems(user) : new Set();
    return this.data.items.toId
      .filter((i) => !seen.has(i))
      .map((item) => ({ item, score: this.predict(user, item) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, n);
  }
  foldInUser(ratingsForUser, { epochs = 200, lr = 0.01, reg = null } = {}) {
    const known = ratingsForUser.filter((r) => this.data.items.has(r.item));
    const rng = new Rng(this.seed + 1);
    const p = Array.from({ length: this.factors }, () => rng.gaussian(0, this.initSd));
    let bias = 0;
    const lambda = reg ?? this.reg;
    for (let epoch = 0; epoch < epochs; epoch++) {
      for (const r of rng.shuffle(known)) {
        const i = this.data.items.index(r.item);
        const pred = this.mu + bias + (this.useBias ? this.bi[i] : 0) + dot(p, this.Q[i]);
        const err = r.rating - pred;
        bias += lr * (err - this.regBias * bias);
        for (let f = 0; f < this.factors; f++) p[f] += lr * (err * this.Q[i][f] - lambda * p[f]);
      }
    }
    return {
      factors: p, bias,
      predict: (item) => {
        const i = this.data.items.index(item);
        if (i < 0) return clamp(this.mu + bias, this.data.minRating, this.data.maxRating);
        return clamp(this.mu + bias + (this.useBias ? this.bi[i] : 0) + dot(p, this.Q[i]), this.data.minRating, this.data.maxRating);
      },
    };
  }
  foldInItem(ratingsForItem, opts = {}) {
    const known = ratingsForItem.filter((r) => this.data.users.has(r.user));
    const rng = new Rng(this.seed + 2);
    const q = Array.from({ length: this.factors }, () => rng.gaussian(0, this.initSd));
    let bias = 0;
    const epochs = opts.epochs ?? 200, lr = opts.lr ?? 0.01;
    for (let epoch = 0; epoch < epochs; epoch++) {
      for (const r of rng.shuffle(known)) {
        const u = this.data.users.index(r.user);
        const pred = this.mu + bias + (this.useBias ? this.bu[u] : 0) + dot(this.P[u], q);
        const err = r.rating - pred;
        bias += lr * (err - this.regBias * bias);
        for (let f = 0; f < this.factors; f++) q[f] += lr * (err * this.P[u][f] - this.reg * q[f]);
      }
    }
    return { factors: q, bias };
  }
  toJSON() {
    return {
      type: 'mf-sgd', factors: this.factors, mu: this.mu, useBias: this.useBias,
      users: this.data.users.toJSON(), items: this.data.items.toJSON(),
      P: this.P, Q: this.Q, bu: this.bu, bi: this.bi,
      minRating: this.data.minRating, maxRating: this.data.maxRating,
      seen: this.data.records.map((r) => [r.user, r.item]),
    };
  }
  static fromJSON(obj) {
    const model = new MatrixFactorization({ factors: obj.factors, useBias: obj.useBias });
    model.mu = obj.mu;
    model.P = obj.P; model.Q = obj.Q; model.bu = obj.bu; model.bi = obj.bi;
    model.data = new Ratings(obj.seen.map(([user, item]) => ({ user, item, rating: obj.mu })));
    for (const u of obj.users) model.data.users.add(u);
    for (const i of obj.items) model.data.items.add(i);
    model.data.minRating = obj.minRating;
    model.data.maxRating = obj.maxRating;
    return model;
  }
}
export class ALSExplicit {
  constructor({ factors = 16, iterations = 15, reg = 0.1, seed = 42, useBias = true } = {}) {
    Object.assign(this, { factors, iterations, reg, seed, useBias });
    this.name = 'als-explicit';
    this.history = [];
  }
  fit(ratings) {
    this.data = ratings instanceof Ratings ? ratings : new Ratings(ratings);
    const rng = new Rng(this.seed);
    this.mu = this.data.globalMean;
    this.P = randomMatrix(this.data.numUsers, this.factors, rng, 0.1);
    this.Q = randomMatrix(this.data.numItems, this.factors, rng, 0.1);
    this.bu = zeros(this.data.numUsers);
    this.bi = zeros(this.data.numItems);
    const byUser = this.data.users.toId.map((u) => this.data.userRatings(u).map((r) => [this.data.items.index(r.item), r.rating]));
    const byItem = this.data.items.toId.map((i) => this.data.itemRatings(i).map((r) => [this.data.users.index(r.user), r.rating]));
    for (let iter = 0; iter < this.iterations; iter++) {
      for (let u = 0; u < byUser.length; u++) {
        if (!byUser[u].length) continue;
        const rows = byUser[u].map(([i]) => this.Q[i]);
        const targets = byUser[u].map(([i, r]) => r - this.mu - (this.useBias ? this.bi[i] : 0));
        this.P[u] = solveRidgeFactors(rows, targets, this.reg * byUser[u].length);
        if (this.useBias) {
          const resid = byUser[u].reduce((s, [i, r]) => s + (r - this.mu - this.bi[i] - dot(this.P[u], this.Q[i])), 0);
          this.bu[u] = resid / (byUser[u].length + this.reg * 10);
        }
      }
      for (let i = 0; i < byItem.length; i++) {
        if (!byItem[i].length) continue;
        const rows = byItem[i].map(([u]) => this.P[u]);
        const targets = byItem[i].map(([u, r]) => r - this.mu - (this.useBias ? this.bu[u] : 0));
        this.Q[i] = solveRidgeFactors(rows, targets, this.reg * byItem[i].length);
        if (this.useBias) {
          const resid = byItem[i].reduce((s, [u, r]) => s + (r - this.mu - this.bu[u] - dot(this.P[u], this.Q[i])), 0);
          this.bi[i] = resid / (byItem[i].length + this.reg * 10);
        }
      }
      let se = 0;
      for (const r of this.data.records) {
        const e = r.rating - this.predict(r.user, r.item);
        se += e * e;
      }
      this.history.push({ iteration: iter, trainRmse: Math.sqrt(se / Math.max(1, this.data.size)) });
    }
    return this;
  }
  predict(user, item) {
    const u = this.data.users.index(user);
    const i = this.data.items.index(item);
    if (u < 0 && i < 0) return this.mu;
    if (u < 0) return clamp(this.mu + (this.useBias ? this.bi[i] : 0), this.data.minRating, this.data.maxRating);
    if (i < 0) return clamp(this.mu + (this.useBias ? this.bu[u] : 0), this.data.minRating, this.data.maxRating);
    return clamp(this.mu + (this.useBias ? this.bu[u] + this.bi[i] : 0) + dot(this.P[u], this.Q[i]), this.data.minRating, this.data.maxRating);
  }
  recommend(user, n = 10) {
    const seen = this.data.userItems(user);
    return this.data.items.toId.filter((i) => !seen.has(i))
      .map((item) => ({ item, score: this.predict(user, item) }))
      .sort((a, b) => b.score - a.score).slice(0, n);
  }
  similarItems(item, n = 10) {
    const i = this.data.items.index(item);
    if (i < 0) return [];
    return this.data.items.toId.filter((o) => o !== item)
      .map((other) => ({ item: other, score: dot(this.Q[i], this.Q[this.data.items.index(other)]) }))
      .sort((a, b) => b.score - a.score).slice(0, n);
  }
}
function solveRidgeFactors(rows, targets, lambda) {
  const d = rows.length ? rows[0].length : 0;
  const G = gramMatrix(rows, lambda);
  const rhs = zeros(d);
  rows.forEach((row, idx) => addInPlace(rhs, row, targets[idx]));
  return solveLinear(G, rhs);
}
export class ALSImplicit {
  constructor({ factors = 32, iterations = 15, reg = 0.1, alpha = 40, seed = 42, confidenceMode = 'linear' } = {}) {
    Object.assign(this, { factors, iterations, reg, alpha, seed, confidenceMode });
    this.name = 'als-implicit';
    this.history = [];
  }
  confidence(count) {
    if (count <= 0) return 1;
    if (this.confidenceMode === 'log') return 1 + this.alpha * Math.log1p(count);
    if (this.confidenceMode === 'sqrt') return 1 + this.alpha * Math.sqrt(count);
    return 1 + this.alpha * count;
  }
  fit(events) {
    const list = Array.isArray(events) ? events : events.records;
    this.users = new IdMap();
    this.items = new IdMap();
    const normalized = list.map((e) => {
      const user = e.user ?? e.userId;
      const item = e.item ?? e.itemId;
      const count = e.count ?? e.rating ?? 1;
      this.users.add(user);
      this.items.add(item);
      return { user, item, count, confidence: e.confidence ?? this.confidence(count) };
    });
    this.events = normalized;
    const rng = new Rng(this.seed);
    this.P = randomMatrix(this.users.size, this.factors, rng, 0.1);
    this.Q = randomMatrix(this.items.size, this.factors, rng, 0.1);
    const byUser = Array.from({ length: this.users.size }, () => []);
    const byItem = Array.from({ length: this.items.size }, () => []);
    this.seenByUser = new Map();
    for (const e of normalized) {
      const u = this.users.index(e.user), i = this.items.index(e.item);
      byUser[u].push([i, e.confidence]);
      byItem[i].push([u, e.confidence]);
      if (!this.seenByUser.has(e.user)) this.seenByUser.set(e.user, new Set());
      this.seenByUser.get(e.user).add(e.item);
    }
    for (let iter = 0; iter < this.iterations; iter++) {
      const QtQ = gramMatrix(this.Q, 0);
      for (let u = 0; u < byUser.length; u++) {
        this.P[u] = this._solveOne(QtQ, byUser[u].map(([i, c]) => [this.Q[i], c]));
      }
      const PtP = gramMatrix(this.P, 0);
      for (let i = 0; i < byItem.length; i++) {
        this.Q[i] = this._solveOne(PtP, byItem[i].map(([u, c]) => [this.P[u], c]));
      }
      this.history.push({ iteration: iter, loss: this.loss() });
    }
    return this;
  }
  _solveOne(gram, observed) {
    const d = this.factors;
    const A = gram.map((row) => [...row]);
    const rhs = zeros(d);
    for (const [vec, conf] of observed) {
      const extra = conf - 1;
      for (let a = 0; a < d; a++) {
        rhs[a] += conf * vec[a];
        for (let b = 0; b < d; b++) A[a][b] += extra * vec[a] * vec[b];
      }
    }
    for (let a = 0; a < d; a++) A[a][a] += this.reg;
    return solveLinear(A, rhs);
  }
  loss() {
    let total = 0;
    const observed = new Set();
    for (const e of this.events) {
      const u = this.users.index(e.user), i = this.items.index(e.item);
      observed.add(`${u}:${i}`);
      const diff = 1 - dot(this.P[u], this.Q[i]);
      total += e.confidence * diff * diff;
    }
    for (let u = 0; u < this.users.size; u++) {
      for (let i = 0; i < this.items.size; i++) {
        if (observed.has(`${u}:${i}`)) continue;
        const s = dot(this.P[u], this.Q[i]);
        total += s * s;
      }
    }
    let regTerm = 0;
    for (const row of [...this.P, ...this.Q]) regTerm += dot(row, row);
    return total + this.reg * regTerm;
  }
  score(user, item) {
    const u = this.users.index(user), i = this.items.index(item);
    if (u < 0 || i < 0) return 0;
    return dot(this.P[u], this.Q[i]);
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
  foldInUser(eventsForUser) {
    const observed = eventsForUser
      .filter((e) => this.items.has(e.item))
      .map((e) => [this.Q[this.items.index(e.item)], e.confidence ?? this.confidence(e.count ?? 1)]);
    const factors = this._solveOne(gramMatrix(this.Q, 0), observed);
    return {
      factors,
      score: (item) => {
        const i = this.items.index(item);
        return i < 0 ? 0 : dot(factors, this.Q[i]);
      },
      recommend: (n = 10) => this.items.toId
        .map((item) => ({ item, score: dot(factors, this.Q[this.items.index(item)]) }))
        .sort((a, b) => b.score - a.score).slice(0, n),
    };
  }
  toJSON() {
    return {
      type: 'als-implicit', factors: this.factors, alpha: this.alpha, reg: this.reg,
      users: this.users.toJSON(), items: this.items.toJSON(), P: this.P, Q: this.Q,
      seen: [...this.seenByUser.entries()].map(([u, s]) => [u, [...s]]),
    };
  }
  static fromJSON(obj) {
    const model = new ALSImplicit({ factors: obj.factors, alpha: obj.alpha, reg: obj.reg });
    model.users = IdMap.fromJSON(obj.users);
    model.items = IdMap.fromJSON(obj.items);
    model.P = obj.P; model.Q = obj.Q;
    model.seenByUser = new Map(obj.seen.map(([u, s]) => [u, new Set(s)]));
    model.events = [];
    return model;
  }
}
export class SVDPlusPlus {
  constructor({ factors = 16, epochs = 20, lr = 0.01, reg = 0.02, seed = 42 } = {}) {
    Object.assign(this, { factors, epochs, lr, reg, seed });
    this.name = 'svd-plus-plus';
    this.history = [];
  }
  fit(ratings) {
    this.data = ratings instanceof Ratings ? ratings : new Ratings(ratings);
    const rng = new Rng(this.seed);
    this.mu = this.data.globalMean;
    this.P = randomMatrix(this.data.numUsers, this.factors, rng, 0.1);
    this.Q = randomMatrix(this.data.numItems, this.factors, rng, 0.1);
    this.Y = randomMatrix(this.data.numItems, this.factors, rng, 0.05);
    this.bu = zeros(this.data.numUsers);
    this.bi = zeros(this.data.numItems);
    const userItems = this.data.users.toId.map((u) => this.data.userRatings(u).map((r) => this.data.items.index(r.item)));
    const indexed = this.data.indexed();
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      let se = 0;
      for (const { u, i, rating } of rng.shuffle(indexed)) {
        const implicit = this._implicitVector(userItems[u]);
        const pu = this.P[u].map((x, f) => x + implicit[f]);
        const pred = this.mu + this.bu[u] + this.bi[i] + dot(pu, this.Q[i]);
        const err = rating - pred;
        se += err * err;
        this.bu[u] += this.lr * (err - this.reg * this.bu[u]);
        this.bi[i] += this.lr * (err - this.reg * this.bi[i]);
        const normFactor = 1 / Math.sqrt(Math.max(1, userItems[u].length));
        for (let f = 0; f < this.factors; f++) {
          const pf = pu[f], qf = this.Q[i][f];
          this.P[u][f] += this.lr * (err * qf - this.reg * this.P[u][f]);
          this.Q[i][f] += this.lr * (err * pf - this.reg * qf);
          for (const j of userItems[u]) {
            this.Y[j][f] += this.lr * (err * qf * normFactor - this.reg * this.Y[j][f]);
          }
        }
      }
      this.history.push({ epoch, trainRmse: Math.sqrt(se / Math.max(1, indexed.length)) });
    }
    this._userItems = userItems;
    return this;
  }
  _implicitVector(itemIdxs) {
    const out = zeros(this.factors);
    if (!itemIdxs.length) return out;
    const scaleFactor = 1 / Math.sqrt(itemIdxs.length);
    for (const j of itemIdxs) addInPlace(out, this.Y[j], scaleFactor);
    return out;
  }
  predict(user, item) {
    const u = this.data.users.index(user);
    const i = this.data.items.index(item);
    if (u < 0 || i < 0) return this.mu;
    const implicit = this._implicitVector(this._userItems[u]);
    const pu = this.P[u].map((x, f) => x + implicit[f]);
    return clamp(this.mu + this.bu[u] + this.bi[i] + dot(pu, this.Q[i]), this.data.minRating, this.data.maxRating);
  }
  recommend(user, n = 10) {
    const seen = this.data.userItems(user);
    return this.data.items.toId.filter((i) => !seen.has(i))
      .map((item) => ({ item, score: this.predict(user, item) }))
      .sort((a, b) => b.score - a.score).slice(0, n);
  }
}
