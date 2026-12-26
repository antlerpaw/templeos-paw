import { RNG, clamp } from "./rng.mjs";
import {
  Adam, Tensor, add, broadcastRow, clipGradNorm, concatCols, deserializeParams,
  embeddingLookup, gelu, layerNorm, linear, mseLoss, serializeParams,
} from "./tensor.mjs";
import { textToEmbedding } from "./transformer.mjs";
export function linearBetaSchedule(timesteps, betaStart = 0.0001, betaEnd = 0.02) {
  const betas = new Float64Array(timesteps);
  for (let i = 0; i < timesteps; i++) {
    betas[i] = betaStart + ((betaEnd - betaStart) * i) / Math.max(1, timesteps - 1);
  }
  return betas;
}
export function cosineBetaSchedule(timesteps, s = 0.008) {
  const alphasCumprod = [];
  for (let i = 0; i <= timesteps; i++) {
    const fraction = i / timesteps;
    const value = Math.cos(((fraction + s) / (1 + s)) * Math.PI * 0.5) ** 2;
    alphasCumprod.push(value);
  }
  const first = alphasCumprod[0];
  const betas = new Float64Array(timesteps);
  for (let i = 0; i < timesteps; i++) {
    const ratio = (alphasCumprod[i + 1] / first) / (alphasCumprod[i] / first);
    betas[i] = clamp(1 - ratio, 0.0001, 0.999);
  }
  return betas;
}
export function quadraticBetaSchedule(timesteps, betaStart = 0.0001, betaEnd = 0.02) {
  const betas = new Float64Array(timesteps);
  const startRoot = Math.sqrt(betaStart);
  const endRoot = Math.sqrt(betaEnd);
  for (let i = 0; i < timesteps; i++) {
    const value = startRoot + ((endRoot - startRoot) * i) / Math.max(1, timesteps - 1);
    betas[i] = value * value;
  }
  return betas;
}
export function sinusoidalTimeEmbedding(timestep, dim) {
  const out = new Float64Array(dim);
  const half = Math.floor(dim / 2);
  for (let i = 0; i < half; i++) {
    const frequency = Math.exp(-Math.log(10000) * (i / Math.max(1, half)));
    out[i] = Math.sin(timestep * frequency);
    out[half + i] = Math.cos(timestep * frequency);
  }
  if (dim % 2 === 1) out[dim - 1] = Math.sin(timestep);
  return out;
}
export class MelDenoiser {
  constructor(options = {}) {
    this.melDim = options.melDim ?? 24;
    this.hiddenDim = options.hiddenDim ?? 64;
    this.timeDim = options.timeDim ?? 16;
    this.condDim = options.condDim ?? 32;
    this.timesteps = options.timesteps ?? 100;
    this.rng = options.rng ?? new RNG(options.seed ?? 41);
    this.timeEmbedding = Tensor.randn(this.timesteps, this.timeDim, this.rng, 0.1);
    for (let t = 0; t < this.timesteps; t++) {
      const embedding = sinusoidalTimeEmbedding(t, this.timeDim);
      for (let dim = 0; dim < this.timeDim; dim++) {
        this.timeEmbedding.data[t * this.timeDim + dim] += embedding[dim] * 0.5;
      }
    }
    this.inputProjection = Tensor.xavier(this.melDim + this.timeDim + this.condDim, this.hiddenDim, this.rng);
    this.inputBias = Tensor.zeros(1, this.hiddenDim);
    this.hiddenProjection = Tensor.he(this.hiddenDim, this.hiddenDim, this.rng);
    this.hiddenBias = Tensor.zeros(1, this.hiddenDim);
    this.temporalPrevious = Tensor.xavier(this.hiddenDim, this.hiddenDim, this.rng);
    this.temporalNext = Tensor.xavier(this.hiddenDim, this.hiddenDim, this.rng);
    this.normGamma = Tensor.ones(1, this.hiddenDim);
    this.normBeta = Tensor.zeros(1, this.hiddenDim);
    this.outputProjection = Tensor.xavier(this.hiddenDim, this.melDim, this.rng);
    this.outputBias = Tensor.zeros(1, this.melDim);
    this.nullCondition = Tensor.randn(1, this.condDim, this.rng, 0.05);
  }
  parameters() {
    return [
      this.timeEmbedding, this.inputProjection, this.inputBias,
      this.hiddenProjection, this.hiddenBias, this.temporalPrevious,
      this.temporalNext, this.normGamma, this.normBeta,
      this.outputProjection, this.outputBias, this.nullCondition,
    ];
  }
  conditionTensor(condition, useNull = false) {
    if (useNull || !condition) return this.nullCondition;
    if (typeof condition === "string") {
      return new Tensor(textToEmbedding(condition, this.condDim), 1, this.condDim);
    }
    const vector = new Float64Array(this.condDim);
    for (let i = 0; i < Math.min(this.condDim, condition.length); i++) vector[i] = condition[i];
    return new Tensor(vector, 1, this.condDim);
  }
  forward(noisyFrames, timestep, condition = null, options = {}) {
    const rows = noisyFrames.length;
    const x = Tensor.from2D(noisyFrames);
    const timeIndices = new Array(rows).fill(clamp(timestep, 0, this.timesteps - 1));
    const time = embeddingLookup(this.timeEmbedding, timeIndices);
    const cond = broadcastRow(this.conditionTensor(condition, options.useNull), rows);
    const combined = concatCols([x, time, cond]);
    let hidden = gelu(linear(combined, this.inputProjection, this.inputBias));
    const shiftedPrevious = this.shiftHidden(hidden, -1);
    const shiftedNext = this.shiftHidden(hidden, 1);
    const temporal = add(
      linear(hidden, this.hiddenProjection, this.hiddenBias),
      add(linear(shiftedPrevious, this.temporalPrevious), linear(shiftedNext, this.temporalNext)),
    );
    hidden = gelu(layerNorm(temporal, this.normGamma, this.normBeta));
    return linear(hidden, this.outputProjection, this.outputBias);
  }
  shiftHidden(hidden, shift) {
    const data = new Float64Array(hidden.data.length);
    for (let r = 0; r < hidden.rows; r++) {
      const source = r + shift;
      if (source < 0 || source >= hidden.rows) continue;
      for (let c = 0; c < hidden.cols; c++) data[r * hidden.cols + c] = hidden.data[source * hidden.cols + c];
    }
    return new Tensor(data, hidden.rows, hidden.cols, [hidden], (grad) => {
      for (let r = 0; r < hidden.rows; r++) {
        const source = r + shift;
        if (source < 0 || source >= hidden.rows) continue;
        for (let c = 0; c < hidden.cols; c++) hidden.grad[source * hidden.cols + c] += grad[r * hidden.cols + c];
      }
    });
  }
  predictEpsilon(noisyFrames, timestep, condition = null, options = {}) {
    return this.forward(noisyFrames, timestep, condition, options).to2D();
  }
  serialize() {
    return {
      melDim: this.melDim,
      hiddenDim: this.hiddenDim,
      timeDim: this.timeDim,
      condDim: this.condDim,
      timesteps: this.timesteps,
      params: serializeParams(this.parameters()),
    };
  }
  static deserialize(data) {
    const denoiser = new MelDenoiser(data);
    const params = deserializeParams(data.params);
    denoiser.parameters().forEach((target, index) => target.data.set(params[index].data));
    return denoiser;
  }
}
export class DiffusionMel {
  constructor(options = {}) {
    this.melDim = options.melDim ?? 24;
    this.timesteps = options.timesteps ?? 100;
    this.scheduleKind = options.schedule ?? "cosine";
    this.rng = options.rng ?? new RNG(options.seed ?? 43);
    if (this.scheduleKind === "linear") this.betas = linearBetaSchedule(this.timesteps);
    else if (this.scheduleKind === "quadratic") this.betas = quadraticBetaSchedule(this.timesteps);
    else this.betas = cosineBetaSchedule(this.timesteps);
    this.alphas = Float64Array.from(this.betas, (beta) => 1 - beta);
    this.alphasCumprod = new Float64Array(this.timesteps);
    let product = 1;
    for (let i = 0; i < this.timesteps; i++) {
      product *= this.alphas[i];
      this.alphasCumprod[i] = product;
    }
    this.alphasCumprodPrev = new Float64Array(this.timesteps);
    this.alphasCumprodPrev[0] = 1;
    for (let i = 1; i < this.timesteps; i++) this.alphasCumprodPrev[i] = this.alphasCumprod[i - 1];
    this.sqrtAlphasCumprod = Float64Array.from(this.alphasCumprod, (value) => Math.sqrt(value));
    this.sqrtOneMinusAlphasCumprod = Float64Array.from(this.alphasCumprod, (value) => Math.sqrt(1 - value));
    this.sqrtRecipAlphas = Float64Array.from(this.alphas, (value) => Math.sqrt(1 / value));
    this.posteriorVariance = new Float64Array(this.timesteps);
    for (let i = 0; i < this.timesteps; i++) {
      this.posteriorVariance[i] = this.betas[i] * (1 - this.alphasCumprodPrev[i]) / Math.max(1e-12, 1 - this.alphasCumprod[i]);
    }
    this.denoiser = new MelDenoiser({ ...options, melDim: this.melDim, timesteps: this.timesteps, rng: this.rng.fork("denoiser") });
    this.optimizer = new Adam(this.denoiser.parameters(), { lr: options.lr ?? 0.004 });
    this.trainingSteps = 0;
    this.lossHistory = [];
  }
  qSample(cleanFrames, timestep, noise = null) {
    const actualNoise = noise ?? cleanFrames.map((frame) => frame.map(() => this.rng.gaussian()));
    const signalScale = this.sqrtAlphasCumprod[timestep];
    const noiseScale = this.sqrtOneMinusAlphasCumprod[timestep];
    const noisy = cleanFrames.map((frame, row) =>
      frame.map((value, col) => signalScale * value + noiseScale * actualNoise[row][col]),
    );
    return { noisy, noise: actualNoise };
  }
  predictX0(noisyFrames, timestep, epsilon) {
    const signalScale = this.sqrtAlphasCumprod[timestep];
    const noiseScale = this.sqrtOneMinusAlphasCumprod[timestep];
    return noisyFrames.map((frame, row) =>
      frame.map((value, col) => clamp((value - noiseScale * epsilon[row][col]) / Math.max(1e-8, signalScale), -4, 4)),
    );
  }
  guidedEpsilon(noisyFrames, timestep, condition, guidanceScale = 1) {
    const conditional = this.denoiser.predictEpsilon(noisyFrames, timestep, condition);
    if (!condition || guidanceScale === 1) return conditional;
    const unconditional = this.denoiser.predictEpsilon(noisyFrames, timestep, null, { useNull: true });
    return conditional.map((frame, row) =>
      frame.map((value, col) => unconditional[row][col] + guidanceScale * (value - unconditional[row][col])),
    );
  }
  trainStep(cleanFrames, condition = null, options = {}) {
    const timestep = options.timestep ?? this.rng.int(0, this.timesteps);
    const dropCondition = condition && this.rng.next() < (options.condDropout ?? 0.1);
    const { noisy, noise } = this.qSample(cleanFrames, timestep);
    const prediction = this.denoiser.forward(noisy, timestep, dropCondition ? null : condition, { useNull: dropCondition });
    const noiseTensorData = new Float64Array(noisy.length * this.melDim);
    noise.forEach((frame, row) => frame.forEach((value, col) => { noiseTensorData[row * this.melDim + col] = value; }));
    const loss = mseLoss(prediction, noiseTensorData);
    this.optimizer.zeroGrad();
    loss.backward();
    clipGradNorm(this.denoiser.parameters(), options.maxGradNorm ?? 5);
    this.optimizer.step();
    this.trainingSteps++;
    const record = { step: this.trainingSteps, loss: loss.item(), timestep };
    this.lossHistory.push(record);
    return record;
  }
  train(sequences, options = {}) {
    const epochs = options.epochs ?? 10;
    const history = [];
    for (let epoch = 0; epoch < epochs; epoch++) {
      const order = this.rng.shuffle(sequences);
      let total = 0;
      let count = 0;
      for (const sequence of order) {
        const frames = sequence.frames ?? sequence;
        const record = this.trainStep(frames, sequence.prompt ?? options.prompt ?? null, options);
        total += record.loss;
        count++;
      }
      history.push({ epoch, loss: count ? total / count : 0 });
      if (options.onEpoch) options.onEpoch(history[history.length - 1]);
    }
    return history;
  }
  ddpmStep(noisyFrames, timestep, condition, guidanceScale, rng) {
    const epsilon = this.guidedEpsilon(noisyFrames, timestep, condition, guidanceScale);
    const beta = this.betas[timestep];
    const meanCoefficient = beta / this.sqrtOneMinusAlphasCumprod[timestep];
    const mean = noisyFrames.map((frame, row) =>
      frame.map((value, col) => this.sqrtRecipAlphas[timestep] * (value - meanCoefficient * epsilon[row][col])),
    );
    if (timestep === 0) return mean;
    const std = Math.sqrt(this.posteriorVariance[timestep]);
    return mean.map((frame) => frame.map((value) => value + std * rng.gaussian()));
  }
  ddimStep(noisyFrames, timestep, previousTimestep, condition, guidanceScale, eta, rng) {
    const epsilon = this.guidedEpsilon(noisyFrames, timestep, condition, guidanceScale);
    const alpha = this.alphasCumprod[timestep];
    const alphaPrev = previousTimestep >= 0 ? this.alphasCumprod[previousTimestep] : 1;
    const predictedX0 = this.predictX0(noisyFrames, timestep, epsilon);
    const sigma = eta * Math.sqrt(Math.max(0, (1 - alphaPrev) / Math.max(1e-12, 1 - alpha)))
      * Math.sqrt(Math.max(0, 1 - alpha / Math.max(1e-12, alphaPrev)));
    const directionScale = Math.sqrt(Math.max(0, 1 - alphaPrev - sigma * sigma));
    return predictedX0.map((frame, row) =>
      frame.map((value, col) => {
        const deterministic = Math.sqrt(alphaPrev) * value + directionScale * epsilon[row][col];
        return deterministic + (sigma > 0 ? sigma * rng.gaussian() : 0);
      }),
    );
  }
  sample(options = {}) {
    const frames = options.frames ?? 32;
    const steps = Math.min(options.steps ?? 20, this.timesteps);
    const method = options.method ?? "ddim";
    const guidanceScale = options.guidanceScale ?? 2;
    const eta = options.eta ?? 0;
    const rng = options.rng ?? this.rng;
    let current = options.initialNoise ?? Array.from({ length: frames }, () =>
      Array.from({ length: this.melDim }, () => rng.gaussian()),
    );
    const timestepSequence = [];
    for (let i = 0; i < steps; i++) {
      const timestep = Math.floor(((steps - 1 - i) / Math.max(1, steps - 1)) * (this.timesteps - 1));
      timestepSequence.push(timestep);
    }
    const uniqueTimesteps = [...new Set(timestepSequence)];
    for (let index = 0; index < uniqueTimesteps.length; index++) {
      const timestep = uniqueTimesteps[index];
      const previous = index + 1 < uniqueTimesteps.length ? uniqueTimesteps[index + 1] : -1;
      if (method === "ddpm") {
        current = this.ddpmStep(current, timestep, options.prompt ?? options.condition ?? null, guidanceScale, rng);
      } else {
        current = this.ddimStep(current, timestep, previous, options.prompt ?? options.condition ?? null, guidanceScale, eta, rng);
      }
      if (options.onStep) options.onStep({ step: index, timestep, frames: current });
    }
    return current;
  }
  inpaint(knownFrames, mask, options = {}) {
    const steps = options.steps ?? 20;
    const rng = options.rng ?? this.rng;
    let current = knownFrames.map((frame) => frame.map(() => rng.gaussian()));
    const timesteps = [];
    for (let i = 0; i < steps; i++) timesteps.push(Math.floor(((steps - 1 - i) / Math.max(1, steps - 1)) * (this.timesteps - 1)));
    const unique = [...new Set(timesteps)];
    unique.forEach((timestep, index) => {
      const previous = index + 1 < unique.length ? unique[index + 1] : -1;
      current = this.ddimStep(current, timestep, previous, options.prompt ?? null, options.guidanceScale ?? 2, 0, rng);
      const noisedKnown = this.qSample(knownFrames, Math.max(0, previous)).noisy;
      current = current.map((frame, row) =>
        frame.map((value, col) => (mask[row][col] ? value : noisedKnown[row][col])),
      );
    });
    return current;
  }
  snrAt(timestep) {
    return this.alphasCumprod[timestep] / Math.max(1e-12, 1 - this.alphasCumprod[timestep]);
  }
  serialize() {
    return {
      kind: "diffusion-mel",
      melDim: this.melDim,
      timesteps: this.timesteps,
      schedule: this.scheduleKind,
      trainingSteps: this.trainingSteps,
      denoiser: this.denoiser.serialize(),
      lossHistory: this.lossHistory.slice(-50),
    };
  }
  static deserialize(data) {
    const model = new DiffusionMel({
      melDim: data.melDim,
      timesteps: data.timesteps,
      schedule: data.schedule,
    });
    model.denoiser = MelDenoiser.deserialize(data.denoiser);
    model.optimizer = new Adam(model.denoiser.parameters(), { lr: 0.004 });
    model.trainingSteps = data.trainingSteps ?? 0;
    model.lossHistory = data.lossHistory ?? [];
    return model;
  }
}
export function interpolateLatents(a, b, alpha) {
  return a.map((frame, row) => frame.map((value, col) => value * (1 - alpha) + b[row][col] * alpha));
}
export function addNoiseToMel(frames, strength, rng) {
  return frames.map((frame) => frame.map((value) => value + strength * rng.gaussian()));
}
export function melEnergy(frames) {
  let sum = 0;
  let count = 0;
  for (const frame of frames) {
    for (const value of frame) {
      sum += value * value;
      count++;
    }
  }
  return count ? sum / count : 0;
}
