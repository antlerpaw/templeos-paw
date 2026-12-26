import { SeededRNG, argmax, clamp, softmax } from "./rng.mjs";

export function linearDecay(start, end, step, totalSteps) {
  if (totalSteps <= 0) {
    return end;
  }
  const t = clamp(step / totalSteps, 0, 1);
  return start + (end - start) * t;
}

export function exponentialDecay(start, end, step, decayRate) {
  const value = start * Math.exp(-decayRate * step);
  return Math.max(end, value);
}

export function inverseDecay(start, end, step, scale = 100) {
  const value = start / (1 + step / scale);
  return Math.max(end, value);
}

export function polynomialDecay(start, end, step, totalSteps, power = 2) {
  const t = clamp(step / Math.max(1, totalSteps), 0, 1);
  return end + (start - end) * Math.pow(1 - t, power);
}

export class Schedule {
  constructor(kind, options = {}) {
    this.kind = kind;
    this.start = options.start ?? 1;
    this.end = options.end ?? 0.01;
    this.totalSteps = options.totalSteps ?? 1000;
    this.decayRate = options.decayRate ?? 0.001;
    this.scale = options.scale ?? 100;
    this.power = options.power ?? 2;
    this.stepCount = 0;
  }

  valueAt(step) {
    if (this.kind === "constant") {
      return this.start;
    }
    if (this.kind === "linear") {
      return linearDecay(this.start, this.end, step, this.totalSteps);
    }
    if (this.kind === "exponential") {
      return exponentialDecay(this.start, this.end, step, this.decayRate);
    }
    if (this.kind === "inverse") {
      return inverseDecay(this.start, this.end, step, this.scale);
    }
    if (this.kind === "polynomial") {
      return polynomialDecay(this.start, this.end, step, this.totalSteps, this.power);
    }
    throw new RangeError(`unknown schedule kind ${this.kind}`);
  }

  next() {
    const value = this.valueAt(this.stepCount);
    this.stepCount += 1;
    return value;
  }

  reset() {
    this.stepCount = 0;
  }
}

export function epsilonGreedyAction(values, epsilon, rng) {
  if (epsilon < 0 || epsilon > 1) {
    throw new RangeError("epsilon must lie in [0, 1]");
  }
  if (rng.bernoulli(epsilon)) {
    return rng.int(0, values.length);
  }
  return greedyActionWithTies(values, rng);
}

export function greedyActionWithTies(values, rng = null) {
  const best = Math.max(...values);
  const tied = [];
  for (let i = 0; i < values.length; i += 1) {
    if (values[i] === best) {
      tied.push(i);
    }
  }
  if (tied.length === 1 || !rng) {
    return tied[0];
  }
  return rng.choice(tied);
}

export function softmaxAction(values, temperature, rng) {
  const probabilities = softmax(values, temperature);
  return rng.sampleIndex(probabilities);
}

export function softmaxProbabilities(values, temperature) {
  return softmax(values, temperature);
}

export class EpsilonGreedySelector {
  constructor(options = {}) {
    this.schedule = options.schedule ?? null;
    this.epsilon = options.epsilon ?? 0.1;
    this.rng = options.rng ?? new SeededRNG(options.seed ?? 1);
    this.selections = 0;
    this.explorations = 0;
  }

  currentEpsilon() {
    if (this.schedule) {
      return this.schedule.valueAt(this.selections);
    }
    return this.epsilon;
  }

  select(values) {
    const epsilon = this.currentEpsilon();
    this.selections += 1;
    if (this.rng.bernoulli(epsilon)) {
      this.explorations += 1;
      return this.rng.int(0, values.length);
    }
    return greedyActionWithTies(values, this.rng);
  }

  explorationRate() {
    if (this.selections === 0) {
      return 0;
    }
    return this.explorations / this.selections;
  }
}

export class SoftmaxSelector {
  constructor(options = {}) {
    this.temperature = options.temperature ?? 1;
    this.schedule = options.schedule ?? null;
    this.rng = options.rng ?? new SeededRNG(options.seed ?? 1);
    this.selections = 0;
  }

  currentTemperature() {
    if (this.schedule) {
      return Math.max(1e-6, this.schedule.valueAt(this.selections));
    }
    return this.temperature;
  }

  probabilities(values) {
    return softmax(values, this.currentTemperature());
  }

  select(values) {
    const probabilities = this.probabilities(values);
    this.selections += 1;
    return this.rng.sampleIndex(probabilities);
  }
}

export class UCBSelector {
  constructor(numActions, options = {}) {
    this.numActions = numActions;
    this.c = options.c ?? Math.SQRT2;
    this.counts = new Array(numActions).fill(0);
    this.total = 0;
    this.rng = options.rng ?? new SeededRNG(options.seed ?? 1);
  }

  bonus(action) {
    if (this.counts[action] === 0) {
      return Infinity;
    }
    return this.c * Math.sqrt(Math.log(Math.max(2, this.total)) / this.counts[action]);
  }

  scores(values) {
    return values.map((value, action) => value + this.bonus(action));
  }

  select(values) {
    const unvisited = [];
    for (let action = 0; action < this.numActions; action += 1) {
      if (this.counts[action] === 0) {
        unvisited.push(action);
      }
    }
    if (unvisited.length > 0) {
      return this.rng.choice(unvisited);
    }
    return argmax(this.scores(values));
  }

  update(action) {
    this.counts[action] += 1;
    this.total += 1;
  }

  reset() {
    this.counts.fill(0);
    this.total = 0;
  }
}

export class CountBasedBonus {
  constructor(options = {}) {
    this.beta = options.beta ?? 0.1;
    this.counts = new Map();
  }

  visit(state) {
    const count = (this.counts.get(state) ?? 0) + 1;
    this.counts.set(state, count);
    return count;
  }

  bonus(state) {
    const count = this.counts.get(state) ?? 0;
    return this.beta / Math.sqrt(count + 1);
  }

  bonusAndVisit(state) {
    const value = this.bonus(state);
    this.visit(state);
    return value;
  }

  distinctStates() {
    return this.counts.size;
  }

  reset() {
    this.counts.clear();
  }
}

export function optimisticInitialValues(numStates, numActions, value) {
  const table = [];
  for (let state = 0; state < numStates; state += 1) {
    table.push(new Array(numActions).fill(value));
  }
  return table;
}

export function ucbScore(meanReward, count, totalCount, c = Math.SQRT2) {
  if (count === 0) {
    return Infinity;
  }
  return meanReward + c * Math.sqrt(Math.log(Math.max(2, totalCount)) / count);
}

export function klUcbScore(meanReward, count, totalCount, iterations = 40) {
  if (count === 0) {
    return 1;
  }
  const budget = Math.log(Math.max(2, totalCount)) / count;
  let low = meanReward;
  let high = 1;
  const kl = (p, q) => {
    const eps = 1e-12;
    const pp = clamp(p, eps, 1 - eps);
    const qq = clamp(q, eps, 1 - eps);
    return pp * Math.log(pp / qq) + (1 - pp) * Math.log((1 - pp) / (1 - qq));
  };
  for (let i = 0; i < iterations; i += 1) {
    const mid = (low + high) / 2;
    if (kl(meanReward, mid) <= budget) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return low;
}

export class NoisyLinearNoise {
  constructor(size, sigma = 0.5, rng = new SeededRNG(3)) {
    this.size = size;
    this.sigma = sigma;
    this.rng = rng;
    this.noise = new Array(size).fill(0);
    this.resample();
  }

  factorized(x) {
    return Math.sign(x) * Math.sqrt(Math.abs(x));
  }

  resample() {
    for (let i = 0; i < this.size; i += 1) {
      this.noise[i] = this.factorized(this.rng.gaussian());
    }
    return this.noise;
  }

  perturb(values) {
    return values.map((value, i) => value + this.sigma * this.noise[i % this.size]);
  }
}
