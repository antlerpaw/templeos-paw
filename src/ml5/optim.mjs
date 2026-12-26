export function gradNorm(params) {
  let sum = 0;
  for (const param of params) {
    for (const value of param.grad) sum += value * value;
  }
  return Math.sqrt(sum);
}
export function paramNorm(params) {
  let sum = 0;
  for (const param of params) {
    for (const value of param.data) sum += value * value;
  }
  return Math.sqrt(sum);
}
export function clipGradNorm(params, maxNorm) {
  if (maxNorm <= 0) throw new RangeError('maxNorm must be positive');
  const norm = gradNorm(params);
  if (norm > maxNorm) {
    const scale = maxNorm / norm;
    for (const param of params) {
      for (let i = 0; i < param.grad.length; i++) param.grad[i] *= scale;
    }
  }
  return norm;
}
export function clipGradValue(params, clipValue) {
  for (const param of params) {
    for (let i = 0; i < param.grad.length; i++) {
      param.grad[i] = Math.max(-clipValue, Math.min(clipValue, param.grad[i]));
    }
  }
}
export function zeroGrads(params) {
  for (const param of params) param.zeroGrad();
}
class BaseOptimizer {
  constructor(params, options = {}) {
    this.params = params;
    this.lr = options.lr ?? 0.001;
    this.weightDecay = options.weightDecay ?? 0;
    this.stepCount = 0;
    this.state = params.map((param) => this.freshState(param));
  }
  freshState(param) {
    return { m: new Float64Array(param.size), v: new Float64Array(param.size) };
  }
  setLearningRate(lr) {
    if (lr < 0) throw new RangeError('negative learning rate');
    this.lr = lr;
    return this;
  }
  zeroGrad() {
    zeroGrads(this.params);
  }
  stateDict() {
    return {
      kind: this.constructor.name,
      lr: this.lr,
      stepCount: this.stepCount,
      state: this.state.map((entry) => {
        return { m: Array.from(entry.m), v: Array.from(entry.v) };
      }),
    };
  }
  loadStateDict(dict) {
    if (dict.state.length !== this.state.length) throw new RangeError('optimizer state size');
    this.lr = dict.lr;
    this.stepCount = dict.stepCount;
    dict.state.forEach((entry, index) => {
      this.state[index].m.set(entry.m);
      this.state[index].v.set(entry.v);
    });
    return this;
  }
}
export class SGD extends BaseOptimizer {
  constructor(params, options = {}) {
    super(params, options);
    this.momentum = options.momentum ?? 0;
    this.nesterov = options.nesterov ?? false;
  }
  step() {
    this.stepCount += 1;
    this.params.forEach((param, index) => {
      const velocity = this.state[index].m;
      for (let i = 0; i < param.size; i++) {
        const grad = param.grad[i] + this.weightDecay * param.data[i];
        velocity[i] = this.momentum * velocity[i] + grad;
        const update = this.nesterov ? grad + this.momentum * velocity[i] : velocity[i];
        param.data[i] -= this.lr * update;
      }
    });
    return this;
  }
}
export class Adam extends BaseOptimizer {
  constructor(params, options = {}) {
    super(params, options);
    this.beta1 = options.beta1 ?? 0.9;
    this.beta2 = options.beta2 ?? 0.999;
    this.eps = options.eps ?? 1e-8;
    this.decoupledDecay = options.decoupledDecay ?? false;
  }
  step() {
    this.stepCount += 1;
    const bias1 = 1 - Math.pow(this.beta1, this.stepCount);
    const bias2 = 1 - Math.pow(this.beta2, this.stepCount);
    this.params.forEach((param, index) => {
      const { m, v } = this.state[index];
      for (let i = 0; i < param.size; i++) {
        let grad = param.grad[i];
        if (this.weightDecay && !this.decoupledDecay) grad += this.weightDecay * param.data[i];
        m[i] = this.beta1 * m[i] + (1 - this.beta1) * grad;
        v[i] = this.beta2 * v[i] + (1 - this.beta2) * grad * grad;
        const mHat = m[i] / bias1;
        const vHat = v[i] / bias2;
        if (this.weightDecay && this.decoupledDecay) {
          param.data[i] -= this.lr * this.weightDecay * param.data[i];
        }
        param.data[i] -= (this.lr * mHat) / (Math.sqrt(vHat) + this.eps);
      }
    });
    return this;
  }
}
export class AdamW extends Adam {
  constructor(params, options = {}) {
    super(params, { ...options, decoupledDecay: true, weightDecay: options.weightDecay ?? 0.01 });
  }
}
export class RMSprop extends BaseOptimizer {
  constructor(params, options = {}) {
    super(params, options);
    this.alpha = options.alpha ?? 0.99;
    this.eps = options.eps ?? 1e-8;
    this.momentum = options.momentum ?? 0;
  }
  step() {
    this.stepCount += 1;
    this.params.forEach((param, index) => {
      const { m, v } = this.state[index];
      for (let i = 0; i < param.size; i++) {
        const grad = param.grad[i] + this.weightDecay * param.data[i];
        v[i] = this.alpha * v[i] + (1 - this.alpha) * grad * grad;
        const update = grad / (Math.sqrt(v[i]) + this.eps);
        m[i] = this.momentum * m[i] + update;
        param.data[i] -= this.lr * m[i];
      }
    });
    return this;
  }
}
export class AdaGrad extends BaseOptimizer {
  constructor(params, options = {}) {
    super(params, options);
    this.eps = options.eps ?? 1e-10;
  }
  step() {
    this.stepCount += 1;
    this.params.forEach((param, index) => {
      const { v } = this.state[index];
      for (let i = 0; i < param.size; i++) {
        const grad = param.grad[i] + this.weightDecay * param.data[i];
        v[i] += grad * grad;
        param.data[i] -= (this.lr * grad) / (Math.sqrt(v[i]) + this.eps);
      }
    });
    return this;
  }
}
export function createOptimizer(kind, params, options = {}) {
  const key = String(kind).toLowerCase();
  if (key === 'adam') return new Adam(params, options);
  if (key === 'adamw') return new AdamW(params, options);
  if (key === 'sgd') return new SGD(params, options);
  if (key === 'rmsprop') return new RMSprop(params, options);
  if (key === 'adagrad') return new AdaGrad(params, options);
  throw new RangeError(`unknown optimizer ${kind}`);
}
export class StepScheduler {
  constructor(optimizer, stepSize, gamma = 0.5) {
    this.optimizer = optimizer;
    this.stepSize = stepSize;
    this.gamma = gamma;
    this.baseLr = optimizer.lr;
    this.epoch = 0;
  }
  step() {
    this.epoch += 1;
    const exponent = Math.floor(this.epoch / this.stepSize);
    this.optimizer.setLearningRate(this.baseLr * Math.pow(this.gamma, exponent));
    return this.optimizer.lr;
  }
}
export class CosineScheduler {
  constructor(optimizer, totalSteps, minLr = 0) {
    this.optimizer = optimizer;
    this.totalSteps = totalSteps;
    this.minLr = minLr;
    this.baseLr = optimizer.lr;
    this.currentStep = 0;
  }
  step() {
    this.currentStep += 1;
    const progress = Math.min(1, this.currentStep / this.totalSteps);
    const cosine = 0.5 * (1 + Math.cos(Math.PI * progress));
    this.optimizer.setLearningRate(this.minLr + (this.baseLr - this.minLr) * cosine);
    return this.optimizer.lr;
  }
}
export class ExponentialScheduler {
  constructor(optimizer, gamma) {
    this.optimizer = optimizer;
    this.gamma = gamma;
    this.epoch = 0;
  }
  step() {
    this.epoch += 1;
    this.optimizer.setLearningRate(this.optimizer.lr * this.gamma);
    return this.optimizer.lr;
  }
}
export class WarmupCosineScheduler {
  constructor(optimizer, warmupSteps, totalSteps, minLr = 0) {
    this.optimizer = optimizer;
    this.warmupSteps = warmupSteps;
    this.totalSteps = totalSteps;
    this.minLr = minLr;
    this.baseLr = optimizer.lr;
    this.currentStep = 0;
  }
  step() {
    this.currentStep += 1;
    let lr;
    if (this.currentStep <= this.warmupSteps) {
      lr = this.baseLr * (this.currentStep / this.warmupSteps);
    } else {
      const span = Math.max(1, this.totalSteps - this.warmupSteps);
      const progress = Math.min(1, (this.currentStep - this.warmupSteps) / span);
      const cosine = 0.5 * (1 + Math.cos(Math.PI * progress));
      lr = this.minLr + (this.baseLr - this.minLr) * cosine;
    }
    this.optimizer.setLearningRate(lr);
    return lr;
  }
}
export class EMA {
  constructor(params, decay = 0.999) {
    if (decay < 0 || decay >= 1) throw new RangeError('EMA decay must be in [0,1)');
    this.params = params;
    this.decay = decay;
    this.shadow = params.map((param) => Float64Array.from(param.data));
    this.backup = null;
    this.updates = 0;
  }
  update(decay = this.decay) {
    this.updates += 1;
    const effective = Math.min(decay, (1 + this.updates) / (10 + this.updates));
    this.params.forEach((param, index) => {
      const shadow = this.shadow[index];
      for (let i = 0; i < param.size; i++) {
        shadow[i] = effective * shadow[i] + (1 - effective) * param.data[i];
      }
    });
    return this;
  }
  updateExact(decay = this.decay) {
    this.updates += 1;
    this.params.forEach((param, index) => {
      const shadow = this.shadow[index];
      for (let i = 0; i < param.size; i++) {
        shadow[i] = decay * shadow[i] + (1 - decay) * param.data[i];
      }
    });
    return this;
  }
  applyTo() {
    this.backup = this.params.map((param) => Float64Array.from(param.data));
    this.params.forEach((param, index) => param.data.set(this.shadow[index]));
    return this;
  }
  restore() {
    if (!this.backup) throw new Error('EMA restore without applyTo');
    this.params.forEach((param, index) => param.data.set(this.backup[index]));
    this.backup = null;
    return this;
  }
  distance() {
    let sum = 0;
    this.params.forEach((param, index) => {
      for (let i = 0; i < param.size; i++) {
        sum += (param.data[i] - this.shadow[index][i]) ** 2;
      }
    });
    return Math.sqrt(sum);
  }
  stateDict() {
    return {
      decay: this.decay,
      updates: this.updates,
      shadow: this.shadow.map((entry) => Array.from(entry)),
    };
  }
  loadStateDict(dict) {
    if (dict.shadow.length !== this.shadow.length) throw new RangeError('EMA state size');
    this.decay = dict.decay;
    this.updates = dict.updates;
    dict.shadow.forEach((entry, index) => this.shadow[index].set(entry));
    return this;
  }
}
export function l2Penalty(params, coefficient) {
  let total = null;
  for (const param of params) {
    const term = param.square().sumAll();
    total = total ? total.add(term) : term;
  }
  return total ? total.scale(coefficient) : null;
}
