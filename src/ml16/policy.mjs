import { Rng, softmax, logSoftmax, entropy, argmax, clip, discountedReturns, gaeAdvantages, normalize } from "./rng.mjs";
import { MLP } from "./nn.mjs";
export class CategoricalPolicy {
  constructor(opts = {}) {
    this.obsDim = opts.obsDim;
    this.actionCount = opts.actionCount;
    this.rng = new Rng(opts.seed ?? 1);
    const hidden = opts.hidden ?? [64, 64];
    this.net = new MLP({ sizes: [this.obsDim, ...hidden, this.actionCount], lr: opts.lr ?? 0.001, seed: opts.seed ?? 1 });
    this.obsTransform = opts.obsTransform ?? ((o) => o);
  }
  logits(obs) { return this.net.predict(this.obsTransform(obs)); }
  probs(obs, temperature = 1) { return softmax(this.logits(obs), temperature); }
  logProbs(obs) { return logSoftmax(this.logits(obs)); }
  act(obs, explore = true) {
    if (!explore) return argmax(this.logits(obs));
    return this.rng.categorical(this.probs(obs));
  }
  sampleWithLogProb(obs) {
    const probs = this.probs(obs);
    const action = this.rng.categorical(probs);
    return { action, logProb: Math.log(Math.max(1e-12, probs[action])), probs };
  }
  entropy(obs) { return entropy(this.probs(obs)); }
  update(obs, action, advantage, entropyCoef = 0) {
    const input = this.obsTransform(obs);
    const cache = {};
    const logits = this.net.forward(input, cache);
    const probs = softmax(logits);
    const grad = probs.map((p, i) => -advantage * ((i === action ? 1 : 0) - p));
    if (entropyCoef > 0) {
      const ent = entropy(probs);
      for (let i = 0; i < grad.length; i++) {
        grad[i] -= entropyCoef * (-probs[i] * (Math.log(Math.max(1e-12, probs[i])) + ent));
      }
    }
    const { gradWeights, gradBiases } = this.net.backward(cache, grad);
    this.net.applyGrads(gradWeights, gradBiases, 10);
  }
  batchUpdate(samples, entropyCoef = 0) {
    if (!samples.length) return;
    const total = this.net.zeroGrads();
    for (const sample of samples) {
      const input = this.obsTransform(sample.obs);
      const cache = {};
      const logits = this.net.forward(input, cache);
      const probs = softmax(logits);
      const adv = sample.advantage / samples.length;
      const grad = probs.map((prob, i) => -adv * ((i === sample.action ? 1 : 0) - prob));
      if (entropyCoef > 0) {
        const ent = entropy(probs);
        for (let i = 0; i < grad.length; i++) {
          grad[i] -= entropyCoef / samples.length * (-probs[i] * (Math.log(Math.max(1e-12, probs[i])) + ent));
        }
      }
      const { gradWeights, gradBiases } = this.net.backward(cache, grad);
      this.net.accumulateGrads(total, gradWeights, gradBiases);
    }
    this.net.applyGrads(total.gradWeights, total.gradBiases, 10);
  }
}
export class ValueNetwork {
  constructor(opts = {}) {
    this.obsDim = opts.obsDim;
    const hidden = opts.hidden ?? [64, 64];
    this.net = new MLP({ sizes: [this.obsDim, ...hidden, 1], lr: opts.lr ?? 0.001, seed: (opts.seed ?? 1) + 101 });
    this.obsTransform = opts.obsTransform ?? ((o) => o);
  }
  value(obs) { return this.net.predict(this.obsTransform(obs))[0]; }
  update(obs, target) {
    return this.net.trainSample(this.obsTransform(obs), [target], "mse");
  }
  batchUpdate(samples) {
    return this.net.trainBatch(samples.map((s) => this.obsTransform(s.obs)), samples.map((s) => [s.target]), "mse");
  }
}
function collectEpisode(env, policy, rng) {
  let obs = env.reset(rng.nextUint32());
  const traj = [];
  let total = 0;
  for (;;) {
    const { action, logProb } = policy.sampleWithLogProb(obs);
    const r = env.step(action);
    traj.push({ obs, action, reward: r.reward, nextObs: r.state, done: r.done, terminated: r.terminated, logProb });
    total += r.reward;
    obs = r.state;
    if (r.done) break;
  }
  return { traj, total };
}
export class ReinforceAgent {
  constructor(opts = {}) {
    this.policy = new CategoricalPolicy(opts);
    this.gamma = opts.gamma ?? 0.99;
    this.baseline = opts.baseline ?? true;
    this.entropyCoef = opts.entropyCoef ?? 0;
    this.valueNet = this.baseline ? new ValueNetwork({ ...opts, lr: opts.valueLr ?? 0.001 }) : null;
    this.rng = new Rng(opts.seed ?? 1);
    this.algorithm = "reinforce";
    this.episodesTrained = 0;
  }
  act(obs, explore = true) { return this.policy.act(obs, explore); }
  greedyAction(obs) { return this.policy.act(obs, false); }
  train(env, episodes = 300, opts = {}) {
    const rng = new Rng(opts.seed ?? this.rng.nextUint32());
    const returns = [];
    for (let ep = 0; ep < episodes; ep++) {
      const { traj, total } = collectEpisode(env, this.policy, rng);
      const rewards = traj.map((t) => t.reward);
      const returnsToGo = discountedReturns(rewards, this.gamma);
      let advantages;
      if (this.baseline) {
        advantages = traj.map((t, i) => returnsToGo[i] - this.valueNet.value(t.obs));
        this.valueNet.batchUpdate(traj.map((t, i) => ({ obs: t.obs, target: returnsToGo[i] })));
      } else {
        const mean = returnsToGo.reduce((s, x) => s + x, 0) / returnsToGo.length;
        advantages = returnsToGo.map((g) => g - mean);
      }
      const normalized = opts.normalizeAdvantages === false ? advantages : normalize(advantages);
      this.policy.batchUpdate(
        traj.map((t, i) => ({ obs: t.obs, action: t.action, advantage: normalized[i] })),
        this.entropyCoef);
      returns.push(total);
      this.episodesTrained++;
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
  checkpoint() {
    return { algorithm: this.algorithm, policy: this.policy.net.toJSON(), value: this.valueNet?.net.toJSON() ?? null, episodesTrained: this.episodesTrained };
  }
}
export class ActorCriticAgent {
  constructor(opts = {}) {
    this.policy = new CategoricalPolicy(opts);
    this.valueNet = new ValueNetwork({ ...opts, lr: opts.valueLr ?? 0.001 });
    this.gamma = opts.gamma ?? 0.99;
    this.entropyCoef = opts.entropyCoef ?? 0.01;
    this.rng = new Rng(opts.seed ?? 1);
    this.algorithm = "actor-critic";
    this.totalSteps = 0;
  }
  act(obs, explore = true) { return this.policy.act(obs, explore); }
  greedyAction(obs) { return this.policy.act(obs, false); }
  train(env, episodes = 300, opts = {}) {
    const rng = new Rng(opts.seed ?? this.rng.nextUint32());
    const returns = [];
    const nStep = opts.nStep ?? 5;
    for (let ep = 0; ep < episodes; ep++) {
      let obs = env.reset(rng.nextUint32());
      let total = 0;
      let buffer = [];
      for (;;) {
        const { action } = this.policy.sampleWithLogProb(obs);
        const r = env.step(action);
        buffer.push({ obs, action, reward: r.reward, nextObs: r.state, done: r.done, terminated: r.terminated });
        total += r.reward;
        this.totalSteps++;
        obs = r.state;
        if (buffer.length >= nStep || r.done) {
          const bootstrap = r.terminated ? 0 : this.valueNet.value(obs);
          const rewards = buffer.map((t) => t.reward);
          const targets = discountedReturns(rewards, this.gamma, bootstrap);
          const rawAdvantages = buffer.map((t, i) => targets[i] - this.valueNet.value(t.obs));
          // Do not normalize advantages within a short n-step buffer: when the
          // value net is already close, raw advantages are tiny and dividing
          // by their std amplifies pure noise into full-size policy updates,
          // which made training collapse on some Node versions (CI run24:
          // actor-critic 9.12 vs random 21.7). A fixed scale keeps the update
          // proportional to the actual advantage.
          const advantages = rawAdvantages.map((a) => a / 10);
          this.policy.batchUpdate(
            buffer.map((t, i) => ({ obs: t.obs, action: t.action, advantage: advantages[i] })),
            this.entropyCoef);
          this.valueNet.batchUpdate(buffer.map((t, i) => ({ obs: t.obs, target: targets[i] })));
          buffer = [];
        }
        if (r.done) break;
      }
      returns.push(total);
    }
    return { returns, meanReturn: returns.reduce((s, x) => s + x, 0) / episodes };
  }
  evaluate(env, episodes = 50, seed = 999) {
    return new ReinforceAgent({ obsDim: 1, actionCount: 1 }).evaluate.call({ greedyAction: (o) => this.greedyAction(o) }, env, episodes, seed);
  }
  checkpoint() {
    return { algorithm: this.algorithm, policy: this.policy.net.toJSON(), value: this.valueNet.net.toJSON(), totalSteps: this.totalSteps };
  }
}
export class PPOLiteAgent {
  constructor(opts = {}) {
    this.policy = new CategoricalPolicy(opts);
    this.valueNet = new ValueNetwork({ ...opts, lr: opts.valueLr ?? 0.001 });
    this.gamma = opts.gamma ?? 0.99;
    this.lambda = opts.lambda ?? 0.95;
    this.clipRatio = opts.clipRatio ?? 0.2;
    this.entropyCoef = opts.entropyCoef ?? 0.01;
    this.valueCoef = opts.valueCoef ?? 0.5;
    this.epochs = opts.epochs ?? 4;
    this.rolloutSteps = opts.rolloutSteps ?? 512;
    this.minibatchSize = opts.minibatchSize ?? 64;
    this.rng = new Rng(opts.seed ?? 1);
    this.algorithm = "ppo-lite";
    this.totalSteps = 0;
  }
  act(obs, explore = true) { return this.policy.act(obs, explore); }
  greedyAction(obs) { return this.policy.act(obs, false); }
  collectRollout(env, rng, stateHolder) {
    const rollout = [];
    let episodeReturns = [];
    let currentReturn = stateHolder.currentReturn;
    let obs = stateHolder.obs;
    for (let step = 0; step < this.rolloutSteps; step++) {
      const { action, logProb } = this.policy.sampleWithLogProb(obs);
      const value = this.valueNet.value(obs);
      const r = env.step(action);
      rollout.push({ obs, action, reward: r.reward, done: r.done, terminated: r.terminated, logProb, value });
      currentReturn += r.reward;
      this.totalSteps++;
      obs = r.state;
      if (r.done) {
        episodeReturns.push(currentReturn);
        currentReturn = 0;
        obs = env.reset(rng.nextUint32());
      }
    }
    stateHolder.obs = obs;
    stateHolder.currentReturn = currentReturn;
    return { rollout, episodeReturns, lastValue: this.valueNet.value(obs) };
  }
  update(rollout, lastValue) {
    const rewards = rollout.map((t) => t.reward);
    const values = rollout.map((t) => t.value);
    const dones = rollout.map((t) => t.terminated);
    const advantages = gaeAdvantages(rewards, values, dones, this.gamma, this.lambda, lastValue);
    const returnsToGo = advantages.map((a, i) => a + values[i]);
    const normalizedAdv = normalize(advantages);
    let policyLoss = 0; let valueLoss = 0; let entropySum = 0; let clipFraction = 0; let count = 0;
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      const indices = this.rng.shuffle(rollout.map((_, i) => i));
      for (let start = 0; start < indices.length; start += this.minibatchSize) {
        const batchIdx = indices.slice(start, start + this.minibatchSize);
        const totalGrads = this.policy.net.zeroGrads();
        for (const i of batchIdx) {
          const t = rollout[i];
          const input = this.policy.obsTransform(t.obs);
          const cache = {};
          const logits = this.policy.net.forward(input, cache);
          const probs = softmax(logits);
          const logProb = Math.log(Math.max(1e-12, probs[t.action]));
          const ratio = Math.exp(logProb - t.logProb);
          const adv = normalizedAdv[i];
          const clippedRatio = clip(ratio, 1 - this.clipRatio, 1 + this.clipRatio);
          const useClipped = adv >= 0 ? ratio > 1 + this.clipRatio : ratio < 1 - this.clipRatio;
          policyLoss += -Math.min(ratio * adv, clippedRatio * adv);
          clipFraction += useClipped ? 1 : 0;
          entropySum += entropy(probs);
          count++;
          let gradScale = 0;
          if (!useClipped) gradScale = -ratio * adv / batchIdx.length;
          const grad = probs.map((p, a) => gradScale * ((a === t.action ? 1 : 0) - p));
          const ent = entropy(probs);
          for (let a = 0; a < grad.length; a++) {
            grad[a] -= this.entropyCoef * (-probs[a] * (Math.log(Math.max(1e-12, probs[a])) + ent)) / batchIdx.length;
          }
          const { gradWeights, gradBiases } = this.policy.net.backward(cache, grad);
          this.policy.net.accumulateGrads(totalGrads, gradWeights, gradBiases);
        }
        this.policy.net.applyGrads(totalGrads.gradWeights, totalGrads.gradBiases, 10);
        const valueSamples = batchIdx.map((i) => ({ obs: rollout[i].obs, target: returnsToGo[i] }));
        valueLoss += this.valueNet.batchUpdate(valueSamples);
      }
    }
    return {
      policyLoss: policyLoss / Math.max(1, count),
      valueLoss: valueLoss / Math.max(1, this.epochs),
      entropy: entropySum / Math.max(1, count),
      clipFraction: clipFraction / Math.max(1, count),
    };
  }
  train(env, iterations = 20, opts = {}) {
    const rng = new Rng(opts.seed ?? this.rng.nextUint32());
    const stateHolder = { obs: env.reset(rng.nextUint32()), currentReturn: 0 };
    const returns = [];
    const stats = [];
    for (let iter = 0; iter < iterations; iter++) {
      const { rollout, episodeReturns, lastValue } = this.collectRollout(env, rng, stateHolder);
      returns.push(...episodeReturns);
      const updateStats = this.update(rollout, lastValue);
      stats.push(updateStats);
      if (opts.onIteration) opts.onIteration(iter, episodeReturns, updateStats);
    }
    return {
      returns,
      meanReturn: returns.length ? returns.reduce((s, x) => s + x, 0) / returns.length : 0,
      stats,
    };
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
  checkpoint() {
    return { algorithm: this.algorithm, policy: this.policy.net.toJSON(), value: this.valueNet.net.toJSON(), totalSteps: this.totalSteps };
  }
}
export class GaussianPolicy {
  constructor(opts = {}) {
    this.obsDim = opts.obsDim;
    this.actionDim = opts.actionDim ?? 1;
    this.rng = new Rng(opts.seed ?? 1);
    const hidden = opts.hidden ?? [64, 64];
    this.meanNet = new MLP({ sizes: [this.obsDim, ...hidden, this.actionDim], lr: opts.lr ?? 0.001, seed: opts.seed ?? 1, outputActivation: "tanh" });
    this.logStd = new Array(this.actionDim).fill(opts.logStd ?? -0.5);
    this.obsTransform = opts.obsTransform ?? ((o) => o);
  }
  mean(obs) { return this.meanNet.predict(this.obsTransform(obs)); }
  std() { return this.logStd.map((v) => Math.exp(clip(v, -4, 1))); }
  act(obs, explore = true) {
    const mean = this.mean(obs);
    if (!explore) return mean;
    const std = this.std();
    return mean.map((m, i) => clip(m + this.rng.gaussian(0, std[i]), -1, 1));
  }
  logProb(obs, action) {
    const mean = this.mean(obs);
    const std = this.std();
    let lp = 0;
    for (let i = 0; i < this.actionDim; i++) {
      const z = (action[i] - mean[i]) / std[i];
      lp += -0.5 * z * z - Math.log(std[i]) - 0.5 * Math.log(2 * Math.PI);
    }
    return lp;
  }
  update(obs, action, advantage) {
    const input = this.obsTransform(obs);
    const cache = {};
    const mean = this.meanNet.forward(input, cache);
    const std = this.std();
    const grad = mean.map((m, i) => -advantage * (action[i] - m) / (std[i] * std[i]));
    const { gradWeights, gradBiases } = this.meanNet.backward(cache, grad);
    this.meanNet.applyGrads(gradWeights, gradBiases, 10);
  }
}
export class GaussianActorCritic {
  constructor(opts = {}) {
    this.policy = new GaussianPolicy(opts);
    this.valueNet = new ValueNetwork({ ...opts, lr: opts.valueLr ?? 0.001 });
    this.gamma = opts.gamma ?? 0.99;
    this.rng = new Rng(opts.seed ?? 1);
    this.algorithm = "gaussian-actor-critic";
    this.actionScale = opts.actionScale ?? 1;
  }
  act(obs, explore = true) {
    const a = this.policy.act(obs, explore);
    return a.length === 1 ? a[0] * this.actionScale : a.map((x) => x * this.actionScale);
  }
  greedyAction(obs) { return this.act(obs, false); }
  train(env, episodes = 100, opts = {}) {
    const rng = new Rng(opts.seed ?? this.rng.nextUint32());
    const returns = [];
    for (let ep = 0; ep < episodes; ep++) {
      let obs = env.reset(rng.nextUint32());
      let total = 0;
      for (;;) {
        const rawAction = this.policy.act(obs, true);
        const envAction = rawAction.length === 1 ? rawAction[0] * this.actionScale : rawAction;
        const r = env.step(envAction);
        const target = r.reward + (r.terminated ? 0 : this.gamma * this.valueNet.value(r.state));
        const advantage = target - this.valueNet.value(obs);
        this.policy.update(obs, rawAction, advantage * 0.01);
        this.valueNet.update(obs, target);
        total += r.reward;
        obs = r.state;
        if (r.done) break;
      }
      returns.push(total);
    }
    return { returns, meanReturn: returns.reduce((s, x) => s + x, 0) / episodes };
  }
  evaluate(env, episodes = 20, seed = 999) {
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
