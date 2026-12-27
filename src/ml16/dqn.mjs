import { Rng, Schedule, argmax, epsilonGreedyAction } from "./rng.mjs";
import { MLP, ReplayBuffer, PrioritizedReplayBuffer, NStepBuffer } from "./nn.mjs";
export class DQNAgent {
  constructor(opts = {}) {
    this.obsDim = opts.obsDim;
    this.actionCount = opts.actionCount;
    this.gamma = opts.gamma ?? 0.99;
    this.batchSize = opts.batchSize ?? 32;
    this.replayCapacity = opts.replayCapacity ?? 10000;
    this.warmup = opts.warmup ?? 200;
    this.targetSync = opts.targetSync ?? 200;
    this.tau = opts.tau ?? null;
    this.double = opts.double ?? false;
    this.prioritized = opts.prioritized ?? false;
    this.nStep = opts.nStep ?? 1;
    this.rng = new Rng(opts.seed ?? 1);
    this.epsilon = new Schedule({
      start: opts.epsilonStart ?? 1, end: opts.epsilonEnd ?? 0.05,
      decaySteps: opts.epsilonDecay ?? 5000, kind: "linear",
    });
    const hidden = opts.hidden ?? [64, 64];
    this.online = new MLP({ sizes: [this.obsDim, ...hidden, this.actionCount], lr: opts.lr ?? 0.001, seed: opts.seed ?? 1, activation: opts.activation ?? "relu" });
    this.target = this.online.clone();
    this.replay = this.prioritized
      ? new PrioritizedReplayBuffer(this.replayCapacity, { seed: opts.seed ?? 1 })
      : new ReplayBuffer(this.replayCapacity, opts.seed ?? 1);
    this.totalSteps = 0;
    this.learnSteps = 0;
    this.losses = [];
    this.algorithm = this.double ? "double-dqn" : "dqn";
    this.obsTransform = opts.obsTransform ?? ((obs) => obs);
  }
  qValues(obs) { return this.online.predict(this.obsTransform(obs)); }
  act(obs, explore = true) {
    const eps = explore ? this.epsilon.value(this.totalSteps) : 0;
    return epsilonGreedyAction(this.rng, this.qValues(obs), eps);
  }
  greedyAction(obs) { return argmax(this.qValues(obs)); }
  remember(transition) {
    const stored = {
      state: this.obsTransform(transition.state),
      action: transition.action,
      reward: transition.reward,
      nextState: this.obsTransform(transition.nextState),
      done: transition.terminated ?? transition.done,
      discount: transition.discount ?? this.gamma,
    };
    this.replay.push(stored);
  }
  computeTargets(batch) {
    return batch.map((t) => {
      if (t.done) return t.reward;
      const discount = t.discount ?? this.gamma;
      if (this.double) {
        const onlineNext = this.online.predict(t.nextState);
        const best = argmax(onlineNext);
        return t.reward + discount * this.target.predict(t.nextState)[best];
      }
      return t.reward + discount * Math.max(...this.target.predict(t.nextState));
    });
  }
  learn() {
    if (this.replay.size() < Math.max(this.warmup, this.batchSize)) return null;
    let batch;
    let indices = null;
    if (this.prioritized) {
      const sampled = this.replay.sample(this.batchSize);
      batch = sampled.batch;
      indices = sampled.indices;
    } else batch = this.replay.sample(this.batchSize);
    const targets = this.computeTargets(batch);
    const tdErrors = batch.map((t, i) => targets[i] - this.online.predict(t.state)[t.action]);
    const loss = this.online.trainMaskedBatch(
      batch.map((t) => t.state), batch.map((t) => t.action), targets, "huber");
    if (this.prioritized && indices) this.replay.updatePriorities(indices, tdErrors);
    this.learnSteps++;
    this.losses.push(loss);
    if (this.tau !== null) this.target.softUpdateFrom(this.online, this.tau);
    else if (this.learnSteps % this.targetSync === 0) this.target.copyFrom(this.online);
    return loss;
  }
  train(env, episodes = 200, opts = {}) {
    const rng = new Rng(opts.seed ?? this.rng.nextUint32());
    const returns = [];
    const learnEvery = opts.learnEvery ?? 1;
    for (let ep = 0; ep < episodes; ep++) {
      let obs = env.reset(rng.nextUint32());
      const nStepBuffer = this.nStep > 1 ? new NStepBuffer(this.nStep, this.gamma) : null;
      let total = 0;
      for (;;) {
        const action = this.act(obs, true);
        const r = env.step(action);
        const transition = { state: obs, action, reward: r.reward, nextState: r.state, done: r.done, terminated: r.terminated };
        if (nStepBuffer) {
          for (const ready of nStepBuffer.push(transition)) this.remember(ready);
          if (r.done) for (const ready of nStepBuffer.flush()) this.remember(ready);
        } else this.remember(transition);
        total += r.reward;
        this.totalSteps++;
        if (this.totalSteps % learnEvery === 0) this.learn();
        obs = r.state;
        if (r.done) break;
      }
      returns.push(total);
      if (opts.onEpisode) opts.onEpisode(ep, total);
    }
    return { returns, meanReturn: returns.reduce((s, x) => s + x, 0) / episodes, losses: this.losses };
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
    return {
      algorithm: this.algorithm, obsDim: this.obsDim, actionCount: this.actionCount,
      online: this.online.toJSON(), target: this.target.toJSON(),
      totalSteps: this.totalSteps, learnSteps: this.learnSteps,
      epsilon: this.epsilon.toJSON(), gamma: this.gamma, double: this.double,
    };
  }
  static fromCheckpoint(cp, opts = {}) {
    const agent = new DQNAgent({ obsDim: cp.obsDim, actionCount: cp.actionCount, gamma: cp.gamma, double: cp.double, ...opts });
    agent.online = MLP.fromJSON(cp.online, { lr: opts.lr ?? 0.001 });
    agent.target = MLP.fromJSON(cp.target, { lr: opts.lr ?? 0.001 });
    agent.totalSteps = cp.totalSteps;
    agent.learnSteps = cp.learnSteps;
    agent.epsilon = Schedule.fromJSON(cp.epsilon);
    return agent;
  }
}
export class DuelingDQNAgent extends DQNAgent {
  constructor(opts = {}) {
    super(opts);
    this.algorithm = "dueling-dqn";
    const hidden = opts.hidden ?? [64];
    this.valueNet = new MLP({ sizes: [this.obsDim, ...hidden, 1], lr: opts.lr ?? 0.001, seed: (opts.seed ?? 1) + 7 });
    this.advantageNet = new MLP({ sizes: [this.obsDim, ...hidden, this.actionCount], lr: opts.lr ?? 0.001, seed: (opts.seed ?? 1) + 13 });
    this.targetValue = this.valueNet.clone();
    this.targetAdvantage = this.advantageNet.clone();
  }
  qFrom(valueNet, advantageNet, obs) {
    const v = valueNet.predict(obs)[0];
    const adv = advantageNet.predict(obs);
    const meanAdv = adv.reduce((s, x) => s + x, 0) / adv.length;
    return adv.map((a) => v + a - meanAdv);
  }
  qValues(obs) { return this.qFrom(this.valueNet, this.advantageNet, this.obsTransform(obs)); }
  learn() {
    if (this.replay.size() < Math.max(this.warmup, this.batchSize)) return null;
    const batch = this.replay.sample(this.batchSize);
    let totalLoss = 0;
    for (const t of batch) {
      let target = t.reward;
      if (!t.done) {
        const nextQ = this.qFrom(this.targetValue, this.targetAdvantage, t.nextState);
        target += this.gamma * Math.max(...nextQ);
      }
      const currentQ = this.qFrom(this.valueNet, this.advantageNet, t.state);
      const error = currentQ[t.action] - target;
      const gradQ = new Array(this.actionCount).fill(0);
      gradQ[t.action] = Math.max(-1, Math.min(1, error)) / batch.length;
      totalLoss += Math.abs(error);
      const meanGrad = gradQ.reduce((s, x) => s + x, 0) / this.actionCount;
      const advGrad = gradQ.map((g) => g - meanGrad);
      const valueGrad = [gradQ.reduce((s, x) => s + x, 0)];
      const vCache = {}; this.valueNet.forward(t.state, vCache);
      const vGrads = this.valueNet.backward(vCache, valueGrad);
      this.valueNet.applyGrads(vGrads.gradWeights, vGrads.gradBiases, 10);
      const aCache = {}; this.advantageNet.forward(t.state, aCache);
      const aGrads = this.advantageNet.backward(aCache, advGrad);
      this.advantageNet.applyGrads(aGrads.gradWeights, aGrads.gradBiases, 10);
    }
    this.learnSteps++;
    if (this.learnSteps % this.targetSync === 0) {
      this.targetValue.copyFrom(this.valueNet);
      this.targetAdvantage.copyFrom(this.advantageNet);
    }
    const loss = totalLoss / batch.length;
    this.losses.push(loss);
    return loss;
  }
}
export function trainDQNOnEnv(env, opts = {}) {
  const agent = new DQNAgent(opts);
  const history = agent.train(env, opts.episodes ?? 200, opts);
  const evaluation = agent.evaluate(env, opts.evalEpisodes ?? 50, opts.evalSeed ?? 4242);
  return { agent, history, evaluation };
}
