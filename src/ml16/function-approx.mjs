import { Rng, epsilonGreedyAction, argmax, clip } from "./rng.mjs";
import { dot, zeros, discretize } from "./linalg.mjs";
export class TileCoder {
  constructor(opts = {}) {
    this.numTilings = opts.numTilings ?? 8;
    this.tilesPerDim = opts.tilesPerDim ?? [8, 8];
    this.lows = opts.lows;
    this.highs = opts.highs;
    this.rng = new Rng(opts.seed ?? 1);
    this.offsets = Array.from({ length: this.numTilings }, () =>
      this.tilesPerDim.map(() => this.rng.float(0, 1)));
    let size = this.numTilings;
    for (const t of this.tilesPerDim) size *= (t + 1);
    this.featureCount = size;
  }
  activeTiles(obs) {
    const tiles = [];
    const dim = this.tilesPerDim.length;
    const strides = [];
    let stride = 1;
    for (let d = dim - 1; d >= 0; d--) { strides[d] = stride; stride *= (this.tilesPerDim[d] + 1); }
    const tilingStride = stride;
    for (let t = 0; t < this.numTilings; t++) {
      let index = t * tilingStride;
      for (let d = 0; d < dim; d++) {
        const range = this.highs[d] - this.lows[d];
        const scaled = (obs[d] - this.lows[d]) / range * this.tilesPerDim[d];
        const offset = this.offsets[t][d] * (2 * d + 1) / this.numTilings;
        const tile = clip(Math.floor(scaled + offset), 0, this.tilesPerDim[d]);
        index += tile * strides[d];
      }
      tiles.push(index);
    }
    return tiles;
  }
  features(obs) {
    const v = zeros(this.featureCount);
    for (const idx of this.activeTiles(obs)) v[idx] = 1 / this.numTilings;
    return v;
  }
}
export class RBFFeatures {
  constructor(opts = {}) {
    this.centers = opts.centers;
    this.widths = opts.widths ?? this.centers.map(() => opts.width ?? 1);
    this.featureCount = this.centers.length + 1;
  }
  static grid(lows, highs, perDim, width = 0.5) {
    const centers = [];
    const build = (dim, current) => {
      if (dim === lows.length) { centers.push([...current]); return; }
      for (let i = 0; i < perDim[dim]; i++) {
        const v = perDim[dim] === 1 ? (lows[dim] + highs[dim]) / 2
          : lows[dim] + (highs[dim] - lows[dim]) * i / (perDim[dim] - 1);
        current.push(v);
        build(dim + 1, current);
        current.pop();
      }
    };
    build(0, []);
    return new RBFFeatures({ centers, width });
  }
  features(obs) {
    const out = [1];
    for (let i = 0; i < this.centers.length; i++) {
      let distSq = 0;
      for (let d = 0; d < obs.length; d++) distSq += (obs[d] - this.centers[i][d]) ** 2;
      out.push(Math.exp(-distSq / (2 * this.widths[i] ** 2)));
    }
    return out;
  }
}
export class PolynomialFeatures {
  constructor(degree = 2) { this.degree = degree; }
  features(obs) {
    const out = [1, ...obs];
    if (this.degree >= 2) {
      for (let i = 0; i < obs.length; i++) for (let j = i; j < obs.length; j++) out.push(obs[i] * obs[j]);
    }
    if (this.degree >= 3) {
      for (let i = 0; i < obs.length; i++) out.push(obs[i] ** 3);
    }
    return out;
  }
  featureCount(dim) { return this.features(new Array(dim).fill(0)).length; }
}
export class FourierFeatures {
  constructor(opts = {}) {
    this.order = opts.order ?? 3;
    this.lows = opts.lows;
    this.highs = opts.highs;
    this.dim = this.lows.length;
    this.coefficients = [];
    const build = (d, current) => {
      if (d === this.dim) { this.coefficients.push([...current]); return; }
      for (let c = 0; c <= this.order; c++) { current.push(c); build(d + 1, current); current.pop(); }
    };
    build(0, []);
    this.featureCount = this.coefficients.length;
  }
  features(obs) {
    const scaled = obs.map((v, i) => (v - this.lows[i]) / (this.highs[i] - this.lows[i]));
    return this.coefficients.map((coef) => {
      let s = 0;
      for (let d = 0; d < this.dim; d++) s += coef[d] * scaled[d];
      return Math.cos(Math.PI * s);
    });
  }
}
export class LinearQFunction {
  constructor(featureCount, actionCount) {
    this.featureCount = featureCount;
    this.actionCount = actionCount;
    this.weights = Array.from({ length: actionCount }, () => zeros(featureCount));
  }
  valueFromFeatures(features, action) { return dot(this.weights[action], features); }
  valuesFromFeatures(features) { return this.weights.map((w) => dot(w, features)); }
  update(features, action, delta, alpha) {
    for (let i = 0; i < this.featureCount; i++) {
      if (features[i] !== 0) this.weights[action][i] += alpha * delta * features[i];
    }
  }
  updateSparse(indices, scaleFactor, action, delta, alpha) {
    for (const idx of indices) this.weights[action][idx] += alpha * delta * scaleFactor;
  }
  toJSON() { return { featureCount: this.featureCount, actionCount: this.actionCount, weights: this.weights }; }
  static fromJSON(j) {
    const q = new LinearQFunction(j.featureCount, j.actionCount);
    q.weights = j.weights.map((r) => [...r]);
    return q;
  }
}
export class SemiGradientSarsa {
  constructor(opts = {}) {
    this.coder = opts.coder;
    this.actionCount = opts.actionCount;
    this.alpha = opts.alpha ?? 0.1;
    this.gamma = opts.gamma ?? 1;
    this.epsilon = opts.epsilon ?? 0.1;
    this.rng = new Rng(opts.seed ?? 1);
    this.q = new LinearQFunction(this.coder.featureCount, this.actionCount);
    this.totalSteps = 0;
    this.algorithm = "semi-gradient-sarsa";
  }
  features(obs) { return this.coder.features(obs); }
  values(obs) { return this.q.valuesFromFeatures(this.features(obs)); }
  act(obs, explore = true) {
    return epsilonGreedyAction(this.rng, this.values(obs), explore ? this.epsilon : 0);
  }
  greedyAction(obs) { return argmax(this.values(obs)); }
  train(env, episodes = 500, opts = {}) {
    const rng = new Rng(opts.seed ?? this.rng.nextUint32());
    const returns = [];
    for (let ep = 0; ep < episodes; ep++) {
      let obs = env.reset(rng.nextUint32());
      let action = this.act(obs, true);
      let total = 0;
      for (;;) {
        const r = env.step(action);
        const nextAction = r.done ? 0 : this.act(r.state, true);
        const currentQ = this.q.valueFromFeatures(this.features(obs), action);
        const nextQ = r.terminated ? 0 : this.q.valueFromFeatures(this.features(r.state), nextAction);
        const delta = r.reward + this.gamma * nextQ - currentQ;
        this.q.update(this.features(obs), action, delta, this.alpha);
        total += r.reward;
        this.totalSteps++;
        obs = r.state;
        action = nextAction;
        if (r.done) break;
      }
      returns.push(total);
      if (opts.onEpisode) opts.onEpisode(ep, total);
    }
    return { returns, meanReturn: returns.reduce((s, x) => s + x, 0) / episodes };
  }
  evaluate(env, episodes = 50, seed = 999) {
    const rng = new Rng(seed);
    const returns = [];
    for (let ep = 0; ep < episodes; ep++) {
      let obs = env.reset(rng.nextUint32());
      let total = 0;
      for (;;) {
        const r = env.step(this.greedyAction(obs));
        total += r.reward;
        obs = r.state;
        if (r.done) break;
      }
      returns.push(total);
    }
    return { returns, meanReturn: returns.reduce((s, x) => s + x, 0) / episodes };
  }
}
export class TileSarsaAgent extends SemiGradientSarsa {
  constructor(opts = {}) {
    const coder = new TileCoder({
      numTilings: opts.numTilings ?? 8,
      tilesPerDim: opts.tilesPerDim ?? [8, 8],
      lows: opts.lows, highs: opts.highs, seed: opts.seed ?? 1,
    });
    super({ ...opts, coder });
    this.algorithm = "tile-sarsa";
    this.alpha = (opts.alpha ?? 0.5) / coder.numTilings;
  }
  values(obs) {
    const tiles = this.coder.activeTiles(obs);
    return this.q.weights.map((w) => tiles.reduce((s, idx) => s + w[idx], 0));
  }
  train(env, episodes = 500, opts = {}) {
    const rng = new Rng(opts.seed ?? this.rng.nextUint32());
    const returns = [];
    for (let ep = 0; ep < episodes; ep++) {
      let obs = env.reset(rng.nextUint32());
      let action = this.act(obs, true);
      let total = 0;
      for (;;) {
        const r = env.step(action);
        const nextAction = r.done ? 0 : this.act(r.state, true);
        const tiles = this.coder.activeTiles(obs);
        const currentQ = tiles.reduce((s, idx) => s + this.q.weights[action][idx], 0);
        const nextQ = r.terminated ? 0
          : this.coder.activeTiles(r.state).reduce((s, idx) => s + this.q.weights[nextAction][idx], 0);
        const delta = r.reward + this.gamma * nextQ - currentQ;
        for (const idx of tiles) this.q.weights[action][idx] += this.alpha * delta;
        total += r.reward;
        this.totalSteps++;
        obs = r.state;
        action = nextAction;
        if (r.done) break;
      }
      returns.push(total);
      if (opts.epsilonDecay) this.epsilon = Math.max(opts.epsilonEnd ?? 0, this.epsilon * opts.epsilonDecay);
    }
    return { returns, meanReturn: returns.reduce((s, x) => s + x, 0) / episodes };
  }
}
export class LinearTDValue {
  constructor(opts = {}) {
    this.coder = opts.coder;
    this.alpha = opts.alpha ?? 0.05;
    this.gamma = opts.gamma ?? 0.99;
    this.lambda = opts.lambda ?? 0;
    this.weights = zeros(this.coder.featureCount);
  }
  value(obs) { return dot(this.weights, this.coder.features(obs)); }
  trainOnTrajectory(trajectory) {
    const traces = zeros(this.coder.featureCount);
    for (const step of trajectory) {
      const features = this.coder.features(step.state);
      const target = step.reward + (step.done ? 0 : this.gamma * this.value(step.nextState));
      const delta = target - dot(this.weights, features);
      for (let i = 0; i < traces.length; i++) {
        traces[i] = this.gamma * this.lambda * traces[i] + features[i];
        this.weights[i] += this.alpha * delta * traces[i];
      }
    }
    return this.weights;
  }
}
export class LSPI {
  constructor(opts = {}) {
    this.coder = opts.coder;
    this.actionCount = opts.actionCount;
    this.gamma = opts.gamma ?? 0.99;
    this.q = new LinearQFunction(this.coder.featureCount, this.actionCount);
  }
  fit(samples, iterations = 20) {
    const d = this.coder.featureCount * this.actionCount;
    for (let iter = 0; iter < iterations; iter++) {
      const A = Array.from({ length: d }, () => zeros(d));
      const b = zeros(d);
      for (const sample of samples) {
        const phi = this.jointFeatures(sample.state, sample.action);
        const nextAction = sample.done ? 0 : argmax(this.q.valuesFromFeatures(this.coder.features(sample.nextState)));
        const phiNext = sample.done ? zeros(d) : this.jointFeatures(sample.nextState, nextAction);
        for (let i = 0; i < d; i++) {
          if (!phi[i]) continue;
          b[i] += phi[i] * sample.reward;
          for (let j = 0; j < d; j++) A[i][j] += phi[i] * (phi[j] - this.gamma * phiNext[j]);
        }
      }
      for (let i = 0; i < d; i++) A[i][i] += 1e-6;
      const flat = solveViaGauss(A, b);
      for (let a = 0; a < this.actionCount; a++) {
        this.q.weights[a] = flat.slice(a * this.coder.featureCount, (a + 1) * this.coder.featureCount);
      }
    }
    return this.q;
  }
  jointFeatures(obs, action) {
    const features = this.coder.features(obs);
    const joint = zeros(this.coder.featureCount * this.actionCount);
    for (let i = 0; i < features.length; i++) joint[action * this.coder.featureCount + i] = features[i];
    return joint;
  }
  greedyAction(obs) { return argmax(this.q.valuesFromFeatures(this.coder.features(obs))); }
}
function solveViaGauss(Ain, bin) {
  const n = bin.length;
  const A = Ain.map((row, i) => [...row, bin[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(A[r][col]) > Math.abs(A[pivot][col])) pivot = r;
    if (Math.abs(A[pivot][col]) < 1e-12) continue;
    const tmp = A[col]; A[col] = A[pivot]; A[pivot] = tmp;
    const div = A[col][col];
    for (let j = col; j <= n; j++) A[col][j] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = A[r][col];
      for (let j = col; j <= n; j++) A[r][j] -= factor * A[col][j];
    }
  }
  return A.map((row) => row[n]);
}
export function aggregationCoder(lows, highs, binsPerDim) {
  let count = 1;
  for (const b of binsPerDim) count *= b;
  return {
    featureCount: count,
    features(obs) {
      const indices = obs.map((v, i) => discretize(v, lows[i], highs[i], binsPerDim[i]));
      let idx = 0; let mult = 1;
      for (let i = indices.length - 1; i >= 0; i--) { idx += indices[i] * mult; mult *= binsPerDim[i]; }
      const v = zeros(count);
      v[idx] = 1;
      return v;
    },
  };
}
