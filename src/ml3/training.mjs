import { SeededRNG } from "./rng.mjs";
import { Variable, clipGradNorm, gradNorm, mseLoss, scaleRows, addRowsConstant, weightedMseLoss } from "./autograd.mjs";
import { labelDropout } from "./embeddings.mjs";
import { EMA } from "./models.mjs";
export function make2DDataset(name = "moons", count = 512, rng = new SeededRNG(0)) {
  const data = new Float64Array(count * 2);
  const labels = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    let x = 0;
    let y = 0;
    let label = 0;
    if (name === "moons") {
      label = i % 2;
      const angle = rng.range(0, Math.PI);
      if (label === 0) {
        x = Math.cos(angle);
        y = Math.sin(angle) - 0.25;
      } else {
        x = 1 - Math.cos(angle) - 0.5;
        y = -Math.sin(angle) + 0.35;
      }
      x += rng.gaussian(0, 0.06);
      y += rng.gaussian(0, 0.06);
    } else if (name === "circles") {
      label = i % 2;
      const radius = label === 0 ? 0.45 : 1.0;
      const angle = rng.range(0, 2 * Math.PI);
      x = radius * Math.cos(angle) + rng.gaussian(0, 0.04);
      y = radius * Math.sin(angle) + rng.gaussian(0, 0.04);
    } else if (name === "spiral") {
      label = i % 2;
      const turns = rng.range(0, 2.2);
      const angle = turns * Math.PI + label * Math.PI;
      const radius = 0.15 + 0.35 * turns;
      x = radius * Math.cos(angle) + rng.gaussian(0, 0.035);
      y = radius * Math.sin(angle) + rng.gaussian(0, 0.035);
    } else if (name === "gaussians") {
      label = i % 4;
      const centers = [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]];
      x = centers[label][0] + rng.gaussian(0, 0.22);
      y = centers[label][1] + rng.gaussian(0, 0.22);
    } else if (name === "checkerboard") {
      const cellX = rng.nextInt(0, 4);
      const cellY = rng.nextInt(0, 4);
      label = (cellX + cellY) % 2;
      x = -1 + (cellX + rng.next()) * 0.5;
      y = -1 + (cellY + rng.next()) * 0.5;
    } else if (name === "ring") {
      label = 0;
      const angle = rng.range(0, 2 * Math.PI);
      const radius = 0.85 + rng.gaussian(0, 0.07);
      x = radius * Math.cos(angle);
      y = radius * Math.sin(angle);
    } else if (name === "line") {
      label = 0;
      const position = rng.range(-1, 1);
      x = position;
      y = 0.6 * position + rng.gaussian(0, 0.05);
    } else {
      throw new RangeError(`unknown 2D dataset ${name}`);
    }
    data[i * 2] = x;
    data[i * 2 + 1] = y;
    labels[i] = label;
  }
  const numClasses = name === "gaussians" ? 4 : name === "ring" || name === "line" ? 1 : 2;
  return { data, labels, dim: 2, count, numClasses, name };
}
export function patternPixels(kind, size = 8) {
  const pixels = new Float64Array(size * size).fill(-1);
  const center = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let on = false;
      if (kind === "cross") {
        on = Math.abs(x - center) < 1 || Math.abs(y - center) < 1;
      } else if (kind === "ring") {
        const distance = Math.hypot(x - center, y - center);
        on = distance > size * 0.28 && distance < size * 0.45;
      } else if (kind === "hbars") {
        on = y % 3 === 0;
      } else if (kind === "vbars") {
        on = x % 3 === 0;
      } else if (kind === "diagonal") {
        on = Math.abs(x - y) <= 0;
      } else if (kind === "anti_diagonal") {
        on = Math.abs(x + y - (size - 1)) <= 0;
      } else if (kind === "blob") {
        on = Math.hypot(x - center, y - center) < size * 0.3;
      } else if (kind === "checker") {
        on = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0;
      } else if (kind === "corner") {
        on = x < size / 2 && y < size / 2;
      } else if (kind === "frame") {
        on = x === 0 || y === 0 || x === size - 1 || y === size - 1;
      } else {
        throw new RangeError(`unknown pattern ${kind}`);
      }
      pixels[y * size + x] = on ? 1 : -1;
    }
  }
  return pixels;
}
export const PATTERN_KINDS = [
  "cross",
  "ring",
  "hbars",
  "vbars",
  "diagonal",
  "anti_diagonal",
  "blob",
  "checker",
  "corner",
  "frame",
];
export function makePatternDataset(count = 256, rng = new SeededRNG(0), options = {}) {
  const size = options.size ?? 8;
  const noiseStd = options.noiseStd ?? 0.08;
  const kinds = options.kinds ?? PATTERN_KINDS;
  const templates = kinds.map((kind) => patternPixels(kind, size));
  const dim = size * size;
  const data = new Float64Array(count * dim);
  const labels = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const label = i % kinds.length;
    labels[i] = label;
    const template = templates[label];
    const shiftX = options.jitter ? rng.nextInt(-1, 2) : 0;
    const shiftY = options.jitter ? rng.nextInt(-1, 2) : 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const sourceX = Math.min(size - 1, Math.max(0, x - shiftX));
        const sourceY = Math.min(size - 1, Math.max(0, y - shiftY));
        const value = template[sourceY * size + sourceX];
        data[i * dim + y * size + x] = value + rng.gaussian(0, noiseStd);
      }
    }
  }
  return { data, labels, dim, count, numClasses: kinds.length, name: "patterns", size, kinds };
}
export function normalizeDataset(dataset, targetStd = 1) {
  let mean = 0;
  for (const value of dataset.data) {
    mean += value;
  }
  mean /= dataset.data.length;
  let variance = 0;
  for (const value of dataset.data) {
    variance += (value - mean) ** 2;
  }
  variance /= dataset.data.length;
  const std = Math.sqrt(variance) || 1;
  const data = new Float64Array(dataset.data.length);
  for (let i = 0; i < data.length; i++) {
    data[i] = (dataset.data[i] - mean) / std * targetStd;
  }
  return { ...dataset, data, mean, std };
}
export function datasetStats(dataset) {
  let mean = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const value of dataset.data) {
    mean += value;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  mean /= dataset.data.length;
  let variance = 0;
  for (const value of dataset.data) {
    variance += (value - mean) ** 2;
  }
  variance /= dataset.data.length;
  const labelCounts = {};
  for (const label of dataset.labels) {
    labelCounts[label] = (labelCounts[label] ?? 0) + 1;
  }
  return {
    count: dataset.count,
    dim: dataset.dim,
    mean,
    std: Math.sqrt(variance),
    min,
    max,
    labelCounts,
  };
}
export class Adam {
  constructor(params, options = {}) {
    this.params = params;
    this.lr = options.lr ?? 0.001;
    this.beta1 = options.beta1 ?? 0.9;
    this.beta2 = options.beta2 ?? 0.999;
    this.eps = options.eps ?? 1e-8;
    this.weightDecay = options.weightDecay ?? 0;
    this.stepCount = 0;
    this.m = params.map((param) => new Float64Array(param.size));
    this.v = params.map((param) => new Float64Array(param.size));
  }
  step(lrOverride = null) {
    this.stepCount += 1;
    const lr = lrOverride ?? this.lr;
    const biasCorrection1 = 1 - this.beta1 ** this.stepCount;
    const biasCorrection2 = 1 - this.beta2 ** this.stepCount;
    for (let p = 0; p < this.params.length; p++) {
      const param = this.params[p];
      const m = this.m[p];
      const v = this.v[p];
      for (let i = 0; i < param.size; i++) {
        const gradient = param.grad[i] + this.weightDecay * param.data[i];
        m[i] = this.beta1 * m[i] + (1 - this.beta1) * gradient;
        v[i] = this.beta2 * v[i] + (1 - this.beta2) * gradient * gradient;
        const mHat = m[i] / biasCorrection1;
        const vHat = v[i] / biasCorrection2;
        param.data[i] -= lr * mHat / (Math.sqrt(vHat) + this.eps);
      }
    }
    return this;
  }
  zeroGrad() {
    for (const param of this.params) {
      param.zeroGrad();
    }
  }
  toJSON() {
    return {
      lr: this.lr,
      beta1: this.beta1,
      beta2: this.beta2,
      eps: this.eps,
      weightDecay: this.weightDecay,
      stepCount: this.stepCount,
      m: this.m.map((values) => Array.from(values)),
      v: this.v.map((values) => Array.from(values)),
    };
  }
  loadJSON(json) {
    this.lr = json.lr ?? this.lr;
    this.beta1 = json.beta1 ?? this.beta1;
    this.beta2 = json.beta2 ?? this.beta2;
    this.eps = json.eps ?? this.eps;
    this.weightDecay = json.weightDecay ?? this.weightDecay;
    this.stepCount = json.stepCount ?? 0;
    if (json.m && json.m.length === this.m.length) {
      this.m = json.m.map((values) => Float64Array.from(values));
    }
    if (json.v && json.v.length === this.v.length) {
      this.v = json.v.map((values) => Float64Array.from(values));
    }
    return this;
  }
}
export class SGD {
  constructor(params, options = {}) {
    this.params = params;
    this.lr = options.lr ?? 0.01;
    this.momentum = options.momentum ?? 0.9;
    this.weightDecay = options.weightDecay ?? 0;
    this.velocity = params.map((param) => new Float64Array(param.size));
    this.stepCount = 0;
  }
  step(lrOverride = null) {
    this.stepCount += 1;
    const lr = lrOverride ?? this.lr;
    for (let p = 0; p < this.params.length; p++) {
      const param = this.params[p];
      const velocity = this.velocity[p];
      for (let i = 0; i < param.size; i++) {
        const gradient = param.grad[i] + this.weightDecay * param.data[i];
        velocity[i] = this.momentum * velocity[i] - lr * gradient;
        param.data[i] += velocity[i];
      }
    }
    return this;
  }
  zeroGrad() {
    for (const param of this.params) {
      param.zeroGrad();
    }
  }
}
export function learningRateAt(step, totalSteps, options = {}) {
  const baseLr = options.lr ?? 0.001;
  const minLr = options.minLr ?? baseLr * 0.05;
  const warmupSteps = options.warmupSteps ?? 0;
  const schedule = options.schedule ?? "cosine";
  if (step < warmupSteps) {
    return baseLr * (step + 1) / Math.max(warmupSteps, 1);
  }
  const progress = totalSteps <= warmupSteps
    ? 1
    : (step - warmupSteps) / (totalSteps - warmupSteps);
  const clamped = Math.min(1, Math.max(0, progress));
  if (schedule === "constant") {
    return baseLr;
  }
  if (schedule === "linear") {
    return baseLr + clamped * (minLr - baseLr);
  }
  if (schedule === "cosine") {
    const cosine = 0.5 * (1 + Math.cos(Math.PI * clamped));
    return minLr + cosine * (baseLr - minLr);
  }
  if (schedule === "exponential") {
    return baseLr * (minLr / baseLr) ** clamped;
  }
  throw new RangeError(`unknown LR schedule ${schedule}`);
}
export function sampleBatch(dataset, batchSize, rng) {
  const indices = rng.sampleIndices(dataset.count, batchSize, true);
  const data = new Float64Array(batchSize * dataset.dim);
  const labels = new Int32Array(batchSize);
  for (let row = 0; row < batchSize; row++) {
    const source = indices[row];
    labels[row] = dataset.labels[source];
    for (let j = 0; j < dataset.dim; j++) {
      data[row * dataset.dim + j] = dataset.data[source * dataset.dim + j];
    }
  }
  return { data, labels, indices };
}
export function diffusionLoss(model, schedule, batch, options = {}) {
  const rng = options.rng ?? new SeededRNG(0);
  const batchSize = batch.labels.length;
  const dim = batch.data.length / batchSize;
  const timesteps = schedule.sampleTimesteps(batchSize, rng, options.timestepStrategy ?? "uniform");
  const noise = rng.gaussianArray(batch.data.length);
  const xt = schedule.qSampleBatch(batch.data, batchSize, dim, timesteps, noise);
  let labels = batch.labels;
  if (model.numClasses > 0 && options.labelDropoutProb > 0) {
    labels = labelDropout(batch.labels, model.nullLabel(), options.labelDropoutProb, rng);
  }
  const xVariable = Variable.constant(xt, [batchSize, dim]);
  const epsPrediction = model.forward(xVariable, timesteps, model.numClasses > 0 ? labels : null);
  const lossType = options.lossType ?? "eps";
  let prediction = epsPrediction;
  let target = noise;
  if (lossType === "x0") {
    const factors = new Float64Array(batchSize);
    const constants = new Float64Array(batch.data.length);
    for (let row = 0; row < batchSize; row++) {
      const t = timesteps[row];
      factors[row] = -schedule.sqrtRecipm1Alphabars[t];
      for (let j = 0; j < dim; j++) {
        constants[row * dim + j] = schedule.sqrtRecipAlphabars[t] * xt[row * dim + j];
      }
    }
    prediction = addRowsConstant(scaleRows(epsPrediction, factors), constants);
    target = batch.data;
  } else if (lossType === "v") {
    target = new Float64Array(batch.data.length);
    for (let row = 0; row < batchSize; row++) {
      const t = timesteps[row];
      const sliceX0 = batch.data.slice(row * dim, (row + 1) * dim);
      const sliceNoise = noise.slice(row * dim, (row + 1) * dim);
      target.set(schedule.predictV(sliceX0, t, sliceNoise), row * dim);
    }
    const factors = new Float64Array(batchSize);
    const constants = new Float64Array(batch.data.length);
    for (let row = 0; row < batchSize; row++) {
      const t = timesteps[row];
      factors[row] = schedule.sqrtAlphabars[t];
      for (let j = 0; j < dim; j++) {
        constants[row * dim + j] = schedule.sqrtOneMinusAlphabars[t] * xt[row * dim + j];
      }
    }
    prediction = addRowsConstant(scaleRows(epsPrediction, factors), constants);
  } else if (lossType !== "eps") {
    throw new RangeError(`unknown lossType ${lossType}`);
  }
  let loss;
  if (options.minSnrGamma) {
    const weights = new Float64Array(batchSize);
    for (let row = 0; row < batchSize; row++) {
      weights[row] = schedule.snrWeight(timesteps[row], options.minSnrGamma);
    }
    loss = weightedMseLoss(prediction, target, weights, dim);
  } else if (options.huber) {
    const { huberLoss } = options;
    loss = huberLoss(prediction, target, options.huberDelta ?? 1);
  } else {
    loss = mseLoss(prediction, target);
  }
  return { loss, timesteps, noise, xt, prediction, target };
}
export function evaluateLoss(model, schedule, dataset, options = {}) {
  const rng = options.rng ?? new SeededRNG(999);
  const batches = options.batches ?? 8;
  const batchSize = options.batchSize ?? 32;
  let total = 0;
  for (let batchIndex = 0; batchIndex < batches; batchIndex++) {
    const batch = sampleBatch(dataset, batchSize, rng);
    const timesteps = schedule.sampleTimesteps(batchSize, rng, "uniform");
    const noise = rng.gaussianArray(batch.data.length);
    const xt = schedule.qSampleBatch(batch.data, batchSize, dataset.dim, timesteps, noise);
    const labels = model.numClasses > 0 ? batch.labels : null;
    const prediction = model.predictArray(xt, batchSize, timesteps, labels);
    let batchLoss = 0;
    for (let i = 0; i < prediction.length; i++) {
      batchLoss += (prediction[i] - noise[i]) ** 2;
    }
    total += batchLoss / prediction.length;
  }
  return total / batches;
}
export function trainDiffusion(options) {
  const model = options.model;
  const schedule = options.schedule;
  const dataset = options.dataset;
  const steps = options.steps ?? 200;
  const batchSize = options.batchSize ?? 32;
  const rng = options.rng ?? new SeededRNG(options.seed ?? 0);
  const params = model.params();
  const optimizer = options.optimizer ?? new Adam(params, {
    lr: options.lr ?? 0.002,
    weightDecay: options.weightDecay ?? 0,
  });
  const ema = options.emaDecay ? new EMA(model, options.emaDecay) : null;
  const history = [];
  const logEvery = options.logEvery ?? Math.max(1, Math.floor(steps / 20));
  let runningLoss = 0;
  let runningCount = 0;
  const initialEvalLoss = options.evaluate
    ? evaluateLoss(model, schedule, dataset, { rng: new SeededRNG(2024), batches: 6, batchSize })
    : null;
  for (let step = 0; step < steps; step++) {
    const batch = sampleBatch(dataset, batchSize, rng);
    optimizer.zeroGrad();
    const { loss } = diffusionLoss(model, schedule, batch, {
      rng,
      lossType: options.lossType ?? "eps",
      labelDropoutProb: options.labelDropoutProb ?? 0.1,
      minSnrGamma: options.minSnrGamma ?? null,
      timestepStrategy: options.timestepStrategy ?? "uniform",
    });
    loss.backward();
    const normBeforeClip = gradNorm(params);
    if (options.gradClipNorm) {
      clipGradNorm(params, options.gradClipNorm);
    }
    const lr = learningRateAt(step, steps, {
      lr: options.lr ?? 0.002,
      minLr: options.minLr,
      warmupSteps: options.warmupSteps ?? 0,
      schedule: options.lrSchedule ?? "cosine",
    });
    optimizer.step(lr);
    if (ema) {
      ema.update(model);
    }
    runningLoss += loss.data[0];
    runningCount += 1;
    if (step % logEvery === 0 || step === steps - 1) {
      history.push({
        step,
        loss: loss.data[0],
        smoothedLoss: runningLoss / runningCount,
        lr,
        gradNorm: normBeforeClip,
      });
      if (options.onLog) {
        options.onLog(history[history.length - 1]);
      }
    }
  }
  const finalEvalLoss = options.evaluate
    ? evaluateLoss(model, schedule, dataset, { rng: new SeededRNG(2024), batches: 6, batchSize })
    : null;
  let emaEvalLoss = null;
  if (ema && options.evaluate) {
    const backup = ema.applyTo(model);
    emaEvalLoss = evaluateLoss(model, schedule, dataset, {
      rng: new SeededRNG(2024),
      batches: 6,
      batchSize,
    });
    ema.restore(model, backup);
  }
  const firstWindow = history.slice(0, Math.max(1, Math.floor(history.length / 4)));
  const lastWindow = history.slice(-Math.max(1, Math.floor(history.length / 4)));
  const average = (entries) => entries.reduce((sum, entry) => sum + entry.loss, 0) / entries.length;
  return {
    history,
    ema,
    optimizer,
    initialEvalLoss,
    finalEvalLoss,
    emaEvalLoss,
    initialLoss: average(firstWindow),
    finalLoss: average(lastWindow),
    steps,
    batchSize,
  };
}
export function lossDecreased(result, margin = 0) {
  if (result.initialEvalLoss !== null && result.finalEvalLoss !== null) {
    return result.finalEvalLoss < result.initialEvalLoss - margin;
  }
  return result.finalLoss < result.initialLoss - margin;
}
