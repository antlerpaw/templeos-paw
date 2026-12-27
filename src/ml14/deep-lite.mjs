import { SeededRNG } from "./rng.mjs";
import { clip, dot, layerNorm, relu, sigmoid, softmax, zeros } from "./linalg.mjs";
export class EmbeddingTable {
  constructor(size, dimension, seed = 42, scaleInit = 0.08) {
    this.size = size;
    this.dimension = dimension;
    const rng = new SeededRNG(seed);
    this.vectors = [];
    for (let i = 0; i < size; i++) {
      this.vectors.push(rng.normalVector(dimension, 0, scaleInit));
    }
  }
  get(index) {
    return this.vectors[index];
  }
  update(index, gradient, learningRate, regularization = 0) {
    const vector = this.vectors[index];
    for (let d = 0; d < this.dimension; d++) {
      vector[d] -= learningRate * (gradient[d] + regularization * vector[d]);
    }
  }
  meanPool(indices) {
    const pooled = zeros(this.dimension);
    if (indices.length === 0) {
      return pooled;
    }
    for (const index of indices) {
      const vector = this.vectors[index];
      for (let d = 0; d < this.dimension; d++) {
        pooled[d] += vector[d] / indices.length;
      }
    }
    return pooled;
  }
  sumPool(indices) {
    const pooled = zeros(this.dimension);
    for (const index of indices) {
      const vector = this.vectors[index];
      for (let d = 0; d < this.dimension; d++) {
        pooled[d] += vector[d];
      }
    }
    return pooled;
  }
  nearest(index, k = 10) {
    const target = this.vectors[index];
    const ranked = [];
    for (let i = 0; i < this.size; i++) {
      if (i === index) {
        continue;
      }
      const candidate = this.vectors[i];
      let numerator = 0;
      let normA = 0;
      let normB = 0;
      for (let d = 0; d < this.dimension; d++) {
        numerator += target[d] * candidate[d];
        normA += target[d] * target[d];
        normB += candidate[d] * candidate[d];
      }
      const denom = Math.sqrt(normA * normB);
      ranked.push({ index: i, similarity: denom === 0 ? 0 : numerator / denom });
    }
    ranked.sort((a, b) => b.similarity - a.similarity);
    return ranked.slice(0, k);
  }
  toJSON() {
    return { size: this.size, dimension: this.dimension, vectors: this.vectors };
  }
  static fromJSON(data) {
    const table = new EmbeddingTable(data.size, data.dimension, 1);
    table.vectors = data.vectors.map((vector) => [...vector]);
    return table;
  }
}
export class DenseLayer {
  constructor(inputSize, outputSize, seed = 42, activation = "relu") {
    this.inputSize = inputSize;
    this.outputSize = outputSize;
    this.activation = activation;
    const rng = new SeededRNG(seed);
    const scaleInit = Math.sqrt(2 / Math.max(1, inputSize));
    this.weights = [];
    for (let i = 0; i < inputSize; i++) {
      this.weights.push(rng.normalVector(outputSize, 0, scaleInit));
    }
    this.bias = zeros(outputSize);
    this.lastInput = null;
    this.lastPreActivation = null;
    this.lastOutput = null;
  }
  activate(value) {
    if (this.activation === "relu") {
      return relu(value);
    }
    if (this.activation === "tanh") {
      return Math.tanh(value);
    }
    if (this.activation === "sigmoid") {
      return sigmoid(value);
    }
    if (this.activation === "leakyRelu") {
      return value > 0 ? value : 0.01 * value;
    }
    return value;
  }
  activationDerivative(preActivation, output) {
    if (this.activation === "relu") {
      return preActivation > 0 ? 1 : 0;
    }
    if (this.activation === "tanh") {
      return 1 - output * output;
    }
    if (this.activation === "sigmoid") {
      return output * (1 - output);
    }
    if (this.activation === "leakyRelu") {
      return preActivation > 0 ? 1 : 0.01;
    }
    return 1;
  }
  forward(input) {
    this.lastInput = [...input];
    const preActivation = [...this.bias];
    for (let i = 0; i < this.inputSize; i++) {
      const value = input[i];
      if (value === 0) {
        continue;
      }
      for (let j = 0; j < this.outputSize; j++) {
        preActivation[j] += value * this.weights[i][j];
      }
    }
    this.lastPreActivation = preActivation;
    this.lastOutput = preActivation.map((value) => this.activate(value));
    return this.lastOutput;
  }
  backward(gradOutput, learningRate, regularization = 0) {
    const gradPre = new Array(this.outputSize);
    for (let j = 0; j < this.outputSize; j++) {
      gradPre[j] = gradOutput[j] * this.activationDerivative(this.lastPreActivation[j], this.lastOutput[j]);
    }
    const gradInput = zeros(this.inputSize);
    for (let i = 0; i < this.inputSize; i++) {
      for (let j = 0; j < this.outputSize; j++) {
        gradInput[i] += gradPre[j] * this.weights[i][j];
      }
    }
    for (let i = 0; i < this.inputSize; i++) {
      for (let j = 0; j < this.outputSize; j++) {
        const gradient = this.lastInput[i] * gradPre[j] + regularization * this.weights[i][j];
        this.weights[i][j] -= learningRate * gradient;
      }
    }
    for (let j = 0; j < this.outputSize; j++) {
      this.bias[j] -= learningRate * gradPre[j];
    }
    return gradInput;
  }
  toJSON() {
    return {
      inputSize: this.inputSize,
      outputSize: this.outputSize,
      activation: this.activation,
      weights: this.weights,
      bias: this.bias,
    };
  }
  static fromJSON(data) {
    const layer = new DenseLayer(data.inputSize, data.outputSize, 1, data.activation);
    layer.weights = data.weights.map((row) => [...row]);
    layer.bias = [...data.bias];
    return layer;
  }
}
export class MLP {
  constructor(layerSizes, options = {}) {
    this.layerSizes = layerSizes;
    this.activation = options.activation ?? "relu";
    this.dropout = options.dropout ?? 0;
    this.seed = options.seed ?? 42;
    this.rng = new SeededRNG(this.seed + 500);
    this.layers = [];
    for (let i = 0; i < layerSizes.length - 1; i++) {
      const isLast = i === layerSizes.length - 2;
      const activation = isLast ? (options.outputActivation ?? "linear") : this.activation;
      this.layers.push(new DenseLayer(layerSizes[i], layerSizes[i + 1], this.seed + i * 31, activation));
    }
    this.dropoutMasks = [];
  }
  forward(input, training = false) {
    let current = [...input];
    this.dropoutMasks = [];
    for (let i = 0; i < this.layers.length; i++) {
      current = this.layers[i].forward(current);
      const isHidden = i < this.layers.length - 1;
      if (training && isHidden && this.dropout > 0) {
        const mask = current.map(() => (this.rng.bernoulli(1 - this.dropout) ? 1 / (1 - this.dropout) : 0));
        this.dropoutMasks.push(mask);
        current = current.map((value, index) => value * mask[index]);
      } else {
        this.dropoutMasks.push(null);
      }
    }
    return current;
  }
  backward(gradOutput, learningRate, regularization = 0) {
    let gradient = [...gradOutput];
    for (let i = this.layers.length - 1; i >= 0; i--) {
      const mask = this.dropoutMasks[i];
      if (mask) {
        gradient = gradient.map((value, index) => value * mask[index]);
      }
      gradient = this.layers[i].backward(gradient, learningRate, regularization);
    }
    return gradient;
  }
  predict(input) {
    return this.forward(input, false);
  }
  toJSON() {
    return {
      layerSizes: this.layerSizes,
      activation: this.activation,
      layers: this.layers.map((layer) => layer.toJSON()),
    };
  }
  static fromJSON(data) {
    const mlp = new MLP(data.layerSizes, { activation: data.activation });
    mlp.layers = data.layers.map((layerData) => DenseLayer.fromJSON(layerData));
    return mlp;
  }
}
export function attentionPooling(query, keys, values, options = {}) {
  if (keys.length === 0) {
    return { pooled: zeros(query.length), weights: [] };
  }
  const scaleFactor = options.scale ?? Math.sqrt(query.length);
  const scores = keys.map((key) => dot(query, key) / scaleFactor);
  if (options.biases) {
    for (let i = 0; i < scores.length; i++) {
      scores[i] += options.biases[i] ?? 0;
    }
  }
  const weights = softmax(scores, options.temperature ?? 1);
  const dimension = values[0].length;
  const pooled = zeros(dimension);
  for (let i = 0; i < values.length; i++) {
    for (let d = 0; d < dimension; d++) {
      pooled[d] += weights[i] * values[i][d];
    }
  }
  return { pooled, weights };
}
export function multiHeadAttention(query, keys, values, heads = 4) {
  const dimension = query.length;
  const headDimension = Math.max(1, Math.floor(dimension / heads));
  const outputs = [];
  const allWeights = [];
  for (let head = 0; head < heads; head++) {
    const start = head * headDimension;
    const end = head === heads - 1 ? dimension : start + headDimension;
    const querySlice = query.slice(start, end);
    const keySlices = keys.map((key) => key.slice(start, end));
    const valueSlices = values.map((value) => value.slice(start, end));
    const result = attentionPooling(querySlice, keySlices, valueSlices);
    outputs.push(...result.pooled);
    allWeights.push(result.weights);
  }
  return { pooled: outputs.slice(0, dimension), weightsByHead: allWeights };
}
export class NeuMFLite {
  constructor(options = {}) {
    this.embeddingDim = options.embeddingDim ?? 16;
    this.hiddenLayers = options.hiddenLayers ?? [32, 16];
    this.learningRate = options.learningRate ?? 0.01;
    this.regularization = options.regularization ?? 0.0005;
    this.epochs = options.epochs ?? 12;
    this.negativeRatio = options.negativeRatio ?? 3;
    this.seed = options.seed ?? 42;
    this.history = [];
    this.outputBias = 0;
    this.gmfWeight = options.gmfWeight ?? 0.5;
  }
  initialize(store) {
    this.store = store;
    this.userIds = [...store.users.toId];
    this.itemIds = [...store.items.toId];
    this.userIndex = new Map(this.userIds.map((id, index) => [id, index]));
    this.itemIndex = new Map(this.itemIds.map((id, index) => [id, index]));
    this.userEmbeddings = new EmbeddingTable(this.userIds.length, this.embeddingDim, this.seed + 1);
    this.itemEmbeddings = new EmbeddingTable(this.itemIds.length, this.embeddingDim, this.seed + 2);
    this.gmfUser = new EmbeddingTable(this.userIds.length, this.embeddingDim, this.seed + 3);
    this.gmfItem = new EmbeddingTable(this.itemIds.length, this.embeddingDim, this.seed + 4);
    const mlpInput = this.embeddingDim * 2;
    const sizes = [mlpInput, ...this.hiddenLayers, 1];
    this.mlp = new MLP(sizes, { seed: this.seed + 5, dropout: 0.05 });
    this.outputBias = 0;
    this.gmfWeight = 0.5;
    return this;
  }
  forwardByIndex(userIndex, itemIndex, training = false) {
    const userVector = this.userEmbeddings.get(userIndex);
    const itemVector = this.itemEmbeddings.get(itemIndex);
    const mlpInput = [...userVector, ...itemVector];
    const mlpOutput = this.mlp.forward(mlpInput, training)[0];
    const gmfUserVector = this.gmfUser.get(userIndex);
    const gmfItemVector = this.gmfItem.get(itemIndex);
    let gmfScore = 0;
    for (let d = 0; d < this.embeddingDim; d++) {
      gmfScore += gmfUserVector[d] * gmfItemVector[d];
    }
    const logit = this.gmfWeight * gmfScore + mlpOutput + this.outputBias;
    return { logit, probability: sigmoid(logit), mlpInput, gmfScore };
  }
  score(userId, itemId) {
    const u = this.userIndex?.get(String(userId));
    const i = this.itemIndex?.get(String(itemId));
    if (u === undefined || i === undefined) {
      return 0;
    }
    return this.forwardByIndex(u, i, false).probability;
  }
  trainStep(userIndex, itemIndex, label) {
    const forward = this.forwardByIndex(userIndex, itemIndex, true);
    const error = forward.probability - label;
    const gradLogit = error;
    this.outputBias -= this.learningRate * gradLogit;
    const gradMlpOutput = [gradLogit];
    const gradInput = this.mlp.backward(gradMlpOutput, this.learningRate, this.regularization);
    const gradUser = gradInput.slice(0, this.embeddingDim);
    const gradItem = gradInput.slice(this.embeddingDim);
    this.userEmbeddings.update(userIndex, gradUser, this.learningRate, this.regularization);
    this.itemEmbeddings.update(itemIndex, gradItem, this.learningRate, this.regularization);
    const gmfUserVector = [...this.gmfUser.get(userIndex)];
    const gmfItemVector = [...this.gmfItem.get(itemIndex)];
    const gradGmfUser = gmfItemVector.map((value) => gradLogit * this.gmfWeight * value);
    const gradGmfItem = gmfUserVector.map((value) => gradLogit * this.gmfWeight * value);
    this.gmfUser.update(userIndex, gradGmfUser, this.learningRate, this.regularization);
    this.gmfItem.update(itemIndex, gradGmfItem, this.learningRate, this.regularization);
    const loss = -(label * Math.log(Math.max(forward.probability, 1e-12)) + (1 - label) * Math.log(Math.max(1 - forward.probability, 1e-12)));
    return loss;
  }
  fit(store, options = {}) {
    this.initialize(store);
    const epochs = options.epochs ?? this.epochs;
    const rng = new SeededRNG(this.seed + 900);
    for (let epoch = 0; epoch < epochs; epoch++) {
      const samples = [];
      for (const record of store.interactions) {
        samples.push({ userId: record.userId, itemId: record.itemId, label: 1 });
        const seen = store.userItemSet(record.userId);
        for (let n = 0; n < this.negativeRatio; n++) {
          let negative = rng.choice(this.itemIds);
          let guard = 0;
          while (seen.has(negative) && guard < 40) {
            negative = rng.choice(this.itemIds);
            guard += 1;
          }
          samples.push({ userId: record.userId, itemId: negative, label: 0 });
        }
      }
      const shuffled = rng.shuffle(samples);
      let totalLoss = 0;
      for (const sample of shuffled) {
        const u = this.userIndex.get(sample.userId);
        const i = this.itemIndex.get(sample.itemId);
        totalLoss += this.trainStep(u, i, sample.label);
      }
      this.history.push({ epoch, loss: totalLoss / Math.max(1, shuffled.length) });
    }
    return this;
  }
  recommend(userId, k = 10, excludeSeen = true) {
    const seen = excludeSeen && this.store ? this.store.userItemSet(userId) : new Set();
    const ranked = this.itemIds
      .filter((itemId) => !seen.has(itemId))
      .map((itemId) => ({ itemId, score: this.score(userId, itemId) }));
    ranked.sort((a, b) => b.score - a.score);
    return ranked.slice(0, k);
  }
  toJSON() {
    return {
      type: "NeuMFLite",
      embeddingDim: this.embeddingDim,
      hiddenLayers: this.hiddenLayers,
      userIds: this.userIds,
      itemIds: this.itemIds,
      userEmbeddings: this.userEmbeddings.toJSON(),
      itemEmbeddings: this.itemEmbeddings.toJSON(),
      gmfUser: this.gmfUser.toJSON(),
      gmfItem: this.gmfItem.toJSON(),
      mlp: this.mlp.toJSON(),
      outputBias: this.outputBias,
      gmfWeight: this.gmfWeight,
      history: this.history,
    };
  }
  static fromJSON(data) {
    const model = new NeuMFLite({ embeddingDim: data.embeddingDim, hiddenLayers: data.hiddenLayers });
    model.userIds = data.userIds;
    model.itemIds = data.itemIds;
    model.userIndex = new Map(model.userIds.map((id, index) => [id, index]));
    model.itemIndex = new Map(model.itemIds.map((id, index) => [id, index]));
    model.userEmbeddings = EmbeddingTable.fromJSON(data.userEmbeddings);
    model.itemEmbeddings = EmbeddingTable.fromJSON(data.itemEmbeddings);
    model.gmfUser = EmbeddingTable.fromJSON(data.gmfUser);
    model.gmfItem = EmbeddingTable.fromJSON(data.gmfItem);
    model.mlp = MLP.fromJSON(data.mlp);
    model.outputBias = data.outputBias;
    model.gmfWeight = data.gmfWeight ?? 0.5;
    model.history = data.history ?? [];
    return model;
  }
}
export class DINLite {
  constructor(options = {}) {
    this.embeddingDim = options.embeddingDim ?? 16;
    this.learningRate = options.learningRate ?? 0.01;
    this.epochs = options.epochs ?? 8;
    this.seed = options.seed ?? 42;
    this.history = [];
  }
  initialize(store) {
    this.store = store;
    this.itemIds = [...store.items.toId];
    this.itemIndex = new Map(this.itemIds.map((id, index) => [id, index]));
    this.itemEmbeddings = new EmbeddingTable(this.itemIds.length, this.embeddingDim, this.seed + 21);
    const sizes = [this.embeddingDim * 2, 32, 1];
    this.mlp = new MLP(sizes, { seed: this.seed + 22 });
    return this;
  }
  userInterest(historyItemIds, candidateItemId) {
    const candidateIndex = this.itemIndex.get(String(candidateItemId));
    if (candidateIndex === undefined || historyItemIds.length === 0) {
      return { pooled: zeros(this.embeddingDim), weights: [] };
    }
    const candidate = this.itemEmbeddings.get(candidateIndex);
    const historyIndices = historyItemIds
      .map((itemId) => this.itemIndex.get(String(itemId)))
      .filter((index) => index !== undefined);
    const historyVectors = historyIndices.map((index) => this.itemEmbeddings.get(index));
    return attentionPooling(candidate, historyVectors, historyVectors);
  }
  score(historyItemIds, candidateItemId) {
    const candidateIndex = this.itemIndex?.get(String(candidateItemId));
    if (candidateIndex === undefined) {
      return 0;
    }
    const interest = this.userInterest(historyItemIds, candidateItemId);
    const candidate = this.itemEmbeddings.get(candidateIndex);
    const input = [...interest.pooled, ...candidate];
    const logit = this.mlp.forward(input, false)[0];
    return sigmoid(logit);
  }
  fitSequences(sequences, store) {
    this.initialize(store);
    const rng = new SeededRNG(this.seed + 300);
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      let totalLoss = 0;
      let steps = 0;
      for (const sequence of rng.shuffle(sequences)) {
        const items = sequence.items ?? sequence;
        for (let position = 1; position < items.length; position++) {
          const history = items.slice(0, position);
          const positive = items[position];
          totalLoss += this.trainExample(history, positive, 1);
          steps += 1;
          const negative = rng.choice(this.itemIds);
          if (!history.includes(negative) && negative !== positive) {
            totalLoss += this.trainExample(history, negative, 0);
            steps += 1;
          }
        }
      }
      this.history.push({ epoch, loss: totalLoss / Math.max(1, steps) });
    }
    return this;
  }
  trainExample(historyItemIds, candidateItemId, label) {
    const candidateIndex = this.itemIndex.get(String(candidateItemId));
    const interest = this.userInterest(historyItemIds, candidateItemId);
    const candidate = this.itemEmbeddings.get(candidateIndex);
    const input = [...interest.pooled, ...candidate];
    const logit = this.mlp.forward(input, true)[0];
    const probability = sigmoid(logit);
    const gradLogit = probability - label;
    const gradInput = this.mlp.backward([gradLogit], this.learningRate, 0.0005);
    const gradCandidate = gradInput.slice(this.embeddingDim);
    this.itemEmbeddings.update(candidateIndex, gradCandidate, this.learningRate, 0.0005);
    const gradPooled = gradInput.slice(0, this.embeddingDim);
    const historyIndices = historyItemIds
      .map((itemId) => this.itemIndex.get(String(itemId)))
      .filter((index) => index !== undefined);
    historyIndices.forEach((historyIndex, position) => {
      const weight = interest.weights[position] ?? 0;
      const gradient = gradPooled.map((value) => value * weight);
      this.itemEmbeddings.update(historyIndex, gradient, this.learningRate, 0.0005);
    });
    return -(label * Math.log(Math.max(probability, 1e-12)) + (1 - label) * Math.log(Math.max(1 - probability, 1e-12)));
  }
  recommend(historyItemIds, k = 10) {
    const seen = new Set(historyItemIds.map(String));
    const ranked = this.itemIds
      .filter((itemId) => !seen.has(itemId))
      .map((itemId) => ({ itemId, score: this.score(historyItemIds, itemId) }));
    ranked.sort((a, b) => b.score - a.score);
    return ranked.slice(0, k);
  }
}
export class WideAndDeepLite {
  constructor(options = {}) {
    this.embeddingDim = options.embeddingDim ?? 12;
    this.learningRate = options.learningRate ?? 0.01;
    this.epochs = options.epochs ?? 10;
    this.seed = options.seed ?? 42;
    this.history = [];
  }
  fit(store, itemFeatures = new Map()) {
    this.store = store;
    this.itemFeatures = itemFeatures;
    this.userIds = [...store.users.toId];
    this.itemIds = [...store.items.toId];
    this.userIndex = new Map(this.userIds.map((id, index) => [id, index]));
    this.itemIndex = new Map(this.itemIds.map((id, index) => [id, index]));
    this.userEmbeddings = new EmbeddingTable(this.userIds.length, this.embeddingDim, this.seed + 41);
    this.itemEmbeddings = new EmbeddingTable(this.itemIds.length, this.embeddingDim, this.seed + 42);
    this.wideWeights = new Map();
    this.mlp = new MLP([this.embeddingDim * 2, 24, 1], { seed: this.seed + 43 });
    this.bias = 0;
    const rng = new SeededRNG(this.seed + 44);
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      let totalLoss = 0;
      let steps = 0;
      for (const record of rng.shuffle(store.interactions)) {
        totalLoss += this.trainExample(record.userId, record.itemId, 1);
        steps += 1;
        const seen = store.userItemSet(record.userId);
        let negative = rng.choice(this.itemIds);
        let guard = 0;
        while (seen.has(negative) && guard < 30) {
          negative = rng.choice(this.itemIds);
          guard += 1;
        }
        totalLoss += this.trainExample(record.userId, negative, 0);
        steps += 1;
      }
      this.history.push({ epoch, loss: totalLoss / Math.max(1, steps) });
    }
    return this;
  }
  wideScore(userId, itemId) {
    const features = this.itemFeatures?.get(String(itemId)) ?? [];
    let score = this.wideWeights.get(`bias:${itemId}`) ?? 0;
    for (const feature of features) {
      score += this.wideWeights.get(`${userId}:${feature}`) ?? 0;
      score += 0.1 * (this.wideWeights.get(`feature:${feature}`) ?? 0);
    }
    return score;
  }
  score(userId, itemId) {
    const u = this.userIndex?.get(String(userId));
    const i = this.itemIndex?.get(String(itemId));
    if (u === undefined || i === undefined) {
      return sigmoid(this.bias + this.wideScore(userId, itemId));
    }
    const input = [...this.userEmbeddings.get(u), ...this.itemEmbeddings.get(i)];
    const deep = this.mlp.forward(input, false)[0];
    return sigmoid(deep + this.wideScore(userId, itemId) + this.bias);
  }
  trainExample(userId, itemId, label) {
    const u = this.userIndex.get(String(userId));
    const i = this.itemIndex.get(String(itemId));
    const input = [...this.userEmbeddings.get(u), ...this.itemEmbeddings.get(i)];
    const deep = this.mlp.forward(input, true)[0];
    const logit = deep + this.wideScore(userId, itemId) + this.bias;
    const probability = sigmoid(logit);
    const gradient = probability - label;
    this.bias -= this.learningRate * gradient;
    const gradInput = this.mlp.backward([gradient], this.learningRate, 0.0005);
    this.userEmbeddings.update(u, gradInput.slice(0, this.embeddingDim), this.learningRate, 0.0005);
    this.itemEmbeddings.update(i, gradInput.slice(this.embeddingDim), this.learningRate, 0.0005);
    const features = this.itemFeatures?.get(String(itemId)) ?? [];
    const biasKey = `bias:${itemId}`;
    this.wideWeights.set(biasKey, (this.wideWeights.get(biasKey) ?? 0) - this.learningRate * gradient);
    for (const feature of features) {
      const crossKey = `${userId}:${feature}`;
      this.wideWeights.set(crossKey, (this.wideWeights.get(crossKey) ?? 0) - this.learningRate * gradient);
      const featureKey = `feature:${feature}`;
      this.wideWeights.set(featureKey, (this.wideWeights.get(featureKey) ?? 0) - this.learningRate * 0.1 * gradient);
    }
    return -(label * Math.log(Math.max(probability, 1e-12)) + (1 - label) * Math.log(Math.max(1 - probability, 1e-12)));
  }
  recommend(userId, k = 10) {
    const seen = this.store ? this.store.userItemSet(userId) : new Set();
    const ranked = this.itemIds
      .filter((itemId) => !seen.has(itemId))
      .map((itemId) => ({ itemId, score: this.score(userId, itemId) }));
    ranked.sort((a, b) => b.score - a.score);
    return ranked.slice(0, k);
  }
}
export function normalizeEmbeddingTable(table) {
  for (let i = 0; i < table.size; i++) {
    const normalized = layerNorm(table.vectors[i]);
    table.vectors[i] = normalized;
  }
  return table;
}
export function embeddingDrift(before, after) {
  let total = 0;
  let count = 0;
  for (let i = 0; i < before.size; i++) {
    for (let d = 0; d < before.dimension; d++) {
      const diff = before.vectors[i][d] - after.vectors[i][d];
      total += diff * diff;
      count += 1;
    }
  }
  return Math.sqrt(total / Math.max(1, count));
}
export function clippedScore(score) {
  return clip(score, 0, 1);
}
