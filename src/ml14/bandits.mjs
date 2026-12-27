import { SeededRNG, deterministicBucket } from "./rng.mjs";
import { clip, dot, mean, ridgeSolve, sigmoid, softmax, stdDev, zeros } from "./linalg.mjs";
export class EpsilonGreedyBandit {
  constructor(armIds, options = {}) {
    this.armIds = armIds.map(String);
    this.epsilon = options.epsilon ?? 0.1;
    this.decay = options.decay ?? 1;
    this.minEpsilon = options.minEpsilon ?? 0.01;
    this.rng = new SeededRNG(options.seed ?? 42);
    this.counts = new Map(this.armIds.map((id) => [id, 0]));
    this.rewardSums = new Map(this.armIds.map((id) => [id, 0]));
    this.totalPulls = 0;
  }
  estimates() {
    return this.armIds.map((armId) => {
      const count = this.counts.get(armId);
      return {
        armId,
        count,
        meanReward: count === 0 ? 0 : this.rewardSums.get(armId) / count,
      };
    });
  }
  selectArm() {
    const currentEpsilon = Math.max(this.minEpsilon, this.epsilon * Math.pow(this.decay, this.totalPulls));
    if (this.rng.bernoulli(currentEpsilon)) {
      return this.rng.choice(this.armIds);
    }
    let bestArm = this.armIds[0];
    let bestValue = -Infinity;
    for (const estimate of this.estimates()) {
      const value = estimate.count === 0 ? Infinity : estimate.meanReward;
      if (value > bestValue) {
        bestValue = value;
        bestArm = estimate.armId;
      }
    }
    return bestArm;
  }
  update(armId, reward) {
    const key = String(armId);
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
    this.rewardSums.set(key, (this.rewardSums.get(key) ?? 0) + reward);
    this.totalPulls += 1;
    return this;
  }
  bestArm() {
    const estimates = this.estimates().filter((entry) => entry.count > 0);
    estimates.sort((a, b) => b.meanReward - a.meanReward);
    return estimates[0] ?? null;
  }
  toJSON() {
    return {
      type: "EpsilonGreedyBandit",
      armIds: this.armIds,
      epsilon: this.epsilon,
      counts: Object.fromEntries(this.counts.entries()),
      rewardSums: Object.fromEntries(this.rewardSums.entries()),
      totalPulls: this.totalPulls,
    };
  }
  static fromJSON(data, seed = 42) {
    const bandit = new EpsilonGreedyBandit(data.armIds, { epsilon: data.epsilon, seed });
    bandit.counts = new Map(Object.entries(data.counts));
    bandit.rewardSums = new Map(Object.entries(data.rewardSums));
    bandit.totalPulls = data.totalPulls;
    return bandit;
  }
}
export class UCB1Bandit {
  constructor(armIds, options = {}) {
    this.armIds = armIds.map(String);
    this.exploration = options.exploration ?? Math.sqrt(2);
    this.counts = new Map(this.armIds.map((id) => [id, 0]));
    this.rewardSums = new Map(this.armIds.map((id) => [id, 0]));
    this.totalPulls = 0;
  }
  upperBounds() {
    return this.armIds.map((armId) => {
      const count = this.counts.get(armId);
      if (count === 0) {
        return { armId, count, meanReward: 0, bonus: Infinity, upperBound: Infinity };
      }
      const meanReward = this.rewardSums.get(armId) / count;
      const bonus = this.exploration * Math.sqrt(Math.log(Math.max(2, this.totalPulls)) / count);
      return { armId, count, meanReward, bonus, upperBound: meanReward + bonus };
    });
  }
  selectArm() {
    const bounds = this.upperBounds();
    bounds.sort((a, b) => b.upperBound - a.upperBound);
    return bounds[0].armId;
  }
  update(armId, reward) {
    const key = String(armId);
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
    this.rewardSums.set(key, (this.rewardSums.get(key) ?? 0) + reward);
    this.totalPulls += 1;
    return this;
  }
  regret(trueMeans) {
    let bestMean = -Infinity;
    for (const armId of this.armIds) {
      bestMean = Math.max(bestMean, trueMeans.get(armId) ?? trueMeans[armId] ?? 0);
    }
    let regret = 0;
    for (const armId of this.armIds) {
      const meanReward = trueMeans.get?.(armId) ?? trueMeans[armId] ?? 0;
      regret += this.counts.get(armId) * (bestMean - meanReward);
    }
    return regret;
  }
}
export class ThompsonSamplingBandit {
  constructor(armIds, options = {}) {
    this.armIds = armIds.map(String);
    this.rng = new SeededRNG(options.seed ?? 42);
    this.alpha = new Map(this.armIds.map((id) => [id, options.priorAlpha ?? 1]));
    this.beta = new Map(this.armIds.map((id) => [id, options.priorBeta ?? 1]));
    this.totalPulls = 0;
  }
  sampleEstimates() {
    return this.armIds.map((armId) => ({
      armId,
      sample: this.rng.beta(this.alpha.get(armId), this.beta.get(armId)),
      posteriorMean: this.alpha.get(armId) / (this.alpha.get(armId) + this.beta.get(armId)),
    }));
  }
  selectArm() {
    const samples = this.sampleEstimates();
    samples.sort((a, b) => b.sample - a.sample);
    return samples[0].armId;
  }
  update(armId, reward) {
    const key = String(armId);
    const clippedReward = clip(reward, 0, 1);
    this.alpha.set(key, this.alpha.get(key) + clippedReward);
    this.beta.set(key, this.beta.get(key) + (1 - clippedReward));
    this.totalPulls += 1;
    return this;
  }
  probabilityBest(iterations = 2000) {
    const wins = new Map(this.armIds.map((id) => [id, 0]));
    for (let iter = 0; iter < iterations; iter++) {
      let bestArm = this.armIds[0];
      let bestSample = -1;
      for (const armId of this.armIds) {
        const sample = this.rng.beta(this.alpha.get(armId), this.beta.get(armId));
        if (sample > bestSample) {
          bestSample = sample;
          bestArm = armId;
        }
      }
      wins.set(bestArm, wins.get(bestArm) + 1);
    }
    return this.armIds.map((armId) => ({
      armId,
      probability: wins.get(armId) / iterations,
    }));
  }
  toJSON() {
    return {
      type: "ThompsonSamplingBandit",
      armIds: this.armIds,
      alpha: Object.fromEntries(this.alpha.entries()),
      beta: Object.fromEntries(this.beta.entries()),
      totalPulls: this.totalPulls,
    };
  }
  static fromJSON(data, seed = 42) {
    const bandit = new ThompsonSamplingBandit(data.armIds, { seed });
    bandit.alpha = new Map(Object.entries(data.alpha));
    bandit.beta = new Map(Object.entries(data.beta));
    bandit.totalPulls = data.totalPulls;
    return bandit;
  }
}
export class SoftmaxBandit {
  constructor(armIds, options = {}) {
    this.armIds = armIds.map(String);
    this.temperature = options.temperature ?? 0.1;
    this.rng = new SeededRNG(options.seed ?? 42);
    this.counts = new Map(this.armIds.map((id) => [id, 0]));
    this.rewardSums = new Map(this.armIds.map((id) => [id, 0]));
  }
  probabilities() {
    const estimates = this.armIds.map((armId) => {
      const count = this.counts.get(armId);
      return count === 0 ? 0 : this.rewardSums.get(armId) / count;
    });
    const probs = softmax(estimates, this.temperature);
    return this.armIds.map((armId, index) => ({ armId, probability: probs[index], estimate: estimates[index] }));
  }
  selectArm() {
    const probs = this.probabilities().map((entry) => entry.probability);
    return this.armIds[this.rng.weightedIndex(probs)];
  }
  update(armId, reward) {
    const key = String(armId);
    this.counts.set(key, this.counts.get(key) + 1);
    this.rewardSums.set(key, this.rewardSums.get(key) + reward);
    return this;
  }
}
export class EXP3Bandit {
  constructor(armIds, options = {}) {
    this.armIds = armIds.map(String);
    this.gamma = options.gamma ?? 0.1;
    this.rng = new SeededRNG(options.seed ?? 42);
    this.weights = new Map(this.armIds.map((id) => [id, 1]));
    this.lastProbabilities = null;
  }
  probabilities() {
    const totalWeight = [...this.weights.values()].reduce((sum, value) => sum + value, 0);
    const k = this.armIds.length;
    return this.armIds.map((armId) => {
      const probability = (1 - this.gamma) * (this.weights.get(armId) / totalWeight) + this.gamma / k;
      return { armId, probability };
    });
  }
  selectArm() {
    const probs = this.probabilities();
    this.lastProbabilities = new Map(probs.map((entry) => [entry.armId, entry.probability]));
    const index = this.rng.weightedIndex(probs.map((entry) => entry.probability));
    return this.armIds[index];
  }
  update(armId, reward) {
    const key = String(armId);
    const probability = this.lastProbabilities?.get(key) ?? 1 / this.armIds.length;
    const estimatedReward = clip(reward, 0, 1) / Math.max(probability, 1e-9);
    const exponent = (this.gamma / this.armIds.length) * estimatedReward;
    this.weights.set(key, this.weights.get(key) * Math.exp(exponent));
    return this;
  }
}
export class LinUCBBandit {
  constructor(armIds, dimension, options = {}) {
    this.armIds = armIds.map(String);
    this.dimension = dimension;
    this.alpha = options.alpha ?? 1;
    this.lambda = options.lambda ?? 1;
    this.matrices = new Map();
    this.vectors = new Map();
    this.counts = new Map();
    for (const armId of this.armIds) {
      const matrix = [];
      for (let i = 0; i < dimension; i++) {
        const row = zeros(dimension);
        row[i] = this.lambda;
        matrix.push(row);
      }
      this.matrices.set(armId, matrix);
      this.vectors.set(armId, zeros(dimension));
      this.counts.set(armId, 0);
    }
  }
  theta(armId) {
    return ridgeSolve(this.matrices.get(String(armId)), this.vectors.get(String(armId)), 1e-9);
  }
  scoreArm(armId, context) {
    const theta = this.theta(armId);
    const predicted = dot(theta, context);
    const solved = ridgeSolve(this.matrices.get(String(armId)), context, 1e-9);
    const varianceTerm = Math.max(0, dot(context, solved));
    const bonus = this.alpha * Math.sqrt(varianceTerm);
    return { armId: String(armId), predicted, bonus, score: predicted + bonus };
  }
  selectArm(context) {
    if (context.length !== this.dimension) {
      throw new RangeError("context dimension mismatch");
    }
    const scored = this.armIds.map((armId) => this.scoreArm(armId, context));
    scored.sort((a, b) => b.score - a.score);
    return scored[0].armId;
  }
  rankedArms(context) {
    const scored = this.armIds.map((armId) => this.scoreArm(armId, context));
    scored.sort((a, b) => b.score - a.score);
    return scored;
  }
  update(armId, context, reward) {
    const key = String(armId);
    const matrix = this.matrices.get(key);
    const vector = this.vectors.get(key);
    for (let i = 0; i < this.dimension; i++) {
      vector[i] += reward * context[i];
      for (let j = 0; j < this.dimension; j++) {
        matrix[i][j] += context[i] * context[j];
      }
    }
    this.counts.set(key, this.counts.get(key) + 1);
    return this;
  }
}
export function simulateBandit(bandit, trueMeans, steps, seed = 42) {
  const rng = new SeededRNG(seed);
  const history = [];
  let cumulativeReward = 0;
  let cumulativeRegret = 0;
  const bestMean = Math.max(...Object.values(trueMeans));
  for (let step = 0; step < steps; step++) {
    const armId = bandit.selectArm();
    const meanReward = trueMeans[armId] ?? 0;
    const reward = rng.bernoulli(clip(meanReward, 0, 1)) ? 1 : 0;
    bandit.update(armId, reward);
    cumulativeReward += reward;
    cumulativeRegret += bestMean - meanReward;
    history.push({ step, armId, reward, cumulativeReward, cumulativeRegret });
  }
  return { history, cumulativeReward, cumulativeRegret, averageReward: cumulativeReward / steps };
}
export function normalCdf(x) {
  const sign = x < 0 ? -1 : 1;
  const absolute = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * absolute);
  const coefficients = [0.254829592, -0.284496736, 1.421413741, -1.453152027, 1.061405429];
  let polynomial = 0;
  let power = t;
  for (const coefficient of coefficients) {
    polynomial += coefficient * power;
    power *= t;
  }
  const erf = 1 - polynomial * Math.exp(-absolute * absolute);
  return 0.5 * (1 + sign * erf);
}
export function twoProportionZTest(successA, totalA, successB, totalB) {
  const rateA = totalA === 0 ? 0 : successA / totalA;
  const rateB = totalB === 0 ? 0 : successB / totalB;
  const pooled = (successA + successB) / Math.max(1, totalA + totalB);
  const standardError = Math.sqrt(pooled * (1 - pooled) * (1 / Math.max(1, totalA) + 1 / Math.max(1, totalB)));
  const z = standardError === 0 ? 0 : (rateB - rateA) / standardError;
  const pValue = 2 * (1 - normalCdf(Math.abs(z)));
  const relativeLift = rateA === 0 ? 0 : (rateB - rateA) / rateA;
  return { rateA, rateB, difference: rateB - rateA, relativeLift, z, pValue, significant: pValue < 0.05 };
}
export function welchTTest(valuesA, valuesB) {
  const meanA = mean(valuesA);
  const meanB = mean(valuesB);
  const varA = Math.pow(stdDev(valuesA, true), 2);
  const varB = Math.pow(stdDev(valuesB, true), 2);
  const denom = Math.sqrt(varA / valuesA.length + varB / valuesB.length);
  const t = denom === 0 ? 0 : (meanB - meanA) / denom;
  const pValue = 2 * (1 - normalCdf(Math.abs(t)));
  const pooledStd = Math.sqrt((varA + varB) / 2);
  const effectSize = pooledStd === 0 ? 0 : (meanB - meanA) / pooledStd;
  return { meanA, meanB, difference: meanB - meanA, t, pValue, effectSize, significant: pValue < 0.05 };
}
export function chiSquareTest(observed) {
  const rows = observed.length;
  const cols = observed[0].length;
  const rowTotals = observed.map((row) => row.reduce((sum, value) => sum + value, 0));
  const colTotals = zeros(cols);
  let grandTotal = 0;
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      colTotals[j] += observed[i][j];
      grandTotal += observed[i][j];
    }
  }
  let statistic = 0;
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const expected = (rowTotals[i] * colTotals[j]) / grandTotal;
      if (expected > 0) {
        statistic += Math.pow(observed[i][j] - expected, 2) / expected;
      }
    }
  }
  const degreesOfFreedom = (rows - 1) * (cols - 1);
  return { statistic, degreesOfFreedom, grandTotal };
}
export function sampleSizeForProportion(baselineRate, minimumDetectableEffect, options = {}) {
  const alpha = options.alpha ?? 0.05;
  const power = options.power ?? 0.8;
  const zAlpha = alpha === 0.05 ? 1.96 : 2.576;
  const zPower = power === 0.8 ? 0.84 : 1.28;
  const rateB = baselineRate + minimumDetectableEffect;
  const varianceTerm = baselineRate * (1 - baselineRate) + rateB * (1 - rateB);
  const numerator = Math.pow(zAlpha + zPower, 2) * varianceTerm;
  const denominator = Math.pow(minimumDetectableEffect, 2);
  return Math.ceil(numerator / denominator);
}
export function assignVariant(userId, experimentId, variants = ["control", "treatment"], weights = null) {
  const bucket = deterministicBucket(`${experimentId}:${userId}`, 10000, "ml14-ab");
  const normalizedWeights = weights ?? variants.map(() => 1 / variants.length);
  let cumulative = 0;
  for (let i = 0; i < variants.length; i++) {
    cumulative += normalizedWeights[i] * 10000;
    if (bucket < cumulative) {
      return variants[i];
    }
  }
  return variants[variants.length - 1];
}
export class ABTest {
  constructor(experimentId, variants = ["control", "treatment"]) {
    this.experimentId = experimentId;
    this.variants = variants;
    this.counts = new Map(variants.map((variant) => [variant, { total: 0, successes: 0, rewardSum: 0 }]));
    this.assignments = new Map();
  }
  assign(userId) {
    const key = String(userId);
    if (!this.assignments.has(key)) {
      this.assignments.set(key, assignVariant(key, this.experimentId, this.variants));
    }
    return this.assignments.get(key);
  }
  record(userId, success, reward = success ? 1 : 0) {
    const variant = this.assign(userId);
    const stats = this.counts.get(variant);
    stats.total += 1;
    stats.successes += success ? 1 : 0;
    stats.rewardSum += reward;
    return variant;
  }
  recordVariant(variant, success, reward = success ? 1 : 0) {
    const stats = this.counts.get(variant);
    stats.total += 1;
    stats.successes += success ? 1 : 0;
    stats.rewardSum += reward;
    return this;
  }
  summary() {
    const result = {};
    for (const [variant, stats] of this.counts.entries()) {
      result[variant] = {
        ...stats,
        conversionRate: stats.total === 0 ? 0 : stats.successes / stats.total,
        meanReward: stats.total === 0 ? 0 : stats.rewardSum / stats.total,
      };
    }
    return result;
  }
  compare(control = "control", treatment = "treatment") {
    const controlStats = this.counts.get(control);
    const treatmentStats = this.counts.get(treatment);
    return twoProportionZTest(
      controlStats.successes,
      controlStats.total,
      treatmentStats.successes,
      treatmentStats.total,
    );
  }
  bayesianProbabilityTreatmentBetter(iterations = 5000, seed = 42) {
    const rng = new SeededRNG(seed);
    const controlStats = this.counts.get(this.variants[0]);
    const treatmentStats = this.counts.get(this.variants[1]);
    let wins = 0;
    for (let iter = 0; iter < iterations; iter++) {
      const controlSample = rng.beta(1 + controlStats.successes, 1 + controlStats.total - controlStats.successes);
      const treatmentSample = rng.beta(1 + treatmentStats.successes, 1 + treatmentStats.total - treatmentStats.successes);
      if (treatmentSample > controlSample) {
        wins += 1;
      }
    }
    return wins / iterations;
  }
  sequentialBoundary(looks, alpha = 0.05) {
    const zAlpha = alpha === 0.05 ? 1.96 : 2.576;
    return zAlpha * Math.sqrt(looks);
  }
}
export function upliftScore(treatmentProbability, controlProbability) {
  return treatmentProbability - controlProbability;
}
export function expectedRewardUnderPolicy(probabilities, rewards) {
  let total = 0;
  for (let i = 0; i < probabilities.length; i++) {
    total += probabilities[i] * rewards[i];
  }
  return total;
}
export function inversePropensityScore(loggedData) {
  let total = 0;
  let count = 0;
  for (const entry of loggedData) {
    if (entry.propensity <= 0) {
      continue;
    }
    const indicator = entry.chosenAction === entry.targetAction ? 1 : 0;
    total += (indicator * entry.reward) / entry.propensity;
    count += 1;
  }
  return count === 0 ? 0 : total / count;
}
export function clippedIPS(loggedData, clipValue = 10) {
  let total = 0;
  let count = 0;
  for (const entry of loggedData) {
    if (entry.propensity <= 0) {
      continue;
    }
    const weight = Math.min(1 / entry.propensity, clipValue);
    const indicator = entry.chosenAction === entry.targetAction ? 1 : 0;
    total += indicator * entry.reward * weight;
    count += 1;
  }
  return count === 0 ? 0 : total / count;
}
export function doublyRobustEstimate(loggedData, predictedRewards) {
  let total = 0;
  for (let i = 0; i < loggedData.length; i++) {
    const entry = loggedData[i];
    const prediction = predictedRewards[i] ?? 0;
    if (entry.chosenAction === entry.targetAction && entry.propensity > 0) {
      total += prediction + (entry.reward - prediction) / entry.propensity;
    } else {
      total += prediction;
    }
  }
  return loggedData.length === 0 ? 0 : total / loggedData.length;
}
export function logisticBanditScore(weights, context) {
  return sigmoid(dot(weights, context));
}
