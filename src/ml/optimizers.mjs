import { clipGradNorm, clipGradValue } from "./autograd.mjs";

export class Optimizer {
  constructor(params, options = {}) {
    if (!Array.isArray(params) || params.length === 0) {
      throw new RangeError("optimizer needs a non-empty params array");
    }
    this.params = params;
    this.lr = options.lr ?? 0.01;
    if (this.lr <= 0) throw new RangeError("lr must be positive");
    this.weightDecay = options.weightDecay ?? 0;
    this.maxGradNorm = options.maxGradNorm ?? null;
    this.maxGradValue = options.maxGradValue ?? null;
    this.stepCount = 0;
    this.schedule = options.schedule ?? null;
    this.baseLr = this.lr;
  }
  zeroGrad() {
    for (const param of this.params) param.zeroGrad();
  }
  currentLr() {
    if (!this.schedule) return this.lr;
    return this.schedule(this.stepCount, this.baseLr);
  }
  prepareGradients() {
    if (this.maxGradValue !== null) clipGradValue(this.params, this.maxGradValue);
    if (this.maxGradNorm !== null) clipGradNorm(this.params, this.maxGradNorm);
  }
  step() {
    throw new Error("step not implemented");
  }
  stateDict() {
    return { type: this.constructor.name, lr: this.lr, stepCount: this.stepCount };
  }
  loadStateDict(state) {
    this.lr = state.lr ?? this.lr;
    this.stepCount = state.stepCount ?? 0;
    return this;
  }
}
export class SGD extends Optimizer {
  constructor(params, options = {}) {
    super(params, options);
    this.momentum = options.momentum ?? 0;
    this.nesterov = options.nesterov ?? false;
    if (this.momentum < 0 || this.momentum >= 1) throw new RangeError("momentum in [0,1)");
    if (this.nesterov && this.momentum === 0) throw new RangeError("nesterov needs momentum");
    this.velocities = params.map((p) => new Float64Array(p.size));
  }
  step() {
    this.prepareGradients();
    const lr = this.currentLr();
    this.params.forEach((param, index) => {
      const velocity = this.velocities[index];
      for (let i = 0; i < param.size; i++) {
        let grad = param.grad[i];
        if (this.weightDecay) grad += this.weightDecay * param.data[i];
        if (this.momentum) {
          velocity[i] = this.momentum * velocity[i] + grad;
          const update = this.nesterov ? grad + this.momentum * velocity[i] : velocity[i];
          param.data[i] -= lr * update;
        } else {
          param.data[i] -= lr * grad;
        }
      }
    });
    this.stepCount += 1;
    return this;
  }
  stateDict() {
    return {
      ...super.stateDict(),
      momentum: this.momentum,
      nesterov: this.nesterov,
      velocities: this.velocities.map((v) => Array.from(v)),
    };
  }
  loadStateDict(state) {
    super.loadStateDict(state);
    if (state.velocities) this.velocities = state.velocities.map((v) => Float64Array.from(v));
    return this;
  }
}
export class Momentum extends SGD {
  constructor(params, options = {}) {
    super(params, { momentum: 0.9, ...options });
  }
}
export class RMSProp extends Optimizer {
  constructor(params, options = {}) {
    super(params, options);
    this.alpha = options.alpha ?? 0.99;
    this.eps = options.eps ?? 1e-8;
    this.momentum = options.momentum ?? 0;
    this.centered = options.centered ?? false;
    this.squareAvg = params.map((p) => new Float64Array(p.size));
    this.gradAvg = params.map((p) => new Float64Array(p.size));
    this.velocities = params.map((p) => new Float64Array(p.size));
  }
  step() {
    this.prepareGradients();
    const lr = this.currentLr();
    this.params.forEach((param, index) => {
      const squareAvg = this.squareAvg[index];
      const gradAvg = this.gradAvg[index];
      const velocity = this.velocities[index];
      for (let i = 0; i < param.size; i++) {
        let grad = param.grad[i];
        if (this.weightDecay) grad += this.weightDecay * param.data[i];
        squareAvg[i] = this.alpha * squareAvg[i] + (1 - this.alpha) * grad * grad;
        let denom;
        if (this.centered) {
          gradAvg[i] = this.alpha * gradAvg[i] + (1 - this.alpha) * grad;
          denom = Math.sqrt(Math.max(0, squareAvg[i] - gradAvg[i] * gradAvg[i])) + this.eps;
        } else {
          denom = Math.sqrt(squareAvg[i]) + this.eps;
        }
        const update = grad / denom;
        if (this.momentum) {
          velocity[i] = this.momentum * velocity[i] + update;
          param.data[i] -= lr * velocity[i];
        } else {
          param.data[i] -= lr * update;
        }
      }
    });
    this.stepCount += 1;
    return this;
  }
}
export class AdaGrad extends Optimizer {
  constructor(params, options = {}) {
    super(params, options);
    this.eps = options.eps ?? 1e-10;
    this.accumulators = params.map((p) => new Float64Array(p.size).fill(options.initialAccumulator ?? 0));
  }
  step() {
    this.prepareGradients();
    const lr = this.currentLr();
    this.params.forEach((param, index) => {
      const acc = this.accumulators[index];
      for (let i = 0; i < param.size; i++) {
        let grad = param.grad[i];
        if (this.weightDecay) grad += this.weightDecay * param.data[i];
        acc[i] += grad * grad;
        param.data[i] -= (lr * grad) / (Math.sqrt(acc[i]) + this.eps);
      }
    });
    this.stepCount += 1;
    return this;
  }
}
export class Adam extends Optimizer {
  constructor(params, options = {}) {
    super(params, { lr: 0.001, ...options });
    this.beta1 = options.beta1 ?? 0.9;
    this.beta2 = options.beta2 ?? 0.999;
    this.eps = options.eps ?? 1e-8;
    this.amsgrad = options.amsgrad ?? false;
    if (this.beta1 < 0 || this.beta1 >= 1) throw new RangeError("beta1 in [0,1)");
    if (this.beta2 < 0 || this.beta2 >= 1) throw new RangeError("beta2 in [0,1)");
    this.firstMoment = params.map((p) => new Float64Array(p.size));
    this.secondMoment = params.map((p) => new Float64Array(p.size));
    this.maxSecondMoment = params.map((p) => new Float64Array(p.size));
  }
  decoupledDecay(param, lr) {
    void param;
    void lr;
  }
  step() {
    this.prepareGradients();
    const lr = this.currentLr();
    const t = this.stepCount + 1;
    const biasCorrection1 = 1 - this.beta1 ** t;
    const biasCorrection2 = 1 - this.beta2 ** t;
    this.params.forEach((param, index) => {
      this.decoupledDecay(param, lr);
      const m = this.firstMoment[index];
      const v = this.secondMoment[index];
      const vMax = this.maxSecondMoment[index];
      for (let i = 0; i < param.size; i++) {
        let grad = param.grad[i];
        if (this.weightDecay && !this.decoupled) grad += this.weightDecay * param.data[i];
        m[i] = this.beta1 * m[i] + (1 - this.beta1) * grad;
        v[i] = this.beta2 * v[i] + (1 - this.beta2) * grad * grad;
        let denomBase = v[i] / biasCorrection2;
        if (this.amsgrad) {
          vMax[i] = Math.max(vMax[i], denomBase);
          denomBase = vMax[i];
        }
        const mHat = m[i] / biasCorrection1;
        param.data[i] -= (lr * mHat) / (Math.sqrt(denomBase) + this.eps);
      }
    });
    this.stepCount += 1;
    return this;
  }
  stateDict() {
    return {
      ...super.stateDict(),
      beta1: this.beta1,
      beta2: this.beta2,
      eps: this.eps,
      firstMoment: this.firstMoment.map((v) => Array.from(v)),
      secondMoment: this.secondMoment.map((v) => Array.from(v)),
    };
  }
  loadStateDict(state) {
    super.loadStateDict(state);
    if (state.firstMoment) this.firstMoment = state.firstMoment.map((v) => Float64Array.from(v));
    if (state.secondMoment) this.secondMoment = state.secondMoment.map((v) => Float64Array.from(v));
    return this;
  }
}
export class AdamW extends Adam {
  constructor(params, options = {}) {
    super(params, { weightDecay: 0.01, ...options });
    this.decoupled = true;
  }
  decoupledDecay(param, lr) {
    if (!this.weightDecay) return;
    for (let i = 0; i < param.size; i++) {
      param.data[i] -= lr * this.weightDecay * param.data[i];
    }
  }
}
export function constantSchedule() {
  return (step, baseLr) => {
    void step;
    return baseLr;
  };
}
export function stepDecaySchedule(stepSize, gamma = 0.1) {
  if (stepSize <= 0) throw new RangeError("stepSize must be positive");
  return (step, baseLr) => baseLr * gamma ** Math.floor(step / stepSize);
}
export function exponentialDecaySchedule(gamma) {
  if (gamma <= 0 || gamma > 1) throw new RangeError("gamma in (0,1]");
  return (step, baseLr) => baseLr * gamma ** step;
}
export function cosineAnnealingSchedule(totalSteps, minLr = 0) {
  if (totalSteps <= 0) throw new RangeError("totalSteps must be positive");
  return (step, baseLr) => {
    const progress = Math.min(1, step / totalSteps);
    return minLr + 0.5 * (baseLr - minLr) * (1 + Math.cos(Math.PI * progress));
  };
}
export function cosineWithWarmupSchedule(warmupSteps, totalSteps, minRatio = 0) {
  if (warmupSteps < 0 || totalSteps <= warmupSteps) throw new RangeError("bad warmup/total steps");
  return (step, baseLr) => {
    if (step < warmupSteps) return (baseLr * (step + 1)) / Math.max(1, warmupSteps);
    const progress = Math.min(1, (step - warmupSteps) / (totalSteps - warmupSteps));
    const cosine = 0.5 * (1 + Math.cos(Math.PI * progress));
    return baseLr * (minRatio + (1 - minRatio) * cosine);
  };
}
export function linearWarmupSchedule(warmupSteps) {
  if (warmupSteps <= 0) throw new RangeError("warmupSteps must be positive");
  return (step, baseLr) => baseLr * Math.min(1, (step + 1) / warmupSteps);
}
export function linearDecaySchedule(totalSteps, minRatio = 0) {
  if (totalSteps <= 0) throw new RangeError("totalSteps must be positive");
  return (step, baseLr) => {
    const progress = Math.min(1, step / totalSteps);
    return baseLr * (1 - progress * (1 - minRatio));
  };
}
export function polynomialDecaySchedule(totalSteps, power = 2, minRatio = 0) {
  if (totalSteps <= 0) throw new RangeError("totalSteps must be positive");
  return (step, baseLr) => {
    const progress = Math.min(1, step / totalSteps);
    return baseLr * (minRatio + (1 - minRatio) * (1 - progress) ** power);
  };
}
export function oneCycleSchedule(totalSteps, maxLr, options = {}) {
  const initialRatio = options.initialRatio ?? 0.04;
  const finalRatio = options.finalRatio ?? 0.001;
  const pctStart = options.pctStart ?? 0.3;
  if (totalSteps <= 0) throw new RangeError("totalSteps must be positive");
  return (step) => {
    const progress = Math.min(1, step / totalSteps);
    if (progress < pctStart) {
      const local = progress / pctStart;
      const cosine = 0.5 * (1 - Math.cos(Math.PI * local));
      return maxLr * (initialRatio + (1 - initialRatio) * cosine);
    }
    const local = (progress - pctStart) / (1 - pctStart);
    const cosine = 0.5 * (1 + Math.cos(Math.PI * local));
    return maxLr * (finalRatio + (1 - finalRatio) * cosine);
  };
}
export class ReduceOnPlateau {
  constructor(optimizer, options = {}) {
    this.optimizer = optimizer;
    this.factor = options.factor ?? 0.5;
    this.patience = options.patience ?? 5;
    this.minLr = options.minLr ?? 1e-7;
    this.threshold = options.threshold ?? 1e-4;
    this.mode = options.mode ?? "min";
    this.best = null;
    this.badEpochs = 0;
  }
  step(metric) {
    const improved = this.best === null
      || (this.mode === "min" ? metric < this.best - this.threshold : metric > this.best + this.threshold);
    if (improved) {
      this.best = metric;
      this.badEpochs = 0;
      return false;
    }
    this.badEpochs += 1;
    if (this.badEpochs < this.patience) return false;
    const oldLr = this.optimizer.lr;
    this.optimizer.lr = Math.max(this.minLr, oldLr * this.factor);
    this.optimizer.baseLr = this.optimizer.lr;
    this.badEpochs = 0;
    return this.optimizer.lr < oldLr;
  }
}
export function createOptimizer(name, params, options = {}) {
  switch (name.toLowerCase()) {
    case "sgd": return new SGD(params, options);
    case "momentum": return new Momentum(params, options);
    case "adam": return new Adam(params, options);
    case "adamw": return new AdamW(params, options);
    case "rmsprop": return new RMSProp(params, options);
    case "adagrad": return new AdaGrad(params, options);
    default: throw new RangeError(`unknown optimizer: ${name}`);
  }
}
export function paramGroupsSummary(params) {
  let total = 0;
  let gradSquares = 0;
  let dataSquares = 0;
  for (const param of params) {
    total += param.size;
    for (let i = 0; i < param.size; i++) {
      gradSquares += param.grad[i] ** 2;
      dataSquares += param.data[i] ** 2;
    }
  }
  return {
    tensors: params.length,
    parameters: total,
    gradNorm: Math.sqrt(gradSquares),
    weightNorm: Math.sqrt(dataSquares),
  };
}
