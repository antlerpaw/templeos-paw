import { SeededRNG, argmax, mean } from "./rng.mjs";
import { MLP } from "./nn.mjs";
import { Schedule } from "./exploration.mjs";

export class ReplayBuffer {
  constructor(capacity, options = {}) {
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new RangeError("capacity must be a positive integer");
    }
    this.capacity = capacity;
    this.buffer = new Array(capacity);
    this.position = 0;
    this.size = 0;
    this.rng = options.rng ?? new SeededRNG(options.seed ?? 1);
  }

  push(transition) {
    this.buffer[this.position] = transition;
    this.position = (this.position + 1) % this.capacity;
    if (this.size < this.capacity) {
      this.size += 1;
    }
    return this.size;
  }

  length() {
    return this.size;
  }

  isFull() {
    return this.size >= this.capacity;
  }

  sample(batchSize) {
    if (this.size === 0) {
      throw new RangeError("cannot sample from an empty replay buffer");
    }
    const count = Math.min(batchSize, this.size);
    const indices = new Set();
    while (indices.size < count) {
      indices.add(this.rng.int(0, this.size));
    }
    return Array.from(indices).map((index) => this.buffer[index]);
  }

  sampleWithIndices(batchSize) {
    if (this.size === 0) {
      throw new RangeError("cannot sample from an empty replay buffer");
    }
    const count = Math.min(batchSize, this.size);
    const indices = new Set();
    while (indices.size < count) {
      indices.add(this.rng.int(0, this.size));
    }
    const indexList = Array.from(indices);
    return {
      indices: indexList,
      transitions: indexList.map((index) => this.buffer[index]),
    };
  }

  all() {
    return this.buffer.slice(0, this.size);
  }

  clear() {
    this.buffer = new Array(this.capacity);
    this.position = 0;
    this.size = 0;
  }
}

export class PrioritizedReplayBuffer {
  constructor(capacity, options = {}) {
    this.capacity = capacity;
    this.alpha = options.alpha ?? 0.6;
    this.beta = options.beta ?? 0.4;
    this.betaIncrement = options.betaIncrement ?? 0.001;
    this.epsilon = options.epsilon ?? 1e-6;
    this.buffer = new Array(capacity);
    this.priorities = new Float64Array(capacity).fill(1);
    this.position = 0;
    this.size = 0;
    this.maxPriority = 1;
    this.rng = options.rng ?? new SeededRNG(options.seed ?? 1);
  }

  push(transition, priority = null) {
    this.buffer[this.position] = transition;
    this.priorities[this.position] =
      priority !== null ? Math.pow(Math.abs(priority) + this.epsilon, this.alpha) : this.maxPriority;
    this.position = (this.position + 1) % this.capacity;
    if (this.size < this.capacity) {
      this.size += 1;
    }
  }

  length() {
    return this.size;
  }

  totalPriority() {
    let total = 0;
    for (let i = 0; i < this.size; i += 1) {
      total += this.priorities[i];
    }
    return total;
  }

  sample(batchSize) {
    if (this.size === 0) {
      throw new RangeError("cannot sample from an empty replay buffer");
    }
    this.beta = Math.min(1, this.beta + this.betaIncrement);
    const total = this.totalPriority();
    const segment = total / batchSize;
    const indices = [];
    const transitions = [];
    const weights = [];
    for (let i = 0; i < batchSize; i += 1) {
      const draw = this.rng.range(segment * i, segment * (i + 1));
      let cumulative = 0;
      let chosen = this.size - 1;
      for (let index = 0; index < this.size; index += 1) {
        cumulative += this.priorities[index];
        if (draw <= cumulative) {
          chosen = index;
          break;
        }
      }
      indices.push(chosen);
      transitions.push(this.buffer[chosen]);
      const prob = this.priorities[chosen] / total;
      weights.push(Math.pow(this.size * prob, -this.beta));
    }
    const maxWeight = Math.max(...weights);
    const normalizedWeights = weights.map((w) => w / maxWeight);
    return { indices, transitions, weights: normalizedWeights };
  }

  updatePriorities(indices, tdErrors) {
    for (let i = 0; i < indices.length; i += 1) {
      const priority = Math.pow(Math.abs(tdErrors[i]) + this.epsilon, this.alpha);
      this.priorities[indices[i]] = priority;
      if (priority > this.maxPriority) {
        this.maxPriority = priority;
      }
    }
  }

  clear() {
    this.buffer = new Array(this.capacity);
    this.priorities = new Float64Array(this.capacity).fill(1);
    this.position = 0;
    this.size = 0;
    this.maxPriority = 1;
  }
}

export class DQNAgent {
  constructor(obsDim, numActions, options = {}) {
    this.obsDim = obsDim;
    this.numActions = numActions;
    this.gamma = options.gamma ?? 0.99;
    this.batchSize = options.batchSize ?? 32;
    this.targetSyncInterval = options.targetSyncInterval ?? 100;
    this.softTau = options.softTau ?? null;
    this.doubleDQN = options.doubleDQN ?? true;
    this.lossKind = options.loss ?? "huber";
    this.rng = options.rng ?? new SeededRNG(options.seed ?? 1);
    const hidden = options.hiddenSizes ?? [64, 64];
    const networkOptions = {
      activation: options.activation ?? "relu",
      lr: options.lr ?? 0.001,
      seed: options.seed ?? 1,
      gradClip: options.gradClip ?? 10,
      weightDecay: options.weightDecay ?? 0,
    };
    this.onlineNet = new MLP([obsDim, ...hidden, numActions], networkOptions);
    this.targetNet = this.onlineNet.clone();
    this.replay = options.prioritized
      ? new PrioritizedReplayBuffer(options.replayCapacity ?? 10000, {
          rng: this.rng.fork("replay"),
          alpha: options.priorityAlpha,
          beta: options.priorityBeta,
        })
      : new ReplayBuffer(options.replayCapacity ?? 10000, {
          rng: this.rng.fork("replay"),
        });
    this.prioritized = Boolean(options.prioritized);
    this.epsilonSchedule = new Schedule(options.epsilonDecayKind ?? "linear", {
      start: options.epsilonStart ?? 1,
      end: options.epsilonEnd ?? 0.05,
      totalSteps: options.epsilonDecaySteps ?? 5000,
      decayRate: options.epsilonDecayRate ?? 0.0005,
    });
    this.trainSteps = 0;
    this.actSteps = 0;
    this.losses = [];
    this.tdErrors = [];
  }

  epsilon() {
    return this.epsilonSchedule.valueAt(this.actSteps);
  }

  qValues(observation) {
    return this.onlineNet.forward(observation);
  }

  greedyAction(observation) {
    return argmax(this.qValues(observation));
  }

  act(observation, explore = true) {
    this.actSteps += 1;
    if (explore && this.rng.bernoulli(this.epsilon())) {
      return this.rng.int(0, this.numActions);
    }
    return this.greedyAction(observation);
  }

  remember(transition) {
    this.replay.push(transition);
  }

  computeTargets(transitions) {
    const targets = [];
    const tdErrors = [];
    for (const transition of transitions) {
      const currentQ = this.onlineNet.forward(transition.state);
      let target = transition.reward;
      if (!transition.done) {
        let bootstrap;
        if (this.doubleDQN) {
          const onlineNext = this.onlineNet.forward(transition.nextState);
          const bestAction = argmax(onlineNext);
          bootstrap = this.targetNet.forward(transition.nextState)[bestAction];
        } else {
          bootstrap = Math.max(...this.targetNet.forward(transition.nextState));
        }
        target = transition.reward + this.gamma * bootstrap;
      }
      targets.push(target);
      tdErrors.push(target - currentQ[transition.action]);
    }
    return { targets, tdErrors };
  }

  trainStep() {
    if (this.replay.length() < Math.min(this.batchSize, 8)) {
      return null;
    }
    let transitions;
    let indices = null;
    let weights = null;
    if (this.prioritized) {
      const sampled = this.replay.sample(this.batchSize);
      transitions = sampled.transitions;
      indices = sampled.indices;
      weights = sampled.weights;
    } else {
      transitions = this.replay.sample(this.batchSize);
    }
    const { targets, tdErrors } = this.computeTargets(transitions);
    const inputs = [];
    const gradOutputs = [];
    let loss = 0;
    for (let i = 0; i < transitions.length; i += 1) {
      const transition = transitions[i];
      const error = tdErrors[i];
      const weight = weights ? weights[i] : 1;
      if (this.lossKind === "huber") {
        const absError = Math.abs(error);
        loss += absError <= 1 ? 0.5 * error * error : absError - 0.5;
      } else {
        loss += 0.5 * error * error;
      }
      let grad = this.lossKind === "huber"
        ? -Math.max(-1, Math.min(1, error))
        : -error;
      grad *= weight;
      const gradOutput = new Array(this.numActions).fill(0);
      gradOutput[transition.action] = grad;
      inputs.push(transition.state);
      gradOutputs.push(gradOutput);
    }
    this.onlineNet.trainBatchWithGradients(inputs, gradOutputs);
    if (this.prioritized && indices) {
      this.replay.updatePriorities(indices, tdErrors);
    }
    this.trainSteps += 1;
    const meanLoss = loss / transitions.length;
    this.losses.push(meanLoss);
    this.tdErrors.push(mean(tdErrors.map((e) => Math.abs(e))));
    if (this.softTau !== null) {
      this.targetNet.softUpdateFrom(this.onlineNet, this.softTau);
    } else if (this.trainSteps % this.targetSyncInterval === 0) {
      this.syncTarget();
    }
    return meanLoss;
  }

  syncTarget() {
    this.targetNet.copyFrom(this.onlineNet);
  }

  observe(transition, train = true) {
    this.remember(transition);
    if (!train) {
      return null;
    }
    return this.trainStep();
  }

  save() {
    return {
      kind: "dqn-agent",
      obsDim: this.obsDim,
      numActions: this.numActions,
      gamma: this.gamma,
      doubleDQN: this.doubleDQN,
      trainSteps: this.trainSteps,
      actSteps: this.actSteps,
      onlineNet: this.onlineNet.getWeights(),
      targetNet: this.targetNet.getWeights(),
    };
  }

  load(data) {
    if (data.obsDim !== this.obsDim || data.numActions !== this.numActions) {
      throw new RangeError("saved agent dimensions do not match");
    }
    this.onlineNet.setWeights(data.onlineNet);
    this.targetNet.setWeights(data.targetNet);
    this.trainSteps = data.trainSteps ?? 0;
    this.actSteps = data.actSteps ?? 0;
    return this;
  }
}

export function trainDQN(env, options = {}) {
  const episodes = options.episodes ?? 200;
  const rng = new SeededRNG(options.seed ?? 1);
  const obsDim = options.obsDim ?? env.obsDim;
  const agent = options.agent ?? new DQNAgent(obsDim, env.numActions, options);
  const normalize = options.normalizeObservation ?? ((obs) => obs);
  const returns = [];
  const lengths = [];
  const episodeLosses = [];
  let totalSteps = 0;
  for (let episode = 0; episode < episodes; episode += 1) {
    let observation = normalize(env.reset(rng.int(0, 1 << 30)));
    let episodeReturn = 0;
    let steps = 0;
    let done = false;
    const lossesThisEpisode = [];
    while (!done) {
      const action = agent.act(observation, true);
      const result = env.step(action);
      const nextObservation = normalize(result.state);
      const terminal = result.done && !result.truncated;
      const loss = agent.observe({
        state: observation,
        action,
        reward: result.reward,
        nextState: nextObservation,
        done: terminal,
      });
      if (loss !== null) {
        lossesThisEpisode.push(loss);
      }
      episodeReturn += result.reward;
      steps += 1;
      totalSteps += 1;
      observation = nextObservation;
      done = result.done;
      if (options.onStep) {
        options.onStep({ episode, steps, agent, result });
      }
    }
    returns.push(episodeReturn);
    lengths.push(steps);
    episodeLosses.push(lossesThisEpisode.length ? mean(lossesThisEpisode) : 0);
    if (options.onEpisode) {
      options.onEpisode({ episode, episodeReturn, steps, agent });
    }
  }
  return { agent, returns, lengths, episodeLosses, totalSteps };
}

export function evaluateDQNAgent(env, agent, options = {}) {
  const episodes = options.episodes ?? 20;
  const normalize = options.normalizeObservation ?? ((obs) => obs);
  const rng = new SeededRNG(options.seed ?? 999);
  const returns = [];
  const lengths = [];
  for (let episode = 0; episode < episodes; episode += 1) {
    let observation = normalize(env.reset(rng.int(0, 1 << 30)));
    let total = 0;
    let steps = 0;
    let done = false;
    while (!done) {
      const action = agent.greedyAction(observation);
      const result = env.step(action);
      total += result.reward;
      steps += 1;
      observation = normalize(result.state);
      done = result.done;
    }
    returns.push(total);
    lengths.push(steps);
  }
  return {
    returns,
    lengths,
    meanReturn: mean(returns),
    meanLength: mean(lengths),
  };
}
