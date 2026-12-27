import { IdMap } from './data.mjs';
import { Rng, sigmoid, softmax } from './rng.mjs';
import { dot, zeros, randomMatrix, norm } from './linalg.mjs';
export function normalizeSequences(sequences) {
  return sequences.map((s) => {
    if (Array.isArray(s)) return { user: null, items: [...s] };
    return { user: s.user ?? null, items: [...(s.items ?? s.sequence ?? [])] };
  }).filter((s) => s.items.length > 0);
}
export class MarkovChain {
  constructor({ order = 1, alpha = 0.1 } = {}) {
    this.order = order;
    this.alpha = alpha;
    this.name = `markov-${order}`;
  }
  fit(sequences) {
    const seqs = normalizeSequences(sequences);
    this.items = new IdMap();
    for (const s of seqs) for (const item of s.items) this.items.add(item);
    this.transitions = new Map();
    this.unigram = new Map();
    this.totalTokens = 0;
    for (const s of seqs) {
      for (const item of s.items) {
        this.unigram.set(item, (this.unigram.get(item) ?? 0) + 1);
        this.totalTokens++;
      }
      for (let ord = 1; ord <= this.order; ord++) {
        for (let t = ord; t < s.items.length; t++) {
          const context = s.items.slice(t - ord, t).join('');
          if (!this.transitions.has(context)) this.transitions.set(context, new Map());
          const row = this.transitions.get(context);
          row.set(s.items[t], (row.get(s.items[t]) ?? 0) + 1);
        }
      }
    }
    return this;
  }
  _contextKey(history, order) {
    return history.slice(-order).join('');
  }
  distribution(history) {
    const vocab = this.items.toId;
    for (let ord = Math.min(this.order, history.length); ord >= 1; ord--) {
      const row = this.transitions.get(this._contextKey(history, ord));
      if (row && row.size) {
        const total = [...row.values()].reduce((s, c) => s + c, 0);
        const dist = new Map();
        for (const item of vocab) {
          dist.set(item, ((row.get(item) ?? 0) + this.alpha) / (total + this.alpha * vocab.length));
        }
        return dist;
      }
    }
    const dist = new Map();
    for (const item of vocab) {
      dist.set(item, ((this.unigram.get(item) ?? 0) + this.alpha) / (this.totalTokens + this.alpha * vocab.length));
    }
    return dist;
  }
  probability(history, nextItem) {
    return this.distribution(history).get(nextItem) ?? 0;
  }
  predictNext(history, n = 10, { exclude = null } = {}) {
    const dist = this.distribution(history);
    return [...dist.entries()]
      .filter(([item]) => !exclude || !exclude.has(item))
      .map(([item, score]) => ({ item, score }))
      .sort((a, b) => b.score - a.score)
      .slice(0, n);
  }
  recommend(history, n = 10) {
    return this.predictNext(history, n, { exclude: new Set(history) });
  }
  logLikelihood(sequences) {
    const seqs = normalizeSequences(sequences);
    let ll = 0, count = 0;
    for (const s of seqs) {
      for (let t = 1; t < s.items.length; t++) {
        const p = this.probability(s.items.slice(0, t), s.items[t]);
        ll += Math.log(Math.max(p, 1e-12));
        count++;
      }
    }
    return { logLikelihood: ll, tokens: count, perplexity: count ? Math.exp(-ll / count) : Infinity };
  }
  generate(history, length = 5, { seed = 42, temperature = 1 } = {}) {
    const rng = new Rng(seed);
    const out = [...history];
    for (let t = 0; t < length; t++) {
      const dist = this.distribution(out);
      const items = [...dist.keys()];
      const probs = items.map((i) => Math.pow(dist.get(i), 1 / Math.max(temperature, 1e-9)));
      out.push(rng.weightedChoice(items, probs));
    }
    return out.slice(history.length);
  }
  toJSON() {
    return {
      type: 'markov', order: this.order, alpha: this.alpha,
      items: this.items.toJSON(),
      unigram: [...this.unigram.entries()],
      totalTokens: this.totalTokens,
      transitions: [...this.transitions.entries()].map(([k, row]) => [k, [...row.entries()]]),
    };
  }
  static fromJSON(obj) {
    const model = new MarkovChain({ order: obj.order, alpha: obj.alpha });
    model.items = IdMap.fromJSON(obj.items);
    model.unigram = new Map(obj.unigram);
    model.totalTokens = obj.totalTokens;
    model.transitions = new Map(obj.transitions.map(([k, row]) => [k, new Map(row)]));
    return model;
  }
}
export class SessionKNN {
  constructor({ k = 50, decay = 0.9 } = {}) {
    this.k = k;
    this.decay = decay;
    this.name = 'session-knn';
  }
  fit(sequences) {
    this.sessions = normalizeSequences(sequences).map((s) => ({
      user: s.user,
      items: s.items,
      set: new Set(s.items),
    }));
    this.items = new IdMap();
    for (const s of this.sessions) for (const item of s.items) this.items.add(item);
    this.itemSessions = new Map();
    this.sessions.forEach((session, idx) => {
      for (const item of session.set) {
        if (!this.itemSessions.has(item)) this.itemSessions.set(item, new Set());
        this.itemSessions.get(item).add(idx);
      }
    });
    return this;
  }
  _sessionWeights(history) {
    const weights = new Map();
    history.forEach((item, idx) => {
      const w = Math.pow(this.decay, history.length - 1 - idx);
      weights.set(item, Math.max(weights.get(item) ?? 0, w));
    });
    return weights;
  }
  similarSessions(history, k = this.k) {
    const weights = this._sessionWeights(history);
    const candidateIdx = new Set();
    for (const item of weights.keys()) {
      for (const idx of this.itemSessions.get(item) ?? []) candidateIdx.add(idx);
    }
    const scored = [];
    const queryNorm = Math.sqrt([...weights.values()].reduce((s, w) => s + w * w, 0)) || 1;
    for (const idx of candidateIdx) {
      const session = this.sessions[idx];
      let dotSum = 0;
      for (const [item, w] of weights) if (session.set.has(item)) dotSum += w;
      const sim = dotSum / (queryNorm * Math.sqrt(session.set.size || 1));
      if (sim > 0) scored.push({ index: idx, session, sim });
    }
    scored.sort((a, b) => b.sim - a.sim);
    return scored.slice(0, k);
  }
  recommend(history, n = 10) {
    const seen = new Set(history);
    const scores = new Map();
    for (const { session, sim } of this.similarSessions(history)) {
      session.items.forEach((item, idx) => {
        if (seen.has(item)) return;
        const positionWeight = 1 + idx / Math.max(1, session.items.length);
        scores.set(item, (scores.get(item) ?? 0) + sim * positionWeight);
      });
    }
    return [...scores.entries()].map(([item, score]) => ({ item, score }))
      .sort((a, b) => b.score - a.score).slice(0, n);
  }
  predictNext(history, n = 10) { return this.recommend(history, n); }
}
function zerosLike(value) {
  if (Array.isArray(value)) return value.map(zerosLike);
  return 0;
}
function walkParams(params, grads, adamM, adamV, fn, path = '') {
  for (const key of Object.keys(params)) {
    if (Array.isArray(params[key])) {
      const visit = (p, g, m, v, idxPath) => {
        if (Array.isArray(p)) {
          p.forEach((_, i) => visit(p[i], g[i], m[i], v[i], idxPath));
        }
      };
      const applyFlat = (p, g, m, v) => {
        for (let i = 0; i < p.length; i++) {
          if (Array.isArray(p[i])) applyFlat(p[i], g[i], m[i], v[i]);
          else {
            const [np, nm, nv] = fn(p[i], g[i], m[i], v[i]);
            p[i] = np; m[i] = nm; v[i] = nv;
          }
        }
      };
      void visit;
      applyFlat(params[key], grads[key], adamM[key], adamV[key]);
    }
    void path;
  }
}
export class GRULite {
  constructor({ embeddingDim = 16, hiddenDim = 24, epochs = 10, lr = 0.01, seed = 42, clip = 5, reg = 1e-5 } = {}) {
    Object.assign(this, { embeddingDim, hiddenDim, epochs, lr, seed, clip, reg });
    this.name = 'gru-lite';
    this.history = [];
  }
  _initParams(vocabSize) {
    const rng = new Rng(this.seed);
    const d = this.embeddingDim, h = this.hiddenDim;
    const scaleW = Math.sqrt(1 / d);
    const scaleU = Math.sqrt(1 / h);
    const mat = (rows, cols, sd) => randomMatrix(rows, cols, rng, sd);
    this.params = {
      E: mat(vocabSize, d, 0.1),
      Wz: mat(h, d, scaleW), Wr: mat(h, d, scaleW), Wn: mat(h, d, scaleW),
      Uz: mat(h, h, scaleU), Ur: mat(h, h, scaleU), Un: mat(h, h, scaleU),
      bz: zeros(h), br: zeros(h), bn: zeros(h),
      V: mat(vocabSize, h, Math.sqrt(1 / h)),
      bo: zeros(vocabSize),
    };
    this._adamM = Object.fromEntries(Object.entries(this.params).map(([k, v]) => [k, zerosLike(v)]));
    this._adamV = Object.fromEntries(Object.entries(this.params).map(([k, v]) => [k, zerosLike(v)]));
    this._step = 0;
  }
  fit(sequences, { maxSeqLen = 30 } = {}) {
    const seqs = normalizeSequences(sequences).filter((s) => s.items.length >= 2);
    this.items = new IdMap();
    for (const s of seqs) for (const item of s.items) this.items.add(item);
    this._initParams(this.items.size);
    const rng = new Rng(this.seed + 3);
    const encoded = seqs.map((s) => s.items.map((i) => this.items.index(i)).slice(-maxSeqLen));
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      let totalLoss = 0, totalTokens = 0, correct = 0;
      for (const seq of rng.shuffle(encoded)) {
        const { loss, tokens, hits } = this._trainSequence(seq);
        totalLoss += loss;
        totalTokens += tokens;
        correct += hits;
      }
      this.history.push({
        epoch,
        loss: totalTokens ? totalLoss / totalTokens : 0,
        perplexity: totalTokens ? Math.exp(totalLoss / totalTokens) : Infinity,
        accuracy: totalTokens ? correct / totalTokens : 0,
      });
    }
    return this;
  }
  _cellForward(x, hPrev) {
    const p = this.params;
    const h = this.hiddenDim;
    const z = new Array(h), r = new Array(h), n = new Array(h), uh = new Array(h), hNew = new Array(h);
    for (let a = 0; a < h; a++) {
      z[a] = sigmoid(dot(p.Wz[a], x) + dot(p.Uz[a], hPrev) + p.bz[a]);
      r[a] = sigmoid(dot(p.Wr[a], x) + dot(p.Ur[a], hPrev) + p.br[a]);
      uh[a] = dot(p.Un[a], hPrev);
    }
    for (let a = 0; a < h; a++) {
      n[a] = Math.tanh(dot(p.Wn[a], x) + r[a] * uh[a] + p.bn[a]);
      hNew[a] = z[a] * hPrev[a] + (1 - z[a]) * n[a];
    }
    return { z, r, n, uh, hNew };
  }
  forward(itemIndices) {
    let h = zeros(this.hiddenDim);
    const caches = [];
    const logitsList = [];
    for (const idx of itemIndices) {
      const x = this.params.E[idx];
      const cell = this._cellForward(x, h);
      const logits = this.params.V.map((row, v) => dot(row, cell.hNew) + this.params.bo[v]);
      caches.push({ idx, x: [...x], hPrev: h, ...cell, logits });
      logitsList.push(logits);
      h = cell.hNew;
    }
    return { caches, logitsList, finalHidden: h };
  }
  _trainSequence(seq) {
    const { caches } = this.forward(seq.slice(0, -1));
    const grads = Object.fromEntries(Object.entries(this.params).map(([k, v]) => [k, zerosLike(v)]));
    let loss = 0, hits = 0;
    let dhNext = zeros(this.hiddenDim);
    for (let t = caches.length - 1; t >= 0; t--) {
      const cache = caches[t];
      const target = seq[t + 1];
      const probs = softmax(cache.logits);
      loss += -Math.log(Math.max(probs[target], 1e-12));
      const predicted = probs.indexOf(Math.max(...probs));
      if (predicted === target) hits++;
      const dlogits = probs.map((p, v) => p - (v === target ? 1 : 0));
      const dh = [...dhNext];
      for (let v = 0; v < dlogits.length; v++) {
        grads.bo[v] += dlogits[v];
        for (let a = 0; a < this.hiddenDim; a++) {
          grads.V[v][a] += dlogits[v] * cache.hNew[a];
          dh[a] += dlogits[v] * this.params.V[v][a];
        }
      }
      dhNext = this._cellBackward(cache, dh, grads);
    }
    this._applyGradients(grads);
    return { loss, tokens: caches.length, hits };
  }
  _cellBackward(cache, dhNew, grads) {
    const p = this.params;
    const h = this.hiddenDim, d = this.embeddingDim;
    const dz = new Array(h), dn = new Array(h), dhPrev = new Array(h);
    for (let a = 0; a < h; a++) {
      dz[a] = dhNew[a] * (cache.hPrev[a] - cache.n[a]);
      dn[a] = dhNew[a] * (1 - cache.z[a]);
      dhPrev[a] = dhNew[a] * cache.z[a];
    }
    const daN = dn.map((v, a) => v * (1 - cache.n[a] * cache.n[a]));
    const dr = daN.map((v, a) => v * cache.uh[a]);
    const dUh = daN.map((v, a) => v * cache.r[a]);
    const daR = dr.map((v, a) => v * cache.r[a] * (1 - cache.r[a]));
    const daZ = dz.map((v, a) => v * cache.z[a] * (1 - cache.z[a]));
    const dx = zeros(d);
    const accumulate = (da, W, U, gW, gU, gb) => {
      for (let a = 0; a < h; a++) {
        gb[a] += da[a];
        for (let b = 0; b < d; b++) {
          gW[a][b] += da[a] * cache.x[b];
          dx[b] += da[a] * W[a][b];
        }
        for (let b = 0; b < h; b++) {
          gU[a][b] += da[a] * cache.hPrev[b];
          dhPrev[b] += da[a] * U[a][b];
        }
      }
    };
    accumulate(daZ, p.Wz, p.Uz, grads.Wz, grads.Uz, grads.bz);
    accumulate(daR, p.Wr, p.Ur, grads.Wr, grads.Ur, grads.br);
    for (let a = 0; a < h; a++) {
      grads.bn[a] += daN[a];
      for (let b = 0; b < d; b++) {
        grads.Wn[a][b] += daN[a] * cache.x[b];
        dx[b] += daN[a] * p.Wn[a][b];
      }
      for (let b = 0; b < h; b++) {
        grads.Un[a][b] += dUh[a] * cache.hPrev[b];
        dhPrev[b] += dUh[a] * p.Un[a][b];
      }
    }
    for (let b = 0; b < d; b++) grads.E[cache.idx][b] += dx[b];
    return dhPrev;
  }
  _applyGradients(grads) {
    let normSq = 0;
    const sumSq = (v) => {
      if (Array.isArray(v)) v.forEach(sumSq);
      else normSq += v * v;
    };
    Object.values(grads).forEach(sumSq);
    const gradNorm = Math.sqrt(normSq);
    const clipScale = gradNorm > this.clip ? this.clip / gradNorm : 1;
    this._step++;
    const beta1 = 0.9, beta2 = 0.999, eps = 1e-8;
    const biasCorr1 = 1 - Math.pow(beta1, this._step);
    const biasCorr2 = 1 - Math.pow(beta2, this._step);
    walkParams(this.params, grads, this._adamM, this._adamV, (param, grad, m, v) => {
      const g = grad * clipScale + this.reg * param;
      const nm = beta1 * m + (1 - beta1) * g;
      const nv = beta2 * v + (1 - beta2) * g * g;
      const update = this.lr * (nm / biasCorr1) / (Math.sqrt(nv / biasCorr2) + eps);
      return [param - update, nm, nv];
    });
  }
  hiddenState(history) {
    const encoded = history.filter((i) => this.items.has(i)).map((i) => this.items.index(i));
    if (!encoded.length) return zeros(this.hiddenDim);
    return this.forward(encoded).finalHidden;
  }
  distribution(history) {
    const h = this.hiddenState(history);
    const logits = this.params.V.map((row, v) => dot(row, h) + this.params.bo[v]);
    const probs = softmax(logits);
    return new Map(this.items.toId.map((item, idx) => [item, probs[idx]]));
  }
  predictNext(history, n = 10, { exclude = null } = {}) {
    const dist = this.distribution(history);
    return [...dist.entries()]
      .filter(([item]) => !exclude || !exclude.has(item))
      .map(([item, score]) => ({ item, score }))
      .sort((a, b) => b.score - a.score)
      .slice(0, n);
  }
  recommend(history, n = 10) {
    return this.predictNext(history, n, { exclude: new Set(history) });
  }
  score(history, item) {
    return this.distribution(history).get(item) ?? 0;
  }
  perplexity(sequences) {
    const seqs = normalizeSequences(sequences);
    let loss = 0, count = 0;
    for (const s of seqs) {
      for (let t = 1; t < s.items.length; t++) {
        const p = this.score(s.items.slice(0, t), s.items[t]);
        loss += -Math.log(Math.max(p, 1e-12));
        count++;
      }
    }
    return count ? Math.exp(loss / count) : Infinity;
  }
  embedding(item) {
    const idx = this.items.index(item);
    return idx < 0 ? null : [...this.params.E[idx]];
  }
  similarItems(item, n = 10) {
    const emb = this.embedding(item);
    if (!emb) return [];
    const nEmb = norm(emb) || 1;
    return this.items.toId.filter((o) => o !== item)
      .map((other) => {
        const eo = this.params.E[this.items.index(other)];
        return { item: other, score: dot(emb, eo) / (nEmb * (norm(eo) || 1)) };
      })
      .sort((a, b) => b.score - a.score).slice(0, n);
  }
  toJSON() {
    return {
      type: 'gru-lite', embeddingDim: this.embeddingDim, hiddenDim: this.hiddenDim,
      items: this.items.toJSON(), params: this.params, history: this.history,
    };
  }
  static fromJSON(obj) {
    const model = new GRULite({ embeddingDim: obj.embeddingDim, hiddenDim: obj.hiddenDim });
    model.items = IdMap.fromJSON(obj.items);
    model.params = obj.params;
    model.history = obj.history ?? [];
    model._adamM = Object.fromEntries(Object.entries(model.params).map(([k, v]) => [k, zerosLike(v)]));
    model._adamV = Object.fromEntries(Object.entries(model.params).map(([k, v]) => [k, zerosLike(v)]));
    model._step = 0;
    return model;
  }
}
export class FPMCModel {
  constructor({ factors = 16, epochs = 20, lr = 0.05, reg = 0.01, seed = 42 } = {}) {
    Object.assign(this, { factors, epochs, lr, reg, seed });
    this.name = 'fpmc';
    this.history = [];
  }
  fit(sequences) {
    const seqs = normalizeSequences(sequences).filter((s) => s.user !== null && s.items.length >= 2);
    this.users = new IdMap();
    this.items = new IdMap();
    for (const s of seqs) {
      this.users.add(s.user);
      for (const item of s.items) this.items.add(item);
    }
    const rng = new Rng(this.seed);
    this.userFactors = randomMatrix(this.users.size, this.factors, rng, 0.1);
    this.itemFactors = randomMatrix(this.items.size, this.factors, rng, 0.1);
    this.transitionFactors = randomMatrix(this.items.size, this.factors, rng, 0.1);
    this.itemBias = zeros(this.items.size);
    this.seenByUser = new Map(seqs.map((s) => [s.user, new Set(s.items)]));
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      let loss = 0, count = 0;
      for (const s of rng.shuffle(seqs)) {
        for (let t = 1; t < s.items.length; t++) {
          const neg = this.items.id(rng.int(this.items.size));
          if (s.items.includes(neg)) continue;
          loss += this._update(s.user, s.items[t - 1], s.items[t], neg);
          count++;
        }
      }
      this.history.push({ epoch, loss: count ? loss / count : 0 });
    }
    return this;
  }
  _scoreIdx(u, prev, item) {
    return this.itemBias[item]
      + dot(this.userFactors[u], this.itemFactors[item])
      + dot(this.transitionFactors[prev], this.itemFactors[item]);
  }
  _update(user, prevItem, posItem, negItem) {
    const u = this.users.index(user);
    const prev = this.items.index(prevItem);
    const i = this.items.index(posItem);
    const j = this.items.index(negItem);
    const margin = this._scoreIdx(u, prev, i) - this._scoreIdx(u, prev, j);
    const grad = 1 - sigmoid(margin);
    for (let f = 0; f < this.factors; f++) {
      const uf = this.userFactors[u][f];
      const tf = this.transitionFactors[prev][f];
      const qif = this.itemFactors[i][f];
      const qjf = this.itemFactors[j][f];
      this.userFactors[u][f] += this.lr * (grad * (qif - qjf) - this.reg * uf);
      this.transitionFactors[prev][f] += this.lr * (grad * (qif - qjf) - this.reg * tf);
      this.itemFactors[i][f] += this.lr * (grad * (uf + tf) - this.reg * qif);
      this.itemFactors[j][f] += this.lr * (-grad * (uf + tf) - this.reg * qjf);
    }
    this.itemBias[i] += this.lr * grad;
    this.itemBias[j] -= this.lr * grad;
    return -Math.log(sigmoid(margin) + 1e-12);
  }
  score(user, history, item) {
    const u = this.users.index(user);
    const i = this.items.index(item);
    if (i < 0) return 0;
    let total = this.itemBias[i];
    if (u >= 0) total += dot(this.userFactors[u], this.itemFactors[i]);
    const prev = history.length ? this.items.index(history[history.length - 1]) : -1;
    if (prev >= 0) total += dot(this.transitionFactors[prev], this.itemFactors[i]);
    return total;
  }
  recommend(user, history, n = 10) {
    const seen = new Set(history);
    return this.items.toId.filter((i) => !seen.has(i))
      .map((item) => ({ item, score: this.score(user, history, item) }))
      .sort((a, b) => b.score - a.score).slice(0, n);
  }
}
