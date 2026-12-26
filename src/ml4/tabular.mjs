import { SeededRNG, argmax, maxValue, mean } from "./rng.mjs";
import { Schedule, epsilonGreedyAction, greedyActionWithTies, softmaxAction } from "./exploration.mjs";

export class QTable {
  constructor(numStates, numActions, options = {}) {
    this.numStates = numStates;
    this.numActions = numActions;
    const initial = options.initialValue ?? 0;
    this.values = [];
    for (let state = 0; state < numStates; state += 1) {
      if (typeof initial === "function") {
        const row = [];
        for (let action = 0; action < numActions; action += 1) {
          row.push(initial(state, action));
        }
        this.values.push(row);
      } else {
        this.values.push(new Array(numActions).fill(initial));
      }
    }
    this.visits = [];
    for (let state = 0; state < numStates; state += 1) {
      this.visits.push(new Array(numActions).fill(0));
    }
  }

  get(state, action) {
    return this.values[state][action];
  }

  set(state, action, value) {
    this.values[state][action] = value;
  }

  row(state) {
    return this.values[state];
  }

  bestAction(state, rng = null) {
    return greedyActionWithTies(this.values[state], rng);
  }

  bestValue(state) {
    return maxValue(this.values[state]);
  }

  policy() {
    return this.values.map((row) => argmax(row));
  }

  stateValues() {
    return this.values.map((row) => maxValue(row));
  }

  update(state, action, target, alpha) {
    const current = this.values[state][action];
    const next = current + alpha * (target - current);
    this.values[state][action] = next;
    this.visits[state][action] += 1;
    return next - current;
  }

  clone() {
    const copy = new QTable(this.numStates, this.numActions);
    copy.values = this.values.map((row) => Array.from(row));
    copy.visits = this.visits.map((row) => Array.from(row));
    return copy;
  }

  toArray() {
    return this.values.map((row) => Array.from(row));
  }

  static fromArray(values) {
    const table = new QTable(values.length, values[0].length);
    table.values = values.map((row) => Array.from(row));
    return table;
  }

  coverage() {
    let visited = 0;
    for (const row of this.visits) {
      for (const count of row) {
        if (count > 0) {
          visited += 1;
        }
      }
    }
    return visited / (this.numStates * this.numActions);
  }
}

function resolveAlpha(options, visits) {
  if (typeof options.alpha === "function") {
    return options.alpha(visits);
  }
  if (options.alphaSchedule === "inverse") {
    return 1 / (1 + visits);
  }
  return options.alpha ?? 0.1;
}

function makeEpsilonSchedule(options, episodes) {
  if (options.epsilonSchedule instanceof Schedule) {
    return options.epsilonSchedule;
  }
  return new Schedule(options.epsilonDecayKind ?? "linear", {
    start: options.epsilonStart ?? options.epsilon ?? 0.2,
    end: options.epsilonEnd ?? 0.01,
    totalSteps: options.epsilonDecayEpisodes ?? episodes,
    decayRate: options.epsilonDecayRate ?? 0.001,
  });
}

function baseResult(qTable, returns, lengths, extra = {}) {
  return {
    qTable,
    Q: qTable.toArray(),
    policy: qTable.policy(),
    values: qTable.stateValues(),
    returns,
    lengths,
    meanReturn: mean(returns),
    meanLength: mean(lengths),
    ...extra,
  };
}

export function trainQLearning(env, options = {}) {
  const episodes = options.episodes ?? 500;
  const gamma = options.gamma ?? env.gamma ?? 0.99;
  const rng = options.rng ?? new SeededRNG(options.seed ?? 1);
  const qTable = options.qTable ?? new QTable(env.numStates, env.numActions, options);
  const epsilonSchedule = makeEpsilonSchedule(options, episodes);
  const returns = [];
  const lengths = [];
  let totalSteps = 0;
  for (let episode = 0; episode < episodes; episode += 1) {
    const epsilon = epsilonSchedule.valueAt(episode);
    let state = env.reset();
    let episodeReturn = 0;
    let steps = 0;
    let done = false;
    while (!done) {
      const action = epsilonGreedyAction(qTable.row(state), epsilon, rng);
      const result = env.step(action);
      const visits = qTable.visits[state][action];
      const alpha = resolveAlpha(options, visits);
      const target = result.done && result.terminated !== false && !result.truncated
        ? result.reward
        : result.reward + gamma * qTable.bestValue(result.state);
      qTable.update(state, action, target, alpha);
      episodeReturn += result.reward;
      steps += 1;
      totalSteps += 1;
      state = result.state;
      done = result.done;
      if (steps > (options.maxStepsPerEpisode ?? 100000)) {
        break;
      }
    }
    returns.push(episodeReturn);
    lengths.push(steps);
  }
  return baseResult(qTable, returns, lengths, { totalSteps, algorithm: "q-learning" });
}

export function trainSarsa(env, options = {}) {
  const episodes = options.episodes ?? 500;
  const gamma = options.gamma ?? env.gamma ?? 0.99;
  const rng = options.rng ?? new SeededRNG(options.seed ?? 1);
  const qTable = options.qTable ?? new QTable(env.numStates, env.numActions, options);
  const epsilonSchedule = makeEpsilonSchedule(options, episodes);
  const returns = [];
  const lengths = [];
  let totalSteps = 0;
  for (let episode = 0; episode < episodes; episode += 1) {
    const epsilon = epsilonSchedule.valueAt(episode);
    let state = env.reset();
    let action = epsilonGreedyAction(qTable.row(state), epsilon, rng);
    let episodeReturn = 0;
    let steps = 0;
    let done = false;
    while (!done) {
      const result = env.step(action);
      let nextAction = null;
      let target = result.reward;
      if (!result.done || result.truncated) {
        nextAction = epsilonGreedyAction(qTable.row(result.state), epsilon, rng);
        target = result.reward + gamma * qTable.get(result.state, nextAction);
      }
      const alpha = resolveAlpha(options, qTable.visits[state][action]);
      qTable.update(state, action, target, alpha);
      episodeReturn += result.reward;
      steps += 1;
      totalSteps += 1;
      state = result.state;
      action = nextAction;
      done = result.done;
      if (steps > (options.maxStepsPerEpisode ?? 100000)) {
        break;
      }
    }
    returns.push(episodeReturn);
    lengths.push(steps);
  }
  return baseResult(qTable, returns, lengths, { totalSteps, algorithm: "sarsa" });
}

export function expectedSarsaTarget(qRow, epsilon, reward, gamma, done) {
  if (done) {
    return reward;
  }
  const best = argmax(qRow);
  let expectation = 0;
  for (let action = 0; action < qRow.length; action += 1) {
    const prob = epsilon / qRow.length + (action === best ? 1 - epsilon : 0);
    expectation += prob * qRow[action];
  }
  return reward + gamma * expectation;
}

export function trainExpectedSarsa(env, options = {}) {
  const episodes = options.episodes ?? 500;
  const gamma = options.gamma ?? env.gamma ?? 0.99;
  const rng = options.rng ?? new SeededRNG(options.seed ?? 1);
  const qTable = options.qTable ?? new QTable(env.numStates, env.numActions, options);
  const epsilonSchedule = makeEpsilonSchedule(options, episodes);
  const returns = [];
  const lengths = [];
  let totalSteps = 0;
  for (let episode = 0; episode < episodes; episode += 1) {
    const epsilon = epsilonSchedule.valueAt(episode);
    let state = env.reset();
    let episodeReturn = 0;
    let steps = 0;
    let done = false;
    while (!done) {
      const action = epsilonGreedyAction(qTable.row(state), epsilon, rng);
      const result = env.step(action);
      const terminal = result.done && !result.truncated;
      const target = expectedSarsaTarget(
        qTable.row(result.state),
        epsilon,
        result.reward,
        gamma,
        terminal,
      );
      const alpha = resolveAlpha(options, qTable.visits[state][action]);
      qTable.update(state, action, target, alpha);
      episodeReturn += result.reward;
      steps += 1;
      totalSteps += 1;
      state = result.state;
      done = result.done;
    }
    returns.push(episodeReturn);
    lengths.push(steps);
  }
  return baseResult(qTable, returns, lengths, { totalSteps, algorithm: "expected-sarsa" });
}

export function trainDoubleQLearning(env, options = {}) {
  const episodes = options.episodes ?? 500;
  const gamma = options.gamma ?? env.gamma ?? 0.99;
  const rng = options.rng ?? new SeededRNG(options.seed ?? 1);
  const qA = new QTable(env.numStates, env.numActions, options);
  const qB = new QTable(env.numStates, env.numActions, options);
  const epsilonSchedule = makeEpsilonSchedule(options, episodes);
  const returns = [];
  const lengths = [];
  let totalSteps = 0;
  const combinedRow = (state) => {
    const row = [];
    for (let action = 0; action < env.numActions; action += 1) {
      row.push(qA.get(state, action) + qB.get(state, action));
    }
    return row;
  };
  for (let episode = 0; episode < episodes; episode += 1) {
    const epsilon = epsilonSchedule.valueAt(episode);
    let state = env.reset();
    let episodeReturn = 0;
    let steps = 0;
    let done = false;
    while (!done) {
      const action = epsilonGreedyAction(combinedRow(state), epsilon, rng);
      const result = env.step(action);
      const updateA = rng.bernoulli(0.5);
      const primary = updateA ? qA : qB;
      const secondary = updateA ? qB : qA;
      let target = result.reward;
      if (!result.done || result.truncated) {
        const bestNext = primary.bestAction(result.state);
        target = result.reward + gamma * secondary.get(result.state, bestNext);
      }
      const alpha = resolveAlpha(options, primary.visits[state][action]);
      primary.update(state, action, target, alpha);
      episodeReturn += result.reward;
      steps += 1;
      totalSteps += 1;
      state = result.state;
      done = result.done;
    }
    returns.push(episodeReturn);
    lengths.push(steps);
  }
  const combined = new QTable(env.numStates, env.numActions);
  for (let state = 0; state < env.numStates; state += 1) {
    for (let action = 0; action < env.numActions; action += 1) {
      combined.set(state, action, (qA.get(state, action) + qB.get(state, action)) / 2);
    }
  }
  return baseResult(combined, returns, lengths, {
    totalSteps,
    algorithm: "double-q",
    qA,
    qB,
  });
}

export class LearnedModel {
  constructor(numStates, numActions) {
    this.numStates = numStates;
    this.numActions = numActions;
    this.transitions = new Map();
    this.visitedPairs = [];
    this.seen = new Set();
  }

  observe(state, action, reward, nextState, done) {
    const key = `${state}:${action}`;
    if (!this.seen.has(key)) {
      this.seen.add(key);
      this.visitedPairs.push([state, action]);
    }
    const existing = this.transitions.get(key);
    if (!existing) {
      this.transitions.set(key, {
        outcomes: new Map([[nextState, { count: 1, rewardSum: reward, doneCount: done ? 1 : 0 }]]),
        total: 1,
      });
      return;
    }
    existing.total += 1;
    const outcome = existing.outcomes.get(nextState) ?? {
      count: 0,
      rewardSum: 0,
      doneCount: 0,
    };
    outcome.count += 1;
    outcome.rewardSum += reward;
    outcome.doneCount += done ? 1 : 0;
    existing.outcomes.set(nextState, outcome);
  }

  sample(rng) {
    if (this.visitedPairs.length === 0) {
      return null;
    }
    const [state, action] = rng.choice(this.visitedPairs);
    const entry = this.transitions.get(`${state}:${action}`);
    const states = Array.from(entry.outcomes.keys());
    const probabilities = states.map((s) => entry.outcomes.get(s).count / entry.total);
    const nextState = states[rng.sampleIndex(probabilities)];
    const outcome = entry.outcomes.get(nextState);
    return {
      state,
      action,
      reward: outcome.rewardSum / outcome.count,
      nextState,
      done: outcome.doneCount / outcome.count > 0.5,
    };
  }

  size() {
    return this.visitedPairs.length;
  }
}

export function trainDynaQ(env, options = {}) {
  const episodes = options.episodes ?? 200;
  const gamma = options.gamma ?? env.gamma ?? 0.99;
  const planningSteps = options.planningSteps ?? 20;
  const rng = options.rng ?? new SeededRNG(options.seed ?? 1);
  const qTable = options.qTable ?? new QTable(env.numStates, env.numActions, options);
  const model = new LearnedModel(env.numStates, env.numActions);
  const epsilonSchedule = makeEpsilonSchedule(options, episodes);
  const returns = [];
  const lengths = [];
  let totalSteps = 0;
  let planningUpdates = 0;
  const applyUpdate = (state, action, reward, nextState, done) => {
    const target = done ? reward : reward + gamma * qTable.bestValue(nextState);
    const alpha = resolveAlpha(options, qTable.visits[state][action]);
    qTable.update(state, action, target, alpha);
  };
  for (let episode = 0; episode < episodes; episode += 1) {
    const epsilon = epsilonSchedule.valueAt(episode);
    let state = env.reset();
    let episodeReturn = 0;
    let steps = 0;
    let done = false;
    while (!done) {
      const action = epsilonGreedyAction(qTable.row(state), epsilon, rng);
      const result = env.step(action);
      const terminal = result.done && !result.truncated;
      applyUpdate(state, action, result.reward, result.state, terminal);
      model.observe(state, action, result.reward, result.state, terminal);
      for (let plan = 0; plan < planningSteps; plan += 1) {
        const simulated = model.sample(rng);
        if (!simulated) {
          break;
        }
        applyUpdate(
          simulated.state,
          simulated.action,
          simulated.reward,
          simulated.nextState,
          simulated.done,
        );
        planningUpdates += 1;
      }
      episodeReturn += result.reward;
      steps += 1;
      totalSteps += 1;
      state = result.state;
      done = result.done;
    }
    returns.push(episodeReturn);
    lengths.push(steps);
  }
  return baseResult(qTable, returns, lengths, {
    totalSteps,
    planningUpdates,
    model,
    algorithm: "dyna-q",
  });
}

export function trainMonteCarloControl(env, options = {}) {
  const episodes = options.episodes ?? 1000;
  const gamma = options.gamma ?? env.gamma ?? 0.99;
  const rng = options.rng ?? new SeededRNG(options.seed ?? 1);
  const qTable = options.qTable ?? new QTable(env.numStates, env.numActions, options);
  const epsilonSchedule = makeEpsilonSchedule(options, episodes);
  const firstVisit = options.firstVisit ?? true;
  const returnsSum = new Map();
  const returnsCount = new Map();
  const returns = [];
  const lengths = [];
  let totalSteps = 0;
  for (let episode = 0; episode < episodes; episode += 1) {
    const epsilon = epsilonSchedule.valueAt(episode);
    let state = env.reset();
    const trajectory = [];
    let done = false;
    while (!done) {
      const action = epsilonGreedyAction(qTable.row(state), epsilon, rng);
      const result = env.step(action);
      trajectory.push({ state, action, reward: result.reward });
      totalSteps += 1;
      state = result.state;
      done = result.done;
      if (trajectory.length > (options.maxStepsPerEpisode ?? 100000)) {
        break;
      }
    }
    let episodeReturn = 0;
    for (const step of trajectory) {
      episodeReturn += step.reward;
    }
    returns.push(episodeReturn);
    lengths.push(trajectory.length);
    let g = 0;
    const seenInEpisode = new Set();
    const reversed = [];
    for (let t = trajectory.length - 1; t >= 0; t -= 1) {
      g = gamma * g + trajectory[t].reward;
      reversed.push({ ...trajectory[t], g });
    }
    for (const step of reversed) {
      const key = `${step.state}:${step.action}`;
      if (firstVisit && seenInEpisode.has(key)) {
        continue;
      }
      seenInEpisode.add(key);
      returnsSum.set(key, (returnsSum.get(key) ?? 0) + step.g);
      returnsCount.set(key, (returnsCount.get(key) ?? 0) + 1);
      const average = returnsSum.get(key) / returnsCount.get(key);
      if (options.alpha !== undefined) {
        const current = qTable.get(step.state, step.action);
        qTable.set(step.state, step.action, current + options.alpha * (step.g - current));
        qTable.visits[step.state][step.action] += 1;
      } else {
        qTable.set(step.state, step.action, average);
        qTable.visits[step.state][step.action] += 1;
      }
    }
  }
  return baseResult(qTable, returns, lengths, { totalSteps, algorithm: "monte-carlo" });
}

export function trainTDLambda(env, options = {}) {
  const episodes = options.episodes ?? 500;
  const gamma = options.gamma ?? env.gamma ?? 0.99;
  const lambda = options.lambda ?? 0.8;
  const traceType = options.traceType ?? "accumulating";
  const control = options.control ?? "sarsa";
  const rng = options.rng ?? new SeededRNG(options.seed ?? 1);
  const qTable = options.qTable ?? new QTable(env.numStates, env.numActions, options);
  const epsilonSchedule = makeEpsilonSchedule(options, episodes);
  const returns = [];
  const lengths = [];
  let totalSteps = 0;
  for (let episode = 0; episode < episodes; episode += 1) {
    const epsilon = epsilonSchedule.valueAt(episode);
    const traces = [];
    for (let state = 0; state < env.numStates; state += 1) {
      traces.push(new Array(env.numActions).fill(0));
    }
    let state = env.reset();
    let action = epsilonGreedyAction(qTable.row(state), epsilon, rng);
    let episodeReturn = 0;
    let steps = 0;
    let done = false;
    while (!done) {
      const result = env.step(action);
      let nextAction = null;
      let bootstrap = 0;
      if (!result.done || result.truncated) {
        nextAction = epsilonGreedyAction(qTable.row(result.state), epsilon, rng);
        if (control === "q") {
          bootstrap = qTable.bestValue(result.state);
        } else if (control === "expected") {
          const target = expectedSarsaTarget(qTable.row(result.state), epsilon, 0, 1, false);
          bootstrap = target;
        } else {
          bootstrap = qTable.get(result.state, nextAction);
        }
      }
      const tdError =
        result.reward + gamma * bootstrap - qTable.get(state, action);
      if (traceType === "replacing") {
        traces[state][action] = 1;
      } else if (traceType === "dutch") {
        const alpha = resolveAlpha(options, qTable.visits[state][action]);
        traces[state][action] += 1 - alpha * gamma * lambda * traces[state][action];
      } else {
        traces[state][action] += 1;
      }
      const alpha = resolveAlpha(options, qTable.visits[state][action]);
      const exploratory =
        control === "q" &&
        nextAction !== null &&
        nextAction !== qTable.bestAction(result.state);
      for (let s = 0; s < env.numStates; s += 1) {
        for (let a = 0; a < env.numActions; a += 1) {
          if (traces[s][a] !== 0) {
            qTable.values[s][a] += alpha * tdError * traces[s][a];
            if (exploratory || result.done) {
              traces[s][a] = 0;
            } else {
              traces[s][a] *= gamma * lambda;
              if (Math.abs(traces[s][a]) < 1e-10) {
                traces[s][a] = 0;
              }
            }
          }
        }
      }
      qTable.visits[state][action] += 1;
      episodeReturn += result.reward;
      steps += 1;
      totalSteps += 1;
      state = result.state;
      action = nextAction;
      done = result.done;
    }
    returns.push(episodeReturn);
    lengths.push(steps);
  }
  return baseResult(qTable, returns, lengths, {
    totalSteps,
    algorithm: `td-lambda-${control}`,
    lambda,
  });
}

export function trainSoftmaxQLearning(env, options = {}) {
  const episodes = options.episodes ?? 500;
  const gamma = options.gamma ?? env.gamma ?? 0.99;
  const rng = options.rng ?? new SeededRNG(options.seed ?? 1);
  const qTable = new QTable(env.numStates, env.numActions, options);
  const temperatureSchedule = new Schedule("linear", {
    start: options.temperatureStart ?? 1,
    end: options.temperatureEnd ?? 0.05,
    totalSteps: episodes,
  });
  const returns = [];
  const lengths = [];
  for (let episode = 0; episode < episodes; episode += 1) {
    const temperature = temperatureSchedule.valueAt(episode);
    let state = env.reset();
    let episodeReturn = 0;
    let steps = 0;
    let done = false;
    while (!done) {
      const action = softmaxAction(qTable.row(state), temperature, rng);
      const result = env.step(action);
      const target =
        result.done && !result.truncated
          ? result.reward
          : result.reward + gamma * qTable.bestValue(result.state);
      const alpha = resolveAlpha(options, qTable.visits[state][action]);
      qTable.update(state, action, target, alpha);
      episodeReturn += result.reward;
      steps += 1;
      state = result.state;
      done = result.done;
    }
    returns.push(episodeReturn);
    lengths.push(steps);
  }
  return baseResult(qTable, returns, lengths, { algorithm: "softmax-q" });
}

export function evaluateTabularPolicy(env, policy, options = {}) {
  const episodes = options.episodes ?? 50;
  const rng = new SeededRNG(options.seed ?? 123);
  const returns = [];
  const lengths = [];
  let successes = 0;
  for (let episode = 0; episode < episodes; episode += 1) {
    let state = env.reset(rng.int(0, 1 << 30));
    let total = 0;
    let steps = 0;
    let done = false;
    let lastInfo = null;
    while (!done) {
      const result = env.step(policy[state]);
      total += result.reward;
      steps += 1;
      state = result.state;
      done = result.done;
      lastInfo = result.info;
    }
    if (lastInfo && lastInfo.kind === "goal") {
      successes += 1;
    }
    returns.push(total);
    lengths.push(steps);
  }
  return {
    returns,
    lengths,
    meanReturn: mean(returns),
    meanLength: mean(lengths),
    successRate: successes / episodes,
  };
}
