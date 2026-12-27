import { SeededRNG } from "./rng.mjs";
import { clip, dot, sigmoid, softmax, zeros } from "./linalg.mjs";
import { EmbeddingTable, attentionPooling } from "./deep-lite.mjs";
export class MarkovChainRecommender {
  constructor(options = {}) {
    this.order = options.order ?? 1;
    this.smoothing = options.smoothing ?? 0.1;
    this.transitions = new Map();
    this.itemCounts = new Map();
    this.catalog = new Set();
  }
  contextKey(sequence) {
    const tail = sequence.slice(-this.order).map(String);
    while (tail.length < this.order) {
      tail.unshift("<start>");
    }
    return tail.join("\u0001");
  }
  fitSequences(sequences) {
    for (const sequence of sequences) {
      const items = (sequence.items ?? sequence).map(String);
      for (const itemId of items) {
        this.catalog.add(itemId);
        this.itemCounts.set(itemId, (this.itemCounts.get(itemId) ?? 0) + 1);
      }
      for (let position = 0; position < items.length; position++) {
        const context = items.slice(0, position);
        const key = this.contextKey(context);
        if (!this.transitions.has(key)) {
          this.transitions.set(key, new Map());
        }
        const nextMap = this.transitions.get(key);
        nextMap.set(items[position], (nextMap.get(items[position]) ?? 0) + 1);
      }
    }
    return this;
  }
  fitStore(store) {
    const sequences = [];
    for (const userId of store.users.toId) {
      const history = store.userHistory(userId).map((record) => record.itemId);
      if (history.length > 0) {
        sequences.push(history);
      }
    }
    return this.fitSequences(sequences);
  }
  predictNextDistribution(history) {
    const key = this.contextKey(history.map(String));
    const nextMap = this.transitions.get(key) ?? new Map();
    let total = 0;
    for (const count of nextMap.values()) {
      total += count;
    }
    const distribution = new Map();
    const catalogSize = Math.max(1, this.catalog.size);
    for (const itemId of this.catalog) {
      const count = nextMap.get(itemId) ?? 0;
      const probability = (count + this.smoothing) / (total + this.smoothing * catalogSize);
      distribution.set(itemId, probability);
    }
    return distribution;
  }
  recommend(history, k = 10, excludeSeen = false) {
    const seen = excludeSeen ? new Set(history.map(String)) : new Set();
    const distribution = this.predictNextDistribution(history);
    const ranked = [...distribution.entries()]
      .filter(([itemId]) => !seen.has(itemId))
      .map(([itemId, score]) => ({ itemId, score }));
    ranked.sort((a, b) => b.score - a.score || a.itemId.localeCompare(b.itemId));
    return ranked.slice(0, k);
  }
  logLikelihood(sequences) {
    let total = 0;
    let steps = 0;
    for (const sequence of sequences) {
      const items = (sequence.items ?? sequence).map(String);
      for (let position = 0; position < items.length; position++) {
        const distribution = this.predictNextDistribution(items.slice(0, position));
        total += Math.log(Math.max(distribution.get(items[position]) ?? 1e-12, 1e-12));
        steps += 1;
      }
    }
    return steps === 0 ? 0 : total / steps;
  }
  perplexity(sequences) {
    return Math.exp(-this.logLikelihood(sequences));
  }
  generate(history, length, seed = 42) {
    const rng = new SeededRNG(seed);
    const generated = [...history.map(String)];
    for (let step = 0; step < length; step++) {
      const distribution = this.predictNextDistribution(generated);
      const itemIds = [...distribution.keys()];
      const weights = itemIds.map((itemId) => distribution.get(itemId));
      generated.push(rng.weightedChoice(itemIds, weights));
    }
    return generated.slice(history.length);
  }
  toJSON() {
    const transitions = {};
    for (const [key, nextMap] of this.transitions.entries()) {
      transitions[key] = Object.fromEntries(nextMap.entries());
    }
    return {
      type: "MarkovChainRecommender",
      order: this.order,
      smoothing: this.smoothing,
      transitions,
      itemCounts: Object.fromEntries(this.itemCounts.entries()),
      catalog: [...this.catalog],
    };
  }
  static fromJSON(data) {
    const model = new MarkovChainRecommender({ order: data.order, smoothing: data.smoothing });
    for (const [key, nextObject] of Object.entries(data.transitions ?? {})) {
      model.transitions.set(key, new Map(Object.entries(nextObject)));
    }
    model.itemCounts = new Map(Object.entries(data.itemCounts ?? {}));
    model.catalog = new Set(data.catalog ?? []);
    return model;
  }
}
export class SessionKNN {
  constructor(options = {}) {
    this.neighbors = options.neighbors ?? 50;
    this.decay = options.decay ?? 0.9;
    this.sessions = [];
    this.itemSessions = new Map();
  }
  fitSequences(sequences) {
    this.sessions = sequences.map((sequence) => (sequence.items ?? sequence).map(String));
    this.itemSessions = new Map();
    this.sessions.forEach((items, sessionIndex) => {
      for (const itemId of new Set(items)) {
        if (!this.itemSessions.has(itemId)) {
          this.itemSessions.set(itemId, new Set());
        }
        this.itemSessions.get(itemId).add(sessionIndex);
      }
    });
    return this;
  }
  sessionSimilarity(current, other) {
    const setA = new Set(current.map(String));
    const setB = new Set(other.map(String));
    let intersection = 0;
    for (const itemId of setA) {
      if (setB.has(itemId)) {
        intersection += 1;
      }
    }
    const denom = Math.sqrt(setA.size * setB.size);
    return denom === 0 ? 0 : intersection / denom;
  }
  recommend(currentSession, k = 10) {
    const current = currentSession.map(String);
    const seen = new Set(current);
    const candidateSessions = new Set();
    for (const itemId of current) {
      for (const sessionIndex of this.itemSessions.get(itemId) ?? []) {
        candidateSessions.add(sessionIndex);
      }
    }
    const neighborScores = [];
    for (const sessionIndex of candidateSessions) {
      const similarity = this.sessionSimilarity(current, this.sessions[sessionIndex]);
      if (similarity > 0) {
        neighborScores.push({ sessionIndex, similarity });
      }
    }
    neighborScores.sort((a, b) => b.similarity - a.similarity);
    const scores = new Map();
    for (const neighbor of neighborScores.slice(0, this.neighbors)) {
      const items = this.sessions[neighbor.sessionIndex];
      items.forEach((itemId, position) => {
        if (seen.has(itemId)) {
          return;
        }
        const recencyWeight = Math.pow(this.decay, items.length - 1 - position);
        const contribution = neighbor.similarity * recencyWeight;
        scores.set(itemId, (scores.get(itemId) ?? 0) + contribution);
      });
    }
    const ranked = [...scores.entries()].map(([itemId, score]) => ({ itemId, score }));
    ranked.sort((a, b) => b.score - a.score);
    return ranked.slice(0, k);
  }
}
export class GRUCell {
  constructor(inputSize, hiddenSize, seed = 42) {
    this.inputSize = inputSize;
    this.hiddenSize = hiddenSize;
    const rng = new SeededRNG(seed);
    const scaleInit = Math.sqrt(1 / Math.max(1, inputSize + hiddenSize));
    const makeMatrix = (rows, cols) => {
      const matrix = [];
      for (let i = 0; i < rows; i++) {
        matrix.push(rng.normalVector(cols, 0, scaleInit));
      }
      return matrix;
    };
    this.weightUpdateInput = makeMatrix(inputSize, hiddenSize);
    this.weightUpdateHidden = makeMatrix(hiddenSize, hiddenSize);
    this.weightResetInput = makeMatrix(inputSize, hiddenSize);
    this.weightResetHidden = makeMatrix(hiddenSize, hiddenSize);
    this.weightCandidateInput = makeMatrix(inputSize, hiddenSize);
    this.weightCandidateHidden = makeMatrix(hiddenSize, hiddenSize);
    this.biasUpdate = zeros(hiddenSize);
    this.biasReset = zeros(hiddenSize);
    this.biasCandidate = zeros(hiddenSize);
  }
  linear(input, hidden, weightInput, weightHidden, bias) {
    const out = [...bias];
    for (let i = 0; i < input.length; i++) {
      for (let j = 0; j < this.hiddenSize; j++) {
        out[j] += input[i] * weightInput[i][j];
      }
    }
    for (let i = 0; i < hidden.length; i++) {
      for (let j = 0; j < this.hiddenSize; j++) {
        out[j] += hidden[i] * weightHidden[i][j];
      }
    }
    return out;
  }
  step(input, hidden) {
    const updatePre = this.linear(input, hidden, this.weightUpdateInput, this.weightUpdateHidden, this.biasUpdate);
    const resetPre = this.linear(input, hidden, this.weightResetInput, this.weightResetHidden, this.biasReset);
    const update = updatePre.map((value) => sigmoid(value));
    const reset = resetPre.map((value) => sigmoid(value));
    const gatedHidden = hidden.map((value, index) => reset[index] * value);
    const candidatePre = this.linear(input, gatedHidden, this.weightCandidateInput, this.weightCandidateHidden, this.biasCandidate);
    const candidate = candidatePre.map((value) => Math.tanh(value));
    const nextHidden = hidden.map((value, index) => {
      return (1 - update[index]) * value + update[index] * candidate[index];
    });
    return { hidden: nextHidden, update, reset, candidate };
  }
  runSequence(inputs) {
    let hidden = zeros(this.hiddenSize);
    const states = [];
    for (const input of inputs) {
      const result = this.step(input, hidden);
      hidden = result.hidden;
      states.push(hidden);
    }
    return { hidden, states };
  }
}
export class SequentialAttentionRecommender {
  constructor(options = {}) {
    this.embeddingDim = options.embeddingDim ?? 24;
    this.maxLength = options.maxLength ?? 50;
    this.learningRate = options.learningRate ?? 0.02;
    this.epochs = options.epochs ?? 10;
    this.seed = options.seed ?? 42;
    this.positionalScale = options.positionalScale ?? 0.1;
    this.history = [];
  }
  initialize(catalog) {
    this.itemIds = [...catalog].map(String);
    this.itemIndex = new Map(this.itemIds.map((id, index) => [id, index]));
    this.embeddings = new EmbeddingTable(this.itemIds.length, this.embeddingDim, this.seed + 61);
    this.outputBias = zeros(this.itemIds.length);
    this.positional = [];
    for (let position = 0; position < this.maxLength; position++) {
      const vector = zeros(this.embeddingDim);
      for (let d = 0; d < this.embeddingDim; d++) {
        const angle = position / Math.pow(10000, (2 * Math.floor(d / 2)) / this.embeddingDim);
        vector[d] = this.positionalScale * (d % 2 === 0 ? Math.sin(angle) : Math.cos(angle));
      }
      this.positional.push(vector);
    }
    return this;
  }
  encode(historyItemIds) {
    const trimmed = historyItemIds.slice(-this.maxLength).map(String);
    const indices = trimmed
      .map((itemId) => this.itemIndex.get(itemId))
      .filter((index) => index !== undefined);
    if (indices.length === 0) {
      return zeros(this.embeddingDim);
    }
    const vectors = indices.map((index, position) => {
      const embedding = this.embeddings.get(index);
      const positional = this.positional[position] ?? zeros(this.embeddingDim);
      return embedding.map((value, d) => value + positional[d]);
    });
    const query = vectors[vectors.length - 1];
    const biases = vectors.map((_, position) => -0.05 * (vectors.length - 1 - position));
    const attention = attentionPooling(query, vectors, vectors, { biases });
    const last = vectors[vectors.length - 1];
    const combined = attention.pooled.map((value, d) => 0.6 * value + 0.4 * last[d]);
    return combined;
  }
  scoreAll(historyItemIds) {
    const encoded = this.encode(historyItemIds);
    const scores = new Array(this.itemIds.length);
    for (let i = 0; i < this.itemIds.length; i++) {
      scores[i] = dot(encoded, this.embeddings.get(i)) + this.outputBias[i];
    }
    return scores;
  }
  recommend(historyItemIds, k = 10, excludeSeen = false) {
    const seen = excludeSeen ? new Set(historyItemIds.map(String)) : new Set();
    const scores = this.scoreAll(historyItemIds);
    const ranked = this.itemIds
      .map((itemId, index) => ({ itemId, score: scores[index] }))
      .filter((entry) => !seen.has(entry.itemId));
    ranked.sort((a, b) => b.score - a.score);
    return ranked.slice(0, k);
  }
  fitSequences(sequences, catalog = null) {
    const inferredCatalog = catalog ?? collectCatalog(sequences);
    this.initialize(inferredCatalog);
    const rng = new SeededRNG(this.seed + 62);
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      let totalLoss = 0;
      let steps = 0;
      let correct = 0;
      for (const sequence of rng.shuffle(sequences)) {
        const items = (sequence.items ?? sequence).map(String);
        for (let position = 1; position < items.length; position++) {
          const history = items.slice(0, position);
          const target = items[position];
          const result = this.trainStep(history, target, rng);
          totalLoss += result.loss;
          if (result.correct) {
            correct += 1;
          }
          steps += 1;
        }
      }
      this.history.push({
        epoch,
        loss: totalLoss / Math.max(1, steps),
        accuracy: correct / Math.max(1, steps),
      });
    }
    return this;
  }
  trainStep(historyItemIds, targetItemId, rng) {
    const targetIndex = this.itemIndex.get(String(targetItemId));
    const encoded = this.encode(historyItemIds);
    const positiveScore = dot(encoded, this.embeddings.get(targetIndex)) + this.outputBias[targetIndex];
    const negativeCount = 8;
    const negatives = [];
    let guard = 0;
    while (negatives.length < negativeCount && guard < 100) {
      const candidate = rng.int(0, this.itemIds.length);
      if (candidate !== targetIndex && !negatives.includes(candidate)) {
        negatives.push(candidate);
      }
      guard += 1;
    }
    const candidateIndices = [targetIndex, ...negatives];
    const scores = candidateIndices.map((index) => dot(encoded, this.embeddings.get(index)) + this.outputBias[index]);
    const probabilities = softmax(scores);
    const loss = -Math.log(Math.max(probabilities[0], 1e-12));
    const correct = scores[0] === Math.max(...scores);
    const gradEncoded = zeros(this.embeddingDim);
    candidateIndices.forEach((itemIndex, position) => {
      const label = position === 0 ? 1 : 0;
      const gradient = probabilities[position] - label;
      this.outputBias[itemIndex] -= this.learningRate * gradient;
      const itemVector = [...this.embeddings.get(itemIndex)];
      for (let d = 0; d < this.embeddingDim; d++) {
        gradEncoded[d] += gradient * itemVector[d];
      }
      const gradItem = encoded.map((value) => gradient * value);
      this.embeddings.update(itemIndex, gradItem, this.learningRate, 0.0005);
    });
    const historyIndices = historyItemIds
      .slice(-this.maxLength)
      .map((itemId) => this.itemIndex.get(String(itemId)))
      .filter((index) => index !== undefined);
    if (historyIndices.length > 0) {
      const share = 1 / historyIndices.length;
      for (const historyIndex of historyIndices) {
        const gradient = gradEncoded.map((value) => value * share);
        this.embeddings.update(historyIndex, gradient, this.learningRate, 0.0005);
      }
    }
    void positiveScore;
    return { loss, correct };
  }
  toJSON() {
    return {
      type: "SequentialAttentionRecommender",
      embeddingDim: this.embeddingDim,
      itemIds: this.itemIds,
      embeddings: this.embeddings.toJSON(),
      outputBias: this.outputBias,
      history: this.history,
    };
  }
  static fromJSON(data) {
    const model = new SequentialAttentionRecommender({ embeddingDim: data.embeddingDim });
    model.initialize(data.itemIds);
    model.embeddings = EmbeddingTable.fromJSON(data.embeddings);
    model.outputBias = [...data.outputBias];
    model.history = data.history ?? [];
    return model;
  }
}
export function collectCatalog(sequences) {
  const catalog = new Set();
  for (const sequence of sequences) {
    const items = sequence.items ?? sequence;
    for (const itemId of items) {
      catalog.add(String(itemId));
    }
  }
  return [...catalog].sort();
}
export class RepeatConsumptionModel {
  constructor(options = {}) {
    this.decayHalfLife = options.decayHalfLife ?? 7 * 24 * 3600;
    this.repeatWeight = options.repeatWeight ?? 1;
  }
  scoreHistory(history, candidateItemId, now = null) {
    const currentTime = now ?? Math.max(...history.map((entry) => entry.timestamp ?? 0), 0);
    let score = 0;
    for (const entry of history) {
      if (String(entry.itemId) !== String(candidateItemId)) {
        continue;
      }
      const age = Math.max(0, currentTime - (entry.timestamp ?? currentTime));
      const decay = Math.pow(0.5, age / this.decayHalfLife);
      score += this.repeatWeight * decay * (entry.rating ?? 1);
    }
    return score;
  }
  recommend(history, catalog, k = 10, now = null) {
    const ranked = catalog.map((itemId) => ({
      itemId: String(itemId),
      score: this.scoreHistory(history, itemId, now),
    }));
    ranked.sort((a, b) => b.score - a.score);
    return ranked.slice(0, k);
  }
}
export class FPMCLite {
  constructor(options = {}) {
    this.factors = options.factors ?? 16;
    this.learningRate = options.learningRate ?? 0.03;
    this.epochs = options.epochs ?? 12;
    this.seed = options.seed ?? 42;
    this.history = [];
  }
  fitSequences(sequences, userIds = null) {
    const catalog = collectCatalog(sequences);
    this.itemIds = catalog;
    this.itemIndex = new Map(catalog.map((id, index) => [id, index]));
    const users = userIds ?? sequences.map((sequence, index) => sequence.userId ?? `u${index}`);
    this.userIds = [...new Set(users.map(String))];
    this.userIndex = new Map(this.userIds.map((id, index) => [id, index]));
    const rng = new SeededRNG(this.seed + 71);
    this.userEmbeddings = new EmbeddingTable(this.userIds.length, this.factors, this.seed + 72);
    this.itemEmbeddings = new EmbeddingTable(this.itemIds.length, this.factors, this.seed + 73);
    this.transitionEmbeddings = new EmbeddingTable(this.itemIds.length, this.factors, this.seed + 74);
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      let totalLoss = 0;
      let steps = 0;
      sequences.forEach((sequence, sequenceIndex) => {
        const items = (sequence.items ?? sequence).map(String);
        const userId = String(sequence.userId ?? users[sequenceIndex]);
        for (let position = 1; position < items.length; position++) {
          const previous = items[position - 1];
          const positive = items[position];
          let negative = rng.choice(this.itemIds);
          let guard = 0;
          while (negative === positive && guard < 30) {
            negative = rng.choice(this.itemIds);
            guard += 1;
          }
          totalLoss += this.trainTriple(userId, previous, positive, negative);
          steps += 1;
        }
      });
      this.history.push({ epoch, loss: totalLoss / Math.max(1, steps) });
    }
    return this;
  }
  score(userId, previousItemId, candidateItemId) {
    const u = this.userIndex?.get(String(userId));
    const previous = this.itemIndex?.get(String(previousItemId));
    const candidate = this.itemIndex?.get(String(candidateItemId));
    if (candidate === undefined) {
      return 0;
    }
    let score = 0;
    if (u !== undefined) {
      score += dot(this.userEmbeddings.get(u), this.itemEmbeddings.get(candidate));
    }
    if (previous !== undefined) {
      score += dot(this.transitionEmbeddings.get(previous), this.itemEmbeddings.get(candidate));
    }
    return score;
  }
  trainTriple(userId, previousItemId, positiveItemId, negativeItemId) {
    const positiveScore = this.score(userId, previousItemId, positiveItemId);
    const negativeScore = this.score(userId, previousItemId, negativeItemId);
    const diff = clip(positiveScore - negativeScore, -30, 30);
    const coefficient = 1 / (1 + Math.exp(diff));
    const loss = -Math.log(1 / (1 + Math.exp(-diff)) + 1e-12);
    const u = this.userIndex.get(String(userId));
    const previous = this.itemIndex.get(String(previousItemId));
    const positive = this.itemIndex.get(String(positiveItemId));
    const negative = this.itemIndex.get(String(negativeItemId));
    const context = zeros(this.factors);
    if (u !== undefined) {
      const userVector = this.userEmbeddings.get(u);
      for (let d = 0; d < this.factors; d++) {
        context[d] += userVector[d];
      }
    }
    if (previous !== undefined) {
      const transitionVector = this.transitionEmbeddings.get(previous);
      for (let d = 0; d < this.factors; d++) {
        context[d] += transitionVector[d];
      }
    }
    const positiveVector = [...this.itemEmbeddings.get(positive)];
    const negativeVector = [...this.itemEmbeddings.get(negative)];
    const gradPositive = context.map((value) => -coefficient * value);
    const gradNegative = context.map((value) => coefficient * value);
    this.itemEmbeddings.update(positive, gradPositive, this.learningRate, 0.0005);
    this.itemEmbeddings.update(negative, gradNegative, this.learningRate, 0.0005);
    const gradContext = positiveVector.map((value, d) => -coefficient * (value - negativeVector[d]));
    if (u !== undefined) {
      this.userEmbeddings.update(u, gradContext, this.learningRate, 0.0005);
    }
    if (previous !== undefined) {
      this.transitionEmbeddings.update(previous, gradContext, this.learningRate, 0.0005);
    }
    return loss;
  }
  recommend(userId, previousItemId, k = 10) {
    const ranked = this.itemIds.map((itemId) => ({
      itemId,
      score: this.score(userId, previousItemId, itemId),
    }));
    ranked.sort((a, b) => b.score - a.score);
    return ranked.slice(0, k);
  }
}
export function sequenceStatistics(sequences) {
  const lengths = sequences.map((sequence) => (sequence.items ?? sequence).length);
  const catalog = collectCatalog(sequences);
  const transitions = new Map();
  for (const sequence of sequences) {
    const items = (sequence.items ?? sequence).map(String);
    for (let i = 1; i < items.length; i++) {
      const key = `${items[i - 1]}->${items[i]}`;
      transitions.set(key, (transitions.get(key) ?? 0) + 1);
    }
  }
  const topTransitions = [...transitions.entries()]
    .map(([transition, count]) => ({ transition, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);
  return {
    sequences: sequences.length,
    catalogSize: catalog.length,
    avgLength: lengths.length ? lengths.reduce((a, b) => a + b, 0) / lengths.length : 0,
    maxLength: lengths.length ? Math.max(...lengths) : 0,
    uniqueTransitions: transitions.size,
    topTransitions,
  };
}
