import { Rng, clip } from "./rng.mjs";
import { discretizeVector, flattenIndex } from "./linalg.mjs";
class BaseEnv {
  finish(reward, terminated, info = {}) {
    this.steps++;
    const truncated = this.steps >= this.maxSteps && !terminated;
    this.done = terminated || truncated;
    return { state: this.observe(), observation: this.observe(), reward, done: this.done, terminated, truncated, info: { steps: this.steps, ...info } };
  }
}
export class CartPole extends BaseEnv {
  constructor(opts = {}) {
    super();
    this.gravity = opts.gravity ?? 9.8;
    this.massCart = opts.massCart ?? 1.0;
    this.massPole = opts.massPole ?? 0.1;
    this.length = opts.length ?? 0.5;
    this.forceMag = opts.forceMag ?? 10.0;
    this.tau = opts.tau ?? 0.02;
    this.xThreshold = opts.xThreshold ?? 2.4;
    this.thetaThreshold = opts.thetaThreshold ?? 12 * Math.PI / 180;
    this.maxSteps = opts.maxSteps ?? 500;
    this.rng = new Rng(opts.seed ?? 1);
    this.actionCount = 2;
    this.obsDim = 4;
    this.name = "CartPole";
    this.reset(opts.seed);
  }
  reset(seed) {
    if (seed !== undefined) this.rng = new Rng(seed);
    this.state = Array.from({ length: 4 }, () => this.rng.float(-0.05, 0.05));
    this.steps = 0; this.done = false;
    return this.observe();
  }
  observe() { return [...this.state]; }
  step(action) {
    const [x, xDot, theta, thetaDot] = this.state;
    const force = action === 1 ? this.forceMag : -this.forceMag;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const totalMass = this.massCart + this.massPole;
    const poleMassLength = this.massPole * this.length;
    const temp = (force + poleMassLength * thetaDot * thetaDot * sin) / totalMass;
    const thetaAcc = (this.gravity * sin - cos * temp) / (this.length * (4 / 3 - this.massPole * cos * cos / totalMass));
    const xAcc = temp - poleMassLength * thetaAcc * cos / totalMass;
    this.state = [
      x + this.tau * xDot,
      xDot + this.tau * xAcc,
      theta + this.tau * thetaDot,
      thetaDot + this.tau * thetaAcc,
    ];
    const terminated = Math.abs(this.state[0]) > this.xThreshold || Math.abs(this.state[2]) > this.thetaThreshold;
    return this.finish(1, terminated);
  }
  discretize(obs = this.state, bins = [6, 6, 12, 12]) {
    const lows = [-2.4, -3, -0.21, -3.5];
    const highs = [2.4, 3, 0.21, 3.5];
    return flattenIndex(discretizeVector(obs, lows, highs, bins), bins);
  }
  discretizedStateCount(bins = [6, 6, 12, 12]) { return bins.reduce((s, b) => s * b, 1); }
}
export class MountainCar extends BaseEnv {
  constructor(opts = {}) {
    super();
    this.minPosition = -1.2;
    this.maxPosition = 0.6;
    this.maxSpeed = 0.07;
    this.goalPosition = opts.goalPosition ?? 0.5;
    this.force = opts.force ?? 0.001;
    this.gravity = opts.gravity ?? 0.0025;
    this.maxSteps = opts.maxSteps ?? 200;
    this.rng = new Rng(opts.seed ?? 1);
    this.actionCount = 3;
    this.obsDim = 2;
    this.name = "MountainCar";
    this.reset(opts.seed);
  }
  reset(seed) {
    if (seed !== undefined) this.rng = new Rng(seed);
    this.position = this.rng.float(-0.6, -0.4);
    this.velocity = 0;
    this.steps = 0; this.done = false;
    return this.observe();
  }
  observe() { return [this.position, this.velocity]; }
  step(action) {
    if (action < 0 || action > 2) throw new RangeError("action 0..2");
    this.velocity += (action - 1) * this.force + Math.cos(3 * this.position) * (-this.gravity);
    this.velocity = clip(this.velocity, -this.maxSpeed, this.maxSpeed);
    this.position = clip(this.position + this.velocity, this.minPosition, this.maxPosition);
    if (this.position === this.minPosition && this.velocity < 0) this.velocity = 0;
    const terminated = this.position >= this.goalPosition;
    return this.finish(-1, terminated, { position: this.position, velocity: this.velocity });
  }
  height(position = this.position) { return Math.sin(3 * position) * 0.45 + 0.55; }
  energy() { return 0.5 * this.velocity * this.velocity + this.gravity * (1 - Math.cos(3 * this.position)) / 3; }
}
export class MountainCarContinuous extends BaseEnv {
  constructor(opts = {}) {
    super();
    this.minPosition = -1.2; this.maxPosition = 0.6; this.maxSpeed = 0.07;
    this.goalPosition = 0.45; this.maxSteps = opts.maxSteps ?? 999;
    this.rng = new Rng(opts.seed ?? 1);
    this.obsDim = 2; this.name = "MountainCarContinuous";
    this.reset(opts.seed);
  }
  reset(seed) {
    if (seed !== undefined) this.rng = new Rng(seed);
    this.position = this.rng.float(-0.6, -0.4);
    this.velocity = 0; this.steps = 0; this.done = false;
    return this.observe();
  }
  observe() { return [this.position, this.velocity]; }
  step(action) {
    const force = clip(Array.isArray(action) ? action[0] : action, -1, 1);
    this.velocity += force * 0.0015 + Math.cos(3 * this.position) * -0.0025;
    this.velocity = clip(this.velocity, -this.maxSpeed, this.maxSpeed);
    this.position = clip(this.position + this.velocity, this.minPosition, this.maxPosition);
    if (this.position === this.minPosition && this.velocity < 0) this.velocity = 0;
    const terminated = this.position >= this.goalPosition;
    const reward = (terminated ? 100 : 0) - 0.1 * force * force;
    return this.finish(reward, terminated);
  }
}
export class Pendulum extends BaseEnv {
  constructor(opts = {}) {
    super();
    this.g = opts.g ?? 10.0;
    this.m = opts.m ?? 1.0;
    this.l = opts.l ?? 1.0;
    this.dt = opts.dt ?? 0.05;
    this.maxTorque = opts.maxTorque ?? 2.0;
    this.maxSpeed = opts.maxSpeed ?? 8.0;
    this.maxSteps = opts.maxSteps ?? 200;
    this.rng = new Rng(opts.seed ?? 1);
    this.obsDim = 3;
    this.name = "Pendulum";
    this.reset(opts.seed);
  }
  reset(seed) {
    if (seed !== undefined) this.rng = new Rng(seed);
    this.theta = this.rng.float(-Math.PI, Math.PI);
    this.thetaDot = this.rng.float(-1, 1);
    this.steps = 0; this.done = false;
    return this.observe();
  }
  observe() { return [Math.cos(this.theta), Math.sin(this.theta), this.thetaDot]; }
  angleNormalize(x) { return ((x + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI; }
  step(action) {
    const torque = clip(Array.isArray(action) ? action[0] : action, -this.maxTorque, this.maxTorque);
    const cost = this.angleNormalize(this.theta) ** 2 + 0.1 * this.thetaDot ** 2 + 0.001 * torque ** 2;
    const newThetaDot = this.thetaDot + (-3 * this.g / (2 * this.l) * Math.sin(this.theta + Math.PI) + 3 / (this.m * this.l * this.l) * torque) * this.dt;
    this.thetaDot = clip(newThetaDot, -this.maxSpeed, this.maxSpeed);
    this.theta += this.thetaDot * this.dt;
    return this.finish(-cost, false, { theta: this.theta, torque });
  }
  energy() {
    return 0.5 * this.m * this.l * this.l * this.thetaDot ** 2 + this.m * this.g * this.l * Math.cos(this.theta);
  }
  energyController() {
    const target = this.m * this.g * this.l;
    const torque = 10 * (target - this.energy()) * Math.sign(this.thetaDot || 1);
    if (Math.abs(this.angleNormalize(this.theta)) < 0.3) return clip(-20 * this.angleNormalize(this.theta) - 5 * this.thetaDot, -2, 2);
    return clip(torque, -this.maxTorque, this.maxTorque);
  }
}
export class Acrobot extends BaseEnv {
  constructor(opts = {}) {
    super();
    this.dt = opts.dt ?? 0.2;
    this.maxSteps = opts.maxSteps ?? 500;
    this.rng = new Rng(opts.seed ?? 1);
    this.actionCount = 3;
    this.obsDim = 6;
    this.name = "Acrobot";
    this.torques = [-1, 0, 1];
    this.reset(opts.seed);
  }
  reset(seed) {
    if (seed !== undefined) this.rng = new Rng(seed);
    this.s = Array.from({ length: 4 }, () => this.rng.float(-0.1, 0.1));
    this.steps = 0; this.done = false;
    return this.observe();
  }
  observe() {
    const [t1, t2, d1, d2] = this.s;
    return [Math.cos(t1), Math.sin(t1), Math.cos(t2), Math.sin(t2), d1, d2];
  }
  derivatives(s, torque) {
    const [t1, t2, d1, d2] = s;
    const m1 = 1, m2 = 1, l1 = 1, lc1 = 0.5, lc2 = 0.5, I1 = 1, I2 = 1, g = 9.8;
    const d1m = m1 * lc1 * lc1 + m2 * (l1 * l1 + lc2 * lc2 + 2 * l1 * lc2 * Math.cos(t2)) + I1 + I2;
    const d2m = m2 * (lc2 * lc2 + l1 * lc2 * Math.cos(t2)) + I2;
    const phi2 = m2 * lc2 * g * Math.cos(t1 + t2 - Math.PI / 2);
    const phi1 = -m2 * l1 * lc2 * d2 * d2 * Math.sin(t2) - 2 * m2 * l1 * lc2 * d2 * d1 * Math.sin(t2)
      + (m1 * lc1 + m2 * l1) * g * Math.cos(t1 - Math.PI / 2) + phi2;
    const dd2 = (torque + d2m / d1m * phi1 - m2 * l1 * lc2 * d1 * d1 * Math.sin(t2) - phi2)
      / (m2 * lc2 * lc2 + I2 - d2m * d2m / d1m);
    const dd1 = -(d2m * dd2 + phi1) / d1m;
    return [d1, d2, dd1, dd2];
  }
  step(action) {
    const torque = this.torques[action];
    if (torque === undefined) throw new RangeError("action 0..2");
    const rk4 = (s, dt) => {
      const k1 = this.derivatives(s, torque);
      const k2 = this.derivatives(s.map((v, i) => v + dt / 2 * k1[i]), torque);
      const k3 = this.derivatives(s.map((v, i) => v + dt / 2 * k2[i]), torque);
      const k4 = this.derivatives(s.map((v, i) => v + dt * k3[i]), torque);
      return s.map((v, i) => v + dt / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
    };
    this.s = rk4(this.s, this.dt);
    this.s[2] = clip(this.s[2], -4 * Math.PI, 4 * Math.PI);
    this.s[3] = clip(this.s[3], -9 * Math.PI, 9 * Math.PI);
    const tipHeight = -Math.cos(this.s[0]) - Math.cos(this.s[0] + this.s[1]);
    const terminated = tipHeight > 1.0;
    return this.finish(terminated ? 0 : -1, terminated, { tipHeight });
  }
}
export class LunarLanderLite extends BaseEnv {
  constructor(opts = {}) {
    super();
    this.dt = 0.02;
    this.gravity = opts.gravity ?? -10;
    this.maxSteps = opts.maxSteps ?? 1000;
    this.rng = new Rng(opts.seed ?? 1);
    this.actionCount = 4;
    this.obsDim = 6;
    this.name = "LunarLanderLite";
    this.reset(opts.seed);
  }
  reset(seed) {
    if (seed !== undefined) this.rng = new Rng(seed);
    this.x = this.rng.float(-0.2, 0.2);
    this.y = 1.2;
    this.vx = this.rng.float(-0.1, 0.1);
    this.vy = 0;
    this.angle = this.rng.float(-0.1, 0.1);
    this.angVel = 0;
    this.steps = 0; this.done = false;
    return this.observe();
  }
  observe() { return [this.x, this.y, this.vx, this.vy, this.angle, this.angVel]; }
  step(action) {
    let ax = 0; let ay = this.gravity * 0.1;
    if (action === 2) { ax += -Math.sin(this.angle) * 1.3; ay += Math.cos(this.angle) * 1.3; }
    if (action === 1) this.angVel += 0.05;
    if (action === 3) this.angVel -= 0.05;
    this.vx += ax * this.dt * 10;
    this.vy += ay * this.dt * 10;
    this.x += this.vx * this.dt;
    this.y += this.vy * this.dt;
    this.angle += this.angVel * this.dt;
    let reward = -0.1 - Math.abs(this.x) - Math.abs(this.angle);
    let terminated = false;
    if (this.y <= 0) {
      terminated = true;
      const soft = Math.abs(this.vy) < 0.5 && Math.abs(this.vx) < 0.5 && Math.abs(this.angle) < 0.2 && Math.abs(this.x) < 0.2;
      reward = soft ? 100 : -100;
    }
    if (Math.abs(this.x) > 2) terminated = true;
    return this.finish(reward, terminated);
  }
}
export class ContinuousBanditEnv extends BaseEnv {
  constructor(opts = {}) {
    super();
    this.rng = new Rng(opts.seed ?? 1);
    this.optimum = opts.optimum ?? this.rng.float(-1, 1);
    this.noise = opts.noise ?? 0.1;
    this.maxSteps = opts.maxSteps ?? 100;
    this.obsDim = 1;
    this.name = "ContinuousBandit";
    this.reset(opts.seed);
  }
  reset(seed) {
    if (seed !== undefined) this.rng = new Rng(seed);
    this.steps = 0; this.done = false; this.last = 0;
    return [this.last];
  }
  observe() { return [this.last]; }
  step(action) {
    const a = clip(Array.isArray(action) ? action[0] : action, -1, 1);
    this.last = a;
    const reward = -((a - this.optimum) ** 2) + this.rng.gaussian(0, this.noise);
    return this.finish(reward, false);
  }
}
export function makeClassicEnv(name, opts = {}) {
  const table = {
    cartpole: CartPole, mountaincar: MountainCar, mountaincarcontinuous: MountainCarContinuous,
    pendulum: Pendulum, acrobot: Acrobot, lunarlander: LunarLanderLite,
  };
  const Cls = table[String(name).toLowerCase().replace(/[^a-z]/g, "")];
  if (!Cls) throw new RangeError(`unknown classic env ${name}`);
  return new Cls(opts);
}
export function normalizeObservation(obs, lows, highs) {
  return obs.map((v, i) => clip(2 * (v - lows[i]) / (highs[i] - lows[i]) - 1, -1, 1));
}
export const OBS_BOUNDS = {
  cartpole: { lows: [-2.4, -3, -0.21, -3.5], highs: [2.4, 3, 0.21, 3.5] },
  mountaincar: { lows: [-1.2, -0.07], highs: [0.6, 0.07] },
  pendulum: { lows: [-1, -1, -8], highs: [1, 1, 8] },
  acrobot: { lows: [-1, -1, -1, -1, -12.6, -28.3], highs: [1, 1, 1, 1, 12.6, 28.3] },
};
export function runRandomPolicy(env, episodes = 20, seed = 1) {
  const rng = new Rng(seed);
  const returns = [];
  const lengths = [];
  for (let ep = 0; ep < episodes; ep++) {
    env.reset(rng.nextUint32());
    let total = 0; let steps = 0;
    for (;;) {
      const action = env.actionCount ? rng.int(env.actionCount) : rng.float(-1, 1);
      const r = env.step(action);
      total += r.reward; steps++;
      if (r.done) break;
    }
    returns.push(total);
    lengths.push(steps);
  }
  return { returns, lengths, meanReturn: returns.reduce((s, x) => s + x, 0) / episodes };
}
export function runPolicy(env, policyFn, episodes = 20, seed = 1) {
  const rng = new Rng(seed);
  const returns = [];
  for (let ep = 0; ep < episodes; ep++) {
    let obs = env.reset(rng.nextUint32());
    let total = 0;
    for (;;) {
      const r = env.step(policyFn(obs, env));
      total += r.reward;
      obs = r.state;
      if (r.done) break;
    }
    returns.push(total);
  }
  return { returns, meanReturn: returns.reduce((s, x) => s + x, 0) / episodes };
}
