import { SeededRNG } from "./rng.mjs";
export function linearBetas(T, betaStart = 0.0001, betaEnd = 0.02) {
  const betas = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    const fraction = T === 1 ? 0 : t / (T - 1);
    betas[t] = betaStart + fraction * (betaEnd - betaStart);
  }
  return betas;
}
export function scaledLinearBetas(T, betaStart = 0.00085, betaEnd = 0.012) {
  const betas = new Float64Array(T);
  const startRoot = Math.sqrt(betaStart);
  const endRoot = Math.sqrt(betaEnd);
  for (let t = 0; t < T; t++) {
    const fraction = T === 1 ? 0 : t / (T - 1);
    const root = startRoot + fraction * (endRoot - startRoot);
    betas[t] = root * root;
  }
  return betas;
}
export function quadraticBetas(T, betaStart = 0.0001, betaEnd = 0.02) {
  const betas = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    const fraction = T === 1 ? 0 : t / (T - 1);
    betas[t] = betaStart + fraction * fraction * (betaEnd - betaStart);
  }
  return betas;
}
export function sigmoidBetas(T, betaStart = 0.0001, betaEnd = 0.02) {
  const betas = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    const fraction = T === 1 ? 0 : t / (T - 1);
    const x = -6 + fraction * 12;
    const shaped = 1 / (1 + Math.exp(-x));
    betas[t] = betaStart + shaped * (betaEnd - betaStart);
  }
  return betas;
}
export function cosineBetas(T, s = 0.008, maxBeta = 0.999) {
  const alphabars = new Float64Array(T + 1);
  for (let t = 0; t <= T; t++) {
    const fraction = t / T;
    const angle = ((fraction + s) / (1 + s)) * Math.PI * 0.5;
    alphabars[t] = Math.cos(angle) ** 2;
  }
  const betas = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    const ratio = alphabars[t + 1] / alphabars[t];
    betas[t] = Math.min(maxBeta, Math.max(0.00001, 1 - ratio));
  }
  return betas;
}
export function makeBetas(options = {}) {
  const type = options.type ?? "linear";
  const T = options.T ?? options.timesteps ?? 100;
  if (!Number.isInteger(T) || T < 2) {
    throw new RangeError("T must be an integer >= 2");
  }
  if (type === "linear") {
    return linearBetas(T, options.betaStart, options.betaEnd);
  }
  if (type === "scaled_linear") {
    return scaledLinearBetas(T, options.betaStart, options.betaEnd);
  }
  if (type === "quadratic") {
    return quadraticBetas(T, options.betaStart, options.betaEnd);
  }
  if (type === "sigmoid") {
    return sigmoidBetas(T, options.betaStart, options.betaEnd);
  }
  if (type === "cosine") {
    return cosineBetas(T, options.s, options.maxBeta);
  }
  throw new RangeError(`unknown beta schedule ${type}`);
}
export class NoiseSchedule {
  constructor(options = {}) {
    this.type = options.type ?? "linear";
    this.T = options.T ?? options.timesteps ?? 100;
    this.betaStart = options.betaStart ?? null;
    this.betaEnd = options.betaEnd ?? null;
    this.s = options.s ?? 0.008;
    if (options.betas) {
      this.betas = Float64Array.from(options.betas);
      this.T = this.betas.length;
    } else {
      this.betas = makeBetas(options);
    }
    this.alphas = new Float64Array(this.T);
    this.alphabars = new Float64Array(this.T);
    this.alphabarsPrev = new Float64Array(this.T);
    let running = 1;
    for (let t = 0; t < this.T; t++) {
      if (this.betas[t] <= 0 || this.betas[t] >= 1) {
        throw new RangeError("betas must lie in (0, 1)");
      }
      this.alphas[t] = 1 - this.betas[t];
      this.alphabarsPrev[t] = running;
      running *= this.alphas[t];
      this.alphabars[t] = running;
    }
    this.sqrtAlphabars = new Float64Array(this.T);
    this.sqrtOneMinusAlphabars = new Float64Array(this.T);
    this.sqrtRecipAlphabars = new Float64Array(this.T);
    this.sqrtRecipm1Alphabars = new Float64Array(this.T);
    this.posteriorVariance = new Float64Array(this.T);
    this.posteriorLogVariance = new Float64Array(this.T);
    this.posteriorMeanCoef1 = new Float64Array(this.T);
    this.posteriorMeanCoef2 = new Float64Array(this.T);
    for (let t = 0; t < this.T; t++) {
      const alphabar = this.alphabars[t];
      const alphabarPrev = this.alphabarsPrev[t];
      this.sqrtAlphabars[t] = Math.sqrt(alphabar);
      this.sqrtOneMinusAlphabars[t] = Math.sqrt(1 - alphabar);
      this.sqrtRecipAlphabars[t] = Math.sqrt(1 / alphabar);
      this.sqrtRecipm1Alphabars[t] = Math.sqrt(1 / alphabar - 1);
      const variance = this.betas[t] * (1 - alphabarPrev) / (1 - alphabar);
      this.posteriorVariance[t] = variance;
      this.posteriorLogVariance[t] = Math.log(Math.max(variance, 1e-20));
      this.posteriorMeanCoef1[t] = this.betas[t] * Math.sqrt(alphabarPrev) / (1 - alphabar);
      this.posteriorMeanCoef2[t] = (1 - alphabarPrev) * Math.sqrt(this.alphas[t]) / (1 - alphabar);
    }
  }
  assertTimestep(t) {
    if (!Number.isInteger(t) || t < 0 || t >= this.T) {
      throw new RangeError(`timestep ${t} outside [0, ${this.T})`);
    }
  }
  beta(t) {
    this.assertTimestep(t);
    return this.betas[t];
  }
  alpha(t) {
    this.assertTimestep(t);
    return this.alphas[t];
  }
  alphabar(t) {
    if (t < 0) {
      return 1;
    }
    this.assertTimestep(t);
    return this.alphabars[t];
  }
  alphabarPrev(t) {
    this.assertTimestep(t);
    return this.alphabarsPrev[t];
  }
  snr(t) {
    const alphabar = this.alphabar(t);
    return alphabar / (1 - alphabar);
  }
  logSnr(t) {
    return Math.log(this.snr(t));
  }
  snrWeight(t, gamma = 5) {
    const snr = this.snr(t);
    return Math.min(snr, gamma) / snr;
  }
  alphabarAtFraction(fraction) {
    const clamped = Math.min(1, Math.max(0, fraction));
    const position = clamped * (this.T - 1);
    const low = Math.floor(position);
    const high = Math.min(this.T - 1, low + 1);
    const blend = position - low;
    return this.alphabars[low] * (1 - blend) + this.alphabars[high] * blend;
  }
  qSample(x0, t, noise) {
    this.assertTimestep(t);
    if (x0.length !== noise.length) {
      throw new RangeError("qSample x0/noise length mismatch");
    }
    const out = new Float64Array(x0.length);
    const signal = this.sqrtAlphabars[t];
    const noiseScale = this.sqrtOneMinusAlphabars[t];
    for (let i = 0; i < x0.length; i++) {
      out[i] = signal * x0[i] + noiseScale * noise[i];
    }
    return out;
  }
  qSampleBatch(x0, batchSize, dim, timesteps, noise) {
    if (x0.length !== batchSize * dim || noise.length !== x0.length) {
      throw new RangeError("qSampleBatch shape mismatch");
    }
    const out = new Float64Array(x0.length);
    for (let row = 0; row < batchSize; row++) {
      const t = timesteps[row];
      this.assertTimestep(t);
      const signal = this.sqrtAlphabars[t];
      const noiseScale = this.sqrtOneMinusAlphabars[t];
      for (let j = 0; j < dim; j++) {
        const index = row * dim + j;
        out[index] = signal * x0[index] + noiseScale * noise[index];
      }
    }
    return out;
  }
  qMeanVariance(x0, t) {
    this.assertTimestep(t);
    const mean = new Float64Array(x0.length);
    for (let i = 0; i < x0.length; i++) {
      mean[i] = this.sqrtAlphabars[t] * x0[i];
    }
    return { mean, variance: 1 - this.alphabars[t], logVariance: Math.log(1 - this.alphabars[t]) };
  }
  predictX0FromEps(xt, t, eps) {
    this.assertTimestep(t);
    const out = new Float64Array(xt.length);
    for (let i = 0; i < xt.length; i++) {
      out[i] = this.sqrtRecipAlphabars[t] * xt[i] - this.sqrtRecipm1Alphabars[t] * eps[i];
    }
    return out;
  }
  predictEpsFromX0(xt, t, x0) {
    this.assertTimestep(t);
    const out = new Float64Array(xt.length);
    const denominator = this.sqrtOneMinusAlphabars[t];
    for (let i = 0; i < xt.length; i++) {
      out[i] = (xt[i] - this.sqrtAlphabars[t] * x0[i]) / denominator;
    }
    return out;
  }
  predictV(x0, t, eps) {
    this.assertTimestep(t);
    const out = new Float64Array(x0.length);
    for (let i = 0; i < x0.length; i++) {
      out[i] = this.sqrtAlphabars[t] * eps[i] - this.sqrtOneMinusAlphabars[t] * x0[i];
    }
    return out;
  }
  x0FromV(xt, t, v) {
    this.assertTimestep(t);
    const out = new Float64Array(xt.length);
    for (let i = 0; i < xt.length; i++) {
      out[i] = this.sqrtAlphabars[t] * xt[i] - this.sqrtOneMinusAlphabars[t] * v[i];
    }
    return out;
  }
  epsFromV(xt, t, v) {
    this.assertTimestep(t);
    const out = new Float64Array(xt.length);
    for (let i = 0; i < xt.length; i++) {
      out[i] = this.sqrtOneMinusAlphabars[t] * xt[i] + this.sqrtAlphabars[t] * v[i];
    }
    return out;
  }
  posteriorMean(x0, xt, t) {
    this.assertTimestep(t);
    const out = new Float64Array(xt.length);
    for (let i = 0; i < xt.length; i++) {
      out[i] = this.posteriorMeanCoef1[t] * x0[i] + this.posteriorMeanCoef2[t] * xt[i];
    }
    return out;
  }
  sampleTimesteps(batchSize, rng = new SeededRNG(0), strategy = "uniform") {
    const timesteps = new Int32Array(batchSize);
    if (strategy === "uniform") {
      for (let i = 0; i < batchSize; i++) {
        timesteps[i] = rng.nextInt(0, this.T);
      }
      return timesteps;
    }
    if (strategy === "antithetic") {
      const base = rng.nextInt(0, this.T);
      for (let i = 0; i < batchSize; i++) {
        timesteps[i] = (base + Math.floor(i * this.T / batchSize)) % this.T;
      }
      return timesteps;
    }
    if (strategy === "low_noise_biased" || strategy === "importance") {
      for (let i = 0; i < batchSize; i++) {
        const u = rng.next();
        timesteps[i] = Math.min(this.T - 1, Math.floor(this.T * u * u));
      }
      return timesteps;
    }
    if (strategy === "high_noise_biased") {
      for (let i = 0; i < batchSize; i++) {
        const u = rng.next();
        timesteps[i] = Math.min(this.T - 1, Math.floor(this.T * Math.sqrt(u)));
      }
      return timesteps;
    }
    throw new RangeError(`unknown timestep strategy ${strategy}`);
  }
  timestepSpacing(numSteps, spacing = "linspace") {
    if (!Number.isInteger(numSteps) || numSteps < 1) {
      throw new RangeError("numSteps must be a positive integer");
    }
    const steps = Math.min(numSteps, this.T);
    const result = [];
    if (spacing === "linspace") {
      for (let i = 0; i < steps; i++) {
        const fraction = steps === 1 ? 1 : i / (steps - 1);
        result.push(Math.round(fraction * (this.T - 1)));
      }
    } else if (spacing === "leading") {
      const stride = Math.floor(this.T / steps);
      for (let i = 0; i < steps; i++) {
        result.push(i * stride);
      }
    } else if (spacing === "trailing") {
      const stride = this.T / steps;
      for (let i = 0; i < steps; i++) {
        result.push(Math.min(this.T - 1, Math.round((i + 1) * stride) - 1));
      }
    } else {
      throw new RangeError(`unknown timestep spacing ${spacing}`);
    }
    const unique = [...new Set(result)].sort((a, b) => a - b);
    return unique;
  }
  summary() {
    let betaMin = Infinity;
    let betaMax = -Infinity;
    for (const beta of this.betas) {
      betaMin = Math.min(betaMin, beta);
      betaMax = Math.max(betaMax, beta);
    }
    return {
      type: this.type,
      T: this.T,
      betaMin,
      betaMax,
      alphabarFirst: this.alphabars[0],
      alphabarMid: this.alphabars[Math.floor(this.T / 2)],
      alphabarLast: this.alphabars[this.T - 1],
      snrFirst: this.snr(0),
      snrMid: this.snr(Math.floor(this.T / 2)),
      snrLast: this.snr(this.T - 1),
      logSnrFirst: this.logSnr(0),
      logSnrLast: this.logSnr(this.T - 1),
    };
  }
  toJSON() {
    return {
      type: this.type,
      T: this.T,
      betaStart: this.betaStart,
      betaEnd: this.betaEnd,
      s: this.s,
      betas: Array.from(this.betas),
    };
  }
  static fromJSON(json) {
    if (!json || !Array.isArray(json.betas)) {
      throw new TypeError("invalid NoiseSchedule JSON");
    }
    return new NoiseSchedule({
      type: json.type,
      T: json.T,
      betaStart: json.betaStart,
      betaEnd: json.betaEnd,
      s: json.s,
      betas: json.betas,
    });
  }
}
export function forwardDiffusionTrajectory(schedule, x0, rng = new SeededRNG(0)) {
  const noise = rng.gaussianArray(x0.length);
  const trajectory = [];
  for (let t = 0; t < schedule.T; t++) {
    trajectory.push(schedule.qSample(x0, t, noise));
  }
  return trajectory;
}
export function addNoiseAtStrength(schedule, x0, strength, rng = new SeededRNG(0)) {
  const clamped = Math.min(1, Math.max(0, strength));
  const t = Math.round(clamped * (schedule.T - 1));
  const noise = rng.gaussianArray(x0.length);
  return { xt: schedule.qSample(x0, t, noise), t, noise };
}
