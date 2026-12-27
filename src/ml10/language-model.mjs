import {
  Counter, SeededRNG, Vocabulary, addVec, argmax, dot, gelu, logSoftmax,
  matVec, normalizeVector, randomMatrix, randomVector, softmax, tokenizeWords,
  zeros, zerosMatrix,
} from "./core.mjs";

export class NGramLanguageModel {
  constructor(options = {}) {
    this.order = options.order ?? 3;
    this.smoothing = options.smoothing ?? "add-k";
    this.k = options.k ?? 0.1;
    this.lowercase = options.lowercase !== false;
    this.vocab = new Vocabulary();
    this.counts = new Map();
    this.contextCounts = new Map();
    this.totalTokens = 0;
  }
  contextKey(context) {
    return context.join("\u0000");
  }
  train(corpus, options = {}) {
    const docs = corpus.map((doc) => (Array.isArray(doc) ? doc : tokenizeWords(doc, { lowercase: this.lowercase })));
    this.vocab.buildFromCorpus(docs, options);
    this.counts = new Map();
    this.contextCounts = new Map();
    this.totalTokens = 0;
    for (let order = 1; order <= this.order; order++) {
      this.counts.set(order, new Map());
      this.contextCounts.set(order, new Counter());
    }
    for (const doc of docs) {
      const padded = [
        ...new Array(this.order - 1).fill(this.vocab.bosToken),
        ...doc,
        this.vocab.eosToken,
      ];
      for (let i = this.order - 1; i < padded.length; i++) {
        const word = padded[i];
        this.totalTokens++;
        for (let order = 1; order <= this.order; order++) {
          const context = padded.slice(i - order + 1, i);
          const key = this.contextKey(context);
          const table = this.counts.get(order);
          if (!table.has(key)) table.set(key, new Counter());
          table.get(key).increment(word);
          this.contextCounts.get(order).increment(key);
        }
      }
    }
    return this;
  }
  countOf(context, word) {
    const order = context.length + 1;
    const table = this.counts.get(order);
    if (!table) return 0;
    return table.get(this.contextKey(context))?.get(word) || 0;
  }
  contextCount(context) {
    const order = context.length + 1;
    return this.contextCounts.get(order)?.get(this.contextKey(context)) || 0;
  }
  probability(word, context = []) {
    const trimmed = context.slice(-(this.order - 1));
    if (this.smoothing === "stupid-backoff") return this.stupidBackoff(word, trimmed);
    if (this.smoothing === "interpolated") return this.interpolated(word, trimmed);
    if (this.smoothing === "kneser-ney") return this.kneserNey(word, trimmed);
    const count = this.countOf(trimmed, word);
    const contextTotal = this.contextCount(trimmed);
    return (count + this.k) / (contextTotal + this.k * this.vocab.size);
  }
  stupidBackoff(word, context) {
    if (!context.length) {
      const count = this.countOf([], word);
      return this.totalTokens ? count / this.totalTokens : 1 / this.vocab.size;
    }
    const count = this.countOf(context, word);
    const contextTotal = this.contextCount(context);
    if (count > 0 && contextTotal > 0) return count / contextTotal;
    return 0.4 * this.stupidBackoff(word, context.slice(1));
  }
  interpolated(word, context) {
    const lambdas = [0.1, 0.3, 0.6];
    let result = 0;
    let weightSum = 0;
    for (let order = 1; order <= this.order; order++) {
      const ctx = order === 1 ? [] : context.slice(-(order - 1));
      const count = this.countOf(ctx, word);
      const total = this.contextCount(ctx);
      const lambda = lambdas[Math.min(order - 1, lambdas.length - 1)];
      const prob = total ? count / total : 1 / this.vocab.size;
      result += lambda * prob;
      weightSum += lambda;
    }
    return result / weightSum;
  }
  kneserNey(word, context) {
    const discount = 0.75;
    if (!context.length) {
      const table = this.counts.get(2) || new Map();
      let contextsWithWord = 0;
      let totalBigrams = 0;
      for (const counter of table.values()) {
        if (counter.get(word) > 0) contextsWithWord++;
        totalBigrams += counter.size;
      }
      return totalBigrams ? contextsWithWord / totalBigrams : 1 / this.vocab.size;
    }
    const count = this.countOf(context, word);
    const contextTotal = this.contextCount(context);
    if (!contextTotal) return this.kneserNey(word, context.slice(1));
    const counter = this.counts.get(context.length + 1)?.get(this.contextKey(context));
    const distinct = counter ? counter.size : 0;
    const lambda = (discount * distinct) / contextTotal;
    const first = Math.max(count - discount, 0) / contextTotal;
    return first + lambda * this.kneserNey(word, context.slice(1));
  }
  distribution(context = []) {
    const trimmed = context.slice(-(this.order - 1));
    const probs = this.vocab.idToToken.map((word) => this.probability(word, trimmed));
    const total = probs.reduce((a, b) => a + b, 0) || 1;
    return probs.map((p) => p / total);
  }
  logProbability(text) {
    const tokens = Array.isArray(text) ? text : tokenizeWords(text, { lowercase: this.lowercase });
    const padded = [...new Array(this.order - 1).fill(this.vocab.bosToken), ...tokens, this.vocab.eosToken];
    let logProb = 0;
    let count = 0;
    for (let i = this.order - 1; i < padded.length; i++) {
      const context = padded.slice(i - this.order + 1, i);
      const prob = Math.max(this.probability(padded[i], context), 1e-12);
      logProb += Math.log(prob);
      count++;
    }
    return { logProb, tokens: count };
  }
  perplexity(corpus) {
    const docs = Array.isArray(corpus) && typeof corpus[0] === "string" && corpus.length && !Array.isArray(corpus[0]) && corpus.every((x) => typeof x === "string") && corpus.length > 1
      ? corpus
      : [corpus];
    let totalLogProb = 0;
    let totalTokens = 0;
    for (const doc of docs) {
      const result = this.logProbability(doc);
      totalLogProb += result.logProb;
      totalTokens += result.tokens;
    }
    if (!totalTokens) return Infinity;
    return Math.exp(-totalLogProb / totalTokens);
  }
  predictNext(context, k = 5) {
    const tokens = Array.isArray(context) ? context : tokenizeWords(context, { lowercase: this.lowercase });
    const probs = this.distribution(tokens);
    return probs
      .map((prob, id) => ({ token: this.vocab.token(id), prob }))
      .filter((x) => x.token !== this.vocab.padToken && x.token !== this.vocab.bosToken && x.token !== this.vocab.unkToken)
      .sort((a, b) => b.prob - a.prob)
      .slice(0, k);
  }
  generate(options = {}) {
    const rng = new SeededRNG(options.seed ?? 42);
    const maxTokens = options.maxTokens ?? 30;
    const temperature = options.temperature ?? 1;
    const prompt = options.prompt ? tokenizeWords(options.prompt, { lowercase: this.lowercase }) : [];
    const context = [...new Array(this.order - 1).fill(this.vocab.bosToken), ...prompt];
    const generated = [...prompt];
    for (let step = 0; step < maxTokens; step++) {
      let probs = this.distribution(context.slice(-(this.order - 1)));
      probs[this.vocab.id(this.vocab.padToken)] = 0;
      probs[this.vocab.id(this.vocab.bosToken)] = 0;
      probs[this.vocab.id(this.vocab.unkToken)] = 0;
      if (temperature !== 1) {
        probs = probs.map((p) => Math.pow(Math.max(p, 1e-12), 1 / temperature));
        const total = probs.reduce((a, b) => a + b, 0);
        probs = probs.map((p) => p / total);
      }
      if (options.topK) {
        const threshold = [...probs].sort((a, b) => b - a)[options.topK - 1] || 0;
        probs = probs.map((p) => (p >= threshold ? p : 0));
        const total = probs.reduce((a, b) => a + b, 0) || 1;
        probs = probs.map((p) => p / total);
      }
      const id = rng.sampleWeighted(probs.map((_, i) => i), probs);
      const token = this.vocab.token(id);
      if (token === this.vocab.eosToken) break;
      generated.push(token);
      context.push(token);
    }
    return generated.join(" ");
  }
  toJSON() {
    const counts = {};
    for (const [order, table] of this.counts) {
      counts[order] = {};
      for (const [key, counter] of table) counts[order][key] = counter.toJSON();
    }
    const contextCounts = {};
    for (const [order, counter] of this.contextCounts) contextCounts[order] = counter.toJSON();
    return {
      type: "ngram",
      order: this.order,
      smoothing: this.smoothing,
      k: this.k,
      lowercase: this.lowercase,
      totalTokens: this.totalTokens,
      vocab: this.vocab.toJSON(),
      counts,
      contextCounts,
    };
  }
  static fromJSON(data) {
    const model = new NGramLanguageModel(data);
    model.vocab = Vocabulary.fromJSON(data.vocab);
    model.totalTokens = data.totalTokens || 0;
    model.counts = new Map();
    for (const [order, table] of Object.entries(data.counts || {})) {
      const map = new Map();
      for (const [key, counter] of Object.entries(table)) map.set(key, Counter.fromJSON(counter));
      model.counts.set(Number(order), map);
    }
    model.contextCounts = new Map();
    for (const [order, counter] of Object.entries(data.contextCounts || {})) {
      model.contextCounts.set(Number(order), Counter.fromJSON(counter));
    }
    return model;
  }
}
export function layerNorm(vector, gamma = null, beta = null, eps = 1e-5) {
  const mean = vector.reduce((a, b) => a + b, 0) / vector.length;
  const variance = vector.reduce((a, b) => a + (b - mean) ** 2, 0) / vector.length;
  const denom = Math.sqrt(variance + eps);
  return vector.map((x, i) => {
    const normalized = (x - mean) / denom;
    return normalized * (gamma ? gamma[i] : 1) + (beta ? beta[i] : 0);
  });
}
export function positionalEncoding(position, dim) {
  const out = zeros(dim);
  for (let i = 0; i < dim; i++) {
    const angle = position / Math.pow(10000, (2 * Math.floor(i / 2)) / dim);
    out[i] = i % 2 === 0 ? Math.sin(angle) : Math.cos(angle);
  }
  return out;
}
export function scaledDotProductAttention(query, keys, values, options = {}) {
  const dim = query.length;
  const scores = keys.map((key, i) => {
    if (options.mask && options.mask[i]) return -Infinity;
    return dot(query, key) / Math.sqrt(dim);
  });
  const weights = softmax(scores.map((s) => (s === -Infinity ? -1e9 : s)));
  const output = zeros(values[0]?.length || dim);
  values.forEach((value, i) => {
    for (let d = 0; d < output.length; d++) output[d] += weights[i] * value[d];
  });
  return { output, weights };
}
export class TransformerLite {
  constructor(vocab, options = {}) {
    this.vocab = vocab instanceof Vocabulary ? vocab : Vocabulary.fromJSON(vocab);
    this.dim = options.dim ?? 32;
    this.heads = options.heads ?? 4;
    this.layers = options.layers ?? 2;
    this.maxLength = options.maxLength ?? 64;
    this.ffDim = options.ffDim ?? this.dim * 4;
    if (this.dim % this.heads !== 0) throw new Error("dim must be divisible by heads");
    this.rng = new SeededRNG(options.seed ?? 42);
    this.tokenEmbedding = randomMatrix(this.vocab.size, this.dim, this.rng, 0.1);
    this.positionEmbedding = Array.from({ length: this.maxLength }, (_, i) => positionalEncoding(i, this.dim));
    this.blocks = [];
    for (let layer = 0; layer < this.layers; layer++) {
      this.blocks.push(this.createBlock());
    }
    this.finalNormGamma = new Array(this.dim).fill(1);
    this.finalNormBeta = zeros(this.dim);
    this.outputWeight = randomMatrix(this.vocab.size, this.dim, this.rng, 0.05);
    this.outputBias = zeros(this.vocab.size);
  }
  createBlock() {
    const rng = this.rng;
    return {
      wq: randomMatrix(this.dim, this.dim, rng),
      wk: randomMatrix(this.dim, this.dim, rng),
      wv: randomMatrix(this.dim, this.dim, rng),
      wo: randomMatrix(this.dim, this.dim, rng),
      ln1Gamma: new Array(this.dim).fill(1),
      ln1Beta: zeros(this.dim),
      ln2Gamma: new Array(this.dim).fill(1),
      ln2Beta: zeros(this.dim),
      ff1: randomMatrix(this.ffDim, this.dim, rng),
      ff1Bias: zeros(this.ffDim),
      ff2: randomMatrix(this.dim, this.ffDim, rng),
      ff2Bias: zeros(this.dim),
    };
  }
  embed(ids) {
    return ids.map((id, position) => {
      const token = this.tokenEmbedding[id] || zeros(this.dim);
      const pos = this.positionEmbedding[Math.min(position, this.maxLength - 1)];
      return addVec(token, pos.map((x) => x * 0.1));
    });
  }
  attentionBlock(inputs, block) {
    const headDim = this.dim / this.heads;
    const queries = inputs.map((x) => matVec(block.wq, x));
    const keys = inputs.map((x) => matVec(block.wk, x));
    const values = inputs.map((x) => matVec(block.wv, x));
    const outputs = inputs.map(() => zeros(this.dim));
    const allWeights = [];
    for (let head = 0; head < this.heads; head++) {
      const offset = head * headDim;
      for (let i = 0; i < inputs.length; i++) {
        const query = queries[i].slice(offset, offset + headDim);
        const headKeys = keys.map((k) => k.slice(offset, offset + headDim));
        const headValues = values.map((v) => v.slice(offset, offset + headDim));
        const mask = inputs.map((_, j) => j > i);
        const { output, weights } = scaledDotProductAttention(query, headKeys, headValues, { mask });
        allWeights.push(weights);
        for (let d = 0; d < headDim; d++) outputs[i][offset + d] = output[d];
      }
    }
    return { outputs: outputs.map((x) => matVec(block.wo, x)), weights: allWeights };
  }
  feedForward(vector, block) {
    const hidden = matVec(block.ff1, vector).map((x, i) => gelu(x + block.ff1Bias[i]));
    return matVec(block.ff2, hidden).map((x, i) => x + block.ff2Bias[i]);
  }
  forward(ids) {
    let hidden = this.embed(ids);
    const attentions = [];
    for (const block of this.blocks) {
      const normalized = hidden.map((x) => layerNorm(x, block.ln1Gamma, block.ln1Beta));
      const { outputs, weights } = this.attentionBlock(normalized, block);
      attentions.push(weights);
      hidden = hidden.map((x, i) => addVec(x, outputs[i]));
      const normalized2 = hidden.map((x) => layerNorm(x, block.ln2Gamma, block.ln2Beta));
      hidden = hidden.map((x, i) => addVec(x, this.feedForward(normalized2[i], block)));
    }
    const finalHidden = hidden.map((x) => layerNorm(x, this.finalNormGamma, this.finalNormBeta));
    const logits = finalHidden.map((x) => matVec(this.outputWeight, x).map((v, i) => v + this.outputBias[i]));
    return { hidden: finalHidden, logits, attentions };
  }
  lossForSequence(ids) {
    if (ids.length < 2) return 0;
    const { logits } = this.forward(ids.slice(0, -1));
    let loss = 0;
    for (let i = 0; i < logits.length; i++) {
      const logProbs = logSoftmax(logits[i]);
      loss -= logProbs[ids[i + 1]] ?? 0;
    }
    return loss / logits.length;
  }
  perplexity(corpus) {
    let totalLoss = 0;
    let total = 0;
    for (const doc of corpus) {
      const tokens = Array.isArray(doc) ? doc : tokenizeWords(doc);
      const ids = this.vocab.encode(tokens, { addBos: true, addEos: true });
      if (ids.length < 2) continue;
      totalLoss += this.lossForSequence(ids) * (ids.length - 1);
      total += ids.length - 1;
    }
    return total ? Math.exp(totalLoss / total) : Infinity;
  }
  train(corpus, options = {}) {
    const epochs = options.epochs ?? 20;
    const lr = options.learningRate ?? 0.05;
    const docs = corpus.map((doc) => {
      const tokens = Array.isArray(doc) ? doc : tokenizeWords(doc);
      return this.vocab.encode(tokens, { addBos: true, addEos: true });
    }).filter((ids) => ids.length >= 2);
    const history = [];
    for (let epoch = 0; epoch < epochs; epoch++) {
      let epochLoss = 0;
      let steps = 0;
      for (const ids of this.rng.shuffle(docs)) {
        const inputs = ids.slice(0, -1);
        const targets = ids.slice(1);
        const { hidden, logits } = this.forward(inputs);
        const gradOutputWeight = zerosMatrix(this.vocab.size, this.dim);
        const gradOutputBias = zeros(this.vocab.size);
        const gradHidden = hidden.map(() => zeros(this.dim));
        for (let i = 0; i < logits.length; i++) {
          const probs = softmax(logits[i]);
          epochLoss -= Math.log(Math.max(probs[targets[i]], 1e-12));
          steps++;
          for (let v = 0; v < this.vocab.size; v++) {
            const grad = (probs[v] - (v === targets[i] ? 1 : 0)) / logits.length;
            gradOutputBias[v] += grad;
            for (let d = 0; d < this.dim; d++) {
              gradOutputWeight[v][d] += grad * hidden[i][d];
              gradHidden[i][d] += grad * this.outputWeight[v][d];
            }
          }
        }
        for (let v = 0; v < this.vocab.size; v++) {
          this.outputBias[v] -= lr * gradOutputBias[v];
          for (let d = 0; d < this.dim; d++) {
            this.outputWeight[v][d] -= lr * gradOutputWeight[v][d];
          }
        }
        inputs.forEach((id, i) => {
          for (let d = 0; d < this.dim; d++) {
            this.tokenEmbedding[id][d] -= lr * 0.1 * gradHidden[i][d];
          }
        });
      }
      history.push({ epoch, loss: steps ? epochLoss / steps : 0 });
    }
    this.trainingHistory = history;
    return history;
  }
  predictNext(context, k = 5) {
    const tokens = Array.isArray(context) ? context : tokenizeWords(context);
    const ids = this.vocab.encode(tokens, { addBos: true });
    const { logits } = this.forward(ids);
    const probs = softmax(logits[logits.length - 1]);
    return probs
      .map((prob, id) => ({ token: this.vocab.token(id), prob }))
      .filter((x) => x.token !== this.vocab.padToken)
      .sort((a, b) => b.prob - a.prob)
      .slice(0, k);
  }
  generate(options = {}) {
    const rng = new SeededRNG(options.seed ?? 42);
    const maxTokens = options.maxTokens ?? 20;
    const temperature = options.temperature ?? 0.8;
    const prompt = options.prompt ? tokenizeWords(options.prompt) : [];
    const ids = this.vocab.encode(prompt, { addBos: true });
    const generated = [...prompt];
    for (let step = 0; step < maxTokens; step++) {
      const { logits } = this.forward(ids.slice(-this.maxLength));
      let probs = softmax(logits[logits.length - 1], temperature);
      probs[this.vocab.id(this.vocab.padToken)] = 0;
      probs[this.vocab.id(this.vocab.bosToken)] = 0;
      if (options.greedy) {
        const id = argmax(probs);
        const token = this.vocab.token(id);
        if (token === this.vocab.eosToken) break;
        ids.push(id);
        generated.push(token);
        continue;
      }
      if (options.topK) {
        const threshold = [...probs].sort((a, b) => b - a)[options.topK - 1] || 0;
        probs = probs.map((p) => (p >= threshold ? p : 0));
      }
      const total = probs.reduce((a, b) => a + b, 0) || 1;
      probs = probs.map((p) => p / total);
      const id = rng.sampleWeighted(probs.map((_, i) => i), probs);
      const token = this.vocab.token(id);
      if (token === this.vocab.eosToken) break;
      ids.push(id);
      generated.push(token);
    }
    return generated.join(" ");
  }
  encodeText(text) {
    const ids = this.vocab.encode(tokenizeWords(text), { addBos: true, addEos: true });
    const { hidden } = this.forward(ids);
    const mean = zeros(this.dim);
    for (const vector of hidden) for (let d = 0; d < this.dim; d++) mean[d] += vector[d] / hidden.length;
    return normalizeVector(mean);
  }
  parameterCount() {
    let count = this.tokenEmbedding.length * this.dim;
    count += this.outputWeight.length * this.dim + this.outputBias.length;
    for (const block of this.blocks) {
      count += 4 * this.dim * this.dim;
      count += this.ffDim * this.dim + this.dim * this.ffDim;
      count += this.ffDim + this.dim + 4 * this.dim;
    }
    return count;
  }
  toJSON() {
    return {
      type: "transformer-lite",
      dim: this.dim,
      heads: this.heads,
      layers: this.layers,
      maxLength: this.maxLength,
      ffDim: this.ffDim,
      vocab: this.vocab.toJSON(),
      tokenEmbedding: this.tokenEmbedding,
      blocks: this.blocks,
      finalNormGamma: this.finalNormGamma,
      finalNormBeta: this.finalNormBeta,
      outputWeight: this.outputWeight,
      outputBias: this.outputBias,
    };
  }
  static fromJSON(data) {
    const model = new TransformerLite(Vocabulary.fromJSON(data.vocab), data);
    model.tokenEmbedding = data.tokenEmbedding;
    model.blocks = data.blocks;
    model.finalNormGamma = data.finalNormGamma;
    model.finalNormBeta = data.finalNormBeta;
    model.outputWeight = data.outputWeight;
    model.outputBias = data.outputBias;
    return model;
  }
}
export function trainTransformerLite(corpus, options = {}) {
  const docs = corpus.map((doc) => (Array.isArray(doc) ? doc : tokenizeWords(doc)));
  const vocab = new Vocabulary();
  vocab.buildFromCorpus(docs, options);
  const model = new TransformerLite(vocab, options);
  model.train(docs, options);
  return model;
}
export function crossEntropyLoss(logits, target) {
  return -logSoftmax(logits)[target];
}
export function beamSearch(model, options = {}) {
  const beamWidth = options.beamWidth ?? 3;
  const maxTokens = options.maxTokens ?? 10;
  const prompt = options.prompt ? tokenizeWords(options.prompt) : [];
  let beams = [{ tokens: [...prompt], score: 0, finished: false }];
  for (let step = 0; step < maxTokens; step++) {
    const candidates = [];
    for (const beam of beams) {
      if (beam.finished) {
        candidates.push(beam);
        continue;
      }
      for (const next of model.predictNext(beam.tokens, beamWidth * 2)) {
        if (next.token === "</s>") {
          candidates.push({ ...beam, score: beam.score + Math.log(next.prob + 1e-12), finished: true });
        } else if (next.token !== "<unk>") {
          candidates.push({
            tokens: [...beam.tokens, next.token],
            score: beam.score + Math.log(next.prob + 1e-12),
            finished: false,
          });
        }
      }
    }
    beams = candidates
      .sort((a, b) => b.score / Math.max(1, b.tokens.length) - a.score / Math.max(1, a.tokens.length))
      .slice(0, beamWidth);
    if (beams.every((beam) => beam.finished)) break;
  }
  return beams.map((beam) => ({ text: beam.tokens.join(" "), score: beam.score }));
}
