import test from "node:test";
import assert from "node:assert/strict";
import {
  Rng, Schedule, softmax, discountedReturns, gaeAdvantages,
  GridWorld, makeGridEnv, windyGridWorld, cliffWalking, frozenLake,
  TaxiEnv, BlackjackEnv, randomGridWorld, shortestPathLength,
  CartPole, MountainCar, Pendulum, Acrobot, runRandomPolicy, runPolicy,
  valueIteration, policyIteration, evaluatePolicyExact, policyToProbs,
  randomMDP, chainMDP, bellmanResidual, validateMDP,
  QLearningAgent, SarsaAgent, ExpectedSarsaAgent, DoubleQLearningAgent,
  DynaQAgent, SarsaLambdaAgent, MonteCarloAgent, makeTabularAgent,
  MLP, ReplayBuffer, PrioritizedReplayBuffer,
  TileCoder, TileSarsaAgent, RBFFeatures, FourierFeatures,
  DQNAgent, DuelingDQNAgent,
  ReinforceAgent, ActorCriticAgent, PPOLiteAgent, GaussianActorCritic,
  BernoulliBandit, UCBBandit, ThompsonBernoulliBandit, GradientBandit,
  ContextualBanditEnv, LinUCB, LinThompsonSampling,
  randomBanditBaseline, randomContextualBaseline,
  MetricsTracker, Checkpoint, makeCheckpoint, learningCurve,
  isBetterThanRandom, movingAverage,
  generateGridScenario, generateBanditScenario, makeEnv, listEnvironments,
  hyperparameterGrid, ML16_VERSION, listAlgorithms,
} from "../src/ml16/index.mjs";

test("rng is seeded and reproducible", () => {
  const a = new Rng(42);
  const b = new Rng(42);
  const seqA = Array.from({ length: 20 }, () => a.next());
  const seqB = Array.from({ length: 20 }, () => b.next());
  assert.deepEqual(seqA, seqB);
  const c = new Rng("sata-andagi");
  const d = new Rng("sata-andagi");
  assert.equal(c.gaussian(), d.gaussian());
  assert.ok(Math.abs(softmax([1, 2, 3]).reduce((s, x) => s + x, 0) - 1) < 1e-9);
  const sched = new Schedule({ start: 1, end: 0.1, decaySteps: 100 });
  assert.ok(sched.value(0) > sched.value(50));
  assert.ok(sched.value(50) > sched.value(100));
  assert.deepEqual(discountedReturns([1, 1, 1], 1), [3, 2, 1]);
  const adv = gaeAdvantages([1, 1], [0.5, 0.5], [false, true], 1, 1, 0);
  assert.ok(adv[0] > adv[1]);
});

test("grid environments: maps, slip, wind, cliff, frozen, taxi, blackjack", () => {
  const env = makeGridEnv("maze8", { seed: 1 });
  assert.ok(shortestPathLength(env) > 0);
  assert.ok(env.render().includes("S") || env.render().includes("A"));
  const frozen = frozenLake({ seed: 1 });
  assert.equal(frozen.slip, 0.2);
  const cliff = cliffWalking({ seed: 1 });
  cliff.reset(1);
  const fall = cliff.step(1);
  assert.equal(fall.reward, -100);
  const windy = windyGridWorld({ seed: 1 });
  windy.reset(1);
  assert.equal(windy.width, 10);
  const random = randomGridWorld(7, { width: 6, height: 6 });
  assert.ok(shortestPathLength(random) < Infinity);
  const taxi = new TaxiEnv({ seed: 1 });
  const s0 = taxi.reset(1);
  assert.ok(s0 >= 0 && s0 < 500);
  assert.ok(Number.isFinite(taxi.step(0).reward));
  const bj = new BlackjackEnv({ seed: 1 });
  bj.reset(1);
  const bjResult = bj.step(0);
  assert.ok(bjResult.done);
  assert.ok([-1, 0, 1].includes(bjResult.reward));
  const scenario = generateGridScenario(3, "medium");
  assert.ok(scenario.env.stateCount > 0);
});

test("classic control physics", () => {
  const cp = new CartPole({ seed: 1 });
  cp.reset(1);
  const step = cp.step(1);
  assert.equal(step.reward, 1);
  assert.equal(step.state.length, 4);
  const mc = new MountainCar({ seed: 1 });
  mc.reset(1);
  assert.ok(mc.step(2).state[0] >= -1.2);
  const acrobot = new Acrobot({ seed: 1 });
  acrobot.reset(1);
  assert.equal(acrobot.step(2).state.length, 6);
  const pendulumControl = runPolicy(new Pendulum({ seed: 1 }), (o, e) => e.energyController(), 10, 5);
  const pendulumRandom = runRandomPolicy(new Pendulum({ seed: 1 }), 10, 5);
  assert.ok(pendulumControl.meanReturn > pendulumRandom.meanReturn + 300,
    `energy controller ${pendulumControl.meanReturn} vs random ${pendulumRandom.meanReturn}`);
});

test("MDP planning: value iteration matches policy iteration", () => {
  const env = makeGridEnv("open5", { seed: 1 });
  const mdp = env.toMDP();
  assert.equal(validateMDP(mdp), true);
  const vi = valueIteration(mdp, { gamma: 0.99 });
  const pi = policyIteration(mdp, { gamma: 0.99 });
  assert.ok(Math.abs(vi.V[0] - pi.V[0]) < 1e-6);
  assert.ok(bellmanResidual(mdp, vi.V, 0.99) < 1e-8);
  const randomPolicy = policyToProbs(new Array(mdp.stateCount).fill(0), 4, 1);
  const randomValue = evaluatePolicyExact(mdp, randomPolicy, 0.99).V[0];
  assert.ok(vi.V[0] > randomValue + 0.5, `optimal ${vi.V[0]} vs random ${randomValue}`);
  const chain = chainMDP(10);
  const chainVi = valueIteration(chain, { gamma: 0.99 });
  assert.equal(chainVi.policy[0], 1);
  const random = randomMDP(5, { stateCount: 8, actionCount: 3 });
  assert.equal(validateMDP(random), true);
  assert.ok(Number.isFinite(valueIteration(random).V[0]));
});

test("tabular agents learn GridWorld better than random", () => {
  const randomMean = runRandomPolicy(makeGridEnv("open5", { seed: 1 }), 50, 99).meanReturn;
  const agents = [
    new QLearningAgent({ stateCount: 25, actionCount: 4, alpha: 0.2, epsilonDecay: 3000, seed: 1 }),
    new SarsaAgent({ stateCount: 25, actionCount: 4, alpha: 0.2, epsilonDecay: 3000, seed: 1 }),
    new ExpectedSarsaAgent({ stateCount: 25, actionCount: 4, alpha: 0.2, epsilonDecay: 3000, seed: 1 }),
    new DoubleQLearningAgent({ stateCount: 25, actionCount: 4, alpha: 0.2, epsilonDecay: 3000, seed: 1 }),
    new DynaQAgent({ stateCount: 25, actionCount: 4, alpha: 0.2, epsilonDecay: 3000, planningSteps: 10, seed: 1 }),
    new SarsaLambdaAgent({ stateCount: 25, actionCount: 4, alpha: 0.2, epsilonDecay: 3000, lambda: 0.8, seed: 1 }),
    new MonteCarloAgent({ stateCount: 25, actionCount: 4, epsilonDecay: 3000, seed: 1 }),
  ];
  for (const agent of agents) {
    const env = makeGridEnv("open5", { seed: 1 });
    agent.train(env, 500, { seed: 2 });
    const evaluation = agent.evaluate(env, 50, 99);
    assert.ok(evaluation.meanReturn > randomMean + 1,
      `${agent.algorithm} eval ${evaluation.meanReturn} vs random ${randomMean}`);
    assert.ok(evaluation.meanReturn > 0.3, `${agent.algorithm} should reach goal reliably`);
  }
  const viaFactory = makeTabularAgent("dyna", { stateCount: 25, actionCount: 4, seed: 1 });
  assert.equal(viaFactory.algorithm, "dyna-q");
});

test("checkpoint round-trip preserves tabular policy", () => {
  const env = makeGridEnv("open5", { seed: 1 });
  const agent = new QLearningAgent({ stateCount: 25, actionCount: 4, alpha: 0.2, epsilonDecay: 3000, seed: 1 });
  agent.train(env, 300, { seed: 2 });
  const tracker = new MetricsTracker("test");
  tracker.logEpisode(1, 8);
  const checkpoint = makeCheckpoint(agent, { metrics: tracker, seed: 1, episode: 300 });
  const parsed = Checkpoint.parse(checkpoint.serialize());
  assert.equal(parsed.algorithm, "q-learning");
  const restored = new QLearningAgent({ stateCount: 25, actionCount: 4, seed: 9 });
  restored.restore(parsed.agent);
  assert.equal(restored.evaluate(env, 20, 99).meanReturn, agent.evaluate(env, 20, 99).meanReturn);
  assert.ok(checkpoint.byteSize() > 100);
});

test("MLP learns XOR-ish regression and replay buffers work", () => {
  const net = new MLP({ sizes: [2, 16, 1], lr: 0.01, seed: 1 });
  const inputs = [[0, 0], [0, 1], [1, 0], [1, 1]];
  const targets = [[0], [1], [1], [0]];
  let loss = Infinity;
  for (let epoch = 0; epoch < 300; epoch++) loss = net.trainBatch(inputs, targets, "mse");
  assert.ok(loss < 0.05, `xor loss ${loss}`);
  const replay = new ReplayBuffer(10, 1);
  for (let i = 0; i < 15; i++) replay.push({ state: [i], action: 0, reward: i, nextState: [i + 1], done: false });
  assert.equal(replay.size(), 10);
  assert.equal(replay.sample(4).length, 4);
  const prioritized = new PrioritizedReplayBuffer(100, { seed: 1 });
  for (let i = 0; i < 20; i++) prioritized.push({ state: [i] }, i + 1);
  const sampled = prioritized.sample(5);
  assert.equal(sampled.batch.length, 5);
  prioritized.updatePriorities(sampled.indices, [0.1, 2, 0.5, 1, 0.2]);
  const clone = net.clone();
  assert.deepEqual(clone.predict([0, 1]), net.predict([0, 1]));
  const restored = MLP.fromJSON(JSON.parse(JSON.stringify(net.toJSON())));
  assert.deepEqual(restored.predict([1, 0]), net.predict([1, 0]));
});

test("DQN with replay and target network learns GridWorld better than random", () => {
  const env = makeGridEnv("open5", { seed: 1 });
  const agent = new DQNAgent({
    obsDim: 25, actionCount: 4, hidden: [32], lr: 0.001, gamma: 0.99,
    batchSize: 16, warmup: 100, epsilonDecay: 2000, targetSync: 50, seed: 1,
    obsTransform: (s) => { const v = new Array(25).fill(0); v[s] = 1; return v; },
  });
  agent.train(env, 200, { seed: 2, learnEvery: 2 });
  const evaluation = agent.evaluate(env, 50, 99);
  const randomMean = runRandomPolicy(makeGridEnv("open5", { seed: 1 }), 50, 99).meanReturn;
  assert.ok(evaluation.meanReturn > randomMean + 2,
    `dqn ${evaluation.meanReturn} vs random ${randomMean}`);
  assert.ok(agent.replay.size() > 500);
  assert.ok(agent.learnSteps > 100);
  const restored = DQNAgent.fromCheckpoint(JSON.parse(JSON.stringify(agent.checkpoint())), {
    obsTransform: (s) => { const v = new Array(25).fill(0); v[s] = 1; return v; },
  });
  assert.equal(restored.greedyAction(0), agent.greedyAction(0));
});

test("tile coding SARSA learns MountainCar better than random", () => {
  const coder = new TileCoder({ numTilings: 8, tilesPerDim: [8, 8], lows: [-1.2, -0.07], highs: [0.6, 0.07], seed: 1 });
  assert.equal(coder.activeTiles([-0.5, 0]).length, 8);
  const rbf = RBFFeatures.grid([-1, -1], [1, 1], [3, 3], 0.5);
  assert.equal(rbf.features([0, 0]).length, 10);
  const fourier = new FourierFeatures({ order: 2, lows: [-1], highs: [1] });
  assert.equal(fourier.features([0]).length, 3);
  const env = new MountainCar({ seed: 1 });
  const agent = new TileSarsaAgent({
    actionCount: 3, lows: [-1.2, -0.07], highs: [0.6, 0.07],
    tilesPerDim: [16, 16], numTilings: 8, alpha: 0.5, gamma: 1, epsilon: 0, seed: 1,
  });
  agent.train(env, 1000, { seed: 2 });
  const evaluation = agent.evaluate(env, 50, 99);
  const randomMean = runRandomPolicy(new MountainCar({ seed: 1 }), 50, 99).meanReturn;
  assert.ok(evaluation.meanReturn > randomMean + 30,
    `tile sarsa ${evaluation.meanReturn} vs random ${randomMean}`);
});

test("REINFORCE learns CartPole far better than random", () => {
  const agent = new ReinforceAgent({
    obsDim: 4, actionCount: 2, hidden: [64], lr: 0.003, valueLr: 0.003,
    gamma: 0.99, seed: 1, entropyCoef: 0.01,
  });
  const history = agent.train(new CartPole({ seed: 1 }), 350, { seed: 2 });
  const evaluation = agent.evaluate(new CartPole({ seed: 1 }), 50, 99);
  const random = runRandomPolicy(new CartPole({ seed: 1 }), 50, 99);
  assert.ok(evaluation.meanReturn > random.meanReturn + 100,
    `reinforce ${evaluation.meanReturn} vs random ${random.meanReturn}`);
  const comparison = isBetterThanRandom(evaluation.returns, random.returns);
  assert.equal(comparison.better, true);
  const curve = learningCurve(history.returns, 20);
  assert.equal(curve.smoothed.length, 350);
  assert.ok(movingAverage(history.returns, 50).at(-1) > movingAverage(history.returns, 50)[10]);
});

test("actor-critic learns CartPole better than random", () => {
  const agent = new ActorCriticAgent({
    obsDim: 4, actionCount: 2, hidden: [64], lr: 0.001, valueLr: 0.001,
    gamma: 0.99, seed: 1, entropyCoef: 0.01,
  });
  agent.train(new CartPole({ seed: 1 }), 800, { seed: 2, nStep: 20 });
  const evaluation = agent.evaluate(new CartPole({ seed: 1 }), 50, 99);
  const randomMean = runRandomPolicy(new CartPole({ seed: 1 }), 50, 99).meanReturn;
  assert.ok(evaluation.meanReturn > randomMean + 50,
    `actor-critic ${evaluation.meanReturn} vs random ${randomMean}`);
});

test("PPO-lite learns CartPole better than random", () => {
  const agent = new PPOLiteAgent({
    obsDim: 4, actionCount: 2, hidden: [64, 64], lr: 0.001, valueLr: 0.001,
    rolloutSteps: 256, epochs: 4, minibatchSize: 64, seed: 1,
  });
  const history = agent.train(new CartPole({ seed: 1 }), 30, { seed: 2 });
  const evaluation = agent.evaluate(new CartPole({ seed: 1 }), 50, 99);
  const randomMean = runRandomPolicy(new CartPole({ seed: 1 }), 50, 99).meanReturn;
  assert.ok(evaluation.meanReturn > randomMean + 100,
    `ppo ${evaluation.meanReturn} vs random ${randomMean}`);
  assert.ok(history.stats.length === 30);
  assert.ok(history.stats.every((s) => Number.isFinite(s.policyLoss)));
});

test("bandits beat random regret, including contextual LinUCB and LinTS", () => {
  const ucb = new UCBBandit(3, { seed: 1 }).run(new BernoulliBandit([0.2, 0.5, 0.8], 1), 1000);
  const randomRegret = randomBanditBaseline(new BernoulliBandit([0.2, 0.5, 0.8], 1), 1000, 2).cumulativeRegret;
  assert.ok(ucb.cumulativeRegret < randomRegret / 3, `ucb ${ucb.cumulativeRegret} vs random ${randomRegret}`);
  const thompson = new ThompsonBernoulliBandit(3, { seed: 1 }).run(new BernoulliBandit([0.2, 0.5, 0.8], 1), 1000);
  assert.ok(thompson.cumulativeRegret < randomRegret / 3);
  const gradient = new GradientBandit(3, { seed: 7, alpha: 0.1 }).run(new BernoulliBandit([0.2, 0.5, 0.8], 1), 1000);
  assert.ok(gradient.cumulativeRegret < randomRegret);
  const scenario = generateBanditScenario(4);
  assert.ok(scenario.probs[scenario.bestArm] === Math.max(...scenario.probs));
  const linucb = new LinUCB({ dim: 5, armCount: 4, alpha: 1 })
    .run(new ContextualBanditEnv({ dim: 5, armCount: 4, seed: 1 }), 500);
  const ctxRandom = randomContextualBaseline(new ContextualBanditEnv({ dim: 5, armCount: 4, seed: 1 }), 500, 2);
  assert.ok(linucb.cumulativeRegret < ctxRandom.cumulativeRegret / 5,
    `linucb ${linucb.cumulativeRegret} vs random ${ctxRandom.cumulativeRegret}`);
  const lints = new LinThompsonSampling({ dim: 3, armCount: 3, seed: 1 })
    .run(new ContextualBanditEnv({ dim: 3, armCount: 3, seed: 1 }), 200);
  assert.ok(Number.isFinite(lints.cumulativeRegret));
});

test("generators, registry and misc systems", () => {
  assert.ok(listEnvironments().includes("cartpole"));
  assert.ok(makeEnv("cartpole", { seed: 1 }) instanceof CartPole);
  assert.ok(makeEnv("open5", { seed: 1 }) instanceof GridWorld);
  assert.equal(hyperparameterGrid({ a: [1, 2], b: [3, 4] }).length, 4);
  assert.ok(ML16_VERSION.includes("ml16"));
  assert.ok(listAlgorithms().includes("ppo-lite"));
  const dueling = new DuelingDQNAgent({ obsDim: 4, actionCount: 2, hidden: [16], seed: 1, warmup: 10, batchSize: 8 });
  assert.equal(dueling.qValues([0, 0, 0, 0]).length, 2);
  const gaussian = new GaussianActorCritic({ obsDim: 3, actionDim: 1, hidden: [16], seed: 1, actionScale: 2 });
  assert.ok(Math.abs(gaussian.greedyAction([1, 0, 0])) <= 2);
  const tracker = new MetricsTracker("x");
  for (let i = 0; i < 20; i++) tracker.logEpisode(i, i + 1);
  assert.ok(tracker.asciiCurve(20, 5).includes("*"));
  assert.ok(tracker.toCSV().startsWith("episode,return"));
});
