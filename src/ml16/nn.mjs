import { Rng, clip } from "./rng.mjs";
import { activations, heScale, xavierScale } from "./linalg.mjs";
export class Adam {
  constructor(lr = 0.001, beta1 = 0.9, beta2 = 0.999, eps = 1e-8) {
    this.lr = lr; this.beta1 = beta1; this.beta2 = beta2; this.eps = eps; this.t = 0;
    this.m = new Map(); this.v = new Map();
  }
  step(params, grads) {
    this.t++;
    for (let p = 0; p < params.length; p++) {
      if (!this.m.has(p)) {
        this.m.set(p, params[p].map((row) => row.map(() => 0)));
        this.v.set(p, params[p].map((row) => row.map(() => 0)));
      }
      const m = this.m.get(p); const v = this.v.get(p);
      for (let i = 0; i < params[p].length; i++) {
        for (let j = 0; j < params[p][i].length; j++) {
          const g = grads[p][i][j];
          m[i][j] = this.beta1 * m[i][j] + (1 - this.beta1) * g;
          v[i][j] = this.beta2 * v[i][j] + (1 - this.beta2) * g * g;
          const mHat = m[i][j] / (1 - this.beta1 ** this.t);
          const vHat = v[i][j] / (1 - this.beta2 ** this.t);
          params[p][i][j] -= this.lr * mHat / (Math.sqrt(vHat) + this.eps);
        }
      }
    }
  }
  toJSON() { return { lr: this.lr, beta1: this.beta1, beta2: this.beta2, t: this.t }; }
}
export class SGD {
  constructor(lr = 0.01, momentum = 0) { this.lr = lr; this.momentum = momentum; this.velocity = new Map(); }
  step(params, grads) {
    for (let p = 0; p < params.length; p++) {
      if (!this.velocity.has(p)) this.velocity.set(p, params[p].map((row) => row.map(() => 0)));
      const vel = this.velocity.get(p);
      for (let i = 0; i < params[p].length; i++) {
        for (let j = 0; j < params[p][i].length; j++) {
          vel[i][j] = this.momentum * vel[i][j] - this.lr * grads[p][i][j];
          params[p][i][j] += vel[i][j];
        }
      }
    }
  }
}
export class MLP {
  constructor(opts = {}) {
    this.sizes = opts.sizes;
    if (!this.sizes || this.sizes.length < 2) throw new RangeError("sizes required");
    this.activationName = opts.activation ?? "relu";
    this.outputActivation = opts.outputActivation ?? "identity";
    this.rng = new Rng(opts.seed ?? 1);
    this.weights = [];
    this.biases = [];
    for (let l = 0; l < this.sizes.length - 1; l++) {
      const fanIn = this.sizes[l];
      const fanOut = this.sizes[l + 1];
      const scale = this.activationName === "relu" ? heScale(fanIn) : xavierScale(fanIn, fanOut);
      const w = Array.from({ length: fanOut }, () =>
        Array.from({ length: fanIn }, () => this.rng.gaussian(0, scale)));
      this.weights.push(w);
      this.biases.push(new Array(fanOut).fill(0));
    }
    const lr = opts.lr ?? 0.001;
    this.optimizer = opts.optimizer === "sgd" ? new SGD(lr, opts.momentum ?? 0.9) : new Adam(lr);
    this.weightDecay = opts.weightDecay ?? 0;
  }
  paramArrays() {
    const params = [];
    for (let l = 0; l < this.weights.length; l++) {
      params.push(this.weights[l]);
      params.push(this.biases[l].map((b) => [b]));
    }
    return params;
  }
  forward(input, cache = null) {
    let current = [...input];
    const activationsCache = cache ? [current] : null;
    const preActivations = cache ? [] : null;
    for (let l = 0; l < this.weights.length; l++) {
      const isLast = l === this.weights.length - 1;
      const act = activations[isLast ? this.outputActivation : this.activationName];
      const W = this.weights[l];
      const z = new Array(W.length);
      const next = new Array(W.length);
      for (let i = 0; i < W.length; i++) {
        let sum = this.biases[l][i];
        const row = W[i];
        for (let j = 0; j < row.length; j++) sum += row[j] * current[j];
        z[i] = sum;
        next[i] = act.f(sum);
      }
      if (cache) { preActivations.push(z); activationsCache.push(next); }
      current = next;
    }
    if (cache) { cache.activations = activationsCache; cache.preActivations = preActivations; }
    return current;
  }
  predict(input) { return this.forward(input); }
  backward(cache, outputGrad) {
    const gradWeights = this.weights.map((w) => w.map((row) => row.map(() => 0)));
    const gradBiases = this.biases.map((b) => b.map(() => 0));
    let delta = [...outputGrad];
    for (let l = this.weights.length - 1; l >= 0; l--) {
      const isLast = l === this.weights.length - 1;
      const actName = isLast ? this.outputActivation : this.activationName;
      const act = activations[actName];
      const z = cache.preActivations[l];
      delta = delta.map((d, i) => d * act.d(z[i]));
      const prev = cache.activations[l];
      for (let i = 0; i < this.weights[l].length; i++) {
        gradBiases[l][i] = delta[i];
        for (let j = 0; j < this.weights[l][i].length; j++) {
          gradWeights[l][i][j] = delta[i] * prev[j] + this.weightDecay * this.weights[l][i][j];
        }
      }
      if (l > 0) {
        const nextDelta = new Array(prev.length).fill(0);
        for (let j = 0; j < prev.length; j++) {
          let s = 0;
          for (let i = 0; i < this.weights[l].length; i++) s += this.weights[l][i][j] * delta[i];
          nextDelta[j] = s;
        }
        delta = nextDelta;
      }
    }
    return { gradWeights, gradBiases, inputGrad: delta };
  }
  zeroGrads() {
    return {
      gradWeights: this.weights.map((w) => w.map((row) => row.map(() => 0))),
      gradBiases: this.biases.map((b) => b.map(() => 0)),
    };
  }
  accumulateGrads(target, gradWeights, gradBiases, scaleFactor = 1) {
    for (let l = 0; l < target.gradWeights.length; l++) {
      for (let i = 0; i < target.gradWeights[l].length; i++) {
        target.gradBiases[l][i] += scaleFactor * gradBiases[l][i];
        const tRow = target.gradWeights[l][i];
        const gRow = gradWeights[l][i];
        for (let j = 0; j < tRow.length; j++) tRow[j] += scaleFactor * gRow[j];
      }
    }
    return target;
  }
  applyGrads(gradWeights, gradBiases, gradClip = null) {
    if (gradClip) {
      let normSq = 0;
      for (const gw of gradWeights) for (const row of gw) for (const g of row) normSq += g * g;
      for (const gb of gradBiases) for (const g of gb) normSq += g * g;
      const norm = Math.sqrt(normSq);
      if (norm > gradClip) {
        const factor = gradClip / norm;
        for (const gw of gradWeights) for (const row of gw) for (let j = 0; j < row.length; j++) row[j] *= factor;
        for (const gb of gradBiases) for (let j = 0; j < gb.length; j++) gb[j] *= factor;
      }
    }
    const lr = this.optimizer.lr;
    if (this.optimizer instanceof SGD) {
      if (!this._sgdVelocity) this._sgdVelocity = this.zeroGrads();
      const vel = this._sgdVelocity;
      const momentum = this.optimizer.momentum;
      for (let l = 0; l < this.weights.length; l++) {
        for (let i = 0; i < this.weights[l].length; i++) {
          vel.gradBiases[l][i] = momentum * vel.gradBiases[l][i] - lr * gradBiases[l][i];
          this.biases[l][i] += vel.gradBiases[l][i];
          for (let j = 0; j < this.weights[l][i].length; j++) {
            vel.gradWeights[l][i][j] = momentum * vel.gradWeights[l][i][j] - lr * gradWeights[l][i][j];
            this.weights[l][i][j] += vel.gradWeights[l][i][j];
          }
        }
      }
      return;
    }
    if (!this._adamState) {
      this._adamState = { t: 0, m: this.zeroGrads(), v: this.zeroGrads() };
    }
    const state = this._adamState;
    state.t++;
    const { beta1, beta2, eps } = this.optimizer;
    const biasCorr1 = 1 - beta1 ** state.t;
    const biasCorr2 = 1 - beta2 ** state.t;
    for (let l = 0; l < this.weights.length; l++) {
      for (let i = 0; i < this.weights[l].length; i++) {
        const gb = gradBiases[l][i];
        state.m.gradBiases[l][i] = beta1 * state.m.gradBiases[l][i] + (1 - beta1) * gb;
        state.v.gradBiases[l][i] = beta2 * state.v.gradBiases[l][i] + (1 - beta2) * gb * gb;
        this.biases[l][i] -= lr * (state.m.gradBiases[l][i] / biasCorr1) / (Math.sqrt(state.v.gradBiases[l][i] / biasCorr2) + eps);
        for (let j = 0; j < this.weights[l][i].length; j++) {
          const g = gradWeights[l][i][j];
          state.m.gradWeights[l][i][j] = beta1 * state.m.gradWeights[l][i][j] + (1 - beta1) * g;
          state.v.gradWeights[l][i][j] = beta2 * state.v.gradWeights[l][i][j] + (1 - beta2) * g * g;
          this.weights[l][i][j] -= lr * (state.m.gradWeights[l][i][j] / biasCorr1) / (Math.sqrt(state.v.gradWeights[l][i][j] / biasCorr2) + eps);
        }
      }
    }
  }
  trainSample(input, target, lossType = "mse") {
    const cache = {};
    const output = this.forward(input, cache);
    let loss = 0;
    const grad = output.map((o, i) => {
      const err = o - target[i];
      if (lossType === "huber") {
        const a = Math.abs(err);
        loss += a <= 1 ? 0.5 * err * err : a - 0.5;
        return clip(err, -1, 1);
      }
      loss += 0.5 * err * err;
      return err;
    });
    const { gradWeights, gradBiases } = this.backward(cache, grad);
    this.applyGrads(gradWeights, gradBiases, 10);
    return loss;
  }
  trainBatch(inputs, targets, lossType = "huber") {
    const n = inputs.length;
    if (!n) return 0;
    const totalGW = this.weights.map((w) => w.map((row) => row.map(() => 0)));
    const totalGB = this.biases.map((b) => b.map(() => 0));
    let totalLoss = 0;
    for (let k = 0; k < n; k++) {
      const cache = {};
      const output = this.forward(inputs[k], cache);
      const grad = output.map((o, i) => {
        const err = o - targets[k][i];
        if (lossType === "huber") {
          const a = Math.abs(err);
          totalLoss += a <= 1 ? 0.5 * err * err : a - 0.5;
          return clip(err, -1, 1) / n;
        }
        totalLoss += 0.5 * err * err;
        return err / n;
      });
      const { gradWeights, gradBiases } = this.backward(cache, grad);
      for (let l = 0; l < totalGW.length; l++) {
        for (let i = 0; i < totalGW[l].length; i++) {
          totalGB[l][i] += gradBiases[l][i];
          for (let j = 0; j < totalGW[l][i].length; j++) totalGW[l][i][j] += gradWeights[l][i][j];
        }
      }
    }
    this.applyGrads(totalGW, totalGB, 10);
    return totalLoss / n;
  }
  trainMaskedBatch(inputs, actions, targets, lossType = "huber") {
    const n = inputs.length;
    if (!n) return 0;
    const total = this.zeroGrads();
    let totalLoss = 0;
    for (let k = 0; k < n; k++) {
      const cache = {};
      const output = this.forward(inputs[k], cache);
      const grad = new Array(output.length).fill(0);
      const err = output[actions[k]] - targets[k];
      if (lossType === "huber") {
        const a = Math.abs(err);
        totalLoss += a <= 1 ? 0.5 * err * err : a - 0.5;
        grad[actions[k]] = clip(err, -1, 1) / n;
      } else {
        totalLoss += 0.5 * err * err;
        grad[actions[k]] = err / n;
      }
      const { gradWeights, gradBiases } = this.backward(cache, grad);
      this.accumulateGrads(total, gradWeights, gradBiases);
    }
    this.applyGrads(total.gradWeights, total.gradBiases, 10);
    return totalLoss / n;
  }
  clone() {
    const copy = new MLP({ sizes: this.sizes, activation: this.activationName, outputActivation: this.outputActivation, seed: 1, lr: this.optimizer.lr });
    copy.copyFrom(this);
    return copy;
  }
  copyFrom(other) {
    this.weights = other.weights.map((w) => w.map((row) => [...row]));
    this.biases = other.biases.map((b) => [...b]);
    this._adamState = null;
    this._sgdVelocity = null;
    return this;
  }
  softUpdateFrom(other, tau) {
    for (let l = 0; l < this.weights.length; l++) {
      for (let i = 0; i < this.weights[l].length; i++) {
        this.biases[l][i] = tau * other.biases[l][i] + (1 - tau) * this.biases[l][i];
        for (let j = 0; j < this.weights[l][i].length; j++) {
          this.weights[l][i][j] = tau * other.weights[l][i][j] + (1 - tau) * this.weights[l][i][j];
        }
      }
    }
    return this;
  }
  parameterCount() {
    let n = 0;
    for (let l = 0; l < this.weights.length; l++) n += this.weights[l].length * this.weights[l][0].length + this.biases[l].length;
    return n;
  }
  toJSON() {
    return { sizes: this.sizes, activation: this.activationName, outputActivation: this.outputActivation, weights: this.weights, biases: this.biases };
  }
  static fromJSON(j, opts = {}) {
    const net = new MLP({ sizes: j.sizes, activation: j.activation, outputActivation: j.outputActivation, ...opts });
    net.weights = j.weights.map((w) => w.map((row) => [...row]));
    net.biases = j.biases.map((b) => [...b]);
    return net;
  }
}
export class ReplayBuffer {
  constructor(capacity = 10000, seed = 1) {
    this.capacity = capacity;
    this.buffer = [];
    this.position = 0;
    this.rng = new Rng(seed);
  }
  push(transition) {
    if (this.buffer.length < this.capacity) this.buffer.push(transition);
    else this.buffer[this.position] = transition;
    this.position = (this.position + 1) % this.capacity;
    return this;
  }
  pushAll(transitions) { for (const t of transitions) this.push(t); return this; }
  size() { return this.buffer.length; }
  sample(batchSize) {
    if (!this.buffer.length) return [];
    return Array.from({ length: Math.min(batchSize, this.buffer.length) }, () => this.rng.choice(this.buffer));
  }
  sampleIndices(batchSize) {
    return Array.from({ length: Math.min(batchSize, this.buffer.length) }, () => this.rng.int(this.buffer.length));
  }
  clear() { this.buffer = []; this.position = 0; }
  toJSON() { return { capacity: this.capacity, buffer: this.buffer }; }
}
export class PrioritizedReplayBuffer {
  constructor(capacity = 10000, opts = {}) {
    this.capacity = capacity;
    this.alpha = opts.alpha ?? 0.6;
    this.beta = opts.beta ?? 0.4;
    this.betaIncrement = opts.betaIncrement ?? 0.001;
    this.eps = opts.eps ?? 1e-6;
    this.buffer = [];
    this.priorities = [];
    this.position = 0;
    this.rng = new Rng(opts.seed ?? 1);
    this.maxPriority = 1;
  }
  push(transition, priority = this.maxPriority) {
    if (this.buffer.length < this.capacity) {
      this.buffer.push(transition);
      this.priorities.push(priority);
    } else {
      this.buffer[this.position] = transition;
      this.priorities[this.position] = priority;
    }
    this.position = (this.position + 1) % this.capacity;
    this.maxPriority = Math.max(this.maxPriority, priority);
    return this;
  }
  size() { return this.buffer.length; }
  probabilities() {
    const scaled = this.priorities.map((p) => Math.pow(p + this.eps, this.alpha));
    const total = scaled.reduce((s, x) => s + x, 0);
    return scaled.map((x) => x / total);
  }
  sample(batchSize) {
    const probs = this.probabilities();
    const indices = [];
    const batch = [];
    const weights = [];
    const n = this.buffer.length;
    for (let i = 0; i < Math.min(batchSize, n); i++) {
      const idx = this.rng.weightedIndex(probs);
      indices.push(idx);
      batch.push(this.buffer[idx]);
      weights.push(Math.pow(n * probs[idx], -this.beta));
    }
    const maxW = Math.max(...weights, 1e-12);
    this.beta = Math.min(1, this.beta + this.betaIncrement);
    return { batch, indices, weights: weights.map((w) => w / maxW) };
  }
  updatePriorities(indices, tdErrors) {
    for (let i = 0; i < indices.length; i++) {
      const p = Math.abs(tdErrors[i]) + this.eps;
      this.priorities[indices[i]] = p;
      this.maxPriority = Math.max(this.maxPriority, p);
    }
  }
}
export class NStepBuffer {
  constructor(n = 3, gamma = 0.99) { this.n = n; this.gamma = gamma; this.queue = []; }
  push(transition) {
    this.queue.push(transition);
    const ready = [];
    if (this.queue.length >= this.n || transition.done) {
      while (this.queue.length && (this.queue.length >= this.n || transition.done)) {
        ready.push(this.makeTransition());
        this.queue.shift();
        if (!transition.done) break;
      }
    }
    return ready;
  }
  makeTransition() {
    let reward = 0;
    let discount = 1;
    let last = this.queue[0];
    for (let i = 0; i < Math.min(this.n, this.queue.length); i++) {
      reward += discount * this.queue[i].reward;
      discount *= this.gamma;
      last = this.queue[i];
      if (this.queue[i].done) break;
    }
    return {
      state: this.queue[0].state, action: this.queue[0].action,
      reward, nextState: last.nextState, done: last.done, discount,
    };
  }
  flush() {
    const ready = [];
    while (this.queue.length) { ready.push(this.makeTransition()); this.queue.shift(); }
    return ready;
  }
}
