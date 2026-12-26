import { RNG, clamp, hashString, normalizeVector, softmaxArray } from "./rng.mjs";
import {
  Adam, Tensor, add, broadcastRow, causalMaskScores, clipGradNorm,
  concatCols, crossEntropyLoss, deserializeParams, dropout, embeddingLookup,
  gelu, layerNorm, linear, matmul, scale, serializeParams, sliceCols, softmaxRows,
  transpose,
} from "./tensor.mjs";
export function textToEmbedding(text, dim = 32) {
  const vector = new Float64Array(dim);
  const normalized = String(text).toLowerCase();
  const tokens = normalized.split(/[^a-z0-9#]+/).filter(Boolean);
  const features = [];
  for (const token of tokens) {
    features.push(token);
    for (let i = 0; i + 2 < token.length; i++) features.push(token.slice(i, i + 3));
  }
  if (!features.length) features.push("silence");
  for (const feature of features) {
    const hash = hashString(feature);
    const rng = new RNG(hash || 1);
    for (let dimIndex = 0; dimIndex < dim; dimIndex++) {
      vector[dimIndex] += rng.gaussian(0, 1 / Math.sqrt(dim));
    }
  }
  for (let i = 0; i < dim; i++) vector[i] /= features.length;
  return normalizeVector(vector);
}
export class PromptEmbedder {
  constructor(dim = 32) {
    this.dim = dim;
    this.cache = new Map();
  }
  embed(text) {
    const key = String(text);
    if (!this.cache.has(key)) this.cache.set(key, textToEmbedding(key, this.dim));
    return Float64Array.from(this.cache.get(key));
  }
  embedBatch(texts) {
    return texts.map((text) => this.embed(text));
  }
  similarity(textA, textB) {
    const a = this.embed(textA);
    const b = this.embed(textB);
    let dot = 0;
    for (let i = 0; i < this.dim; i++) dot += a[i] * b[i];
    return dot;
  }
  clearCache() {
    this.cache.clear();
  }
}
export function applyTemperature(logits, temperature = 1) {
  const temp = Math.max(0.01, temperature);
  return Float64Array.from(logits, (value) => value / temp);
}
export function topKFilter(logits, topK = 0) {
  if (!topK || topK >= logits.length) return Float64Array.from(logits);
  const sorted = Array.from(logits).sort((a, b) => b - a);
  const threshold = sorted[topK - 1];
  return Float64Array.from(logits, (value) => (value >= threshold ? value : -1e9));
}
export function topPFilter(logits, topP = 1) {
  if (topP >= 1) return Float64Array.from(logits);
  const probs = softmaxArray(logits);
  const order = Array.from(probs.keys()).sort((a, b) => probs[b] - probs[a]);
  const keep = new Set();
  let cumulative = 0;
  for (const index of order) {
    keep.add(index);
    cumulative += probs[index];
    if (cumulative >= topP) break;
  }
  return Float64Array.from(logits, (value, index) => (keep.has(index) ? value : -1e9));
}
export function repetitionPenalty(logits, previousTokens, penalty = 1.1) {
  const out = Float64Array.from(logits);
  const seen = new Set(previousTokens);
  for (const token of seen) {
    if (token < 0 || token >= out.length) continue;
    out[token] = out[token] > 0 ? out[token] / penalty : out[token] * penalty;
  }
  return out;
}
export function sampleFromLogits(logits, options = {}) {
  const rng = options.rng ?? new RNG(1);
  let adjusted = applyTemperature(logits, options.temperature ?? 1);
  if (options.previousTokens && options.repetitionPenalty) {
    adjusted = repetitionPenalty(adjusted, options.previousTokens, options.repetitionPenalty);
  }
  adjusted = topKFilter(adjusted, options.topK ?? 0);
  adjusted = topPFilter(adjusted, options.topP ?? 1);
  const probs = softmaxArray(adjusted);
  let draw = rng.next();
  for (let i = 0; i < probs.length; i++) {
    draw -= probs[i];
    if (draw <= 0) return i;
  }
  return probs.length - 1;
}
export function greedyFromLogits(logits) {
  let best = 0;
  for (let i = 1; i < logits.length; i++) if (logits[i] > logits[best]) best = i;
  return best;
}
function makeBlockParams(dModel, hiddenDim, rng) {
  return {
    ln1Gamma: Tensor.ones(1, dModel),
    ln1Beta: Tensor.zeros(1, dModel),
    wq: Tensor.xavier(dModel, dModel, rng),
    wk: Tensor.xavier(dModel, dModel, rng),
    wv: Tensor.xavier(dModel, dModel, rng),
    wo: Tensor.xavier(dModel, dModel, rng),
    ln2Gamma: Tensor.ones(1, dModel),
    ln2Beta: Tensor.zeros(1, dModel),
    w1: Tensor.he(dModel, hiddenDim, rng),
    b1: Tensor.zeros(1, hiddenDim),
    w2: Tensor.xavier(hiddenDim, dModel, rng),
    b2: Tensor.zeros(1, dModel),
  };
}
function blockParamList(block) {
  return [
    block.ln1Gamma, block.ln1Beta, block.wq, block.wk, block.wv, block.wo,
    block.ln2Gamma, block.ln2Beta, block.w1, block.b1, block.w2, block.b2,
  ];
}
export class AudioTransformer {
  constructor(options = {}) {
    this.vocabSize = options.vocabSize ?? 64;
    this.dModel = options.dModel ?? 48;
    this.nHeads = options.nHeads ?? 4;
    this.nLayers = options.nLayers ?? 2;
    this.maxLen = options.maxLen ?? 128;
    this.condDim = options.condDim ?? 32;
    this.hiddenDim = options.hiddenDim ?? this.dModel * 3;
    this.dropoutRate = options.dropoutRate ?? 0;
    if (this.dModel % this.nHeads !== 0) throw new RangeError("dModel must divide by nHeads");
    this.headDim = this.dModel / this.nHeads;
    this.rng = options.rng ?? new RNG(options.seed ?? 31);
    this.tokenEmbedding = Tensor.randn(this.vocabSize + 2, this.dModel, this.rng, 0.08);
    this.positionEmbedding = Tensor.randn(this.maxLen, this.dModel, this.rng, 0.03);
    this.condProjection = Tensor.xavier(this.condDim, this.dModel, this.rng);
    this.nullCondition = Tensor.randn(1, this.condDim, this.rng, 0.05);
    this.blocks = [];
    for (let layer = 0; layer < this.nLayers; layer++) {
      this.blocks.push(makeBlockParams(this.dModel, this.hiddenDim, this.rng));
    }
    this.finalGamma = Tensor.ones(1, this.dModel);
    this.finalBeta = Tensor.zeros(1, this.dModel);
    this.outputHead = Tensor.xavier(this.dModel, this.vocabSize + 2, this.rng);
    this.outputBias = Tensor.zeros(1, this.vocabSize + 2);
    this.bosToken = this.vocabSize;
    this.eosToken = this.vocabSize + 1;
    this.optimizer = new Adam(this.parameters(), { lr: options.lr ?? 0.005 });
    this.trainingSteps = 0;
    this.lossHistory = [];
    this.promptEmbedder = new PromptEmbedder(this.condDim);
  }
  parameters() {
    const params = [
      this.tokenEmbedding, this.positionEmbedding, this.condProjection, this.nullCondition,
    ];
    for (const block of this.blocks) params.push(...blockParamList(block));
    params.push(this.finalGamma, this.finalBeta, this.outputHead, this.outputBias);
    return params;
  }
  conditionVector(promptOrVector) {
    if (!promptOrVector) return Float64Array.from(this.nullCondition.data);
    if (typeof promptOrVector === "string") return this.promptEmbedder.embed(promptOrVector);
    const vector = new Float64Array(this.condDim);
    for (let i = 0; i < Math.min(this.condDim, promptOrVector.length); i++) vector[i] = promptOrVector[i];
    return vector;
  }
  attention(hidden, block) {
    const sequenceLength = hidden.rows;
    const queries = matmul(hidden, block.wq);
    const keys = matmul(hidden, block.wk);
    const values = matmul(hidden, block.wv);
    const headOutputs = [];
    for (let head = 0; head < this.nHeads; head++) {
      const start = head * this.headDim;
      const end = start + this.headDim;
      const q = sliceCols(queries, start, end);
      const k = sliceCols(keys, start, end);
      const v = sliceCols(values, start, end);
      let scores = scale(matmul(q, transpose(k)), 1 / Math.sqrt(this.headDim));
      scores = causalMaskScores(scores);
      const weights = softmaxRows(scores);
      headOutputs.push(matmul(weights, v));
    }
    const concatenated = this.nHeads === 1 ? headOutputs[0] : concatCols(headOutputs);
    return matmul(concatenated, block.wo);
  }
  forward(tokens, promptOrVector = null, options = {}) {
    const sequenceLength = Math.min(tokens.length, this.maxLen);
    const safeTokens = tokens.slice(0, sequenceLength);
    const positions = [];
    for (let i = 0; i < sequenceLength; i++) positions.push(i);
    let hidden = add(
      embeddingLookup(this.tokenEmbedding, safeTokens),
      embeddingLookup(this.positionEmbedding, positions),
    );
    const condData = this.conditionVector(promptOrVector);
    const condTensor = options.useNullCondition
      ? this.nullCondition
      : new Tensor(condData, 1, this.condDim);
    const condProjected = matmul(condTensor, this.condProjection);
    hidden = add(hidden, broadcastRow(condProjected, sequenceLength));
    for (const block of this.blocks) {
      const normalized = layerNorm(hidden, block.ln1Gamma, block.ln1Beta);
      let attended = this.attention(normalized, block);
      if (options.training && this.dropoutRate > 0) attended = dropout(attended, this.dropoutRate, this.rng, true);
      hidden = add(hidden, attended);
      const normalized2 = layerNorm(hidden, block.ln2Gamma, block.ln2Beta);
      const mlpHidden = gelu(linear(normalized2, block.w1, block.b1));
      const mlpOut = linear(mlpHidden, block.w2, block.b2);
      hidden = add(hidden, mlpOut);
    }
    const finalHidden = layerNorm(hidden, this.finalGamma, this.finalBeta);
    return linear(finalHidden, this.outputHead, this.outputBias);
  }
  lossForSequence(tokens, promptOrVector = null) {
    const input = [this.bosToken, ...tokens];
    const targets = [...tokens, this.eosToken];
    const logits = this.forward(input, promptOrVector, { training: true });
    return { loss: crossEntropyLoss(logits, targets), logits, targets };
  }
  trainStep(tokens, promptOrVector = null, options = {}) {
    const result = this.lossForSequence(tokens, promptOrVector);
    this.optimizer.zeroGrad();
    result.loss.backward();
    clipGradNorm(this.parameters(), options.maxGradNorm ?? 5);
    this.optimizer.step();
    this.trainingSteps++;
    const record = { step: this.trainingSteps, loss: result.loss.item(), perplexity: Math.exp(Math.min(20, result.loss.item())) };
    this.lossHistory.push(record);
    return record;
  }
  train(sequences, options = {}) {
    const epochs = options.epochs ?? 10;
    const history = [];
    for (let epoch = 0; epoch < epochs; epoch++) {
      const order = this.rng.shuffle(sequences);
      let total = 0;
      let count = 0;
      for (const sequence of order) {
        const tokens = sequence.tokens ?? sequence;
        const prompt = sequence.prompt ?? options.prompt ?? null;
        if (!tokens.length) continue;
        const record = this.trainStep(tokens, prompt, options);
        total += record.loss;
        count++;
      }
      history.push({ epoch, loss: count ? total / count : 0 });
      if (options.onEpoch) options.onEpoch(history[history.length - 1]);
    }
    return history;
  }
  nextTokenLogits(tokens, promptOrVector = null) {
    const input = [this.bosToken, ...tokens];
    const logits = this.forward(input, promptOrVector);
    return logits.row(logits.rows - 1);
  }
  generate(options = {}) {
    const maxNewTokens = options.maxNewTokens ?? 32;
    const rng = options.rng ?? this.rng;
    const tokens = [...(options.promptTokens ?? [])];
    const generated = [];
    for (let step = 0; step < maxNewTokens; step++) {
      const logits = this.nextTokenLogits(tokens, options.prompt ?? null);
      const next = options.greedy
        ? greedyFromLogits(logits.slice(0, this.vocabSize))
        : sampleFromLogits(logits.slice(0, this.vocabSize), {
          rng,
          temperature: options.temperature ?? 0.9,
          topK: options.topK ?? 0,
          topP: options.topP ?? 0.95,
          previousTokens: generated,
          repetitionPenalty: options.repetitionPenalty,
        });
      if (next === this.eosToken) break;
      generated.push(next);
      tokens.push(next);
      if (tokens.length >= this.maxLen - 1) break;
    }
    return generated;
  }
  createKVCache(promptOrVector = null) {
    return {
      layers: this.blocks.map(() => ({ keys: [], values: [] })),
      position: 0,
      condition: this.conditionVector(promptOrVector),
      tokens: [],
    };
  }
  linearVector(vector, weight, bias = null) {
    const out = new Float64Array(weight.cols);
    for (let col = 0; col < weight.cols; col++) {
      let sum = bias ? bias.data[col] : 0;
      for (let row = 0; row < weight.rows; row++) sum += vector[row] * weight.data[row * weight.cols + col];
      out[col] = sum;
    }
    return out;
  }
  layerNormVector(vector, gamma, beta) {
    let mean = 0;
    for (const value of vector) mean += value;
    mean /= vector.length;
    let variance = 0;
    for (const value of vector) variance += (value - mean) ** 2;
    variance /= vector.length;
    const invStd = 1 / Math.sqrt(variance + 1e-5);
    const out = new Float64Array(vector.length);
    for (let i = 0; i < vector.length; i++) {
      out[i] = ((vector[i] - mean) * invStd) * gamma.data[i] + beta.data[i];
    }
    return out;
  }
  geluVector(vector) {
    return Float64Array.from(vector, (x) => 0.5 * x * (1 + Math.tanh(0.7978845608 * (x + 0.044715 * x ** 3))));
  }
  forwardTokenWithCache(token, cache) {
    const position = Math.min(cache.position, this.maxLen - 1);
    let hidden = new Float64Array(this.dModel);
    const condProjected = this.linearVector(cache.condition, this.condProjection);
    for (let i = 0; i < this.dModel; i++) {
      hidden[i] = this.tokenEmbedding.data[token * this.dModel + i]
        + this.positionEmbedding.data[position * this.dModel + i]
        + condProjected[i];
    }
    this.blocks.forEach((block, layerIndex) => {
      const normalized = this.layerNormVector(hidden, block.ln1Gamma, block.ln1Beta);
      const query = this.linearVector(normalized, block.wq);
      const key = this.linearVector(normalized, block.wk);
      const value = this.linearVector(normalized, block.wv);
      const layerCache = cache.layers[layerIndex];
      layerCache.keys.push(key);
      layerCache.values.push(value);
      const attended = new Float64Array(this.dModel);
      for (let head = 0; head < this.nHeads; head++) {
        const start = head * this.headDim;
        const scores = [];
        for (let t = 0; t < layerCache.keys.length; t++) {
          let dot = 0;
          for (let dim = 0; dim < this.headDim; dim++) {
            dot += query[start + dim] * layerCache.keys[t][start + dim];
          }
          scores.push(dot / Math.sqrt(this.headDim));
        }
        const weights = softmaxArray(scores);
        for (let t = 0; t < layerCache.values.length; t++) {
          for (let dim = 0; dim < this.headDim; dim++) {
            attended[start + dim] += weights[t] * layerCache.values[t][start + dim];
          }
        }
      }
      const projected = this.linearVector(attended, block.wo);
      for (let i = 0; i < this.dModel; i++) hidden[i] += projected[i];
      const normalized2 = this.layerNormVector(hidden, block.ln2Gamma, block.ln2Beta);
      const mlpHidden = this.geluVector(this.linearVector(normalized2, block.w1, block.b1));
      const mlpOut = this.linearVector(mlpHidden, block.w2, block.b2);
      for (let i = 0; i < this.dModel; i++) hidden[i] += mlpOut[i];
    });
    cache.position++;
    cache.tokens.push(token);
    const finalHidden = this.layerNormVector(hidden, this.finalGamma, this.finalBeta);
    return this.linearVector(finalHidden, this.outputHead, this.outputBias);
  }
  generateWithCache(options = {}) {
    const maxNewTokens = options.maxNewTokens ?? 32;
    const rng = options.rng ?? this.rng;
    const cache = this.createKVCache(options.prompt ?? null);
    let logits = this.forwardTokenWithCache(this.bosToken, cache);
    const generated = [];
    for (const token of options.promptTokens ?? []) {
      logits = this.forwardTokenWithCache(token, cache);
      generated.push(token);
    }
    const startCount = generated.length;
    for (let step = 0; step < maxNewTokens; step++) {
      const vocabLogits = logits.slice(0, this.vocabSize);
      const next = options.greedy
        ? greedyFromLogits(vocabLogits)
        : sampleFromLogits(vocabLogits, {
          rng,
          temperature: options.temperature ?? 0.9,
          topK: options.topK ?? 0,
          topP: options.topP ?? 0.95,
          previousTokens: generated,
          repetitionPenalty: options.repetitionPenalty,
        });
      generated.push(next);
      if (cache.position >= this.maxLen - 1) break;
      logits = this.forwardTokenWithCache(next, cache);
    }
    return generated.slice(startCount);
  }
  perplexity(sequences) {
    let totalLoss = 0;
    let totalTokens = 0;
    for (const sequence of sequences) {
      const tokens = sequence.tokens ?? sequence;
      const result = this.lossForSequence(tokens, sequence.prompt ?? null);
      totalLoss += result.loss.item() * (tokens.length + 1);
      totalTokens += tokens.length + 1;
    }
    return Math.exp(totalLoss / Math.max(1, totalTokens));
  }
  serialize() {
    return {
      kind: "audio-transformer",
      vocabSize: this.vocabSize,
      dModel: this.dModel,
      nHeads: this.nHeads,
      nLayers: this.nLayers,
      maxLen: this.maxLen,
      condDim: this.condDim,
      hiddenDim: this.hiddenDim,
      trainingSteps: this.trainingSteps,
      params: serializeParams(this.parameters()),
      lossHistory: this.lossHistory.slice(-50),
    };
  }
  static deserialize(data) {
    const model = new AudioTransformer({
      vocabSize: data.vocabSize,
      dModel: data.dModel,
      nHeads: data.nHeads,
      nLayers: data.nLayers,
      maxLen: data.maxLen,
      condDim: data.condDim,
      hiddenDim: data.hiddenDim,
    });
    const params = deserializeParams(data.params);
    model.parameters().forEach((target, index) => target.data.set(params[index].data));
    model.trainingSteps = data.trainingSteps ?? 0;
    model.lossHistory = data.lossHistory ?? [];
    model.optimizer = new Adam(model.parameters(), { lr: 0.005 });
    return model;
  }
}
export function tokenAccuracy(logitsRows, targets) {
  let correct = 0;
  logitsRows.forEach((row, index) => {
    if (greedyFromLogits(row) === targets[index]) correct++;
  });
  return logitsRows.length ? correct / logitsRows.length : 0;
}
export function buildTokenDataset(tokenSequences, options = {}) {
  const maxLen = options.maxLen ?? 64;
  return tokenSequences
    .filter((sequence) => (sequence.tokens ?? sequence).length > 1)
    .map((sequence) => ({
      tokens: (sequence.tokens ?? sequence).slice(0, maxLen),
      prompt: sequence.prompt ?? "",
      kind: sequence.kind ?? "",
    }));
}
export function clampToken(token, vocabSize) {
  return clamp(Math.floor(token), 0, vocabSize - 1);
}
