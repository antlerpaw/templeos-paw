import { SeededRNG, clamp } from "./rng.mjs";

export class CartPole {
  constructor(options = {}) {
    this.gravity = options.gravity ?? 9.8;
    this.massCart = options.massCart ?? 1.0;
    this.massPole = options.massPole ?? 0.1;
    this.length = options.length ?? 0.5;
    this.forceMag = options.forceMag ?? 10.0;
    this.dt = options.dt ?? 0.02;
    this.xThreshold = options.xThreshold ?? 2.4;
    this.thetaThreshold = options.thetaThreshold ?? (12 * Math.PI) / 180;
    this.maxSteps = options.maxSteps ?? 500;
    this.rewardPerStep = options.rewardPerStep ?? 1;
    this.terminalPenalty = options.terminalPenalty ?? 0;
    this.rng = new SeededRNG(options.seed ?? 1);
    this.numActions = 2;
    this.obsDim = 4;
    this.state = [0, 0, 0, 0];
    this.steps = 0;
    this.episodeReturn = 0;
  }

  reset(seed) {
    if (seed !== undefined) {
      this.rng = new SeededRNG(seed);
    }
    this.state = [
      this.rng.range(-0.05, 0.05),
      this.rng.range(-0.05, 0.05),
      this.rng.range(-0.05, 0.05),
      this.rng.range(-0.05, 0.05),
    ];
    this.steps = 0;
    this.episodeReturn = 0;
    return Array.from(this.state);
  }

  setState(state) {
    if (!Array.isArray(state) || state.length !== 4) {
      throw new RangeError("CartPole state must have 4 components");
    }
    this.state = Array.from(state);
    return Array.from(this.state);
  }

  derivatives(state, action) {
    const [, xDot, theta, thetaDot] = state;
    const force = action === 1 ? this.forceMag : -this.forceMag;
    const cosTheta = Math.cos(theta);
    const sinTheta = Math.sin(theta);
    const totalMass = this.massCart + this.massPole;
    const poleMassLength = this.massPole * this.length;
    const temp =
      (force + poleMassLength * thetaDot * thetaDot * sinTheta) / totalMass;
    const thetaAcc =
      (this.gravity * sinTheta - cosTheta * temp) /
      (this.length *
        (4 / 3 - (this.massPole * cosTheta * cosTheta) / totalMass));
    const xAcc = temp - (poleMassLength * thetaAcc * cosTheta) / totalMass;
    return [xDot, xAcc, thetaDot, thetaAcc];
  }

  isTerminalState(state) {
    const [x, , theta] = state;
    return Math.abs(x) > this.xThreshold || Math.abs(theta) > this.thetaThreshold;
  }

  step(action) {
    if (action !== 0 && action !== 1) {
      throw new RangeError("CartPole action must be 0 or 1");
    }
    const deriv = this.derivatives(this.state, action);
    const next = this.state.map((value, i) => value + this.dt * deriv[i]);
    this.state = next;
    this.steps += 1;
    const terminated = this.isTerminalState(next);
    const truncated = !terminated && this.steps >= this.maxSteps;
    let reward = this.rewardPerStep;
    if (terminated) {
      reward += this.terminalPenalty;
    }
    this.episodeReturn += reward;
    return {
      state: Array.from(next),
      observation: Array.from(next),
      reward,
      done: terminated || truncated,
      terminated,
      truncated,
      info: {
        steps: this.steps,
        episodeReturn: this.episodeReturn,
        angleDeg: (next[2] * 180) / Math.PI,
      },
    };
  }

  energy(state = this.state) {
    const [, xDot, theta, thetaDot] = state;
    const kineticCart = 0.5 * this.massCart * xDot * xDot;
    const poleVx = xDot + this.length * thetaDot * Math.cos(theta);
    const poleVy = this.length * thetaDot * Math.sin(theta);
    const kineticPole = 0.5 * this.massPole * (poleVx * poleVx + poleVy * poleVy);
    const potential = this.massPole * this.gravity * this.length * Math.cos(theta);
    return kineticCart + kineticPole + potential;
  }

  observationBounds() {
    return [
      [-this.xThreshold, this.xThreshold],
      [-3, 3],
      [-this.thetaThreshold, this.thetaThreshold],
      [-3, 3],
    ];
  }

  normalizeObservation(state = this.state) {
    const bounds = this.observationBounds();
    return state.map((value, i) => {
      const [low, high] = bounds[i];
      const mid = (low + high) / 2;
      const half = (high - low) / 2;
      return clamp((value - mid) / half, -2, 2);
    });
  }

  clone(seed) {
    const copy = new CartPole({ seed: seed ?? 1, maxSteps: this.maxSteps });
    copy.state = Array.from(this.state);
    copy.steps = this.steps;
    return copy;
  }
}

export class MountainCar {
  constructor(options = {}) {
    this.minPosition = -1.2;
    this.maxPosition = 0.6;
    this.maxSpeed = 0.07;
    this.goalPosition = options.goalPosition ?? 0.5;
    this.force = options.force ?? 0.001;
    this.gravity = options.gravity ?? 0.0025;
    this.maxSteps = options.maxSteps ?? 200;
    this.stepReward = options.stepReward ?? -1;
    this.goalReward = options.goalReward ?? 0;
    this.rng = new SeededRNG(options.seed ?? 1);
    this.numActions = 3;
    this.obsDim = 2;
    this.state = [-0.5, 0];
    this.steps = 0;
    this.episodeReturn = 0;
  }

  reset(seed) {
    if (seed !== undefined) {
      this.rng = new SeededRNG(seed);
    }
    this.state = [this.rng.range(-0.6, -0.4), 0];
    this.steps = 0;
    this.episodeReturn = 0;
    return Array.from(this.state);
  }

  height(position) {
    return Math.sin(3 * position) * 0.45 + 0.55;
  }

  step(action) {
    if (!Number.isInteger(action) || action < 0 || action > 2) {
      throw new RangeError("MountainCar action must be 0, 1 or 2");
    }
    let [position, velocity] = this.state;
    velocity += (action - 1) * this.force - Math.cos(3 * position) * this.gravity;
    velocity = clamp(velocity, -this.maxSpeed, this.maxSpeed);
    position += velocity;
    position = clamp(position, this.minPosition, this.maxPosition);
    if (position === this.minPosition && velocity < 0) {
      velocity = 0;
    }
    this.state = [position, velocity];
    this.steps += 1;
    const terminated = position >= this.goalPosition;
    const truncated = !terminated && this.steps >= this.maxSteps;
    const reward = terminated ? this.goalReward : this.stepReward;
    this.episodeReturn += reward;
    return {
      state: Array.from(this.state),
      observation: Array.from(this.state),
      reward,
      done: terminated || truncated,
      terminated,
      truncated,
      info: {
        steps: this.steps,
        episodeReturn: this.episodeReturn,
        height: this.height(position),
      },
    };
  }

  energy(state = this.state) {
    const [position, velocity] = state;
    return 0.5 * velocity * velocity + this.height(position);
  }

  observationBounds() {
    return [
      [this.minPosition, this.maxPosition],
      [-this.maxSpeed, this.maxSpeed],
    ];
  }

  normalizeObservation(state = this.state) {
    return [
      (state[0] - -0.3) / 0.9,
      state[1] / this.maxSpeed,
    ];
  }

  clone(seed) {
    const copy = new MountainCar({ seed: seed ?? 1, maxSteps: this.maxSteps });
    copy.state = Array.from(this.state);
    copy.steps = this.steps;
    return copy;
  }
}

export class Pendulum {
  constructor(options = {}) {
    this.gravity = options.gravity ?? 10;
    this.mass = options.mass ?? 1;
    this.length = options.length ?? 1;
    this.dt = options.dt ?? 0.05;
    this.maxTorque = options.maxTorque ?? 2;
    this.maxSpeed = options.maxSpeed ?? 8;
    this.maxSteps = options.maxSteps ?? 200;
    this.rng = new SeededRNG(options.seed ?? 1);
    this.numActions = 3;
    this.obsDim = 3;
    this.theta = Math.PI;
    this.thetaDot = 0;
    this.steps = 0;
  }

  reset(seed) {
    if (seed !== undefined) {
      this.rng = new SeededRNG(seed);
    }
    this.theta = this.rng.range(-Math.PI, Math.PI);
    this.thetaDot = this.rng.range(-1, 1);
    this.steps = 0;
    return this.observation();
  }

  observation() {
    return [Math.cos(this.theta), Math.sin(this.theta), this.thetaDot];
  }

  step(action) {
    const torques = [-this.maxTorque, 0, this.maxTorque];
    if (!Number.isInteger(action) || action < 0 || action > 2) {
      throw new RangeError("Pendulum action must be 0, 1 or 2");
    }
    const torque = torques[action];
    const cost =
      this.theta * this.theta + 0.1 * this.thetaDot * this.thetaDot + 0.001 * torque * torque;
    const acceleration =
      (-3 * this.gravity) / (2 * this.length) * Math.sin(this.theta + Math.PI) +
      (3 / (this.mass * this.length * this.length)) * torque;
    this.thetaDot = clamp(this.thetaDot + acceleration * this.dt, -this.maxSpeed, this.maxSpeed);
    this.theta += this.thetaDot * this.dt;
    while (this.theta > Math.PI) {
      this.theta -= 2 * Math.PI;
    }
    while (this.theta < -Math.PI) {
      this.theta += 2 * Math.PI;
    }
    this.steps += 1;
    const truncated = this.steps >= this.maxSteps;
    return {
      state: this.observation(),
      observation: this.observation(),
      reward: -cost,
      done: truncated,
      terminated: false,
      truncated,
      info: { steps: this.steps, theta: this.theta, thetaDot: this.thetaDot },
    };
  }
}

export function discretizeState(state, bounds, bins) {
  if (state.length !== bounds.length || state.length !== bins.length) {
    throw new RangeError("state, bounds and bins must align");
  }
  let index = 0;
  let multiplier = 1;
  for (let i = 0; i < state.length; i += 1) {
    const [low, high] = bounds[i];
    const ratio = clamp((state[i] - low) / (high - low), 0, 0.999999);
    const bucket = Math.floor(ratio * bins[i]);
    index += bucket * multiplier;
    multiplier *= bins[i];
  }
  return index;
}

export function discretizedSize(bins) {
  return bins.reduce((acc, b) => acc * b, 1);
}

export class DiscretizedEnv {
  constructor(env, bounds, bins) {
    this.env = env;
    this.bounds = bounds;
    this.bins = bins;
    this.numStates = discretizedSize(bins);
    this.numActions = env.numActions;
    this.currentObs = null;
  }

  encode(obs) {
    return discretizeState(obs, this.bounds, this.bins);
  }

  reset(seed) {
    this.currentObs = this.env.reset(seed);
    return this.encode(this.currentObs);
  }

  step(action) {
    const result = this.env.step(action);
    this.currentObs = result.state;
    return {
      state: this.encode(result.state),
      reward: result.reward,
      done: result.done,
      terminated: result.terminated,
      truncated: result.truncated,
      info: { ...result.info, observation: result.state },
    };
  }
}

export class TileCoder {
  constructor(bounds, tilings, tilesPerDim, rng = new SeededRNG(7)) {
    this.bounds = bounds;
    this.tilings = tilings;
    this.tilesPerDim = tilesPerDim;
    this.offsets = [];
    for (let t = 0; t < tilings; t += 1) {
      const offset = [];
      for (let d = 0; d < bounds.length; d += 1) {
        offset.push(rng.next());
      }
      this.offsets.push(offset);
    }
    const perTiling = Math.pow(tilesPerDim, bounds.length);
    this.size = tilings * perTiling;
    this.perTiling = perTiling;
  }

  activeTiles(state) {
    const active = [];
    for (let t = 0; t < this.tilings; t += 1) {
      let index = 0;
      let multiplier = 1;
      for (let d = 0; d < state.length; d += 1) {
        const [low, high] = this.bounds[d];
        const scaled =
          ((state[d] - low) / (high - low)) * this.tilesPerDim + this.offsets[t][d];
        const bucket = clamp(Math.floor(scaled), 0, this.tilesPerDim - 1);
        index += bucket * multiplier;
        multiplier *= this.tilesPerDim;
      }
      active.push(t * this.perTiling + index);
    }
    return active;
  }

  features(state) {
    const out = new Array(this.size).fill(0);
    for (const tile of this.activeTiles(state)) {
      out[tile] = 1 / this.tilings;
    }
    return out;
  }
}

export function rolloutRandom(env, episodes, seed = 1, maxSteps = 10000) {
  const rng = new SeededRNG(seed);
  const returns = [];
  const lengths = [];
  for (let episode = 0; episode < episodes; episode += 1) {
    env.reset(rng.int(0, 1 << 30));
    let total = 0;
    let steps = 0;
    let done = false;
    while (!done && steps < maxSteps) {
      const result = env.step(rng.int(0, env.numActions));
      total += result.reward;
      steps += 1;
      done = result.done;
    }
    returns.push(total);
    lengths.push(steps);
  }
  return { returns, lengths };
}
