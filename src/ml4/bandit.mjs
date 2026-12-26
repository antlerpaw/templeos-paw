import { SeededRNG, argmax, clamp, softmax } from "./rng.mjs";
import { ucbScore } from "./exploration.mjs";

export class BernoulliBandit {
  constructor(probabilities, options = {}) {
    if (!probabilities || probabilities.length === 0) {
      throw new RangeError("bandit needs at least one arm");
    }
    for (const p of probabilities) {
      if (p < 0 || p > 1) {
        throw new RangeError("arm probabilities must lie in [0, 1]");
      }
    }
    this.probabilities = Array.from(probabilities);
    this.numArms = probabilities.length;
    this.rng = new SeededRNG(options.seed ?? 1);
    this.pulls = 0;
  }

  means() {
    return Array.from(this.probabilities);
  }

  optimalArm() {
    return argmax(this.probabilities);
  }

  optimalMean() {
    return Math.max(...this.probabilities);
  }

  pull(arm) {
    if (!Number.isInteger(arm) || arm < 0 || arm >= this.numArms) {
      throw new RangeError(`invalid arm ${arm}`);
    }
    this.pulls += 1;
    const reward = this.rng.bernoulli(this.probabilities[arm]) ? 1 : 0;
    return {
      arm,
      reward,
      regret: this.optimalMean() - this.probabilities[arm],
    };
  }

  reset(seed) {
    if (seed !== undefined) {
      this.rng = new SeededRNG(seed);
    }
    this.pulls = 0;
  }
}

export class GaussianBandit {
  constructor(means, stdDevs, options = {}) {
    this.armMeans = Array.from(means);
    this.stdDevs = Array.isArray(stdDevs)
      ? Array.from(stdDevs)
      : new Array(means.length).fill(stdDevs ?? 1);
    this.numArms = means.length;
    this.rng = new SeededRNG(options.seed ?? 1);
    this.pulls = 0;
  }

  means() {
    return Array.from(this.armMeans);
  }

  optimalArm() {
    return argmax(this.armMeans);
  }

  optimalMean() {
    return Math.max(...this.armMeans);
  }

  pull(arm) {
    if (!Number.isInteger(arm) || arm < 0 || arm >= this.numArms) {
      throw new RangeError(`invalid arm ${arm}`);
    }
    this.pulls += 1;
    const reward = this.rng.gaussian(this.armMeans[arm], this.stdDevs[arm]);
    return { arm, reward, regret: this.optimalMean() - this.armMeans[arm] };
  }

  reset(seed) {
    if (seed !== undefined) {
      this.rng = new SeededRNG(seed);
    }
    this.pulls = 0;
  }
}

export class NonStationaryBandit {
  constructor(means, options = {}) {
    this.armMeans = Array.from(means);
    this.driftStd = options.driftStd ?? 0.01;
    this.rewardStd = options.rewardStd ?? 1;
    this.numArms = means.length;
    this.rng = new SeededRNG(options.seed ?? 1);
    this.pulls = 0;
  }

  means() {
    return Array.from(this.armMeans);
  }

  optimalArm() {
    return argmax(this.armMeans);
  }

  optimalMean() {
    return Math.max(...this.armMeans);
  }

  pull(arm) {
    const regret = this.optimalMean() - this.armMeans[arm];
    const reward = this.rng.gaussian(this.armMeans[arm], this.rewardStd);
    for (let i = 0; i < this.numArms; i += 1) {
      this.armMeans[i] += this.rng.gaussian(0, this.driftStd);
    }
    this.pulls += 1;
    return { arm, reward, regret };
  }
}

export class ContextualBandit {
  constructor(weights, options = {}) {
    this.weights = weights.map((row) => Array.from(row));
    this.numArms = weights.length;
    this.contextDim = weights[0].length;
    this.noiseStd = options.noiseStd ?? 0.1;
    this.rng = new SeededRNG(options.seed ?? 1);
    this.currentContext = null;
  }

  sampleContext() {
    this.currentContext = [];
    for (let i = 0; i < this.contextDim; i += 1) {
      this.currentContext.push(this.rng.gaussian());
    }
    return Array.from(this.currentContext);
  }

  expectedRewards(context = this.currentContext) {
    return this.weights.map((row) => {
      let acc = 0;
      for (let i = 0; i < this.contextDim; i += 1) {
        acc += row[i] * context[i];
      }
      return acc;
    });
  }

  pull(arm, context = this.currentContext) {
    const expected = this.expectedRewards(context);
    const reward = expected[arm] + this.rng.gaussian(0, this.noiseStd);
    return {
      arm,
      reward,
      regret: Math.max(...expected) - expected[arm],
      context: Array.from(context),
    };
  }
}

class BaseBanditAgent {
  constructor(numArms, options = {}) {
    this.numArms = numArms;
    this.rng = options.rng ?? new SeededRNG(options.seed ?? 1);
    this.counts = new Array(numArms).fill(0);
    this.estimates = new Array(numArms).fill(options.initialValue ?? 0);
    this.totalPulls = 0;
    this.totalReward = 0;
  }

  selectArm() {
    throw new Error("selectArm must be implemented by subclass");
  }

  update(arm, reward) {
    this.counts[arm] += 1;
    this.totalPulls += 1;
    this.totalReward += reward;
    const stepSize = 1 / this.counts[arm];
    this.estimates[arm] += stepSize * (reward - this.estimates[arm]);
  }

  bestArm() {
    return argmax(this.estimates);
  }

  reset() {
    this.counts.fill(0);
    this.estimates.fill(0);
    this.totalPulls = 0;
    this.totalReward = 0;
  }
}

export class EpsilonGreedyBandit extends BaseBanditAgent {
  constructor(numArms, options = {}) {
    super(numArms, options);
    this.epsilon = options.epsilon ?? 0.1;
    this.epsilonDecay = options.epsilonDecay ?? 1;
    this.minEpsilon = options.minEpsilon ?? 0;
  }

  currentEpsilon() {
    const decayed = this.epsilon * Math.pow(this.epsilonDecay, this.totalPulls);
    return Math.max(this.minEpsilon, decayed);
  }

  selectArm() {
    if (this.rng.bernoulli(this.currentEpsilon())) {
      return this.rng.int(0, this.numArms);
    }
    return this.bestArm();
  }
}

export class UCB1Bandit extends BaseBanditAgent {
  constructor(numArms, options = {}) {
    super(numArms, options);
    this.c = options.c ?? Math.SQRT2;
  }

  scores() {
    return this.estimates.map((estimate, arm) =>
      ucbScore(estimate, this.counts[arm], this.totalPulls, this.c),
    );
  }

  selectArm() {
    for (let arm = 0; arm < this.numArms; arm += 1) {
      if (this.counts[arm] === 0) {
        return arm;
      }
    }
    return argmax(this.scores());
  }
}

export class ThompsonSamplingBandit extends BaseBanditAgent {
  constructor(numArms, options = {}) {
    super(numArms, options);
    this.alphas = new Array(numArms).fill(options.alpha ?? 1);
    this.betas = new Array(numArms).fill(options.beta ?? 1);
  }

  posteriorMeans() {
    return this.alphas.map((a, i) => a / (a + this.betas[i]));
  }

  selectArm() {
    const samples = this.alphas.map((a, i) => this.rng.beta(a, this.betas[i]));
    return argmax(samples);
  }

  update(arm, reward) {
    this.counts[arm] += 1;
    this.totalPulls += 1;
    this.totalReward += reward;
    const clipped = clamp(reward, 0, 1);
    this.alphas[arm] += clipped;
    this.betas[arm] += 1 - clipped;
    this.estimates[arm] = this.alphas[arm] / (this.alphas[arm] + this.betas[arm]);
  }
}

export class SoftmaxBandit extends BaseBanditAgent {
  constructor(numArms, options = {}) {
    super(numArms, options);
    this.temperature = options.temperature ?? 0.1;
  }

  probabilities() {
    return softmax(this.estimates, this.temperature);
  }

  selectArm() {
    return this.rng.sampleIndex(this.probabilities());
  }
}

export class GradientBandit extends BaseBanditAgent {
  constructor(numArms, options = {}) {
    super(numArms, options);
    this.alpha = options.alpha ?? 0.1;
    this.preferences = new Array(numArms).fill(0);
    this.averageReward = 0;
    this.useBaseline = options.useBaseline ?? true;
  }

  probabilities() {
    return softmax(this.preferences, 1);
  }

  selectArm() {
    return this.rng.sampleIndex(this.probabilities());
  }

  update(arm, reward) {
    this.counts[arm] += 1;
    this.totalPulls += 1;
    this.totalReward += reward;
    this.averageReward += (reward - this.averageReward) / this.totalPulls;
    const baseline = this.useBaseline ? this.averageReward : 0;
    const probabilities = this.probabilities();
    for (let i = 0; i < this.numArms; i += 1) {
      const indicator = i === arm ? 1 : 0;
      this.preferences[i] +=
        this.alpha * (reward - baseline) * (indicator - probabilities[i]);
    }
    this.estimates = Array.from(this.preferences);
  }
}

export class LinUCBBandit {
  constructor(numArms, contextDim, options = {}) {
    this.numArms = numArms;
    this.contextDim = contextDim;
    this.alpha = options.alpha ?? 1;
    this.rng = options.rng ?? new SeededRNG(options.seed ?? 1);
    this.A = [];
    this.b = [];
    for (let arm = 0; arm < numArms; arm += 1) {
      const matrix = [];
      for (let i = 0; i < contextDim; i += 1) {
        const row = new Array(contextDim).fill(0);
        row[i] = 1;
        matrix.push(row);
      }
      this.A.push(matrix);
      this.b.push(new Array(contextDim).fill(0));
    }
    this.totalPulls = 0;
  }

  invert(matrix) {
    const n = matrix.length;
    const aug = matrix.map((row, i) => {
      const identity = new Array(n).fill(0);
      identity[i] = 1;
      return [...row, ...identity];
    });
    for (let col = 0; col < n; col += 1) {
      let pivot = col;
      for (let row = col + 1; row < n; row += 1) {
        if (Math.abs(aug[row][col]) > Math.abs(aug[pivot][col])) {
          pivot = row;
        }
      }
      const tmp = aug[col];
      aug[col] = aug[pivot];
      aug[pivot] = tmp;
      const divisor = aug[col][col];
      for (let j = 0; j < 2 * n; j += 1) {
        aug[col][j] /= divisor;
      }
      for (let row = 0; row < n; row += 1) {
        if (row === col) {
          continue;
        }
        const factor = aug[row][col];
        for (let j = 0; j < 2 * n; j += 1) {
          aug[row][j] -= factor * aug[col][j];
        }
      }
    }
    return aug.map((row) => row.slice(n));
  }

  thetaFor(arm) {
    const inverse = this.invert(this.A[arm]);
    const theta = new Array(this.contextDim).fill(0);
    for (let i = 0; i < this.contextDim; i += 1) {
      for (let j = 0; j < this.contextDim; j += 1) {
        theta[i] += inverse[i][j] * this.b[arm][j];
      }
    }
    return { theta, inverse };
  }

  scores(context) {
    const out = [];
    for (let arm = 0; arm < this.numArms; arm += 1) {
      const { theta, inverse } = this.thetaFor(arm);
      let meanReward = 0;
      for (let i = 0; i < this.contextDim; i += 1) {
        meanReward += theta[i] * context[i];
      }
      let quadratic = 0;
      for (let i = 0; i < this.contextDim; i += 1) {
        for (let j = 0; j < this.contextDim; j += 1) {
          quadratic += context[i] * inverse[i][j] * context[j];
        }
      }
      out.push(meanReward + this.alpha * Math.sqrt(Math.max(0, quadratic)));
    }
    return out;
  }

  selectArm(context) {
    return argmax(this.scores(context));
  }

  update(arm, reward, context) {
    for (let i = 0; i < this.contextDim; i += 1) {
      for (let j = 0; j < this.contextDim; j += 1) {
        this.A[arm][i][j] += context[i] * context[j];
      }
      this.b[arm][i] += reward * context[i];
    }
    this.totalPulls += 1;
  }
}

export function runBandit(agent, bandit, steps) {
  const rewards = [];
  const regrets = [];
  const arms = [];
  let cumulativeRegret = 0;
  let cumulativeReward = 0;
  for (let step = 0; step < steps; step += 1) {
    const arm = agent.selectArm();
    const result = bandit.pull(arm);
    agent.update(arm, result.reward);
    rewards.push(result.reward);
    regrets.push(result.regret);
    arms.push(arm);
    cumulativeRegret += result.regret;
    cumulativeReward += result.reward;
  }
  return {
    rewards,
    regrets,
    arms,
    cumulativeRegret,
    cumulativeReward,
    averageReward: cumulativeReward / Math.max(1, steps),
    averageRegret: cumulativeRegret / Math.max(1, steps),
  };
}

export function runContextualBandit(agent, bandit, steps) {
  let cumulativeRegret = 0;
  let cumulativeReward = 0;
  const regrets = [];
  for (let step = 0; step < steps; step += 1) {
    const context = bandit.sampleContext();
    const arm = agent.selectArm(context);
    const result = bandit.pull(arm, context);
    agent.update(arm, result.reward, context);
    cumulativeRegret += result.regret;
    cumulativeReward += result.reward;
    regrets.push(result.regret);
  }
  return {
    regrets,
    cumulativeRegret,
    cumulativeReward,
    averageRegret: cumulativeRegret / Math.max(1, steps),
  };
}
