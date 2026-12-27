export * from "./rng.mjs";
export * from "./linalg.mjs";
export * from "./envs-grid.mjs";
export * from "./envs-classic.mjs";
export * from "./mdp.mjs";
export * from "./tabular.mjs";
export * from "./nn.mjs";
export * from "./function-approx.mjs";
export * from "./dqn.mjs";
export * from "./policy.mjs";
export * from "./bandits.mjs";
export * from "./metrics.mjs";
export * from "./generators.mjs";
import { makeGridEnv } from "./envs-grid.mjs";
import { CartPole, MountainCar, runRandomPolicy } from "./envs-classic.mjs";
import { QLearningAgent } from "./tabular.mjs";
import { ReinforceAgent } from "./policy.mjs";
import { MetricsTracker, isBetterThanRandom } from "./metrics.mjs";
export const ML16_VERSION = "run24-ml16-rl2";
export function quickDemo(seed = 1) {
  const grid = makeGridEnv("open5", { seed });
  const qAgent = new QLearningAgent({
    stateCount: grid.stateCount, actionCount: 4,
    alpha: 0.2, gamma: 0.99, epsilonDecay: 3000, seed,
  });
  const gridHistory = qAgent.train(grid, 400, { seed: seed + 1 });
  const gridEval = qAgent.evaluate(grid, 50, 99);
  const gridRandom = runRandomPolicy(makeGridEnv("open5", { seed }), 50, 99);
  const cartpole = new CartPole({ seed });
  const reinforce = new ReinforceAgent({
    obsDim: 4, actionCount: 2, hidden: [64],
    lr: 0.003, valueLr: 0.003, gamma: 0.99, seed, entropyCoef: 0.01,
  });
  const cartHistory = reinforce.train(cartpole, 350, { seed: seed + 1 });
  const cartEval = reinforce.evaluate(new CartPole({ seed }), 50, 99);
  const cartRandom = runRandomPolicy(new CartPole({ seed }), 50, 99);
  const tracker = new MetricsTracker("quick-demo");
  for (const r of cartHistory.returns) tracker.logEpisode(r, r);
  return {
    version: ML16_VERSION,
    grid: {
      trainMean: gridHistory.meanReturn,
      evalMean: gridEval.meanReturn,
      randomMean: gridRandom.meanReturn,
      better: isBetterThanRandom(gridEval.returns, gridRandom.returns),
    },
    cartpole: {
      trainMean: cartHistory.meanReturn,
      evalMean: cartEval.meanReturn,
      randomMean: cartRandom.meanReturn,
      better: isBetterThanRandom(cartEval.returns, cartRandom.returns),
    },
    metrics: tracker.summary(),
    mountainCar: new MountainCar({ seed }).name,
  };
}
export function listAlgorithms() {
  return [
    "value-iteration", "policy-iteration", "modified-policy-iteration",
    "q-learning", "sarsa", "expected-sarsa", "double-q", "dyna-q",
    "prioritized-sweeping", "sarsa-lambda", "q-lambda", "monte-carlo",
    "semi-gradient-sarsa", "tile-sarsa", "lspi",
    "dqn", "double-dqn", "dueling-dqn",
    "reinforce", "actor-critic", "ppo-lite", "gaussian-actor-critic",
    "epsilon-greedy-bandit", "ucb1", "ucb-normal", "thompson-bernoulli",
    "thompson-gaussian", "gradient-bandit", "exp3", "linucb", "lin-ts",
  ];
}
export function listSystems() {
  return {
    environments: ["GridWorld", "FrozenLake", "CliffWalking", "WindyGridWorld", "Taxi", "Blackjack", "CartPole", "MountainCar", "MountainCarContinuous", "Pendulum", "Acrobot", "LunarLanderLite"],
    planning: ["valueIteration", "policyIteration", "evaluatePolicyExact", "occupancyMeasure"],
    tabular: ["QLearningAgent", "SarsaAgent", "DoubleQLearningAgent", "DynaQAgent", "SarsaLambdaAgent", "MonteCarloAgent"],
    deep: ["DQNAgent", "DuelingDQNAgent", "ReinforceAgent", "ActorCriticAgent", "PPOLiteAgent", "GaussianActorCritic"],
    bandits: ["UCBBandit", "ThompsonBernoulliBandit", "LinUCB", "LinThompsonSampling"],
    infrastructure: ["Rng", "MLP", "ReplayBuffer", "PrioritizedReplayBuffer", "MetricsTracker", "Checkpoint", "generators"],
  };
}
