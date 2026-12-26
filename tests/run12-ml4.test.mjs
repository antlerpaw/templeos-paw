import test from "node:test";
import assert from "node:assert/strict";
import * as rl from "../src/ml4/index.mjs";

const cartpoleNorm = (o) => [o[0] / 2.4, o[1], o[2] * 5, o[3]];
const maze = () => rl.makeLavaMaze({ seed: 2 });

function evalMaze(policy) {
  return rl.evaluateTabularPolicy(maze(), policy, { episodes: 20, seed: 3 });
}

test("seeded RNG is deterministic and gaussian is sane", () => {
  const a = new rl.SeededRNG(42);
  const b = new rl.SeededRNG(42);
  const seqA = a.fill(100, (rng) => rng.next());
  const seqB = b.fill(100, (rng) => rng.next());
  assert.deepEqual(seqA, seqB);
  const rng = new rl.SeededRNG(7);
  const samples = rng.fill(4000, (r) => r.gaussian(2, 0.5));
  assert.ok(Math.abs(rl.mean(samples) - 2) < 0.05);
  assert.ok(Math.abs(rl.stdDev(samples) - 0.5) < 0.05);
  const shuffled = new rl.SeededRNG(1).shuffle([1, 2, 3, 4, 5]);
  assert.deepEqual([...shuffled].sort(), [1, 2, 3, 4, 5]);
  const beta = new rl.SeededRNG(3).fill(200, (r) => r.beta(2, 5));
  assert.ok(beta.every((v) => v >= 0 && v <= 1));
});

test("gridworld lava, goal, walls and slip transitions", () => {
  const env = new rl.GridWorld({
    rows: 3,
    cols: 3,
    start: [0, 0],
    goals: [[0, 2]],
    lava: [[0, 1]],
    walls: [[1, 0]],
    seed: 1,
  });
  env.reset();
  const intoLava = env.step(rl.ACTION_RIGHT);
  assert.equal(intoLava.reward, -1);
  assert.equal(intoLava.done, true);
  assert.equal(intoLava.info.kind, "lava");
  env.reset();
  const intoWall = env.step(rl.ACTION_DOWN);
  assert.equal(intoWall.state, 0);
  assert.equal(intoWall.info.hitWall, true);
  const slippery = rl.makeFrozenLake({ seed: 1, slip: 0.3 });
  for (let state = 0; state < slippery.numStates; state += 1) {
    for (let action = 0; action < 4; action += 1) {
      const transitions = slippery.transitions(state, action);
      const total = transitions.reduce((sum, t) => sum + t.prob, 0);
      assert.ok(Math.abs(total - 1) < 1e-9, `probs sum at ${state},${action}`);
    }
  }
  assert.equal(rl.makeLavaMaze().shortestPathLength(), 10);
  assert.match(env.render(), /G/);
});

test("cartpole and mountain car physics bounds", () => {
  const cartpole = new rl.CartPole({ seed: 1 });
  const obs = cartpole.reset(5);
  assert.equal(obs.length, 4);
  assert.ok(obs.every((v) => Math.abs(v) <= 0.05));
  cartpole.setState([0, 0, 0.5, 0]);
  const fallen = cartpole.step(1);
  assert.equal(fallen.terminated, true);
  const car = new rl.MountainCar({ seed: 1 });
  car.reset(3);
  let result;
  for (let i = 0; i < 200; i += 1) {
    const action = car.state[1] >= 0 ? 2 : 0;
    result = car.step(action);
    assert.ok(car.state[0] >= -1.2 && car.state[0] <= 0.6);
    assert.ok(Math.abs(car.state[1]) <= 0.07 + 1e-12);
    if (result.done) break;
  }
  assert.equal(result.terminated, true);
});

test("value iteration finds optimal policy on lava maze", () => {
  const env = rl.makeLavaMaze({ seed: 1 });
  const solved = rl.valueIteration(env.toMDP());
  assert.equal(solved.converged, true);
  assert.ok(solved.residual < 1e-8);
  const evaluation = evalMaze(solved.policy);
  assert.equal(evaluation.successRate, 1);
  assert.ok(evaluation.meanReturn > 9.5);
  assert.equal(evaluation.meanLength, 10);
});

test("policy iteration matches value iteration", () => {
  const env = rl.makeLavaMaze({ seed: 1 });
  const vi = rl.valueIteration(env.toMDP());
  const pi = rl.policyIteration(env.toMDP());
  assert.equal(pi.converged, true);
  for (let state = 0; state < env.numStates; state += 1) {
    assert.ok(Math.abs(vi.values[state] - pi.values[state]) < 1e-6);
  }
  assert.equal(evalMaze(pi.policy).successRate, 1);
  const modified = rl.modifiedPolicyIteration(env.toMDP(), { evaluationSweeps: 3 });
  assert.equal(evalMaze(modified.policy).successRate, 1);
});

test("exact and iterative policy evaluation agree", () => {
  const env = rl.makeFrozenLake({ seed: 1, slip: 0.2 });
  const mdp = env.toMDP();
  const { policy } = rl.valueIteration(mdp);
  const exact = rl.evaluatePolicyExact(mdp, policy);
  const iterative = rl.evaluatePolicyIterative(mdp, policy, { theta: 1e-12 });
  for (let state = 0; state < env.numStates; state += 1) {
    assert.ok(Math.abs(exact.values[state] - iterative.values[state]) < 1e-6);
  }
  const soft = rl.epsilonSoftPolicy(policy, 0.2, env.numActions);
  const softValues = rl.evaluatePolicyExact(mdp, soft).values;
  assert.ok(softValues[0] <= exact.values[0] + 1e-9);
  const evaluation = rl.evaluatePolicy(env, (s) => policy[s], {
    episodes: 200,
    seed: 11,
  });
  assert.ok(evaluation.successRate > 0.5);
});

test("Q-learning solves gridworld above return threshold", () => {
  const result = rl.trainQLearning(rl.makeLavaMaze({ seed: 1 }), {
    episodes: 800,
    seed: 1,
    alpha: 0.2,
    epsilonStart: 0.3,
    epsilonEnd: 0.02,
  });
  const evaluation = evalMaze(result.policy);
  assert.equal(evaluation.successRate, 1);
  assert.ok(evaluation.meanReturn > 9);
  assert.ok(rl.finalWindowMean(result.returns, 50) > 5);
  assert.ok(result.qTable.coverage() > 0.5);
});

test("SARSA solves gridworld", () => {
  const result = rl.trainSarsa(rl.makeLavaMaze({ seed: 1 }), {
    episodes: 600,
    seed: 1,
    alpha: 0.2,
  });
  assert.equal(evalMaze(result.policy).successRate, 1);
});

test("Expected SARSA solves gridworld", () => {
  const result = rl.trainExpectedSarsa(rl.makeLavaMaze({ seed: 1 }), {
    episodes: 600,
    seed: 1,
    alpha: 0.2,
  });
  assert.equal(evalMaze(result.policy).successRate, 1);
  assert.ok(rl.finalWindowMean(result.returns, 50) > 8);
});

test("Double Q-learning solves gridworld", () => {
  const result = rl.trainDoubleQLearning(rl.makeLavaMaze({ seed: 1 }), {
    episodes: 600,
    seed: 1,
    alpha: 0.2,
  });
  assert.equal(evalMaze(result.policy).successRate, 1);
  assert.ok(result.qA && result.qB);
});

test("Dyna-Q planning solves gridworld with few episodes", () => {
  const result = rl.trainDynaQ(rl.makeLavaMaze({ seed: 1 }), {
    episodes: 150,
    seed: 1,
    alpha: 0.2,
    planningSteps: 20,
  });
  assert.equal(evalMaze(result.policy).successRate, 1);
  assert.ok(result.planningUpdates > 1000);
  assert.ok(result.model.size() > 50);
});

test("Monte Carlo control solves empty room", () => {
  const result = rl.trainMonteCarloControl(
    rl.makeEmptyRoom(4, 4, { seed: 1, goalReward: 1, stepReward: -0.04 }),
    { episodes: 2000, seed: 1, epsilonStart: 0.4, epsilonEnd: 0.05 },
  );
  const evaluation = rl.evaluateTabularPolicy(
    rl.makeEmptyRoom(4, 4, { seed: 2 }),
    result.policy,
    { episodes: 10, seed: 5 },
  );
  assert.equal(evaluation.successRate, 1);
  assert.ok(evaluation.meanReturn > 0.7);
});

test("TD(lambda) eligibility traces solve gridworld", () => {
  for (const traceType of ["accumulating", "replacing", "dutch"]) {
    const result = rl.trainTDLambda(rl.makeLavaMaze({ seed: 1 }), {
      episodes: 600,
      seed: 1,
      alpha: 0.1,
      lambda: 0.8,
      traceType,
    });
    assert.equal(evalMaze(result.policy).successRate, 1, traceType);
  }
});

test("tabular actor-critic solves gridworld", () => {
  const result = rl.trainTabularActorCritic(rl.makeLavaMaze({ seed: 1 }), {
    episodes: 800,
    seed: 1,
    actorLr: 0.05,
    criticLr: 0.1,
  });
  assert.equal(evalMaze(result.policy).successRate, 1);
});

test("bandit UCB and Thompson keep regret low", () => {
  const probs = [0.2, 0.5, 0.8, 0.3];
  const ucb = new rl.UCB1Bandit(4, { seed: 1 });
  const ucbRun = rl.runBandit(ucb, new rl.BernoulliBandit(probs, { seed: 1 }), 500);
  assert.equal(ucb.bestArm(), 2);
  assert.ok(ucbRun.cumulativeRegret < 60);
  assert.ok(ucbRun.averageReward > 0.65);
  const thompson = new rl.ThompsonSamplingBandit(4, { seed: 1 });
  const tsRun = rl.runBandit(
    thompson,
    new rl.BernoulliBandit(probs, { seed: 2 }),
    500,
  );
  assert.equal(thompson.bestArm(), 2);
  assert.ok(tsRun.cumulativeRegret < 60);
  const eps = new rl.EpsilonGreedyBandit(4, { seed: 1, epsilon: 0.1 });
  const epsRun = rl.runBandit(eps, new rl.BernoulliBandit(probs, { seed: 3 }), 500);
  assert.ok(epsRun.cumulativeRegret < 90);
  const gradient = new rl.GradientBandit(4, { seed: 1, alpha: 0.1 });
  const gradRun = rl.runBandit(
    gradient,
    new rl.BernoulliBandit(probs, { seed: 4 }),
    1000,
  );
  assert.ok(Number.isFinite(gradRun.cumulativeRegret));
  assert.ok(gradient.probabilities()[2] > 0.4);
});

test("contextual bandit LinUCB learns", () => {
  const bandit = new rl.ContextualBandit(
    [
      [1, 0],
      [0, 1],
      [-1, -1],
    ],
    { seed: 1, noiseStd: 0.1 },
  );
  const agent = new rl.LinUCBBandit(3, 2, { seed: 1, alpha: 0.5 });
  const run = rl.runContextualBandit(agent, bandit, 300);
  assert.ok(run.averageRegret < 0.35);
});

test("exploration schedules, UCB selector and softmax", () => {
  assert.equal(rl.linearDecay(1, 0, 0, 100), 1);
  assert.equal(rl.linearDecay(1, 0, 100, 100), 0);
  assert.ok(rl.exponentialDecay(1, 0.01, 10000, 0.01) >= 0.01);
  const schedule = new rl.Schedule("linear", { start: 1, end: 0, totalSteps: 10 });
  assert.equal(schedule.valueAt(5), 0.5);
  const selector = new rl.UCBSelector(3, { seed: 1 });
  const first = selector.select([0, 0, 0]);
  selector.update(first);
  const second = selector.select([0, 0, 0]);
  assert.notEqual(second, first);
  const probs = rl.softmaxProbabilities([1, 2, 3], 0.5);
  assert.ok(Math.abs(probs.reduce((a, b) => a + b, 0) - 1) < 1e-12);
  assert.ok(probs[2] > probs[1] && probs[1] > probs[0]);
  const bonus = new rl.CountBasedBonus({ beta: 1 });
  assert.ok(bonus.bonusAndVisit(5) > bonus.bonusAndVisit(5));
});

test("MLP backprop passes gradient check and learns regression", () => {
  const net = new rl.MLP([3, 8, 2], { seed: 1, activation: "tanh", lr: 0.01 });
  const maxError = net.gradientCheck([0.3, -0.7, 1.2], [0.5, -0.2]);
  assert.ok(maxError < 1e-4, `gradient error ${maxError}`);
  const rng = new rl.SeededRNG(2);
  const inputs = [];
  const targets = [];
  for (let i = 0; i < 64; i += 1) {
    const x = rng.range(-1, 1);
    const y = rng.range(-1, 1);
    inputs.push([x, y]);
    targets.push([Math.sin(2 * x) + y * y]);
  }
  const learner = new rl.MLP([2, 32, 32, 1], { seed: 3, lr: 0.005 });
  const initialLoss = learner.trainBatch(inputs, targets);
  let finalLoss = initialLoss;
  for (let epoch = 0; epoch < 200; epoch += 1) {
    finalLoss = learner.trainBatch(inputs, targets);
  }
  assert.ok(finalLoss < initialLoss * 0.3, `${initialLoss} -> ${finalLoss}`);
});

test("replay buffer capacity, sampling and prioritized weights", () => {
  const buffer = new rl.ReplayBuffer(10, { seed: 1 });
  for (let i = 0; i < 25; i += 1) {
    buffer.push({ id: i });
  }
  assert.equal(buffer.length(), 10);
  assert.equal(buffer.isFull(), true);
  const sample = buffer.sample(5);
  assert.equal(sample.length, 5);
  assert.equal(new Set(sample.map((t) => t.id)).size, 5);
  assert.ok(sample.every((t) => t.id >= 15));
  const prioritized = new rl.PrioritizedReplayBuffer(100, { seed: 1 });
  for (let i = 0; i < 50; i += 1) {
    prioritized.push({ id: i });
  }
  const drawn = prioritized.sample(16);
  assert.equal(drawn.transitions.length, 16);
  assert.equal(drawn.weights.length, 16);
  assert.ok(drawn.weights.every((w) => w > 0 && w <= 1));
  prioritized.updatePriorities(drawn.indices, drawn.indices.map(() => 2));
  assert.ok(prioritized.totalPriority() > 0);
});

test("DQN-lite learns corridor and syncs target network", () => {
  class ObsEnv {
    constructor() {
      this.env = rl.makeCorridor(6, { seed: 1 });
      this.numActions = 4;
      this.obsDim = 6;
    }
    reset(seed) {
      return this.env.oneHotObservation(this.env.reset(seed));
    }
    step(action) {
      const result = this.env.step(action);
      return { ...result, state: this.env.oneHotObservation(result.state) };
    }
  }
  const trained = rl.trainDQN(new ObsEnv(), {
    episodes: 120,
    seed: 1,
    hiddenSizes: [16],
    lr: 0.003,
    batchSize: 16,
    epsilonDecaySteps: 800,
    targetSyncInterval: 25,
    replayCapacity: 2000,
  });
  const evaluation = rl.evaluateDQNAgent(new ObsEnv(), trained.agent, {
    episodes: 10,
    seed: 3,
  });
  assert.ok(evaluation.meanReturn > 0.3, `eval ${evaluation.meanReturn}`);
  assert.ok(trained.agent.trainSteps > 100);
  assert.ok(trained.agent.losses.every((loss) => Number.isFinite(loss)));
  trained.agent.syncTarget();
  assert.deepEqual(
    trained.agent.targetNet.forward([1, 0, 0, 0, 0, 0]),
    trained.agent.onlineNet.forward([1, 0, 0, 0, 0, 0]),
  );
});

test("REINFORCE with baseline beats random on CartPole", () => {
  const randomMean = rl.mean(
    rl.rolloutRandom(new rl.CartPole({ seed: 1 }), 30, 7).returns,
  );
  const trained = rl.trainReinforce(new rl.CartPole({ seed: 1, maxSteps: 500 }), {
    episodes: 400,
    seed: 42,
    policyLr: 0.02,
    baselineLr: 0.01,
    gamma: 0.99,
    normalizeObservation: cartpoleNorm,
  });
  const evaluation = rl.evaluatePolicyAgent(
    new rl.CartPole({ seed: 9, maxSteps: 500 }),
    (obs) => trained.policy.greedyAction(obs),
    { episodes: 20, seed: 99, normalizeObservation: cartpoleNorm },
  );
  assert.ok(
    evaluation.meanReturn > randomMean * 2,
    `reinforce ${evaluation.meanReturn} vs random ${randomMean}`,
  );
});

test("actor-critic beats random on CartPole", () => {
  const randomMean = rl.mean(
    rl.rolloutRandom(new rl.CartPole({ seed: 1 }), 30, 7).returns,
  );
  const trained = rl.trainActorCritic(new rl.CartPole({ seed: 1, maxSteps: 500 }), {
    episodes: 600,
    seed: 42,
    actorLr: 0.001,
    criticLr: 0.005,
    gamma: 0.95,
    entropyCoefficient: 0,
    normalizeObservation: cartpoleNorm,
  });
  const evaluation = rl.evaluatePolicyAgent(
    new rl.CartPole({ seed: 9, maxSteps: 500 }),
    (obs) => trained.agent.greedyAction(obs),
    { episodes: 20, seed: 99, normalizeObservation: cartpoleNorm },
  );
  assert.ok(
    evaluation.meanReturn > randomMean * 3,
    `actor-critic ${evaluation.meanReturn} vs random ${randomMean}`,
  );
  assert.ok(rl.finalWindowMean(trained.returns, 50) > randomMean);
});

test("PPO clipped objective, GAE and short training run", () => {
  assert.equal(rl.ppoClippedObjective(1.5, 2, 0.2), 2.4);
  assert.equal(rl.ppoClippedObjective(0.5, -2, 0.2), -1.6);
  assert.equal(rl.ppoClippedObjective(1.1, 2, 0.2), 2.2);
  const { advantages, returns } = rl.computeGAE(
    [1, 1, 1],
    [0.5, 0.5, 0.5],
    [false, false, true],
    1,
    1,
    0,
  );
  assert.deepEqual(advantages, [2.5, 1.5, 0.5]);
  assert.deepEqual(returns, [3, 2, 1]);
  const trained = rl.trainPPO(new rl.CartPole({ seed: 1, maxSteps: 500 }), {
    iterations: 8,
    rolloutSteps: 512,
    seed: 42,
    hiddenSizes: [32, 32],
    policyLr: 0.003,
    valueLr: 0.003,
    epochs: 4,
    minibatchSize: 64,
    normalizeObservation: cartpoleNorm,
  });
  assert.equal(trained.iterationReturns.length, 8);
  assert.ok(
    trained.iterationLosses.every(
      (loss) => Number.isFinite(loss.policyLoss) && Number.isFinite(loss.valueLoss),
    ),
  );
  const evaluation = rl.evaluatePolicyAgent(
    new rl.CartPole({ seed: 9, maxSteps: 500 }),
    (obs) => trained.agent.greedyAction(obs),
    { episodes: 20, seed: 99, normalizeObservation: cartpoleNorm },
  );
  assert.ok(evaluation.meanReturn > 40, `ppo eval ${evaluation.meanReturn}`);
});

test("reward shaping preserves solvability and metrics work", () => {
  const shaped = rl.makeDistanceShapedGridWorld(rl.makeLavaMaze({ seed: 1 }), 0.1);
  const result = rl.trainQLearning(shaped, {
    episodes: 600,
    seed: 1,
    alpha: 0.2,
  });
  assert.equal(evalMaze(result.policy).successRate, 1);
  const potential = (state) => -state;
  const shaping = rl.potentialShapingReward(potential, 3, 2, 0.99, false);
  assert.ok(Math.abs(shaping - (0.99 * -2 + 3)) < 1e-12);
  assert.deepEqual(rl.movingAverage([1, 2, 3, 4], 2), [1, 1.5, 2.5, 3.5]);
  const summary = rl.summarizeReturns([1, 2, 3, 4, 5]);
  assert.equal(summary.mean, 3);
  assert.equal(summary.median, 3);
  const ci = rl.bootstrapConfidenceInterval([1, 2, 3, 4, 5], {
    samples: 200,
    seed: 1,
  });
  assert.ok(ci.low <= 3 && ci.high >= 3);
  assert.equal(rl.sampleEfficiency([0, 5, 10], 10), 3);
});

test("serialization round-trips policy, Q-table, MLP and softmax policy", () => {
  const result = rl.trainQLearning(rl.makeLavaMaze({ seed: 1 }), {
    episodes: 200,
    seed: 1,
    alpha: 0.2,
  });
  const restoredQ = rl.deserializeQTable(rl.serializeQTable(result.qTable));
  assert.deepEqual(restoredQ.toArray(), result.qTable.toArray());
  assert.deepEqual(
    rl.deserializePolicy(rl.serializePolicy(result.policy)),
    result.policy,
  );
  const mlp = new rl.MLP([4, 8, 2], { seed: 5 });
  const restoredMlp = rl.deserializeMLP(rl.serializeMLP(mlp));
  assert.deepEqual(restoredMlp.forward([1, 0, -1, 0.5]), mlp.forward([1, 0, -1, 0.5]));
  const policy = new rl.SoftmaxPolicy(4, 2, { seed: 5 });
  const restoredPolicy = rl.deserializeSoftmaxPolicy(
    rl.serializeSoftmaxPolicy(policy),
  );
  assert.deepEqual(
    restoredPolicy.probabilities([1, 0, -1, 0.5]),
    policy.probabilities([1, 0, -1, 0.5]),
  );
  const serialized = rl.serializePolicy(result.policy);
  const corrupted = serialized.replace('"actions":[', '"actions":[9,');
  assert.throws(() => rl.deserializePolicy(corrupted), /checksum|shape/);
  assert.equal(rl.inspectSerialized(serialized).kind, "tabular-policy");
});

test("discretized Q-learning improves on MountainCar", () => {
  const makeEnv = () =>
    new rl.DiscretizedEnv(
      new rl.MountainCar({ seed: 1, maxSteps: 200 }),
      [
        [-1.2, 0.6],
        [-0.07, 0.07],
      ],
      [24, 24],
    );
  const result = rl.trainQLearning(makeEnv(), {
    episodes: 4000,
    seed: 1,
    alpha: 0.3,
    gamma: 0.99,
    epsilonStart: 0.3,
    epsilonEnd: 0.01,
  });
  const evaluation = rl.evaluateTabularPolicy(makeEnv(), result.policy, {
    episodes: 20,
    seed: 5,
  });
  assert.ok(evaluation.meanReturn > -180, `mountain ${evaluation.meanReturn}`);
});
