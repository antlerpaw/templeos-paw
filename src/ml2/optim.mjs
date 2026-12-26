export function clipGradNorm(paramList, maxNorm) {
  if (!(maxNorm > 0)) {
    throw new RangeError('maxNorm must be positive');
  }
  let sumSquares = 0;
  for (const entry of paramList) {
    for (const grad of entry.var.grad) {
      sumSquares += grad * grad;
    }
  }
  const totalNorm = Math.sqrt(sumSquares);
  if (totalNorm > maxNorm) {
    const scaleFactor = maxNorm / totalNorm;
    for (const entry of paramList) {
      for (let i = 0; i < entry.var.grad.length; i++) {
        entry.var.grad[i] *= scaleFactor;
      }
    }
  }
  return totalNorm;
}
export function clipGradValue(paramList, clipValue) {
  if (!(clipValue > 0)) {
    throw new RangeError('clipValue must be positive');
  }
  let clipped = 0;
  for (const entry of paramList) {
    for (let i = 0; i < entry.var.grad.length; i++) {
      if (entry.var.grad[i] > clipValue) {
        entry.var.grad[i] = clipValue;
        clipped += 1;
      } else if (entry.var.grad[i] < -clipValue) {
        entry.var.grad[i] = -clipValue;
        clipped += 1;
      }
    }
  }
  return clipped;
}
export function gradNorm(paramList) {
  let sumSquares = 0;
  for (const entry of paramList) {
    for (const grad of entry.var.grad) {
      sumSquares += grad * grad;
    }
  }
  return Math.sqrt(sumSquares);
}
export class AdamW {
  constructor(paramList, options = {}) {
    this.params = paramList;
    this.lr = options.lr ?? 1e-3;
    this.beta1 = options.beta1 ?? 0.9;
    this.beta2 = options.beta2 ?? 0.999;
    this.eps = options.eps ?? 1e-8;
    this.weightDecay = options.weightDecay ?? 0.01;
    this.decayBiases = options.decayBiases ?? false;
    if (this.beta1 < 0 || this.beta1 >= 1 || this.beta2 < 0 || this.beta2 >= 1) {
      throw new RangeError('Adam betas must be in [0, 1)');
    }
    this.stepCount = 0;
    this.state = new Map();
    for (const entry of this.params) {
      this.state.set(entry.var.id, {
        m: new Float64Array(entry.var.size),
        v: new Float64Array(entry.var.size),
      });
    }
  }
  shouldDecay(entry) {
    if (this.weightDecay === 0) {
      return false;
    }
    if (this.decayBiases) {
      return true;
    }
    if (entry.var.rank < 2) {
      return false;
    }
    if (entry.name.includes('ln') || entry.name.includes('gamma') || entry.name.includes('beta')) {
      return false;
    }
    return true;
  }
  step(lrOverride) {
    const lr = lrOverride ?? this.lr;
    if (!(lr >= 0)) {
      throw new RangeError('learning rate must be non-negative');
    }
    this.stepCount += 1;
    const biasCorrection1 = 1 - Math.pow(this.beta1, this.stepCount);
    const biasCorrection2 = 1 - Math.pow(this.beta2, this.stepCount);
    for (const entry of this.params) {
      const state = this.state.get(entry.var.id);
      const decay = this.shouldDecay(entry) ? this.weightDecay : 0;
      for (let i = 0; i < entry.var.size; i++) {
        const grad = entry.var.grad[i];
        if (decay > 0) {
          entry.var.data[i] -= lr * decay * entry.var.data[i];
        }
        state.m[i] = this.beta1 * state.m[i] + (1 - this.beta1) * grad;
        state.v[i] = this.beta2 * state.v[i] + (1 - this.beta2) * grad * grad;
        const mHat = state.m[i] / biasCorrection1;
        const vHat = state.v[i] / biasCorrection2;
        entry.var.data[i] -= lr * mHat / (Math.sqrt(vHat) + this.eps);
      }
    }
    return this.stepCount;
  }
  zeroGrad() {
    for (const entry of this.params) {
      entry.var.zeroGrad();
    }
  }
  stateDict() {
    const entries = [];
    for (const entry of this.params) {
      const state = this.state.get(entry.var.id);
      entries.push({
        name: entry.name,
        m: Array.from(state.m),
        v: Array.from(state.v),
      });
    }
    return { stepCount: this.stepCount, entries };
  }
  loadStateDict(snapshot) {
    this.stepCount = snapshot.stepCount;
    const byName = new Map(snapshot.entries.map((entry) => [entry.name, entry]));
    for (const entry of this.params) {
      const saved = byName.get(entry.name);
      if (!saved) {
        continue;
      }
      const state = this.state.get(entry.var.id);
      state.m.set(saved.m);
      state.v.set(saved.v);
    }
    return this;
  }
}
export class SGD {
  constructor(paramList, options = {}) {
    this.params = paramList;
    this.lr = options.lr ?? 0.01;
    this.momentum = options.momentum ?? 0.9;
    this.weightDecay = options.weightDecay ?? 0;
    this.nesterov = options.nesterov ?? false;
    this.stepCount = 0;
    this.velocity = new Map();
    for (const entry of this.params) {
      this.velocity.set(entry.var.id, new Float64Array(entry.var.size));
    }
  }
  step(lrOverride) {
    const lr = lrOverride ?? this.lr;
    this.stepCount += 1;
    for (const entry of this.params) {
      const velocity = this.velocity.get(entry.var.id);
      for (let i = 0; i < entry.var.size; i++) {
        let grad = entry.var.grad[i];
        if (this.weightDecay > 0 && entry.var.rank >= 2) {
          grad += this.weightDecay * entry.var.data[i];
        }
        velocity[i] = this.momentum * velocity[i] + grad;
        const update = this.nesterov ? grad + this.momentum * velocity[i] : velocity[i];
        entry.var.data[i] -= lr * update;
      }
    }
    return this.stepCount;
  }
  zeroGrad() {
    for (const entry of this.params) {
      entry.var.zeroGrad();
    }
  }
}
export function cosineWithWarmup(step, totalSteps, warmupSteps, peakLr, minRatio = 0.1) {
  if (totalSteps <= 0) {
    throw new RangeError('totalSteps must be positive');
  }
  if (step < warmupSteps) {
    return peakLr * (step + 1) / Math.max(warmupSteps, 1);
  }
  if (step >= totalSteps) {
    return peakLr * minRatio;
  }
  const progress = (step - warmupSteps) / Math.max(totalSteps - warmupSteps, 1);
  const cosine = 0.5 * (1 + Math.cos(Math.PI * progress));
  return peakLr * (minRatio + (1 - minRatio) * cosine);
}
export function linearWarmupDecay(step, totalSteps, warmupSteps, peakLr) {
  if (step < warmupSteps) {
    return peakLr * (step + 1) / Math.max(warmupSteps, 1);
  }
  const progress = (step - warmupSteps) / Math.max(totalSteps - warmupSteps, 1);
  return peakLr * Math.max(0, 1 - progress);
}
export function constantWithWarmup(step, warmupSteps, peakLr) {
  if (step < warmupSteps) {
    return peakLr * (step + 1) / Math.max(warmupSteps, 1);
  }
  return peakLr;
}
export function exponentialDecay(step, peakLr, decayRate, decaySteps) {
  return peakLr * Math.pow(decayRate, step / decaySteps);
}
export function inverseSquareRootSchedule(step, warmupSteps, peakLr) {
  if (step < warmupSteps) {
    return peakLr * (step + 1) / Math.max(warmupSteps, 1);
  }
  return peakLr * Math.sqrt(warmupSteps / Math.max(step, 1));
}
export class LRScheduler {
  constructor(kind, options = {}) {
    this.kind = kind;
    this.totalSteps = options.totalSteps ?? 1000;
    this.warmupSteps = options.warmupSteps ?? 10;
    this.peakLr = options.peakLr ?? 1e-3;
    this.minRatio = options.minRatio ?? 0.1;
    this.stepCount = 0;
  }
  lrAt(step) {
    if (this.kind === 'cosine') {
      return cosineWithWarmup(step, this.totalSteps, this.warmupSteps, this.peakLr, this.minRatio);
    }
    if (this.kind === 'linear') {
      return linearWarmupDecay(step, this.totalSteps, this.warmupSteps, this.peakLr);
    }
    if (this.kind === 'constant') {
      return constantWithWarmup(step, this.warmupSteps, this.peakLr);
    }
    if (this.kind === 'inverse-sqrt') {
      return inverseSquareRootSchedule(step, this.warmupSteps, this.peakLr);
    }
    throw new RangeError(`unknown schedule kind ${this.kind}`);
  }
  next() {
    const lr = this.lrAt(this.stepCount);
    this.stepCount += 1;
    return lr;
  }
  reset() {
    this.stepCount = 0;
  }
}
