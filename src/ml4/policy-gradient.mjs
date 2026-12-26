import { SeededRNG, argmax, mean, normalize, returnsToGo, softmax, stdDev } from "./rng.mjs";
import { LinearModel, MLP } from "./nn.mjs";

export class SoftmaxPolicy {
  constructor(obsDim, numActions, options = {}) {
    this.obsDim = obsDim;
    this.numActions = numActions;
    this.model = options.model ?? new LinearModel(obsDim, numActions, options);
    this.rng = options.rng ?? new SeededRNG(options.seed ?? 1);
  }

  logits(observation) {
    return this.model.forward(observation);
  }

  probabilities(observation) {
    return softmax(this.logits(observation), 1);
  }

  logProb(observation, action) {
    const probabilities = this.probabilities(observation);
    return Math.log(Math.max(1e-12, probabilities[action]));
  }

  act(observation) {
    return this.rng.sampleIndex(this.probabilities(observation));
  }

  greedyAction(observation) {
    return argmax(this.logits(observation));
  }

  entropy(observation) {
    const probabilities = this.probabilities(observation);
    let entropy = 0;
    for (const p of probabilities) {
      if (p > 0) {
        entropy -= p * Math.log(p);
      }
    }
    return entropy;
  }

  gradientOfLogProb(observation, action) {
    const probabilities = this.probabilities(observation);
    const gradLogits = probabilities.map((p, i) => (i === action ? 1 : 0) - p);
    return gradLogits;
  }

  update(observation, action, advantage, lr, entropyCoefficient = 0) {
    const probabilities = this.probabilities(observation);
    const gradLogits = probabilities.map((p, i) => (i === action ? 1 : 0) - p);
    if (entropyCoefficient !== 0) {
      let entropy = 0;
      for (const p of probabilities) {
        if (p > 0) {
          entropy -= p * Math.log(p);
        }
      }
      for (let i = 0; i < gradLogits.length; i += 1) {
        const entropyGrad = -probabilities[i] * (Math.log(Math.max(1e-12, probabilities[i])) + entropy);
        gradLogits[i] = gradLogits[i] * advantage + entropyCoefficient * entropyGrad;
      }
      const negated = gradLogits.map((g) => -g);
      this.model.update(observation, negated, lr);
      return;
    }
    const scaled = gradLogits.map((g) => -g * advantage);
    this.model.update(observation, scaled, lr);
  }
}

export class GaussianPolicy {
  constructor(obsDim, options = {}) {
    this.obsDim = obsDim;
    this.meanModel = new LinearModel(obsDim, 1, options);
    this.logStd = options.initialLogStd ?? -0.5;
    this.rng = options.rng ?? new SeededRNG(options.seed ?? 1);
  }

  meanAction(observation) {
    return this.meanModel.forward(observation)[0];
  }

  std() {
    return Math.exp(this.logStd);
  }

  act(observation) {
    return this.meanAction(observation) + this.rng.gaussian(0, this.std());
  }

  logProb(observation, action) {
    const meanValue = this.meanAction(observation);
    const std = this.std();
    const diff = action - meanValue;
    return (
      -0.5 * (diff / std) * (diff / std) -
      this.logStd -
      0.5 * Math.log(2 * Math.PI)
    );
  }

  entropy() {
    return 0.5 * Math.log(2 * Math.PI * Math.E) + this.logStd;
  }

  update(observation, action, advantage, lr) {
    const meanValue = this.meanAction(observation);
    const variance = this.std() * this.std();
    const gradMean = ((action - meanValue) / variance) * advantage;
    this.meanModel.update(observation, [-gradMean], lr);
    const gradLogStd =
      (((action - meanValue) * (action - meanValue)) / variance - 1) * advantage;
    this.logStd += lr * gradLogStd;
    this.logStd = Math.max(-4, Math.min(2, this.logStd));
  }
}

export class LinearValueBaseline {
  constructor(obsDim, options = {}) {
    this.obsDim = obsDim;
    this.model = new LinearModel(obsDim, 1, options);
  }

  value(observation) {
    return this.model.forward(observation)[0];
  }

  update(observation, target, lr) {
    const prediction = this.value(observation);
    const error = prediction - target;
    this.model.update(observation, [error], lr);
    return 0.5 * error * error;
  }
}

export class MLPValueFunction {
  constructor(obsDim, options = {}) {
    const hidden = options.hiddenSizes ?? [64, 64];
    this.net = new MLP([obsDim, ...hidden, 1], {
      activation: options.activation ?? "tanh",
      lr: options.lr ?? 0.001,
      seed: options.seed ?? 2,
    });
  }

  value(observation) {
    return this.net.forward(observation)[0];
  }

  update(observation, target) {
    return this.net.trainSample(observation, [target]);
  }

  updateBatch(observations, targets) {
    return this.net.trainBatch(
      observations,
      targets.map((t) => [t]),
    );
  }
}

export function collectEpisode(env, policy, options = {}) {
  const normalizeObs = options.normalizeObservation ?? ((obs) => obs);
  let observation = normalizeObs(env.reset(options.seed));
  const trajectory = [];
  let done = false;
  let totalReturn = 0;
  while (!done) {
    const action = policy.act(observation);
    const result = env.step(action);
    const nextObservation = normalizeObs(result.state);
    trajectory.push({
      observation,
      action,
      reward: result.reward,
      nextObservation,
      done: result.done && !result.truncated,
      logProb: typeof policy.logProb === "function"
        ? policy.logProb(observation, action)
        : 0,
    });
    totalReturn += result.reward;
    observation = nextObservation;
    done = result.done;
    if (trajectory.length > (options.maxSteps ?? 100000)) {
      break;
    }
  }
  return { trajectory, totalReturn, length: trajectory.length };
}

export function trainReinforce(env, options = {}) {
  const episodes = options.episodes ?? 300;
  const gamma = options.gamma ?? 0.99;
  const policyLr = options.policyLr ?? options.lr ?? 0.01;
  const baselineLr = options.baselineLr ?? 0.01;
  const useBaseline = options.useBaseline ?? true;
  const normalizeAdvantages = options.normalizeAdvantages ?? true;
  const entropyCoefficient = options.entropyCoefficient ?? 0;
  const rng = new SeededRNG(options.seed ?? 1);
  const obsDim = options.obsDim ?? env.obsDim;
  const policy = options.policy ?? new SoftmaxPolicy(obsDim, env.numActions, {
    seed: options.seed ?? 1,
    rng: rng.fork("policy"),
  });
  const baseline = useBaseline
    ? options.baseline ?? new LinearValueBaseline(obsDim, { seed: 5 })
    : null;
  const returns = [];
  const lengths = [];
  const baselineLosses = [];
  for (let episode = 0; episode < episodes; episode += 1) {
    const { trajectory, totalReturn } = collectEpisode(env, policy, {
      seed: rng.int(0, 1 << 30),
      normalizeObservation: options.normalizeObservation,
    });
    const rewards = trajectory.map((step) => step.reward);
    const returnsToGoValues = returnsToGo(rewards, gamma);
    let advantages = returnsToGoValues.slice();
    if (baseline) {
      advantages = trajectory.map(
        (step, i) => returnsToGoValues[i] - baseline.value(step.observation),
      );
    }
    if (normalizeAdvantages && advantages.length > 1) {
      advantages = normalize(advantages);
    }
    let baselineLoss = 0;
    for (let t = 0; t < trajectory.length; t += 1) {
      policy.update(
        trajectory[t].observation,
        trajectory[t].action,
        advantages[t],
        policyLr,
        entropyCoefficient,
      );
      if (baseline) {
        baselineLoss += baseline.update(
          trajectory[t].observation,
          returnsToGoValues[t],
          baselineLr,
        );
      }
    }
    returns.push(totalReturn);
    lengths.push(trajectory.length);
    baselineLosses.push(trajectory.length ? baselineLoss / trajectory.length : 0);
  }
  return { policy, baseline, returns, lengths, baselineLosses, algorithm: "reinforce" };
}

export class TabularActorCritic {
  constructor(numStates, numActions, options = {}) {
    this.numStates = numStates;
    this.numActions = numActions;
    this.gamma = options.gamma ?? 0.99;
    this.actorLr = options.actorLr ?? 0.01;
    this.criticLr = options.criticLr ?? 0.05;
    this.rng = options.rng ?? new SeededRNG(options.seed ?? 1);
    this.preferences = [];
    this.values = new Array(numStates).fill(0);
    for (let state = 0; state < numStates; state += 1) {
      this.preferences.push(new Array(numActions).fill(0));
    }
  }

  probabilities(state) {
    return softmax(this.preferences[state], 1);
  }

  act(state) {
    return this.rng.sampleIndex(this.probabilities(state));
  }

  greedyAction(state) {
    return argmax(this.preferences[state]);
  }

  policy() {
    return this.preferences.map((row) => argmax(row));
  }

  update(state, action, reward, nextState, done) {
    const bootstrap = done ? 0 : this.values[nextState];
    const tdError = reward + this.gamma * bootstrap - this.values[state];
    this.values[state] += this.criticLr * tdError;
    const probabilities = this.probabilities(state);
    for (let a = 0; a < this.numActions; a += 1) {
      const indicator = a === action ? 1 : 0;
      this.preferences[state][a] +=
        this.actorLr * tdError * (indicator - probabilities[a]);
    }
    return tdError;
  }
}

export function trainTabularActorCritic(env, options = {}) {
  const episodes = options.episodes ?? 500;
  const agent = options.agent ?? new TabularActorCritic(env.numStates, env.numActions, options);
  const returns = [];
  const lengths = [];
  const tdErrors = [];
  for (let episode = 0; episode < episodes; episode += 1) {
    let state = env.reset();
    let total = 0;
    let steps = 0;
    let done = false;
    while (!done) {
      const action = agent.act(state);
      const result = env.step(action);
      const terminal = result.done && !result.truncated;
      const tdError = agent.update(state, action, result.reward, result.state, terminal);
      tdErrors.push(Math.abs(tdError));
      total += result.reward;
      steps += 1;
      state = result.state;
      done = result.done;
    }
    returns.push(total);
    lengths.push(steps);
  }
  return {
    agent,
    policy: agent.policy(),
    values: Array.from(agent.values),
    returns,
    lengths,
    meanAbsTdError: mean(tdErrors),
    algorithm: "tabular-actor-critic",
  };
}

export class ActorCriticAgent {
  constructor(obsDim, numActions, options = {}) {
    this.obsDim = obsDim;
    this.numActions = numActions;
    this.gamma = options.gamma ?? 0.99;
    this.actorLr = options.actorLr ?? 0.005;
    this.criticLr = options.criticLr ?? 0.01;
    this.entropyCoefficient = options.entropyCoefficient ?? 0.001;
    this.rng = options.rng ?? new SeededRNG(options.seed ?? 1);
    this.policy = new SoftmaxPolicy(obsDim, numActions, {
      seed: options.seed ?? 1,
      rng: this.rng.fork("policy"),
    });
    this.critic = new LinearValueBaseline(obsDim, { seed: 11 });
    this.traces = null;
  }

  act(observation) {
    return this.policy.act(observation);
  }

  greedyAction(observation) {
    return this.policy.greedyAction(observation);
  }

  value(observation) {
    return this.critic.value(observation);
  }

  update(observation, action, reward, nextObservation, done) {
    const bootstrap = done ? 0 : this.critic.value(nextObservation);
    const target = reward + this.gamma * bootstrap;
    const tdError = target - this.critic.value(observation);
    this.critic.update(observation, target, this.criticLr);
    this.policy.update(
      observation,
      action,
      tdError,
      this.actorLr,
      this.entropyCoefficient,
    );
    return tdError;
  }
}

export function trainActorCritic(env, options = {}) {
  const episodes = options.episodes ?? 300;
  const rng = new SeededRNG(options.seed ?? 1);
  const obsDim = options.obsDim ?? env.obsDim;
  const agent = options.agent ?? new ActorCriticAgent(obsDim, env.numActions, options);
  const normalizeObs = options.normalizeObservation ?? ((obs) => obs);
  const returns = [];
  const lengths = [];
  const tdErrors = [];
  for (let episode = 0; episode < episodes; episode += 1) {
    let observation = normalizeObs(env.reset(rng.int(0, 1 << 30)));
    let total = 0;
    let steps = 0;
    let done = false;
    while (!done) {
      const action = agent.act(observation);
      const result = env.step(action);
      const nextObservation = normalizeObs(result.state);
      const terminal = result.done && !result.truncated;
      const tdError = agent.update(
        observation,
        action,
        result.reward,
        nextObservation,
        terminal,
      );
      tdErrors.push(Math.abs(tdError));
      total += result.reward;
      steps += 1;
      observation = nextObservation;
      done = result.done;
    }
    returns.push(total);
    lengths.push(steps);
  }
  return {
    agent,
    returns,
    lengths,
    meanAbsTdError: mean(tdErrors),
    algorithm: "actor-critic",
  };
}

export function computeGAE(rewards, values, dones, gamma, lambda, lastValue = 0) {
  const advantages = new Array(rewards.length).fill(0);
  let gae = 0;
  for (let t = rewards.length - 1; t >= 0; t -= 1) {
    const nextValue = t === rewards.length - 1 ? lastValue : values[t + 1];
    const nonTerminal = dones[t] ? 0 : 1;
    const delta = rewards[t] + gamma * nextValue * nonTerminal - values[t];
    gae = delta + gamma * lambda * nonTerminal * gae;
    advantages[t] = gae;
  }
  const returns = advantages.map((advantage, i) => advantage + values[i]);
  return { advantages, returns };
}

export function ppoClippedObjective(ratio, advantage, clipEpsilon) {
  const unclipped = ratio * advantage;
  const clippedRatio = Math.max(
    1 - clipEpsilon,
    Math.min(1 + clipEpsilon, ratio),
  );
  const clipped = clippedRatio * advantage;
  return Math.min(unclipped, clipped);
}

export class PPOAgent {
  constructor(obsDim, numActions, options = {}) {
    this.obsDim = obsDim;
    this.numActions = numActions;
    this.gamma = options.gamma ?? 0.99;
    this.gaeLambda = options.gaeLambda ?? 0.95;
    this.clipEpsilon = options.clipEpsilon ?? 0.2;
    this.entropyCoefficient = options.entropyCoefficient ?? 0.0;
    this.valueCoefficient = options.valueCoefficient ?? 0.5;
    this.rng = options.rng ?? new SeededRNG(options.seed ?? 1);
    const hidden = options.hiddenSizes ?? [64, 64];
    this.policyNet = new MLP([obsDim, ...hidden, numActions], {
      activation: options.activation ?? "tanh",
      lr: options.policyLr ?? options.lr ?? 0.0003,
      seed: options.seed ?? 1,
      gradClip: options.gradClip ?? 0.5,
    });
    this.valueNet = new MLP([obsDim, ...hidden, 1], {
      activation: options.activation ?? "tanh",
      lr: options.valueLr ?? options.lr ?? 0.001,
      seed: (options.seed ?? 1) + 100,
      gradClip: options.gradClip ?? 0.5,
    });
  }

  distribution(observation) {
    const logits = this.policyNet.forward(observation);
    return softmax(logits, 1);
  }

  logProb(observation, action) {
    const probabilities = this.distribution(observation);
    return Math.log(Math.max(1e-12, probabilities[action]));
  }

  value(observation) {
    return this.valueNet.forward(observation)[0];
  }

  act(observation) {
    const probabilities = this.distribution(observation);
    const action = this.rng.sampleIndex(probabilities);
    return {
      action,
      logProb: Math.log(Math.max(1e-12, probabilities[action])),
      value: this.value(observation),
    };
  }

  greedyAction(observation) {
    return argmax(this.policyNet.forward(observation));
  }

  entropyOf(probabilities) {
    let entropy = 0;
    for (const p of probabilities) {
      if (p > 0) {
        entropy -= p * Math.log(p);
      }
    }
    return entropy;
  }

  update(rollout, options = {}) {
    const epochs = options.epochs ?? 4;
    const minibatchSize = options.minibatchSize ?? 64;
    const { observations, actions, oldLogProbs, advantages, returns } = rollout;
    const normalizedAdvantages = normalize(advantages);
    let policyLossTotal = 0;
    let valueLossTotal = 0;
    let entropyTotal = 0;
    let clipFractionTotal = 0;
    let batches = 0;
    for (let epoch = 0; epoch < epochs; epoch += 1) {
      const indices = this.rng.shuffle(
        Array.from({ length: observations.length }, (_, i) => i),
      );
      for (let start = 0; start < indices.length; start += minibatchSize) {
        const batchIndices = indices.slice(start, start + minibatchSize);
        const policyInputs = [];
        const policyGrads = [];
        const valueInputs = [];
        const valueTargets = [];
        for (const index of batchIndices) {
          const observation = observations[index];
          const action = actions[index];
          const advantage = normalizedAdvantages[index];
          const probabilities = this.distribution(observation);
          const logProb = Math.log(Math.max(1e-12, probabilities[action]));
          const ratio = Math.exp(logProb - oldLogProbs[index]);
          const clippedRatio = Math.max(
            1 - this.clipEpsilon,
            Math.min(1 + this.clipEpsilon, ratio),
          );
          const objective = Math.min(ratio * advantage, clippedRatio * advantage);
          policyLossTotal += -objective;
          entropyTotal += this.entropyOf(probabilities);
          if (Math.abs(ratio - 1) > this.clipEpsilon) {
            clipFractionTotal += 1;
          }
          const useClipped =
            (advantage > 0 && ratio > 1 + this.clipEpsilon) ||
            (advantage < 0 && ratio < 1 - this.clipEpsilon);
          const gradLogits = new Array(this.numActions).fill(0);
          if (!useClipped) {
            for (let a = 0; a < this.numActions; a += 1) {
              const indicator = a === action ? 1 : 0;
              gradLogits[a] = -ratio * advantage * (indicator - probabilities[a]);
            }
          }
          if (this.entropyCoefficient !== 0) {
            const entropy = this.entropyOf(probabilities);
            for (let a = 0; a < this.numActions; a += 1) {
              const entropyGrad =
                -probabilities[a] *
                (Math.log(Math.max(1e-12, probabilities[a])) + entropy);
              gradLogits[a] -= this.entropyCoefficient * entropyGrad;
            }
          }
          policyInputs.push(observation);
          policyGrads.push(gradLogits);
          valueInputs.push(observation);
          valueTargets.push([returns[index]]);
          const valuePrediction = this.value(observation);
          valueLossTotal += 0.5 * (valuePrediction - returns[index]) ** 2;
        }
        this.policyNet.trainBatchWithGradients(policyInputs, policyGrads);
        this.valueNet.trainBatch(valueInputs, valueTargets);
        batches += 1;
      }
    }
    const samples = Math.max(1, observations.length * epochs);
    return {
      policyLoss: policyLossTotal / samples,
      valueLoss: valueLossTotal / samples,
      entropy: entropyTotal / samples,
      clipFraction: clipFractionTotal / samples,
      batches,
    };
  }
}

export function trainPPO(env, options = {}) {
  const iterations = options.iterations ?? 30;
  const rolloutSteps = options.rolloutSteps ?? 1024;
  const rng = new SeededRNG(options.seed ?? 1);
  const obsDim = options.obsDim ?? env.obsDim;
  const agent = options.agent ?? new PPOAgent(obsDim, env.numActions, options);
  const normalizeObs = options.normalizeObservation ?? ((obs) => obs);
  let observation = normalizeObs(env.reset(rng.int(0, 1 << 30)));
  const iterationReturns = [];
  const iterationLosses = [];
  let completedReturns = [];
  let currentReturn = 0;
  let totalSteps = 0;
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const observations = [];
    const actions = [];
    const rewards = [];
    const dones = [];
    const logProbs = [];
    const values = [];
    for (let step = 0; step < rolloutSteps; step += 1) {
      const { action, logProb, value } = agent.act(observation);
      const result = env.step(action);
      observations.push(observation);
      actions.push(action);
      rewards.push(result.reward);
      dones.push(result.done && !result.truncated);
      logProbs.push(logProb);
      values.push(value);
      currentReturn += result.reward;
      totalSteps += 1;
      if (result.done) {
        completedReturns.push(currentReturn);
        currentReturn = 0;
        observation = normalizeObs(env.reset(rng.int(0, 1 << 30)));
      } else {
        observation = normalizeObs(result.state);
      }
    }
    const lastValue = agent.value(observation);
    const { advantages, returns } = computeGAE(
      rewards,
      values,
      dones,
      agent.gamma,
      agent.gaeLambda,
      lastValue,
    );
    const losses = agent.update(
      {
        observations,
        actions,
        oldLogProbs: logProbs,
        advantages,
        returns,
      },
      { epochs: options.epochs ?? 4, minibatchSize: options.minibatchSize ?? 64 },
    );
    iterationLosses.push(losses);
    iterationReturns.push(
      completedReturns.length ? mean(completedReturns) : currentReturn,
    );
    completedReturns = [];
  }
  return {
    agent,
    iterationReturns,
    iterationLosses,
    totalSteps,
    algorithm: "ppo-lite",
  };
}

export function evaluatePolicyAgent(env, actFn, options = {}) {
  const episodes = options.episodes ?? 20;
  const rng = new SeededRNG(options.seed ?? 999);
  const normalizeObs = options.normalizeObservation ?? ((obs) => obs);
  const returns = [];
  const lengths = [];
  for (let episode = 0; episode < episodes; episode += 1) {
    let observation = normalizeObs(env.reset(rng.int(0, 1 << 30)));
    let total = 0;
    let steps = 0;
    let done = false;
    while (!done) {
      const action = actFn(observation);
      const result = env.step(action);
      total += result.reward;
      steps += 1;
      observation = normalizeObs(result.state);
      done = result.done;
    }
    returns.push(total);
    lengths.push(steps);
  }
  return {
    returns,
    lengths,
    meanReturn: mean(returns),
    stdReturn: stdDev(returns),
    meanLength: mean(lengths),
  };
}
