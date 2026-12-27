import { Rng, splitSeeds } from "./rng.mjs";
import { GridWorld, randomGridWorld, makeGridEnv, windyGridWorld, cliffWalking, frozenLake } from "./envs-grid.mjs";
import { CartPole, MountainCar, Pendulum, Acrobot, makeClassicEnv } from "./envs-classic.mjs";
import { randomMDP, chainMDP } from "./mdp.mjs";
import { BernoulliBandit, GaussianBandit, ContextualBanditEnv } from "./bandits.mjs";
export function generateGridScenario(seed = 1, difficulty = "medium") {
  const rng = new Rng(seed);
  const presets = {
    easy: { width: 4, height: 4, wallProb: 0.05, slip: 0, stepPenalty: -0.01 },
    medium: { width: 6, height: 6, wallProb: 0.15, slip: 0.05, stepPenalty: -0.04 },
    hard: { width: 9, height: 9, wallProb: 0.25, slip: 0.15, stepPenalty: -0.1 },
    slippery: { width: 6, height: 6, wallProb: 0.1, slip: 0.3, stepPenalty: 0 },
  };
  const preset = presets[difficulty] ?? presets.medium;
  const env = randomGridWorld(rng.nextUint32(), preset);
  return { env, seed, difficulty, name: `grid-${difficulty}-${seed}` };
}
export function generateClassicScenario(seed = 1, envName = "cartpole") {
  const rng = new Rng(seed);
  const variations = {
    cartpole: () => new CartPole({
      seed: rng.nextUint32(),
      gravity: rng.float(8, 12),
      massPole: rng.float(0.05, 0.2),
      length: rng.float(0.3, 0.8),
      forceMag: rng.float(8, 14),
    }),
    mountaincar: () => new MountainCar({
      seed: rng.nextUint32(),
      force: rng.float(0.0008, 0.0014),
      gravity: rng.float(0.002, 0.003),
    }),
    pendulum: () => new Pendulum({
      seed: rng.nextUint32(),
      g: rng.float(8, 12),
      m: rng.float(0.8, 1.5),
      l: rng.float(0.8, 1.3),
    }),
    acrobot: () => new Acrobot({ seed: rng.nextUint32() }),
  };
  const factory = variations[envName];
  if (!factory) throw new RangeError(`unknown scenario env ${envName}`);
  return { env: factory(), seed, name: `${envName}-${seed}` };
}
export function generateBanditScenario(seed = 1, opts = {}) {
  const rng = new Rng(seed);
  const armCount = opts.armCount ?? rng.intInclusive(3, 10);
  const gap = opts.gap ?? 0.15;
  const best = rng.int(armCount);
  const probs = Array.from({ length: armCount }, (_, i) =>
    i === best ? 0.5 + gap : rng.float(0.2, 0.5));
  return { bandit: new BernoulliBandit(probs, rng.nextUint32()), probs, bestArm: best, seed };
}
export function generateGaussianBanditScenario(seed = 1, opts = {}) {
  const rng = new Rng(seed);
  const armCount = opts.armCount ?? 10;
  const means = Array.from({ length: armCount }, () => rng.gaussian(0, 1));
  return { bandit: new GaussianBandit(means, opts.std ?? 1, rng.nextUint32()), means, seed };
}
export function generateContextualScenario(seed = 1, opts = {}) {
  const env = new ContextualBanditEnv({
    dim: opts.dim ?? 5, armCount: opts.armCount ?? 4,
    noise: opts.noise ?? 0.1, seed,
  });
  return { env, seed };
}
export function generateMDPScenario(seed = 1, opts = {}) {
  const mdp = opts.chain
    ? chainMDP(opts.length ?? 12)
    : randomMDP(seed, { stateCount: opts.stateCount ?? 12, actionCount: opts.actionCount ?? 3 });
  return { mdp, seed };
}
export const ENV_REGISTRY = {
  gridworld: (opts) => new GridWorld(opts),
  open5: (opts) => makeGridEnv("open5", opts),
  maze8: (opts) => makeGridEnv("maze8", opts),
  frozenlake: (opts) => frozenLake(opts),
  cliff: (opts) => cliffWalking(opts),
  windy: (opts) => windyGridWorld(opts),
  cartpole: (opts) => new CartPole(opts),
  mountaincar: (opts) => new MountainCar(opts),
  pendulum: (opts) => new Pendulum(opts),
  acrobot: (opts) => new Acrobot(opts),
};
export function makeEnv(name, opts = {}) {
  const factory = ENV_REGISTRY[String(name).toLowerCase()];
  if (!factory) {
    try { return makeClassicEnv(name, opts); } catch { throw new RangeError(`unknown env ${name}`); }
  }
  return factory(opts);
}
export function listEnvironments() { return Object.keys(ENV_REGISTRY); }
export function hyperparameterGrid(grid) {
  const keys = Object.keys(grid);
  const combos = [];
  const build = (idx, current) => {
    if (idx === keys.length) { combos.push({ ...current }); return; }
    for (const value of grid[keys[idx]]) {
      current[keys[idx]] = value;
      build(idx + 1, current);
    }
  };
  build(0, {});
  return combos;
}
export function randomHyperparameters(space, count, seed = 1) {
  const rng = new Rng(seed);
  const samples = [];
  for (let i = 0; i < count; i++) {
    const config = {};
    for (const [key, spec] of Object.entries(space)) {
      if (Array.isArray(spec)) config[key] = rng.choice(spec);
      else if (spec.logUniform) config[key] = Math.exp(rng.float(Math.log(spec.logUniform[0]), Math.log(spec.logUniform[1])));
      else if (spec.uniform) config[key] = rng.float(spec.uniform[0], spec.uniform[1]);
      else if (spec.int) config[key] = rng.intInclusive(spec.int[0], spec.int[1]);
      else config[key] = spec;
    }
    samples.push(config);
  }
  return samples;
}
export function runSeeds(baseSeed, count) { return splitSeeds(baseSeed, count, "run"); }
export function experimentPlan(opts = {}) {
  const seeds = runSeeds(opts.baseSeed ?? 42, opts.seedCount ?? 5);
  const configs = opts.configs ?? [{}];
  const plan = [];
  for (const config of configs) {
    for (const seed of seeds) {
      plan.push({ config, seed, envName: opts.envName ?? "cartpole", episodes: opts.episodes ?? 200 });
    }
  }
  return plan;
}
export function curriculumGrid(stages = ["easy", "medium", "hard"], baseSeed = 1) {
  return stages.map((difficulty, i) => generateGridScenario(baseSeed + i * 1000, difficulty));
}
export function domainRandomization(envName, count, seed = 1) {
  return Array.from({ length: count }, (_, i) => generateClassicScenario(seed + i, envName));
}
export function rewardShapingPotential(env, state) {
  if (env.goal && env.coords) {
    const { x, y } = env.coords(state);
    const dist = Math.abs(x - env.goal.x) + Math.abs(y - env.goal.y);
    return -dist;
  }
  if (Array.isArray(state) && state.length === 4) {
    return -Math.abs(state[2]) * 10 - Math.abs(state[0]);
  }
  return 0;
}
export function shapedReward(env, state, reward, nextState, gamma = 0.99, scale = 0.1) {
  return reward + scale * (gamma * rewardShapingPotential(env, nextState) - rewardShapingPotential(env, state));
}
export class ShapedEnvWrapper {
  constructor(env, opts = {}) {
    this.env = env;
    this.gamma = opts.gamma ?? 0.99;
    this.scale = opts.scale ?? 0.1;
    this.actionCount = env.actionCount;
    this.stateCount = env.stateCount;
    this.obsDim = env.obsDim;
    this.name = `${env.name}-shaped`;
  }
  reset(seed) {
    this.lastState = this.env.reset(seed);
    return this.lastState;
  }
  step(action) {
    const r = this.env.step(action);
    const shaped = shapedReward(this.env, this.lastState, r.reward, r.state, this.gamma, this.scale);
    this.lastState = r.state;
    return { ...r, reward: shaped, info: { ...r.info, rawReward: r.reward } };
  }
}
export class FrameStackWrapper {
  constructor(env, stack = 4) {
    this.env = env;
    this.stack = stack;
    this.frames = [];
    this.actionCount = env.actionCount;
    this.obsDim = (env.obsDim ?? 1) * stack;
    this.name = `${env.name}-framestack`;
  }
  reset(seed) {
    const obs = this.env.reset(seed);
    const flat = Array.isArray(obs) ? obs : [obs];
    this.frames = Array.from({ length: this.stack }, () => [...flat]);
    return this.observe();
  }
  observe() { return this.frames.flat(); }
  step(action) {
    const r = this.env.step(action);
    const flat = Array.isArray(r.state) ? r.state : [r.state];
    this.frames.shift();
    this.frames.push([...flat]);
    return { ...r, state: this.observe(), observation: this.observe() };
  }
}
export class RewardScaleWrapper {
  constructor(env, scaleFactor = 1, shift = 0) {
    this.env = env;
    this.scaleFactor = scaleFactor;
    this.shift = shift;
    this.actionCount = env.actionCount;
    this.stateCount = env.stateCount;
    this.obsDim = env.obsDim;
    this.name = env.name;
  }
  reset(seed) { return this.env.reset(seed); }
  step(action) {
    const r = this.env.step(action);
    return { ...r, reward: r.reward * this.scaleFactor + this.shift };
  }
}
export class MaxStepsWrapper {
  constructor(env, maxSteps) {
    this.env = env;
    this.maxSteps = maxSteps;
    this.actionCount = env.actionCount;
    this.stateCount = env.stateCount;
    this.obsDim = env.obsDim;
    this.name = env.name;
  }
  reset(seed) { this.steps = 0; return this.env.reset(seed); }
  step(action) {
    const r = this.env.step(action);
    this.steps++;
    if (this.steps >= this.maxSteps && !r.done) {
      return { ...r, done: true, truncated: true };
    }
    return r;
  }
}
export function wrapEnv(env, wrappers = []) {
  let wrapped = env;
  for (const w of wrappers) wrapped = w(wrapped);
  return wrapped;
}
