import { crossEntropy } from "./tensor.mjs";
import { RNG, argmax } from "./rng.mjs";
import { oneHot, batchIterator } from "./data.mjs";
import { mixupBatch, cutmixBatch } from "./augment.mjs";
import { evaluateModel, MetricHistory } from "./metrics.mjs";

export class AdamW {
  constructor(params, opts = {}) {
    this.params = params;
    this.lr = opts.lr ?? 1e-3;
    this.betas = opts.betas || [0.9, 0.999];
    this.eps = opts.eps ?? 1e-8;
    this.weightDecay = opts.weightDecay ?? 0.01;
    this.stepCount = 0;
    this.m = params.map((p) => new Float64Array(p.data.length));
    this.v = params.map((p) => new Float64Array(p.data.length));
  }
  setLr(lr) {
    this.lr = lr;
  }
  step() {
    this.stepCount++;
    const [b1, b2] = this.betas;
    const biasCorr1 = 1 - Math.pow(b1, this.stepCount);
    const biasCorr2 = 1 - Math.pow(b2, this.stepCount);
    for (let pi = 0; pi < this.params.length; pi++) {
      const p = this.params[pi];
      const m = this.m[pi];
      const v = this.v[pi];
      const decay = p.decay ? this.weightDecay : 0;
      for (let i = 0; i < p.data.length; i++) {
        const g = p.grad[i];
        if (decay > 0) p.data[i] -= this.lr * decay * p.data[i];
        m[i] = b1 * m[i] + (1 - b1) * g;
        v[i] = b2 * v[i] + (1 - b2) * g * g;
        const mHat = m[i] / biasCorr1;
        const vHat = v[i] / biasCorr2;
        p.data[i] -= (this.lr * mHat) / (Math.sqrt(vHat) + this.eps);
      }
    }
  }
  zeroGrad() {
    for (const p of this.params) p.grad.fill(0);
  }
  stateDict() {
    return {
      stepCount: this.stepCount,
      lr: this.lr,
      m: this.m.map((a) => Array.from(a)),
      v: this.v.map((a) => Array.from(a)),
    };
  }
  loadStateDict(state) {
    this.stepCount = state.stepCount;
    this.lr = state.lr;
    this.m = state.m.map((a) => Float64Array.from(a));
    this.v = state.v.map((a) => Float64Array.from(a));
  }
}

export class SGD {
  constructor(params, opts = {}) {
    this.params = params;
    this.lr = opts.lr ?? 0.01;
    this.momentum = opts.momentum ?? 0.9;
    this.weightDecay = opts.weightDecay ?? 0;
    this.nesterov = Boolean(opts.nesterov);
    this.velocity = params.map((p) => new Float64Array(p.data.length));
    this.stepCount = 0;
  }
  setLr(lr) {
    this.lr = lr;
  }
  step() {
    this.stepCount++;
    for (let pi = 0; pi < this.params.length; pi++) {
      const p = this.params[pi];
      const vel = this.velocity[pi];
      for (let i = 0; i < p.data.length; i++) {
        let g = p.grad[i];
        if (p.decay && this.weightDecay > 0) g += this.weightDecay * p.data[i];
        vel[i] = this.momentum * vel[i] + g;
        const update = this.nesterov ? g + this.momentum * vel[i] : vel[i];
        p.data[i] -= this.lr * update;
      }
    }
  }
  zeroGrad() {
    for (const p of this.params) p.grad.fill(0);
  }
}

export class Adam {
  constructor(params, opts = {}) {
    this.inner = new AdamW(params, { ...opts, weightDecay: 0 });
    this.params = params;
  }
  setLr(lr) {
    this.inner.setLr(lr);
  }
  get lr() {
    return this.inner.lr;
  }
  step() {
    this.inner.step();
  }
  zeroGrad() {
    this.inner.zeroGrad();
  }
}

export function cosineSchedule(step, totalSteps, baseLr, minLr = 0, warmupSteps = 0) {
  if (step < warmupSteps) return baseLr * ((step + 1) / Math.max(1, warmupSteps));
  const progress = (step - warmupSteps) / Math.max(1, totalSteps - warmupSteps);
  const clamped = Math.min(1, Math.max(0, progress));
  return minLr + 0.5 * (baseLr - minLr) * (1 + Math.cos(Math.PI * clamped));
}
export function linearWarmupCosine(step, totalSteps, baseLr, warmupFraction = 0.1, minLrRatio = 0.01) {
  const warmupSteps = Math.floor(totalSteps * warmupFraction);
  return cosineSchedule(step, totalSteps, baseLr, baseLr * minLrRatio, warmupSteps);
}
export function stepDecaySchedule(step, baseLr, decayEvery, gamma = 0.1) {
  return baseLr * Math.pow(gamma, Math.floor(step / decayEvery));
}
export function exponentialSchedule(step, baseLr, gamma = 0.99) {
  return baseLr * Math.pow(gamma, step);
}
export function oneCycleSchedule(step, totalSteps, maxLr, pctStart = 0.3) {
  const warmupSteps = Math.floor(totalSteps * pctStart);
  if (step < warmupSteps) {
    const progress = step / Math.max(1, warmupSteps);
    return maxLr * (0.1 + 0.9 * progress);
  }
  const progress = (step - warmupSteps) / Math.max(1, totalSteps - warmupSteps);
  return maxLr * 0.5 * (1 + Math.cos(Math.PI * Math.min(1, progress)));
}

export function clipGradNorm(params, maxNorm) {
  let totalSq = 0;
  for (const p of params) for (const g of p.grad) totalSq += g * g;
  const norm = Math.sqrt(totalSq);
  if (norm > maxNorm) {
    const scale = maxNorm / (norm + 1e-12);
    for (const p of params) for (let i = 0; i < p.grad.length; i++) p.grad[i] *= scale;
  }
  return norm;
}
export function gradNorm(params) {
  let totalSq = 0;
  for (const p of params) for (const g of p.grad) totalSq += g * g;
  return Math.sqrt(totalSq);
}

export class Trainer {
  constructor(model, opts = {}) {
    this.model = model;
    this.numClasses = opts.numClasses ?? model.numClasses;
    this.optimizer = opts.optimizer || new AdamW(model.params(), { lr: opts.lr ?? 3e-3, weightDecay: opts.weightDecay ?? 0.01 });
    this.rng = opts.rng || new RNG(opts.seed ?? 123);
    this.labelSmoothing = opts.labelSmoothing ?? 0;
    this.mixupAlpha = opts.mixupAlpha ?? 0;
    this.cutmixAlpha = opts.cutmixAlpha ?? 0;
    this.augment = opts.augment || null;
    this.maxGradNorm = opts.maxGradNorm ?? 1.0;
    this.history = new MetricHistory();
    this.globalStep = 0;
  }
  _prepareBatch(batch) {
    let items = batch.map((img) => {
      const prepared = this.augment ? this.augment.apply(img) : img;
      return { image: prepared, target: oneHot(prepared.label, this.numClasses, this.labelSmoothing) };
    });
    const useMixup = this.mixupAlpha > 0 && this.rng.random() < 0.5;
    const useCutmix = this.cutmixAlpha > 0 && !useMixup && this.rng.random() < 0.5;
    if (useMixup) {
      const images = items.map((i) => i.image);
      items = mixupBatch(images, this.mixupAlpha, this.rng, this.numClasses).map((m) => ({
        image: m.image,
        target: this._smoothTarget(m.target),
      }));
    } else if (useCutmix) {
      const images = items.map((i) => i.image);
      items = cutmixBatch(images, this.cutmixAlpha, this.rng, this.numClasses).map((m) => ({
        image: m.image,
        target: this._smoothTarget(m.target),
      }));
    }
    return items;
  }
  _smoothTarget(target) {
    if (this.labelSmoothing === 0) return target;
    const eps = this.labelSmoothing;
    return target.map((v) => v * (1 - eps) + eps / this.numClasses);
  }
  trainBatch(batch) {
    const items = this._prepareBatch(batch);
    this.optimizer.zeroGrad();
    let totalLoss = 0;
    let correct = 0;
    const losses = [];
    for (const item of items) {
      const logits = this.model.forward(item.image, true);
      const loss = crossEntropy(logits, item.target);
      losses.push(loss);
      totalLoss += loss.data[0];
      if (argmax(Array.from(logits.data)) === item.image.label) correct++;
    }
    const meanLoss = losses.reduce((acc, l) => acc.add(l), losses[0].scale(0)).scale(1 / losses.length);
    meanLoss.backward();
    if (this.model.backwardFromLogits) {
      throw new Error("use trainBatchCNN for CNN models");
    }
    if (this.maxGradNorm > 0) clipGradNorm(this.model.params(), this.maxGradNorm);
    this.optimizer.step();
    this.globalStep++;
    return { loss: totalLoss / items.length, accuracy: correct / items.length };
  }
  trainBatchCNN(batch) {
    const items = this._prepareBatch(batch);
    this.optimizer.zeroGrad();
    let totalLoss = 0;
    let correct = 0;
    for (const item of items) {
      const logits = this.model.forward(item.image, true);
      const loss = crossEntropy(logits, item.target).scale(1 / items.length);
      totalLoss += loss.data[0] * items.length;
      if (argmax(Array.from(logits.data)) === item.image.label) correct++;
      loss.backward();
      this.model.backwardFromLogits();
    }
    if (this.maxGradNorm > 0) clipGradNorm(this.model.params(), this.maxGradNorm);
    this.optimizer.step();
    this.globalStep++;
    return { loss: totalLoss / items.length, accuracy: correct / items.length };
  }
  trainEpoch(data, batchSize = 16, opts = {}) {
    let lossSum = 0;
    let accSum = 0;
    let batches = 0;
    for (const batch of batchIterator(data, batchSize, this.rng)) {
      if (opts.schedule) {
        this.optimizer.setLr(opts.schedule(this.globalStep));
      }
      const result = opts.cnn ? this.trainBatchCNN(batch) : this.trainBatch(batch);
      lossSum += result.loss * batch.length;
      accSum += result.accuracy * batch.length;
      batches++;
    }
    return { loss: lossSum / data.length, accuracy: accSum / data.length, batches };
  }
  fit(trainData, opts = {}) {
    const epochs = opts.epochs ?? 10;
    const batchSize = opts.batchSize ?? 16;
    const valData = opts.valData || null;
    const baseLr = opts.lr ?? this.optimizer.lr;
    const stepsPerEpoch = Math.ceil(trainData.length / batchSize);
    const totalSteps = epochs * stepsPerEpoch;
    const warmupSteps = opts.warmupSteps ?? Math.min(10, Math.floor(totalSteps * 0.05));
    let stepCounter = 0;
    const schedule =
      opts.schedule === "none"
        ? null
        : () => {
            const lr = cosineSchedule(stepCounter, totalSteps, baseLr, baseLr * 0.01, warmupSteps);
            stepCounter++;
            return lr;
          };
    for (let epoch = 0; epoch < epochs; epoch++) {
      const trainMetrics = this.trainEpoch(trainData, batchSize, { schedule, cnn: opts.cnn });
      const record = {
        epoch,
        trainLoss: trainMetrics.loss,
        trainAccuracy: trainMetrics.accuracy,
        lr: this.optimizer.lr,
      };
      if (valData) {
        const evaluation = evaluateModel(this.model, valData, { numClasses: this.numClasses });
        record.valAccuracy = evaluation.accuracy;
        record.valLogLoss = evaluation.logLoss;
      }
      this.history.log(record);
      if (opts.onEpoch) opts.onEpoch(record);
    }
    return this.history;
  }
  evaluate(data) {
    return evaluateModel(this.model, data, { numClasses: this.numClasses });
  }
}

export function trainModel(model, trainData, opts = {}) {
  const trainer = new Trainer(model, opts);
  trainer.fit(trainData, opts);
  return trainer;
}

export class EarlyStopping {
  constructor(patience = 5, minDelta = 0, mode = "max") {
    this.patience = patience;
    this.minDelta = minDelta;
    this.mode = mode;
    this.best = mode === "max" ? -Infinity : Infinity;
    this.counter = 0;
    this.shouldStop = false;
  }
  update(value) {
    const improved =
      this.mode === "max" ? value > this.best + this.minDelta : value < this.best - this.minDelta;
    if (improved) {
      this.best = value;
      this.counter = 0;
    } else {
      this.counter++;
      if (this.counter >= this.patience) this.shouldStop = true;
    }
    return this.shouldStop;
  }
}

export function knowledgeDistillationLoss(studentLogits, teacherProbs, target, opts = {}) {
  const temperature = opts.temperature ?? 2;
  const alpha = opts.alpha ?? 0.7;
  const scaled = studentLogits.scale(1 / temperature);
  const softLoss = crossEntropy(scaled, teacherProbs).scale(temperature * temperature);
  const hardLoss = crossEntropy(studentLogits, target);
  return softLoss.scale(alpha).add(hardLoss.scale(1 - alpha));
}

export function focalLoss(logits, label, opts = {}) {
  const gamma = opts.gamma ?? 2;
  const alpha = opts.alpha ?? 0.25;
  const logp = logits.logSoftmaxRows();
  const p = Math.exp(logp.data[label]);
  const value = -alpha * Math.pow(1 - p, gamma) * logp.data[label];
  const numClasses = logits.cols;
  return {
    value,
    backwardScale: alpha * Math.pow(1 - p, gamma) * (1 + (gamma * p * Math.log(Math.max(p, 1e-12))) / Math.max(1 - p, 1e-12)),
    numClasses,
  };
}
