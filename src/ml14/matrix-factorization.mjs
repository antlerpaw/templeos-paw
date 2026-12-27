import { SeededRNG } from "./rng.mjs";
import { clip, dot, mean, norm, ridgeSolve, zeros } from "./linalg.mjs";
export class MatrixFactorizationSGD {
  constructor(options = {}) {
    this.factors = options.factors ?? 16;
    this.learningRate = options.learningRate ?? 0.01;
    this.regularization = options.regularization ?? 0.02;
    this.epochs = options.epochs ?? 30;
    this.seed = options.seed ?? 42;
    this.useBias = options.useBias ?? true;
    this.decay = options.decay ?? 0.99;
    this.history = [];
  }
  initialize(store) {
    this.store = store;
    this.userIds = [...store.users.toId];
    this.itemIds = [...store.items.toId];
    this.userIndex = new Map(this.userIds.map((id, index) => [id, index]));
    this.itemIndex = new Map(this.itemIds.map((id, index) => [id, index]));
    const rng = new SeededRNG(this.seed);
    const scaleInit = 0.1;
    this.userFactors = this.userIds.map(() => rng.normalVector(this.factors, 0, scaleInit));
    this.itemFactors = this.itemIds.map(() => rng.normalVector(this.factors, 0, scaleInit));
    this.userBias = zeros(this.userIds.length);
    this.itemBias = zeros(this.itemIds.length);
    this.globalMean = store.globalMean();
    return this;
  }
  predictByIndex(userIndex, itemIndex) {
    let prediction = this.globalMean;
    if (this.useBias) {
      prediction += this.userBias[userIndex] + this.itemBias[itemIndex];
    }
    prediction += dot(this.userFactors[userIndex], this.itemFactors[itemIndex]);
    return prediction;
  }
  predict(userId, itemId) {
    const userIndex = this.userIndex?.get(String(userId));
    const itemIndex = this.itemIndex?.get(String(itemId));
    if (userIndex === undefined && itemIndex === undefined) {
      return this.globalMean ?? 3;
    }
    if (userIndex === undefined) {
      return clip(this.globalMean + this.itemBias[itemIndex], 1, 5);
    }
    if (itemIndex === undefined) {
      return clip(this.globalMean + this.userBias[userIndex], 1, 5);
    }
    return clip(this.predictByIndex(userIndex, itemIndex), 1, 5);
  }
  fit(store, options = {}) {
    this.initialize(store);
    const epochs = options.epochs ?? this.epochs;
    const rng = new SeededRNG(this.seed + 1000);
    let learningRate = this.learningRate;
    const records = store.interactions;
    for (let epoch = 0; epoch < epochs; epoch++) {
      const order = rng.shuffle(records);
      let squaredError = 0;
      for (const record of order) {
        const u = this.userIndex.get(record.userId);
        const i = this.itemIndex.get(record.itemId);
        const prediction = this.predictByIndex(u, i);
        const error = record.rating - prediction;
        squaredError += error * error;
        if (this.useBias) {
          this.userBias[u] += learningRate * (error - this.regularization * this.userBias[u]);
          this.itemBias[i] += learningRate * (error - this.regularization * this.itemBias[i]);
        }
        const userVector = this.userFactors[u];
        const itemVector = this.itemFactors[i];
        for (let f = 0; f < this.factors; f++) {
          const userValue = userVector[f];
          const itemValue = itemVector[f];
          userVector[f] += learningRate * (error * itemValue - this.regularization * userValue);
          itemVector[f] += learningRate * (error * userValue - this.regularization * itemValue);
        }
      }
      const rmseValue = Math.sqrt(squaredError / Math.max(1, records.length));
      this.history.push({ epoch, rmse: rmseValue, learningRate });
      learningRate *= this.decay;
    }
    return this;
  }
  recommend(userId, k = 10, excludeSeen = true) {
    const seen = excludeSeen && this.store ? this.store.userItemSet(userId) : new Set();
    const ranked = [];
    for (const itemId of this.itemIds) {
      if (seen.has(itemId)) {
        continue;
      }
      ranked.push({ itemId, score: this.predict(userId, itemId) });
    }
    ranked.sort((a, b) => b.score - a.score || a.itemId.localeCompare(b.itemId));
    return ranked.slice(0, k);
  }
  similarItems(itemId, k = 10) {
    const targetIndex = this.itemIndex?.get(String(itemId));
    if (targetIndex === undefined) {
      return [];
    }
    const target = this.itemFactors[targetIndex];
    const targetNorm = norm(target);
    const ranked = [];
    for (let i = 0; i < this.itemIds.length; i++) {
      if (i === targetIndex) {
        continue;
      }
      const denom = targetNorm * norm(this.itemFactors[i]);
      const similarity = denom === 0 ? 0 : dot(target, this.itemFactors[i]) / denom;
      ranked.push({ itemId: this.itemIds[i], similarity });
    }
    ranked.sort((a, b) => b.similarity - a.similarity);
    return ranked.slice(0, k);
  }
  userVector(userId) {
    const index = this.userIndex?.get(String(userId));
    return index === undefined ? null : [...this.userFactors[index]];
  }
  itemVector(itemId) {
    const index = this.itemIndex?.get(String(itemId));
    return index === undefined ? null : [...this.itemFactors[index]];
  }
  foldInUser(ratings, iterations = 50, learningRate = 0.05) {
    const rng = new SeededRNG(this.seed + 77);
    const vector = rng.normalVector(this.factors, 0, 0.05);
    let bias = 0;
    for (let iter = 0; iter < iterations; iter++) {
      for (const entry of ratings) {
        const itemIndex = this.itemIndex.get(String(entry.itemId));
        if (itemIndex === undefined) {
          continue;
        }
        let prediction = this.globalMean + bias + this.itemBias[itemIndex];
        prediction += dot(vector, this.itemFactors[itemIndex]);
        const error = entry.rating - prediction;
        bias += learningRate * (error - this.regularization * bias);
        for (let f = 0; f < this.factors; f++) {
          vector[f] += learningRate * (error * this.itemFactors[itemIndex][f] - this.regularization * vector[f]);
        }
      }
    }
    return { vector, bias };
  }
  recommendForVector(vector, bias, k = 10, exclude = new Set()) {
    const ranked = [];
    for (let i = 0; i < this.itemIds.length; i++) {
      if (exclude.has(this.itemIds[i])) {
        continue;
      }
      let score = this.globalMean + bias + this.itemBias[i];
      score += dot(vector, this.itemFactors[i]);
      ranked.push({ itemId: this.itemIds[i], score: clip(score, 1, 5) });
    }
    ranked.sort((a, b) => b.score - a.score);
    return ranked.slice(0, k);
  }
  toJSON() {
    return {
      type: "MatrixFactorizationSGD",
      factors: this.factors,
      globalMean: this.globalMean,
      userIds: this.userIds,
      itemIds: this.itemIds,
      userFactors: this.userFactors,
      itemFactors: this.itemFactors,
      userBias: this.userBias,
      itemBias: this.itemBias,
      history: this.history,
    };
  }
  static fromJSON(data) {
    const model = new MatrixFactorizationSGD({ factors: data.factors });
    model.globalMean = data.globalMean;
    model.userIds = data.userIds;
    model.itemIds = data.itemIds;
    model.userIndex = new Map(model.userIds.map((id, index) => [id, index]));
    model.itemIndex = new Map(model.itemIds.map((id, index) => [id, index]));
    model.userFactors = data.userFactors;
    model.itemFactors = data.itemFactors;
    model.userBias = data.userBias;
    model.itemBias = data.itemBias;
    model.history = data.history ?? [];
    return model;
  }
}
export class MatrixFactorizationALS {
  constructor(options = {}) {
    this.factors = options.factors ?? 16;
    this.regularization = options.regularization ?? 0.1;
    this.iterations = options.iterations ?? 15;
    this.seed = options.seed ?? 42;
    this.history = [];
  }
  initialize(store) {
    this.store = store;
    this.userIds = [...store.users.toId];
    this.itemIds = [...store.items.toId];
    this.userIndex = new Map(this.userIds.map((id, index) => [id, index]));
    this.itemIndex = new Map(this.itemIds.map((id, index) => [id, index]));
    const rng = new SeededRNG(this.seed);
    this.userFactors = this.userIds.map(() => rng.normalVector(this.factors, 0, 0.1));
    this.itemFactors = this.itemIds.map(() => rng.normalVector(this.factors, 0, 0.1));
    this.userBias = zeros(this.userIds.length);
    this.itemBias = zeros(this.itemIds.length);
    this.globalMean = store.globalMean();
    this.byUser = new Map();
    this.byItem = new Map();
    for (const record of store.interactions) {
      if (!this.byUser.has(record.userId)) {
        this.byUser.set(record.userId, []);
      }
      if (!this.byItem.has(record.itemId)) {
        this.byItem.set(record.itemId, []);
      }
      this.byUser.get(record.userId).push(record);
      this.byItem.get(record.itemId).push(record);
    }
    return this;
  }
  solveFactor(entries, otherFactors, otherBias, ownBias) {
    const size = this.factors;
    const matrix = Array.from({ length: size }, () => zeros(size));
    const rhs = zeros(size);
    for (const entry of entries) {
      const other = otherFactors[entry.otherIndex];
      const target = entry.rating - this.globalMean - otherBias[entry.otherIndex] - ownBias;
      for (let a = 0; a < size; a++) {
        rhs[a] += other[a] * target;
        for (let b = 0; b < size; b++) {
          matrix[a][b] += other[a] * other[b];
        }
      }
    }
    return ridgeSolve(matrix, rhs, this.regularization * Math.max(1, entries.length));
  }
  updateBias(entries, ownFactors, otherFactors, otherBias) {
    if (entries.length === 0) {
      return 0;
    }
    let sum = 0;
    for (const entry of entries) {
      const residual = entry.rating - this.globalMean - otherBias[entry.otherIndex];
      sum += residual - dot(ownFactors, otherFactors[entry.otherIndex]);
    }
    return sum / (entries.length + this.regularization * 10);
  }
  fit(store, options = {}) {
    this.initialize(store);
    const iterations = options.iterations ?? this.iterations;
    for (let iteration = 0; iteration < iterations; iteration++) {
      for (let u = 0; u < this.userIds.length; u++) {
        const records = this.byUser.get(this.userIds[u]) ?? [];
        const entries = records.map((record) => ({
          otherIndex: this.itemIndex.get(record.itemId),
          rating: record.rating,
        }));
        if (entries.length > 0) {
          this.userFactors[u] = this.solveFactor(entries, this.itemFactors, this.itemBias, this.userBias[u]);
          this.userBias[u] = this.updateBias(entries, this.userFactors[u], this.itemFactors, this.itemBias);
        }
      }
      for (let i = 0; i < this.itemIds.length; i++) {
        const records = this.byItem.get(this.itemIds[i]) ?? [];
        const entries = records.map((record) => ({
          otherIndex: this.userIndex.get(record.userId),
          rating: record.rating,
        }));
        if (entries.length > 0) {
          this.itemFactors[i] = this.solveFactor(entries, this.userFactors, this.userBias, this.itemBias[i]);
          this.itemBias[i] = this.updateBias(entries, this.itemFactors[i], this.userFactors, this.userBias);
        }
      }
      let squaredError = 0;
      for (const record of store.interactions) {
        const prediction = this.predict(record.userId, record.itemId);
        squaredError += (record.rating - prediction) * (record.rating - prediction);
      }
      this.history.push({
        iteration,
        rmse: Math.sqrt(squaredError / Math.max(1, store.interactions.length)),
      });
    }
    return this;
  }
  predict(userId, itemId) {
    const u = this.userIndex?.get(String(userId));
    const i = this.itemIndex?.get(String(itemId));
    if (u === undefined || i === undefined) {
      return clip(this.globalMean ?? 3, 1, 5);
    }
    let prediction = this.globalMean + this.userBias[u] + this.itemBias[i];
    prediction += dot(this.userFactors[u], this.itemFactors[i]);
    return clip(prediction, 1, 5);
  }
  recommend(userId, k = 10, excludeSeen = true) {
    const seen = excludeSeen && this.store ? this.store.userItemSet(userId) : new Set();
    const ranked = this.itemIds
      .filter((itemId) => !seen.has(itemId))
      .map((itemId) => ({ itemId, score: this.predict(userId, itemId) }));
    ranked.sort((a, b) => b.score - a.score || a.itemId.localeCompare(b.itemId));
    return ranked.slice(0, k);
  }
  toJSON() {
    return {
      type: "MatrixFactorizationALS",
      factors: this.factors,
      globalMean: this.globalMean,
      userIds: this.userIds,
      itemIds: this.itemIds,
      userFactors: this.userFactors,
      itemFactors: this.itemFactors,
      userBias: this.userBias,
      itemBias: this.itemBias,
      history: this.history,
    };
  }
  static fromJSON(data) {
    const model = new MatrixFactorizationALS({ factors: data.factors });
    model.globalMean = data.globalMean;
    model.userIds = data.userIds;
    model.itemIds = data.itemIds;
    model.userIndex = new Map(model.userIds.map((id, index) => [id, index]));
    model.itemIndex = new Map(model.itemIds.map((id, index) => [id, index]));
    model.userFactors = data.userFactors;
    model.itemFactors = data.itemFactors;
    model.userBias = data.userBias;
    model.itemBias = data.itemBias;
    model.history = data.history ?? [];
    return model;
  }
}
export class ImplicitALS {
  constructor(options = {}) {
    this.factors = options.factors ?? 16;
    this.regularization = options.regularization ?? 0.1;
    this.alpha = options.alpha ?? 15;
    this.iterations = options.iterations ?? 12;
    this.seed = options.seed ?? 42;
    this.history = [];
  }
  fit(store) {
    this.store = store;
    this.userIds = [...store.users.toId];
    this.itemIds = [...store.items.toId];
    this.userIndex = new Map(this.userIds.map((id, index) => [id, index]));
    this.itemIndex = new Map(this.itemIds.map((id, index) => [id, index]));
    const rng = new SeededRNG(this.seed);
    this.userFactors = this.userIds.map(() => rng.normalVector(this.factors, 0, 0.1));
    this.itemFactors = this.itemIds.map(() => rng.normalVector(this.factors, 0, 0.1));
    const userItems = new Map();
    const itemUsers = new Map();
    for (const record of store.interactions) {
      if (!userItems.has(record.userId)) {
        userItems.set(record.userId, new Map());
      }
      if (!itemUsers.has(record.itemId)) {
        itemUsers.set(record.itemId, new Map());
      }
      const confidence = 1 + this.alpha * Math.max(0, record.rating);
      userItems.get(record.userId).set(record.itemId, confidence);
      itemUsers.get(record.itemId).set(record.userId, confidence);
    }
    for (let iteration = 0; iteration < this.iterations; iteration++) {
      this.updateSide(this.userIds, userItems, this.itemIndex, this.itemFactors, this.userFactors);
      this.updateSide(this.itemIds, itemUsers, this.userIndex, this.userFactors, this.itemFactors);
      this.history.push({ iteration });
    }
    return this;
  }
  gramMatrix(factors) {
    const size = this.factors;
    const gram = Array.from({ length: size }, () => zeros(size));
    for (const vector of factors) {
      for (let a = 0; a < size; a++) {
        for (let b = 0; b < size; b++) {
          gram[a][b] += vector[a] * vector[b];
        }
      }
    }
    return gram;
  }
  updateSide(ids, preferenceMap, otherIndex, otherFactors, targetFactors) {
    const gram = this.gramMatrix(otherFactors);
    for (let index = 0; index < ids.length; index++) {
      const preferences = preferenceMap.get(ids[index]) ?? new Map();
      const matrix = gram.map((row) => [...row]);
      const rhs = zeros(this.factors);
      for (const [otherId, confidence] of preferences.entries()) {
        const otherVector = otherFactors[otherIndex.get(otherId)];
        const extra = confidence - 1;
        for (let a = 0; a < this.factors; a++) {
          rhs[a] += confidence * otherVector[a];
          for (let b = 0; b < this.factors; b++) {
            matrix[a][b] += extra * otherVector[a] * otherVector[b];
          }
        }
      }
      targetFactors[index] = ridgeSolve(matrix, rhs, this.regularization);
    }
  }
  score(userId, itemId) {
    const u = this.userIndex?.get(String(userId));
    const i = this.itemIndex?.get(String(itemId));
    if (u === undefined || i === undefined) {
      return 0;
    }
    return dot(this.userFactors[u], this.itemFactors[i]);
  }
  recommend(userId, k = 10, excludeSeen = true) {
    const seen = excludeSeen && this.store ? this.store.userItemSet(userId) : new Set();
    const ranked = this.itemIds
      .filter((itemId) => !seen.has(itemId))
      .map((itemId) => ({ itemId, score: this.score(userId, itemId) }));
    ranked.sort((a, b) => b.score - a.score);
    return ranked.slice(0, k);
  }
}
export class BPRMatrixFactorization {
  constructor(options = {}) {
    this.factors = options.factors ?? 16;
    this.learningRate = options.learningRate ?? 0.05;
    this.regularization = options.regularization ?? 0.01;
    this.epochs = options.epochs ?? 30;
    this.seed = options.seed ?? 42;
    this.history = [];
  }
  fit(store, triples = null) {
    this.store = store;
    this.userIds = [...store.users.toId];
    this.itemIds = [...store.items.toId];
    this.userIndex = new Map(this.userIds.map((id, index) => [id, index]));
    this.itemIndex = new Map(this.itemIds.map((id, index) => [id, index]));
    const rng = new SeededRNG(this.seed);
    this.userFactors = this.userIds.map(() => rng.normalVector(this.factors, 0, 0.1));
    this.itemFactors = this.itemIds.map(() => rng.normalVector(this.factors, 0, 0.1));
    this.itemBias = zeros(this.itemIds.length);
    const trainingTriples = triples ?? this.buildTriples(store, rng);
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      const order = rng.shuffle(trainingTriples);
      let totalLoss = 0;
      let correct = 0;
      for (const triple of order) {
        const u = this.userIndex.get(String(triple.userId));
        const pos = this.itemIndex.get(String(triple.positiveItemId));
        const neg = this.itemIndex.get(String(triple.negativeItemId));
        if (u === undefined || pos === undefined || neg === undefined) {
          continue;
        }
        const diff = this.scoreByIndex(u, pos) - this.scoreByIndex(u, neg);
        const sigmoidNeg = 1 / (1 + Math.exp(clip(diff, -30, 30)));
        totalLoss += -Math.log(1 / (1 + Math.exp(-clip(diff, -30, 30))) + 1e-12);
        if (diff > 0) {
          correct += 1;
        }
        this.itemBias[pos] += this.learningRate * (sigmoidNeg - this.regularization * this.itemBias[pos]);
        this.itemBias[neg] += this.learningRate * (-sigmoidNeg - this.regularization * this.itemBias[neg]);
        for (let f = 0; f < this.factors; f++) {
          const userValue = this.userFactors[u][f];
          const posValue = this.itemFactors[pos][f];
          const negValue = this.itemFactors[neg][f];
          this.userFactors[u][f] += this.learningRate * (sigmoidNeg * (posValue - negValue) - this.regularization * userValue);
          this.itemFactors[pos][f] += this.learningRate * (sigmoidNeg * userValue - this.regularization * posValue);
          this.itemFactors[neg][f] += this.learningRate * (-sigmoidNeg * userValue - this.regularization * negValue);
        }
      }
      this.history.push({
        epoch,
        loss: totalLoss / Math.max(1, order.length),
        pairwiseAccuracy: correct / Math.max(1, order.length),
      });
    }
    return this;
  }
  buildTriples(store, rng) {
    const triples = [];
    for (const record of store.interactions) {
      const seen = store.userItemSet(record.userId);
      let negative = rng.choice(this.itemIds);
      let guard = 0;
      while (seen.has(negative) && guard < 50) {
        negative = rng.choice(this.itemIds);
        guard += 1;
      }
      triples.push({ userId: record.userId, positiveItemId: record.itemId, negativeItemId: negative });
    }
    return triples;
  }
  scoreByIndex(userIndex, itemIndex) {
    return this.itemBias[itemIndex] + dot(this.userFactors[userIndex], this.itemFactors[itemIndex]);
  }
  score(userId, itemId) {
    const u = this.userIndex?.get(String(userId));
    const i = this.itemIndex?.get(String(itemId));
    if (u === undefined || i === undefined) {
      return 0;
    }
    return this.scoreByIndex(u, i);
  }
  recommend(userId, k = 10, excludeSeen = true) {
    const seen = excludeSeen && this.store ? this.store.userItemSet(userId) : new Set();
    const ranked = this.itemIds
      .filter((itemId) => !seen.has(itemId))
      .map((itemId) => ({ itemId, score: this.score(userId, itemId) }));
    ranked.sort((a, b) => b.score - a.score);
    return ranked.slice(0, k);
  }
}
export function factorStatistics(model) {
  const userNorms = (model.userFactors ?? []).map((vector) => norm(vector));
  const itemNorms = (model.itemFactors ?? []).map((vector) => norm(vector));
  return {
    userNormMean: mean(userNorms),
    itemNormMean: mean(itemNorms),
    userNormMax: userNorms.length ? Math.max(...userNorms) : 0,
    itemNormMax: itemNorms.length ? Math.max(...itemNorms) : 0,
  };
}
