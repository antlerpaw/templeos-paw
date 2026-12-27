import {
  Counter, SeededRNG, addVec, charNgrams, cosineSimilarity, dot, euclidean,
  hashString, meanVec, normalizeVector, randomVector, scaleVec, sigmoid,
  subVec, tokenizeWords, weightedMeanVec, zeros,
} from "./core.mjs";

export class EmbeddingStore {
  constructor(dim = 50) {
    this.dim = dim;
    this.vectors = new Map();
  }
  set(word, vector) {
    this.vectors.set(word, [...vector]);
    this.dim = vector.length;
    return this;
  }
  get(word) {
    return this.vectors.get(word) || null;
  }
  has(word) {
    return this.vectors.has(word);
  }
  get size() {
    return this.vectors.size;
  }
  words() {
    return [...this.vectors.keys()];
  }
  similarity(a, b) {
    const va = this.get(a);
    const vb = this.get(b);
    if (!va || !vb) return 0;
    return cosineSimilarity(va, vb);
  }
  distance(a, b) {
    const va = this.get(a);
    const vb = this.get(b);
    if (!va || !vb) return Infinity;
    return euclidean(va, vb);
  }
  mostSimilar(word, k = 10, options = {}) {
    const vector = Array.isArray(word) ? word : this.get(word);
    if (!vector) return [];
    const exclude = new Set(options.exclude || []);
    if (typeof word === "string") exclude.add(word);
    const scored = [];
    for (const [candidate, candidateVector] of this.vectors) {
      if (exclude.has(candidate)) continue;
      scored.push({ word: candidate, score: cosineSimilarity(vector, candidateVector) });
    }
    return scored.sort((a, b) => b.score - a.score).slice(0, k);
  }
  analogy(a, b, c, k = 10) {
    const va = this.get(a);
    const vb = this.get(b);
    const vc = this.get(c);
    if (!va || !vb || !vc) return [];
    const target = addVec(subVec(vb, va), vc);
    return this.mostSimilar(target, k, { exclude: [a, b, c] });
  }
  doesntMatch(words) {
    const present = words.filter((w) => this.has(w));
    if (present.length < 3) return null;
    const centroid = meanVec(present.map((w) => this.get(w)));
    let worst = null;
    let worstScore = Infinity;
    for (const word of present) {
      const score = cosineSimilarity(this.get(word), centroid);
      if (score < worstScore) {
        worstScore = score;
        worst = word;
      }
    }
    return worst;
  }
  documentVector(text, options = {}) {
    const tokens = Array.isArray(text) ? text : tokenizeWords(text);
    const vectors = [];
    const weights = [];
    for (const token of tokens) {
      const vector = this.get(token);
      if (!vector) continue;
      vectors.push(vector);
      weights.push(options.weights?.get?.(token) ?? options.weights?.[token] ?? 1);
    }
    if (!vectors.length) return zeros(this.dim);
    const result = weightedMeanVec(vectors, weights);
    return options.normalize ? normalizeVector(result) : result;
  }
  normalizeAll() {
    for (const [word, vector] of this.vectors) this.vectors.set(word, normalizeVector(vector));
    return this;
  }
  toJSON() {
    return { dim: this.dim, vectors: Object.fromEntries(this.vectors) };
  }
  static fromJSON(data) {
    const store = new EmbeddingStore(data.dim);
    for (const [word, vector] of Object.entries(data.vectors || {})) store.set(word, vector);
    return store;
  }
  toText() {
    const lines = [`${this.size} ${this.dim}`];
    for (const [word, vector] of this.vectors) lines.push(`${word} ${vector.join(" ")}`);
    return lines.join("\n");
  }
  static fromText(text) {
    const lines = String(text).trim().split(/\n/);
    const first = lines[0].trim().split(/\s+/);
    let dim = 0;
    let start = 0;
    if (first.length === 2 && first.every((x) => /^\d+$/.test(x))) {
      dim = Number(first[1]);
      start = 1;
    }
    const store = new EmbeddingStore(dim);
    for (let i = start; i < lines.length; i++) {
      const parts = lines[i].trim().split(/\s+/);
      if (parts.length < 2) continue;
      const vector = parts.slice(1).map(Number);
      if (vector.some(Number.isNaN)) continue;
      store.set(parts[0], vector);
    }
    return store;
  }
}
function corpusTokens(corpus, options = {}) {
  return corpus.map((doc) => (Array.isArray(doc) ? doc : tokenizeWords(doc, options)));
}
function buildVocab(docs, minCount) {
  const counter = new Counter();
  for (const doc of docs) for (const token of doc) counter.increment(token);
  const vocab = counter.mostCommon().filter(([, count]) => count >= minCount).map(([word]) => word);
  return { counter, vocab };
}
function negativeSampler(vocab, counter, rng) {
  const weights = vocab.map((word) => Math.pow(counter.get(word), 0.75));
  const total = weights.reduce((a, b) => a + b, 0);
  const cumulative = [];
  let acc = 0;
  for (const w of weights) {
    acc += w / total;
    cumulative.push(acc);
  }
  return () => {
    const r = rng.next();
    let lo = 0;
    let hi = cumulative.length - 1;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (cumulative[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    return vocab[lo];
  };
}
export function trainWord2Vec(corpus, options = {}) {
  const dim = options.dim ?? 50;
  const window = options.window ?? 5;
  const epochs = options.epochs ?? 10;
  const lr = options.learningRate ?? 0.05;
  const negative = options.negative ?? 5;
  const minCount = options.minCount ?? 1;
  const rng = new SeededRNG(options.seed ?? 42);
  const docs = corpusTokens(corpus, options);
  const { counter, vocab } = buildVocab(docs, minCount);
  const vocabSet = new Set(vocab);
  const input = new Map(vocab.map((w) => [w, randomVector(dim, rng, 0.5 / dim)]));
  const output = new Map(vocab.map((w) => [w, zeros(dim)]));
  const sampleNegative = negativeSampler(vocab, counter, rng);
  const history = [];
  for (let epoch = 0; epoch < epochs; epoch++) {
    const rate = lr * (1 - epoch / Math.max(1, epochs)) + lr * 0.01;
    let loss = 0;
    let updates = 0;
    for (const doc of docs) {
      const tokens = doc.filter((t) => vocabSet.has(t));
      for (let i = 0; i < tokens.length; i++) {
        const center = tokens[i];
        const centerVec = input.get(center);
        const dynamicWindow = rng.int(1, window);
        for (let j = Math.max(0, i - dynamicWindow); j <= Math.min(tokens.length - 1, i + dynamicWindow); j++) {
          if (j === i) continue;
          const context = tokens[j];
          const targets = [[context, 1]];
          for (let n = 0; n < negative; n++) {
            const neg = sampleNegative();
            if (neg !== context) targets.push([neg, 0]);
          }
          const gradCenter = zeros(dim);
          for (const [target, label] of targets) {
            const targetVec = output.get(target);
            const score = dot(centerVec, targetVec);
            const prediction = sigmoid(score);
            const error = label - prediction;
            loss += -(label * Math.log(prediction + 1e-10) + (1 - label) * Math.log(1 - prediction + 1e-10));
            updates++;
            for (let d = 0; d < dim; d++) {
              gradCenter[d] += error * targetVec[d];
              targetVec[d] += rate * error * centerVec[d];
            }
          }
          for (let d = 0; d < dim; d++) centerVec[d] += rate * gradCenter[d];
        }
      }
    }
    history.push({ epoch, loss: updates ? loss / updates : 0, learningRate: rate });
  }
  const store = new EmbeddingStore(dim);
  for (const word of vocab) store.set(word, input.get(word));
  store.trainingHistory = history;
  store.outputVectors = output;
  return store;
}
export function trainCBOW(corpus, options = {}) {
  const dim = options.dim ?? 50;
  const window = options.window ?? 5;
  const epochs = options.epochs ?? 10;
  const lr = options.learningRate ?? 0.05;
  const negative = options.negative ?? 5;
  const rng = new SeededRNG(options.seed ?? 7);
  const docs = corpusTokens(corpus, options);
  const { counter, vocab } = buildVocab(docs, options.minCount ?? 1);
  const vocabSet = new Set(vocab);
  const input = new Map(vocab.map((w) => [w, randomVector(dim, rng, 0.5 / dim)]));
  const output = new Map(vocab.map((w) => [w, zeros(dim)]));
  const sampleNegative = negativeSampler(vocab, counter, rng);
  const history = [];
  for (let epoch = 0; epoch < epochs; epoch++) {
    let loss = 0;
    let updates = 0;
    for (const doc of docs) {
      const tokens = doc.filter((t) => vocabSet.has(t));
      for (let i = 0; i < tokens.length; i++) {
        const context = [];
        for (let j = Math.max(0, i - window); j <= Math.min(tokens.length - 1, i + window); j++) {
          if (j !== i) context.push(tokens[j]);
        }
        if (!context.length) continue;
        const hidden = meanVec(context.map((w) => input.get(w)));
        const targets = [[tokens[i], 1]];
        for (let n = 0; n < negative; n++) {
          const neg = sampleNegative();
          if (neg !== tokens[i]) targets.push([neg, 0]);
        }
        const gradHidden = zeros(dim);
        for (const [target, label] of targets) {
          const targetVec = output.get(target);
          const prediction = sigmoid(dot(hidden, targetVec));
          const error = label - prediction;
          loss += -(label * Math.log(prediction + 1e-10) + (1 - label) * Math.log(1 - prediction + 1e-10));
          updates++;
          for (let d = 0; d < dim; d++) {
            gradHidden[d] += error * targetVec[d];
            targetVec[d] += lr * error * hidden[d];
          }
        }
        for (const word of context) {
          const vec = input.get(word);
          for (let d = 0; d < dim; d++) vec[d] += (lr * gradHidden[d]) / context.length;
        }
      }
    }
    history.push({ epoch, loss: updates ? loss / updates : 0 });
  }
  const store = new EmbeddingStore(dim);
  for (const word of vocab) store.set(word, input.get(word));
  store.trainingHistory = history;
  return store;
}
export function buildCooccurrence(corpus, options = {}) {
  const window = options.window ?? 5;
  const docs = corpusTokens(corpus, options);
  const { vocab } = buildVocab(docs, options.minCount ?? 1);
  const index = new Map(vocab.map((w, i) => [w, i]));
  const matrix = Array.from({ length: vocab.length }, () => zeros(vocab.length));
  for (const doc of docs) {
    for (let i = 0; i < doc.length; i++) {
      if (!index.has(doc[i])) continue;
      for (let j = Math.max(0, i - window); j <= Math.min(doc.length - 1, i + window); j++) {
        if (i === j || !index.has(doc[j])) continue;
        matrix[index.get(doc[i])][index.get(doc[j])] += 1 / Math.abs(i - j);
      }
    }
  }
  return { vocab, index, matrix };
}
export function ppmiMatrix(cooccurrence) {
  const { matrix } = cooccurrence;
  const rowSums = matrix.map((row) => row.reduce((a, b) => a + b, 0));
  const colSums = matrix[0] ? matrix[0].map((_, j) => matrix.reduce((a, row) => a + row[j], 0)) : [];
  const total = rowSums.reduce((a, b) => a + b, 0) || 1;
  return matrix.map((row, i) =>
    row.map((value, j) => {
      if (!value) return 0;
      const pmi = Math.log((value * total) / (rowSums[i] * colSums[j]));
      return Math.max(0, pmi);
    }),
  );
}
function powerIteration(matrix, rng, iterations = 100) {
  const n = matrix.length;
  let vector = normalizeVector(randomVector(n, rng, 1));
  let eigenvalue = 0;
  for (let iter = 0; iter < iterations; iter++) {
    const next = matrix.map((row) => dot(row, vector));
    eigenvalue = Math.sqrt(dot(next, next));
    if (eigenvalue === 0) break;
    const normalized = next.map((x) => x / eigenvalue);
    const change = euclidean(normalized, vector);
    vector = normalized;
    if (change < 1e-8) break;
  }
  return { vector, eigenvalue };
}
export function truncatedSVD(matrix, rank, options = {}) {
  const rng = new SeededRNG(options.seed ?? 3);
  const residual = matrix.map((row) => [...row]);
  const components = [];
  for (let r = 0; r < Math.min(rank, matrix.length); r++) {
    const gram = residual.map((rowI) => residual.map((rowJ) => dot(rowI, rowJ)));
    const { vector, eigenvalue } = powerIteration(gram, rng);
    const sigma = Math.sqrt(Math.max(0, eigenvalue));
    if (sigma < 1e-10) break;
    const u = vector;
    const v = residual[0].map((_, j) => residual.reduce((sum, row, i) => sum + row[j] * u[i], 0) / sigma);
    components.push({ u, v, sigma });
    for (let i = 0; i < residual.length; i++) {
      for (let j = 0; j < residual[i].length; j++) {
        residual[i][j] -= sigma * u[i] * v[j];
      }
    }
  }
  return components;
}
export function trainPPMIEmbeddings(corpus, options = {}) {
  const dim = options.dim ?? 50;
  const cooccurrence = buildCooccurrence(corpus, options);
  const ppmi = ppmiMatrix(cooccurrence);
  const components = truncatedSVD(ppmi, dim, options);
  const store = new EmbeddingStore(dim);
  cooccurrence.vocab.forEach((word, i) => {
    const vector = zeros(dim);
    components.forEach((component, r) => {
      vector[r] = component.u[i] * Math.sqrt(component.sigma);
    });
    store.set(word, vector);
  });
  return store;
}
export function trainGloVeLite(corpus, options = {}) {
  const dim = options.dim ?? 50;
  const epochs = options.epochs ?? 50;
  const lr = options.learningRate ?? 0.05;
  const xMax = options.xMax ?? 100;
  const alpha = options.alpha ?? 0.75;
  const rng = new SeededRNG(options.seed ?? 11);
  const cooccurrence = buildCooccurrence(corpus, options);
  const { vocab, matrix } = cooccurrence;
  const vectors = vocab.map(() => randomVector(dim, rng, 0.1));
  const contextVectors = vocab.map(() => randomVector(dim, rng, 0.1));
  const biases = zeros(vocab.length);
  const contextBiases = zeros(vocab.length);
  const gradSq = vocab.map(() => onesArray(dim));
  const contextGradSq = vocab.map(() => onesArray(dim));
  const entries = [];
  matrix.forEach((row, i) => row.forEach((value, j) => {
    if (value > 0) entries.push([i, j, value]);
  }));
  const history = [];
  for (let epoch = 0; epoch < epochs; epoch++) {
    let totalLoss = 0;
    for (const [i, j, x] of rng.shuffle(entries)) {
      const weight = x < xMax ? Math.pow(x / xMax, alpha) : 1;
      const prediction = dot(vectors[i], contextVectors[j]) + biases[i] + contextBiases[j];
      const diff = prediction - Math.log(x);
      totalLoss += weight * diff * diff;
      const grad = 2 * weight * diff;
      for (let d = 0; d < dim; d++) {
        const gi = grad * contextVectors[j][d];
        const gj = grad * vectors[i][d];
        vectors[i][d] -= (lr * gi) / Math.sqrt(gradSq[i][d]);
        contextVectors[j][d] -= (lr * gj) / Math.sqrt(contextGradSq[j][d]);
        gradSq[i][d] += gi * gi;
        contextGradSq[j][d] += gj * gj;
      }
      biases[i] -= lr * grad;
      contextBiases[j] -= lr * grad;
    }
    history.push({ epoch, loss: entries.length ? totalLoss / entries.length : 0 });
  }
  const store = new EmbeddingStore(dim);
  vocab.forEach((word, i) => store.set(word, addVec(vectors[i], contextVectors[i])));
  store.trainingHistory = history;
  return store;
}
function onesArray(n) {
  return new Array(n).fill(1);
}
export class FastTextLite {
  constructor(options = {}) {
    this.dim = options.dim ?? 50;
    this.minN = options.minN ?? 3;
    this.maxN = options.maxN ?? 6;
    this.buckets = options.buckets ?? 20000;
    this.rng = new SeededRNG(options.seed ?? 5);
    this.wordVectors = new Map();
    this.ngramVectors = new Map();
  }
  bucket(ngram) {
    return hashString(ngram) % this.buckets;
  }
  subwords(word) {
    return charNgrams(word, this.minN, this.maxN);
  }
  vectorFor(word) {
    const parts = [];
    if (this.wordVectors.has(word)) parts.push(this.wordVectors.get(word));
    for (const ngram of this.subwords(word)) {
      const vector = this.ngramVectors.get(this.bucket(ngram));
      if (vector) parts.push(vector);
    }
    if (!parts.length) return zeros(this.dim);
    return meanVec(parts);
  }
  train(corpus, options = {}) {
    const store = trainWord2Vec(corpus, { ...options, dim: this.dim });
    for (const word of store.words()) this.wordVectors.set(word, store.get(word));
    for (const word of store.words()) {
      const wordVector = store.get(word);
      for (const ngram of this.subwords(word)) {
        const bucket = this.bucket(ngram);
        const existing = this.ngramVectors.get(bucket);
        if (existing) {
          for (let d = 0; d < this.dim; d++) existing[d] = (existing[d] + wordVector[d]) / 2;
        } else {
          this.ngramVectors.set(bucket, scaleVec(wordVector, 0.5));
        }
      }
    }
    this.trainingHistory = store.trainingHistory;
    return this;
  }
  similarity(a, b) {
    return cosineSimilarity(this.vectorFor(a), this.vectorFor(b));
  }
  mostSimilar(word, candidates, k = 10) {
    const vector = this.vectorFor(word);
    return candidates
      .filter((c) => c !== word)
      .map((c) => ({ word: c, score: cosineSimilarity(vector, this.vectorFor(c)) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  }
  toJSON() {
    return {
      dim: this.dim,
      minN: this.minN,
      maxN: this.maxN,
      buckets: this.buckets,
      wordVectors: Object.fromEntries(this.wordVectors),
      ngramVectors: Object.fromEntries(this.ngramVectors),
    };
  }
  static fromJSON(data) {
    const model = new FastTextLite(data);
    model.wordVectors = new Map(Object.entries(data.wordVectors || {}));
    model.ngramVectors = new Map(
      Object.entries(data.ngramVectors || {}).map(([k, v]) => [Number(k), v]),
    );
    return model;
  }
}
export function evaluateAnalogy(store, quadruples) {
  let correct = 0;
  let total = 0;
  for (const [a, b, c, expected] of quadruples) {
    if (![a, b, c, expected].every((w) => store.has(w))) continue;
    total++;
    const [best] = store.analogy(a, b, c, 1);
    if (best && best.word === expected) correct++;
  }
  return { correct, total, accuracy: total ? correct / total : 0 };
}
export function evaluateSimilarity(store, pairs) {
  const predicted = [];
  const actual = [];
  for (const [a, b, score] of pairs) {
    if (!store.has(a) || !store.has(b)) continue;
    predicted.push(store.similarity(a, b));
    actual.push(score);
  }
  return { count: predicted.length, spearman: spearmanCorrelation(predicted, actual), pearson: pearsonCorrelation(predicted, actual) };
}
export function pearsonCorrelation(xs, ys) {
  if (xs.length < 2) return 0;
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let numerator = 0;
  let dx = 0;
  let dy = 0;
  xs.forEach((x, i) => {
    numerator += (x - mx) * (ys[i] - my);
    dx += (x - mx) ** 2;
    dy += (ys[i] - my) ** 2;
  });
  return dx && dy ? numerator / Math.sqrt(dx * dy) : 0;
}
function ranks(xs) {
  const sorted = xs.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const out = new Array(xs.length);
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1].value === sorted[i].value) j++;
    const rank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[sorted[k].index] = rank;
    i = j + 1;
  }
  return out;
}
export function spearmanCorrelation(xs, ys) {
  if (xs.length < 2) return 0;
  return pearsonCorrelation(ranks(xs), ranks(ys));
}
export function clusterEmbeddings(store, k = 5, options = {}) {
  const words = store.words();
  if (!words.length) return [];
  const rng = new SeededRNG(options.seed ?? 42);
  const iterations = options.iterations ?? 50;
  let centroids = rng.shuffle(words).slice(0, Math.min(k, words.length)).map((w) => [...store.get(w)]);
  let assignments = new Array(words.length).fill(0);
  for (let iter = 0; iter < iterations; iter++) {
    let changed = false;
    words.forEach((word, i) => {
      let best = 0;
      let bestScore = -Infinity;
      centroids.forEach((centroid, c) => {
        const score = cosineSimilarity(store.get(word), centroid);
        if (score > bestScore) {
          bestScore = score;
          best = c;
        }
      });
      if (assignments[i] !== best) changed = true;
      assignments[i] = best;
    });
    centroids = centroids.map((centroid, c) => {
      const members = words.filter((_, i) => assignments[i] === c).map((w) => store.get(w));
      return members.length ? meanVec(members) : centroid;
    });
    if (!changed) break;
  }
  return centroids.map((centroid, c) => ({
    centroid,
    words: words.filter((_, i) => assignments[i] === c),
  }));
}
