import { normalizeText, stemLite, termFrequencies, tokenize } from './bm25.mjs';
import { VectorError, cosineSimilarity, dot, gaussian, hashSeed, mulberry32, normalize, sigmoid } from './metrics.mjs';
export function fnv1a(text) {
  let hash = 2166136261 >>> 0;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
export function murmurFinalize(hash) {
  let h = hash >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
export class HashEmbedder {
  constructor(options = {}) {
    this.dim = options.dim ?? 128;
    this.ngramMin = options.ngramMin ?? 1;
    this.ngramMax = options.ngramMax ?? 2;
    this.charNgrams = options.charNgrams ?? false;
    this.charMin = options.charMin ?? 3;
    this.charMax = options.charMax ?? 5;
    this.stem = options.stem ?? false;
    this.sublinear = options.sublinear ?? true;
    if (this.dim < 2) throw new VectorError('embedding dim must be >= 2');
  }
  features(text) {
    const tokens = tokenize(text, { stem: this.stem });
    const features = [];
    for (let n = this.ngramMin; n <= this.ngramMax; n++) {
      for (let i = 0; i + n <= tokens.length; i++) features.push(tokens.slice(i, i + n).join('_'));
    }
    if (this.charNgrams) {
      for (const token of tokens) {
        const padded = `#${token}#`;
        for (let n = this.charMin; n <= this.charMax; n++) {
          for (let i = 0; i + n <= padded.length; i++) features.push(`c:${padded.slice(i, i + n)}`);
        }
      }
    }
    return features;
  }
  embed(text) {
    const features = this.features(text);
    const frequencies = termFrequencies(features);
    const vector = new Float32Array(this.dim);
    for (const [feature, count] of frequencies) {
      const hash = murmurFinalize(fnv1a(feature));
      const index = hash % this.dim;
      const sign = (hash >>> 31) & 1 ? -1 : 1;
      const weight = this.sublinear ? 1 + Math.log(count) : count;
      vector[index] += sign * weight;
    }
    return normalize(vector);
  }
  embedBatch(texts) {
    return texts.map((text) => this.embed(text));
  }
  similarity(textA, textB) {
    return cosineSimilarity(this.embed(textA), this.embed(textB));
  }
  stats() {
    return { type: 'hash', dim: this.dim, ngramMin: this.ngramMin, ngramMax: this.ngramMax, charNgrams: this.charNgrams };
  }
}
export class TfidfEmbedder {
  constructor(options = {}) {
    this.dim = options.dim ?? null;
    this.maxVocab = options.maxVocab ?? 5000;
    this.minDf = options.minDf ?? 1;
    this.stem = options.stem ?? false;
    this.vocabulary = new Map();
    this.idf = new Float32Array(0);
    this.documentFrequencies = new Map();
    this.fitted = false;
    this.documentsSeen = 0;
  }
  fit(corpus) {
    const df = new Map();
    for (const text of corpus) {
      const unique = new Set(tokenize(text, { stem: this.stem }));
      for (const term of unique) df.set(term, (df.get(term) || 0) + 1);
    }
    this.documentFrequencies = df;
    this.documentsSeen = corpus.length;
    const terms = [...df.entries()]
      .filter(([, count]) => count >= this.minDf)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, this.dim ?? this.maxVocab)
      .map(([term]) => term)
      .sort();
    this.vocabulary = new Map(terms.map((term, index) => [term, index]));
    this.dim = terms.length;
    this.idf = new Float32Array(this.dim);
    terms.forEach((term, index) => {
      this.idf[index] = Math.log((1 + corpus.length) / (1 + df.get(term))) + 1;
    });
    this.fitted = true;
    return this;
  }
  embed(text) {
    if (!this.fitted) throw new VectorError('TF-IDF embedder not fitted', 'NOT_FITTED');
    const tokens = tokenize(text, { stem: this.stem });
    const frequencies = termFrequencies(tokens);
    const vector = new Float32Array(this.dim);
    for (const [term, count] of frequencies) {
      const index = this.vocabulary.get(term);
      if (index === undefined) continue;
      vector[index] = (1 + Math.log(count)) * this.idf[index];
    }
    return normalize(vector);
  }
  embedBatch(texts) {
    return texts.map((text) => this.embed(text));
  }
  topTerms(text, limit = 10) {
    const vector = this.embed(text);
    return [...this.vocabulary.entries()]
      .map(([term, index]) => ({ term, weight: vector[index] }))
      .filter((entry) => entry.weight > 0)
      .sort((a, b) => b.weight - a.weight)
      .slice(0, limit);
  }
  vocabularyTerms() {
    return [...this.vocabulary.keys()];
  }
  stats() {
    return { type: 'tfidf', dim: this.dim, vocabularySize: this.vocabulary.size, documentsSeen: this.documentsSeen, fitted: this.fitted };
  }
  toJSON() {
    return {
      dim: this.dim,
      maxVocab: this.maxVocab,
      minDf: this.minDf,
      stem: this.stem,
      terms: this.vocabularyTerms(),
      idf: Array.from(this.idf),
      documentsSeen: this.documentsSeen,
    };
  }
  static fromJSON(data) {
    const embedder = new TfidfEmbedder(data);
    embedder.vocabulary = new Map(data.terms.map((term, index) => [term, index]));
    embedder.idf = Float32Array.from(data.idf);
    embedder.dim = data.dim;
    embedder.documentsSeen = data.documentsSeen;
    embedder.fitted = true;
    return embedder;
  }
}
export class MiniEmbeddingModel {
  constructor(options = {}) {
    this.dim = options.dim ?? 64;
    this.window = options.window ?? 3;
    this.negativeSamples = options.negativeSamples ?? 5;
    this.seed = options.seed ?? 2024;
    this.vocabulary = new Map();
    this.words = [];
    this.inputVectors = [];
    this.outputVectors = [];
    this.wordCounts = new Map();
    this.trained = false;
    this.lossHistory = [];
  }
  buildVocabulary(corpus, minCount = 1) {
    const counts = new Map();
    for (const text of corpus) {
      for (const token of tokenize(text)) counts.set(token, (counts.get(token) || 0) + 1);
    }
    this.wordCounts = counts;
    this.words = [...counts.entries()]
      .filter(([, count]) => count >= minCount)
      .sort((a, b) => b[1] - a[1])
      .map(([word]) => word);
    this.vocabulary = new Map(this.words.map((word, index) => [word, index]));
    const rng = mulberry32(this.seed);
    const scale = 1 / Math.sqrt(this.dim);
    this.inputVectors = this.words.map(() => {
      const vector = new Float32Array(this.dim);
      for (let i = 0; i < this.dim; i++) vector[i] = gaussian(rng) * scale;
      return vector;
    });
    this.outputVectors = this.words.map(() => new Float32Array(this.dim));
    return this;
  }
  negativeSample(rng, exclude) {
    const total = [...this.wordCounts.values()].reduce((s, v) => s + v ** 0.75, 0);
    for (let attempt = 0; attempt < 20; attempt++) {
      let threshold = rng() * total;
      for (const word of this.words) {
        threshold -= (this.wordCounts.get(word) || 1) ** 0.75;
        if (threshold <= 0 && word !== exclude) return this.vocabulary.get(word);
      }
    }
    return Math.floor(rng() * this.words.length);
  }
  trainPair(centerIndex, contextIndex, label, learningRate) {
    const input = this.inputVectors[centerIndex];
    const output = this.outputVectors[contextIndex];
    const score = dot(input, output);
    const prediction = sigmoid(score);
    const gradient = (label - prediction) * learningRate;
    const inputGradient = new Float32Array(this.dim);
    for (let i = 0; i < this.dim; i++) {
      inputGradient[i] = gradient * output[i];
      output[i] += gradient * input[i];
    }
    for (let i = 0; i < this.dim; i++) input[i] += inputGradient[i];
    const eps = 1e-9;
    return label ? -Math.log(prediction + eps) : -Math.log(1 - prediction + eps);
  }
  train(corpus, options = {}) {
    const epochs = options.epochs ?? 30;
    const learningRate = options.learningRate ?? 0.05;
    if (!this.words.length) this.buildVocabulary(corpus, options.minCount ?? 1);
    const rng = mulberry32(this.seed + 1);
    const tokenized = corpus.map((text) => tokenize(text).filter((token) => this.vocabulary.has(token)));
    for (let epoch = 0; epoch < epochs; epoch++) {
      const lr = learningRate * (1 - epoch / Math.max(1, epochs)) + learningRate * 0.05;
      let loss = 0;
      let pairs = 0;
      for (const tokens of tokenized) {
        for (let i = 0; i < tokens.length; i++) {
          const center = this.vocabulary.get(tokens[i]);
          for (let offset = -this.window; offset <= this.window; offset++) {
            if (offset === 0) continue;
            const j = i + offset;
            if (j < 0 || j >= tokens.length) continue;
            const context = this.vocabulary.get(tokens[j]);
            loss += this.trainPair(center, context, 1, lr);
            pairs++;
            for (let n = 0; n < this.negativeSamples; n++) {
              const negative = this.negativeSample(rng, tokens[i]);
              if (negative === context) continue;
              loss += this.trainPair(center, negative, 0, lr);
              pairs++;
            }
          }
        }
      }
      this.lossHistory.push(pairs ? loss / pairs : 0);
    }
    this.trained = true;
    return this;
  }
  wordVector(word) {
    const index = this.vocabulary.get(normalizeText(word));
    return index === undefined ? null : Float32Array.from(this.inputVectors[index]);
  }
  embed(text) {
    const tokens = tokenize(text).filter((token) => this.vocabulary.has(token));
    if (!tokens.length) return new HashEmbedder({ dim: this.dim }).embed(text);
    const vector = new Float64Array(this.dim);
    const frequencies = termFrequencies(tokens);
    for (const [token, count] of frequencies) {
      const wordVector = this.inputVectors[this.vocabulary.get(token)];
      const weight = 1 + Math.log(count);
      for (let i = 0; i < this.dim; i++) vector[i] += wordVector[i] * weight;
    }
    return normalize(Float32Array.from(vector));
  }
  embedBatch(texts) {
    return texts.map((text) => this.embed(text));
  }
  mostSimilarWords(word, limit = 10) {
    const vector = this.wordVector(word);
    if (!vector) return [];
    return this.words
      .filter((candidate) => candidate !== normalizeText(word))
      .map((candidate) => ({ word: candidate, score: cosineSimilarity(vector, this.inputVectors[this.vocabulary.get(candidate)]) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }
  analogy(a, b, c, limit = 5) {
    const va = this.wordVector(a);
    const vb = this.wordVector(b);
    const vc = this.wordVector(c);
    if (!va || !vb || !vc) return [];
    const target = new Float32Array(this.dim);
    for (let i = 0; i < this.dim; i++) target[i] = vb[i] - va[i] + vc[i];
    const excluded = new Set([a, b, c].map((word) => normalizeText(word)));
    return this.words
      .filter((word) => !excluded.has(word))
      .map((word) => ({ word, score: cosineSimilarity(target, this.inputVectors[this.vocabulary.get(word)]) }))
      .sort((x, y) => y.score - x.score)
      .slice(0, limit);
  }
  stats() {
    return { type: 'mini-skipgram', dim: this.dim, vocabularySize: this.words.length, trained: this.trained, lossHistory: [...this.lossHistory] };
  }
  toJSON() {
    return {
      dim: this.dim,
      window: this.window,
      negativeSamples: this.negativeSamples,
      seed: this.seed,
      words: this.words,
      inputVectors: this.inputVectors.map((v) => Array.from(v)),
      outputVectors: this.outputVectors.map((v) => Array.from(v)),
      trained: this.trained,
      lossHistory: this.lossHistory,
    };
  }
  static fromJSON(data) {
    const model = new MiniEmbeddingModel(data);
    model.words = data.words;
    model.vocabulary = new Map(data.words.map((word, index) => [word, index]));
    model.inputVectors = data.inputVectors.map((v) => Float32Array.from(v));
    model.outputVectors = data.outputVectors.map((v) => Float32Array.from(v));
    model.trained = data.trained;
    model.lossHistory = data.lossHistory || [];
    return model;
  }
}
export function lateInteractionScore(queryText, docText, embedder) {
  const queryTokens = tokenize(queryText);
  const docTokens = tokenize(docText);
  if (!queryTokens.length || !docTokens.length) return 0;
  const docVectors = docTokens.map((token) => embedder.embed(token));
  let total = 0;
  for (const queryToken of queryTokens) {
    const queryVector = embedder.embed(queryToken);
    let best = -Infinity;
    for (const docVector of docVectors) best = Math.max(best, dot(queryVector, docVector));
    total += best;
  }
  return total / queryTokens.length;
}
export class CrossEncoderLite {
  constructor(options = {}) {
    this.embedder = options.embedder || new HashEmbedder({ dim: options.dim ?? 128, charNgrams: true });
    this.weights = options.weights ? [...options.weights] : [1.4, 1.1, 0.9, 0.6, 0.4, 0.3, -0.15];
    this.bias = options.bias ?? -0.4;
    this.featureNames = ['cosine', 'tokenOverlap', 'phrase', 'stemOverlap', 'charOverlap', 'lateInteraction', 'lengthPenalty'];
  }
  features(query, document) {
    const queryTokens = tokenize(query);
    const docTokens = tokenize(document);
    const querySet = new Set(queryTokens);
    const docSet = new Set(docTokens);
    const overlap = [...querySet].filter((token) => docSet.has(token)).length;
    const tokenOverlap = querySet.size ? overlap / querySet.size : 0;
    const queryStems = new Set(queryTokens.map(stemLite));
    const docStems = new Set(docTokens.map(stemLite));
    const stemOverlap = queryStems.size ? [...queryStems].filter((token) => docStems.has(token)).length / queryStems.size : 0;
    const phrase = normalizeText(document).includes(normalizeText(query).trim()) && query.trim().length > 2 ? 1 : 0;
    const cosine = cosineSimilarity(this.embedder.embed(query), this.embedder.embed(document));
    const queryChars = new Set(normalizeText(query).replace(/\s/g, ''));
    const docChars = new Set(normalizeText(document).replace(/\s/g, ''));
    const charOverlap = queryChars.size ? [...queryChars].filter((ch) => docChars.has(ch)).length / queryChars.size : 0;
    const late = lateInteractionScore(query, document, this.embedder);
    const lengthPenalty = Math.min(2, Math.abs(Math.log((docTokens.length + 1) / (queryTokens.length + 10))));
    return [cosine, tokenOverlap, phrase, stemOverlap, charOverlap, late, lengthPenalty];
  }
  score(query, document) {
    const features = this.features(query, document);
    let total = this.bias;
    features.forEach((value, i) => { total += value * this.weights[i]; });
    return sigmoid(total);
  }
  explain(query, document) {
    const features = this.features(query, document);
    return {
      score: this.score(query, document),
      features: Object.fromEntries(this.featureNames.map((name, i) => [name, features[i]])),
      weights: Object.fromEntries(this.featureNames.map((name, i) => [name, this.weights[i]])),
    };
  }
  rerank(query, results, documentsById, options = {}) {
    const getDoc = (id) => (documentsById instanceof Map ? documentsById.get(id) : documentsById[id]);
    const reranked = results.map((result, rank) => {
      const doc = getDoc(result.id);
      const text = typeof doc === 'string' ? doc : (doc?.text ?? doc?.content ?? '');
      const crossScore = text ? this.score(query, text) : 0;
      const blend = options.blend ?? 0.75;
      const rankScore = 1 / (rank + 1);
      return { ...result, crossEncoderScore: crossScore, score: blend * crossScore + (1 - blend) * rankScore, originalRank: rank + 1 };
    });
    reranked.sort((a, b) => b.score - a.score);
    return options.topK ? reranked.slice(0, options.topK) : reranked;
  }
  fit(pairs, options = {}) {
    const epochs = options.epochs ?? 200;
    const learningRate = options.learningRate ?? 0.1;
    const l2 = options.l2 ?? 0.001;
    const data = pairs.map((pair) => ({
      features: this.features(pair.query, pair.document ?? pair.text),
      label: pair.label,
    }));
    const losses = [];
    for (let epoch = 0; epoch < epochs; epoch++) {
      let loss = 0;
      for (const item of data) {
        let logit = this.bias;
        item.features.forEach((value, i) => { logit += value * this.weights[i]; });
        const prediction = sigmoid(logit);
        const error = prediction - item.label;
        loss += -(item.label * Math.log(prediction + 1e-9) + (1 - item.label) * Math.log(1 - prediction + 1e-9));
        item.features.forEach((value, i) => {
          this.weights[i] -= learningRate * (error * value + l2 * this.weights[i]);
        });
        this.bias -= learningRate * error;
      }
      losses.push(data.length ? loss / data.length : 0);
    }
    return { losses, weights: [...this.weights], bias: this.bias };
  }
  stats() {
    return { type: 'cross-encoder-lite', weights: [...this.weights], bias: this.bias, featureNames: [...this.featureNames] };
  }
}
export function createEmbedder(kind = 'hash', options = {}) {
  if (kind === 'hash') return new HashEmbedder(options);
  if (kind === 'tfidf') return new TfidfEmbedder(options);
  if (kind === 'mini') return new MiniEmbeddingModel(options);
  throw new VectorError(`unknown embedder kind: ${kind}`);
}
export function embeddingDrift(before, after) {
  return 1 - cosineSimilarity(before, after);
}
export { hashSeed };
