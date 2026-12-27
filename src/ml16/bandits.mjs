import { Rng, argmax, softmax, clip } from "./rng.mjs";
import { dot, identity, invertMatrix, solveLinear, zeros, sampleMultivariateNormal } from "./linalg.mjs";
export class BernoulliBandit {
  constructor(probs, seed = 1) {
    this.probs = probs;
    this.rng = new Rng(seed);
    this.armCount = probs.length;
    this.bestArm = argmax(probs);
    this.bestMean = Math.max(...probs);
  }
  pull(arm) { return this.rng.bool(this.probs[arm]) ? 1 : 0; }
  regret(arm) { return this.bestMean - this.probs[arm]; }
}
export class GaussianBandit {
  constructor(means, std = 1, seed = 1) {
    this.means = means;
    this.std = std;
    this.rng = new Rng(seed);
    this.armCount = means.length;
    this.bestArm = argmax(means);
    this.bestMean = Math.max(...means);
  }
  pull(arm) { return this.rng.gaussian(this.means[arm], this.std); }
  regret(arm) { return this.bestMean - this.means[arm]; }
}
export class NonStationaryBandit {
  constructor(means, opts = {}) {
    this.means = [...means];
    this.std = opts.std ?? 1;
    this.driftStd = opts.driftStd ?? 0.01;
    this.rng = new Rng(opts.seed ?? 1);
    this.armCount = means.length;
  }
  get bestMean() { return Math.max(...this.means); }
  pull(arm) {
    const reward = this.rng.gaussian(this.means[arm], this.std);
    this.means = this.means.map((m) => m + this.rng.gaussian(0, this.driftStd));
    return reward;
  }
  regret(arm) { return this.bestMean - this.means[arm]; }
}
class BanditAgentBase {
  constructor(armCount, seed = 1) {
    this.armCount = armCount;
    this.rng = new Rng(seed);
    this.counts = new Array(armCount).fill(0);
    this.totalReward = 0;
    this.totalPulls = 0;
  }
  update(arm, reward) {
    this.counts[arm]++;
    this.totalReward += reward;
    this.totalPulls++;
  }
  run(bandit, steps) {
    let cumulativeRegret = 0;
    const rewards = [];
    const regrets = [];
    const arms = [];
    for (let t = 0; t < steps; t++) {
      const arm = this.selectArm();
      const reward = bandit.pull(arm);
      cumulativeRegret += bandit.regret(arm);
      this.update(arm, reward);
      rewards.push(reward);
      regrets.push(cumulativeRegret);
      arms.push(arm);
    }
    return { rewards, regrets, arms, cumulativeRegret, meanReward: this.totalReward / Math.max(1, steps) };
  }
}
export class EpsilonGreedyBandit extends BanditAgentBase {
  constructor(armCount, opts = {}) {
    super(armCount, opts.seed ?? 1);
    this.epsilon = opts.epsilon ?? 0.1;
    this.means = new Array(armCount).fill(opts.initial ?? 0);
    this.algorithm = "epsilon-greedy-bandit";
  }
  selectArm() {
    const untried = this.counts.findIndex((c) => c === 0);
    if (untried >= 0 && this.totalPulls < this.armCount) return untried;
    if (this.rng.bool(this.epsilon)) return this.rng.int(this.armCount);
    return argmax(this.means);
  }
  update(arm, reward) {
    super.update(arm, reward);
    this.means[arm] += (reward - this.means[arm]) / this.counts[arm];
  }
}
export class UCBBandit extends BanditAgentBase {
  constructor(armCount, opts = {}) {
    super(armCount, opts.seed ?? 1);
    this.c = opts.c ?? Math.sqrt(2);
    this.means = new Array(armCount).fill(0);
    this.algorithm = "ucb1";
  }
  scores() {
    return this.means.map((m, i) => this.counts[i] === 0 ? Infinity
      : m + this.c * Math.sqrt(Math.log(Math.max(2, this.totalPulls)) / this.counts[i]));
  }
  selectArm() { return argmax(this.scores()); }
  update(arm, reward) {
    super.update(arm, reward);
    this.means[arm] += (reward - this.means[arm]) / this.counts[arm];
  }
}
export class UCBNormalBandit extends BanditAgentBase {
  constructor(armCount, opts = {}) {
    super(armCount, opts.seed ?? 1);
    this.means = new Array(armCount).fill(0);
    this.m2 = new Array(armCount).fill(0);
    this.algorithm = "ucb-normal";
  }
  selectArm() {
    const scores = this.means.map((m, i) => {
      if (this.counts[i] < 2) return Infinity;
      const variance = this.m2[i] / (this.counts[i] - 1);
      return m + Math.sqrt(16 * variance * Math.log(Math.max(2, this.totalPulls)) / this.counts[i]);
    });
    return argmax(scores);
  }
  update(arm, reward) {
    const prevMean = this.means[arm];
    super.update(arm, reward);
    this.means[arm] += (reward - prevMean) / this.counts[arm];
    this.m2[arm] += (reward - prevMean) * (reward - this.means[arm]);
  }
}
export class ThompsonBernoulliBandit extends BanditAgentBase {
  constructor(armCount, opts = {}) {
    super(armCount, opts.seed ?? 1);
    this.alpha = new Array(armCount).fill(opts.priorAlpha ?? 1);
    this.beta = new Array(armCount).fill(opts.priorBeta ?? 1);
    this.algorithm = "thompson-bernoulli";
  }
  selectArm() {
    const samples = this.alpha.map((a, i) => this.rng.beta(a, this.beta[i]));
    return argmax(samples);
  }
  update(arm, reward) {
    super.update(arm, reward);
    if (reward > 0.5) this.alpha[arm] += 1;
    else this.beta[arm] += 1;
  }
  posteriorMeans() { return this.alpha.map((a, i) => a / (a + this.beta[i])); }
}
export class ThompsonGaussianBandit extends BanditAgentBase {
  constructor(armCount, opts = {}) {
    super(armCount, opts.seed ?? 1);
    this.priorMean = opts.priorMean ?? 0;
    this.priorVar = opts.priorVar ?? 1;
    this.noiseVar = opts.noiseVar ?? 1;
    this.means = new Array(armCount).fill(this.priorMean);
    this.vars = new Array(armCount).fill(this.priorVar);
    this.algorithm = "thompson-gaussian";
  }
  selectArm() {
    const samples = this.means.map((m, i) => this.rng.gaussian(m, Math.sqrt(this.vars[i])));
    return argmax(samples);
  }
  update(arm, reward) {
    super.update(arm, reward);
    const precision = 1 / this.vars[arm] + 1 / this.noiseVar;
    this.means[arm] = (this.means[arm] / this.vars[arm] + reward / this.noiseVar) / precision;
    this.vars[arm] = 1 / precision;
  }
}
export class GradientBandit extends BanditAgentBase {
  constructor(armCount, opts = {}) {
    super(armCount, opts.seed ?? 1);
    this.alpha = opts.alpha ?? 0.1;
    this.preferences = new Array(armCount).fill(0);
    this.baseline = 0;
    this.algorithm = "gradient-bandit";
  }
  probs() { return softmax(this.preferences); }
  selectArm() { return this.rng.categorical(this.probs()); }
  update(arm, reward) {
    const advantage = reward - this.baseline;
    super.update(arm, reward);
    this.baseline += (reward - this.baseline) / this.totalPulls;
    const probs = this.probs();
    for (let i = 0; i < this.armCount; i++) {
      this.preferences[i] += this.alpha * advantage * ((i === arm ? 1 : 0) - probs[i]);
    }
  }
}
export class EXP3Bandit extends BanditAgentBase {
  constructor(armCount, opts = {}) {
    super(armCount, opts.seed ?? 1);
    this.gamma = opts.gamma ?? 0.1;
    this.weights = new Array(armCount).fill(1);
    this.lastProbs = null;
    this.algorithm = "exp3";
  }
  probs() {
    const total = this.weights.reduce((s, x) => s + x, 0);
    return this.weights.map((w) => (1 - this.gamma) * w / total + this.gamma / this.armCount);
  }
  selectArm() {
    this.lastProbs = this.probs();
    return this.rng.categorical(this.lastProbs);
  }
  update(arm, reward) {
    super.update(arm, reward);
    const p = this.lastProbs?.[arm] ?? 1 / this.armCount;
    const estimated = reward / p;
    this.weights[arm] *= Math.exp(this.gamma * estimated / this.armCount);
    const maxW = Math.max(...this.weights);
    this.weights = this.weights.map((w) => w / maxW);
  }
}
export class ContextualBanditEnv {
  constructor(opts = {}) {
    this.dim = opts.dim ?? 5;
    this.armCount = opts.armCount ?? 4;
    this.noise = opts.noise ?? 0.1;
    this.rng = new Rng(opts.seed ?? 1);
    this.thetas = Array.from({ length: this.armCount }, () =>
      Array.from({ length: this.dim }, () => this.rng.gaussian()));
    this.currentContext = null;
  }
  context() {
    this.currentContext = Array.from({ length: this.dim }, () => this.rng.gaussian());
    return this.currentContext;
  }
  expectedRewards(context = this.currentContext) {
    return this.thetas.map((theta) => dot(theta, context));
  }
  pull(arm, context = this.currentContext) {
    return dot(this.thetas[arm], context) + this.rng.gaussian(0, this.noise);
  }
  regret(arm, context = this.currentContext) {
    const rewards = this.expectedRewards(context);
    return Math.max(...rewards) - rewards[arm];
  }
  bestArm(context = this.currentContext) { return argmax(this.expectedRewards(context)); }
}
export class LinUCB {
  constructor(opts = {}) {
    this.dim = opts.dim;
    this.armCount = opts.armCount;
    this.alpha = opts.alpha ?? 1.0;
    this.lambda = opts.lambda ?? 1.0;
    this.A = Array.from({ length: this.armCount }, () => identity(this.dim).map((row) => row.map((v) => v * this.lambda)));
    this.b = Array.from({ length: this.armCount }, () => zeros(this.dim));
    this.counts = new Array(this.armCount).fill(0);
    this.algorithm = "linucb";
  }
  theta(arm) { return solveLinear(this.A[arm], this.b[arm]); }
  score(context, arm) {
    const theta = this.theta(arm);
    const Ainv = invertMatrix(this.A[arm]);
    const variance = dot(context, Ainv.map((row) => dot(row, context)));
    return dot(theta, context) + this.alpha * Math.sqrt(Math.max(0, variance));
  }
  selectArm(context) {
    const scores = Array.from({ length: this.armCount }, (_, a) => this.score(context, a));
    return argmax(scores);
  }
  update(arm, context, reward) {
    for (let i = 0; i < this.dim; i++) {
      this.b[arm][i] += reward * context[i];
      for (let j = 0; j < this.dim; j++) this.A[arm][i][j] += context[i] * context[j];
    }
    this.counts[arm]++;
  }
  run(env, steps) {
    let cumulativeRegret = 0;
    const regrets = [];
    let totalReward = 0;
    for (let t = 0; t < steps; t++) {
      const context = env.context();
      const arm = this.selectArm(context);
      const reward = env.pull(arm, context);
      cumulativeRegret += env.regret(arm, context);
      totalReward += reward;
      this.update(arm, context, reward);
      regrets.push(cumulativeRegret);
    }
    return { regrets, cumulativeRegret, meanReward: totalReward / steps };
  }
}
export class LinThompsonSampling {
  constructor(opts = {}) {
    this.dim = opts.dim;
    this.armCount = opts.armCount;
    this.lambda = opts.lambda ?? 1.0;
    this.noiseVar = opts.noiseVar ?? 0.25;
    this.rng = new Rng(opts.seed ?? 1);
    this.A = Array.from({ length: this.armCount }, () => identity(this.dim).map((row) => row.map((v) => v * this.lambda)));
    this.b = Array.from({ length: this.armCount }, () => zeros(this.dim));
    this.algorithm = "lin-ts";
  }
  selectArm(context) {
    const scores = [];
    for (let arm = 0; arm < this.armCount; arm++) {
      const mean = solveLinear(this.A[arm], this.b[arm]);
      const cov = invertMatrix(this.A[arm]).map((row) => row.map((v) => v * this.noiseVar));
      const sampledTheta = sampleMultivariateNormal(this.rng, mean, cov);
      scores.push(dot(sampledTheta, context));
    }
    return argmax(scores);
  }
  update(arm, context, reward) {
    for (let i = 0; i < this.dim; i++) {
      this.b[arm][i] += reward * context[i];
      for (let j = 0; j < this.dim; j++) this.A[arm][i][j] += context[i] * context[j];
    }
  }
  run(env, steps) {
    let cumulativeRegret = 0;
    const regrets = [];
    for (let t = 0; t < steps; t++) {
      const context = env.context();
      const arm = this.selectArm(context);
      const reward = env.pull(arm, context);
      cumulativeRegret += env.regret(arm, context);
      this.update(arm, context, reward);
      regrets.push(cumulativeRegret);
    }
    return { regrets, cumulativeRegret };
  }
}
export class EpsilonGreedyContextual {
  constructor(opts = {}) {
    this.dim = opts.dim;
    this.armCount = opts.armCount;
    this.epsilon = opts.epsilon ?? 0.1;
    this.rng = new Rng(opts.seed ?? 1);
    this.lambda = opts.lambda ?? 1;
    this.A = Array.from({ length: this.armCount }, () => identity(this.dim).map((row) => row.map((v) => v * this.lambda)));
    this.b = Array.from({ length: this.armCount }, () => zeros(this.dim));
    this.algorithm = "eps-greedy-contextual";
  }
  selectArm(context) {
    if (this.rng.bool(this.epsilon)) return this.rng.int(this.armCount);
    const scores = this.A.map((A, arm) => dot(solveLinear(A, this.b[arm]), context));
    return argmax(scores);
  }
  update(arm, context, reward) {
    for (let i = 0; i < this.dim; i++) {
      this.b[arm][i] += reward * context[i];
      for (let j = 0; j < this.dim; j++) this.A[arm][i][j] += context[i] * context[j];
    }
  }
  run(env, steps) {
    let cumulativeRegret = 0;
    for (let t = 0; t < steps; t++) {
      const context = env.context();
      const arm = this.selectArm(context);
      cumulativeRegret += env.regret(arm, context);
      this.update(arm, context, env.pull(arm, context));
    }
    return { cumulativeRegret };
  }
}
export function randomBanditBaseline(bandit, steps, seed = 1) {
  const rng = new Rng(seed);
  let cumulativeRegret = 0;
  let totalReward = 0;
  for (let t = 0; t < steps; t++) {
    const arm = rng.int(bandit.armCount);
    totalReward += bandit.pull(arm);
    cumulativeRegret += bandit.regret(arm);
  }
  return { cumulativeRegret, meanReward: totalReward / steps };
}
export function randomContextualBaseline(env, steps, seed = 1) {
  const rng = new Rng(seed);
  let cumulativeRegret = 0;
  for (let t = 0; t < steps; t++) {
    const context = env.context();
    const arm = rng.int(env.armCount);
    cumulativeRegret += env.regret(arm, context);
    env.pull(arm, context);
  }
  return { cumulativeRegret };
}
export { clip };
