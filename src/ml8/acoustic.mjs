import { Rng, xavierScale } from './rng.mjs';
import { zeros, matVecAdd, softmax, argmax, sigmoid } from './linalg.mjs';
import { ctcLossAndGradient, greedyDecode, beamSearchDecode } from './ctc.mjs';
import { spliceContext, cepstralMeanVarianceNormalization } from './dsp.mjs';
export function relu(x) {
  return x > 0 ? x : 0;
}
export function reluDerivative(x) {
  return x > 0 ? 1 : 0;
}
export function tanhDerivativeFromOutput(y) {
  return 1 - y * y;
}
export function gelu(x) {
  return 0.5 * x * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (x + 0.044715 * x * x * x)));
}
export function geluDerivative(x) {
  const inner = Math.sqrt(2 / Math.PI) * (x + 0.044715 * x * x * x);
  const tanhInner = Math.tanh(inner);
  const sech2 = 1 - tanhInner * tanhInner;
  const derivativeInner = Math.sqrt(2 / Math.PI) * (1 + 3 * 0.044715 * x * x);
  return 0.5 * (1 + tanhInner) + 0.5 * x * sech2 * derivativeInner;
}
export function activate(name, x) {
  if (name === 'relu') {
    return relu(x);
  }
  if (name === 'tanh') {
    return Math.tanh(x);
  }
  if (name === 'sigmoid') {
    return sigmoid(x);
  }
  if (name === 'gelu') {
    return gelu(x);
  }
  if (name === 'identity') {
    return x;
  }
  throw new RangeError(`unknown activation: ${name}`);
}
export function activationDerivative(name, preActivation, output) {
  if (name === 'relu') {
    return reluDerivative(preActivation);
  }
  if (name === 'tanh') {
    return tanhDerivativeFromOutput(output);
  }
  if (name === 'sigmoid') {
    return output * (1 - output);
  }
  if (name === 'gelu') {
    return geluDerivative(preActivation);
  }
  if (name === 'identity') {
    return 1;
  }
  throw new RangeError(`unknown activation: ${name}`);
}
export class Adam {
  constructor(options = {}) {
    this.learningRate = options.learningRate ?? 0.005;
    this.beta1 = options.beta1 ?? 0.9;
    this.beta2 = options.beta2 ?? 0.999;
    this.epsilon = options.epsilon ?? 1e-8;
    this.weightDecay = options.weightDecay ?? 0;
    this.stepCount = 0;
    this.moments = new WeakMap();
  }
  stateFor(param) {
    if (!this.moments.has(param)) {
      this.moments.set(param, {
        m: new Float64Array(param.length),
        v: new Float64Array(param.length),
      });
    }
    return this.moments.get(param);
  }
  update(param, gradient) {
    this.stepCount++;
    const state = this.stateFor(param);
    const biasCorrection1 = 1 - this.beta1 ** this.stepCount;
    const biasCorrection2 = 1 - this.beta2 ** this.stepCount;
    for (let i = 0; i < param.length; i++) {
      let grad = gradient[i];
      if (this.weightDecay > 0) {
        grad += this.weightDecay * param[i];
      }
      state.m[i] = this.beta1 * state.m[i] + (1 - this.beta1) * grad;
      state.v[i] = this.beta2 * state.v[i] + (1 - this.beta2) * grad * grad;
      const mHat = state.m[i] / biasCorrection1;
      const vHat = state.v[i] / biasCorrection2;
      param[i] -= (this.learningRate * mHat) / (Math.sqrt(vHat) + this.epsilon);
    }
  }
  updateMatrix(matrix, gradientMatrix) {
    for (let i = 0; i < matrix.length; i++) {
      this.update(matrix[i], gradientMatrix[i]);
    }
  }
}
export class Sgd {
  constructor(options = {}) {
    this.learningRate = options.learningRate ?? 0.05;
    this.momentum = options.momentum ?? 0.9;
    this.weightDecay = options.weightDecay ?? 0;
    this.velocities = new WeakMap();
  }
  update(param, gradient) {
    if (!this.velocities.has(param)) {
      this.velocities.set(param, new Float64Array(param.length));
    }
    const velocity = this.velocities.get(param);
    for (let i = 0; i < param.length; i++) {
      const grad = gradient[i] + this.weightDecay * param[i];
      velocity[i] = this.momentum * velocity[i] - this.learningRate * grad;
      param[i] += velocity[i];
    }
  }
  updateMatrix(matrix, gradientMatrix) {
    for (let i = 0; i < matrix.length; i++) {
      this.update(matrix[i], gradientMatrix[i]);
    }
  }
}
export class DenseLayer {
  constructor(inputDim, outputDim, options = {}) {
    this.inputDim = inputDim;
    this.outputDim = outputDim;
    this.activation = options.activation ?? 'relu';
    const rng = options.rng ?? new Rng(42);
    const scale = this.activation === 'relu' ? Math.sqrt(2 / inputDim) : xavierScale(inputDim, outputDim);
    this.weights = [];
    for (let i = 0; i < outputDim; i++) {
      const row = new Float64Array(inputDim);
      for (let j = 0; j < inputDim; j++) {
        row[j] = rng.gaussian(0, scale);
      }
      this.weights.push(row);
    }
    this.bias = new Float64Array(outputDim);
    this.gradWeights = zeros(outputDim, inputDim);
    this.gradBias = new Float64Array(outputDim);
    this.lastInput = null;
    this.lastPreActivation = null;
    this.lastOutput = null;
  }
  forward(input) {
    if (input.length !== this.inputDim) {
      throw new RangeError('DenseLayer input dimension mismatch');
    }
    this.lastInput = Float64Array.from(input);
    this.lastPreActivation = matVecAdd(this.weights, input, this.bias);
    this.lastOutput = new Float64Array(this.outputDim);
    for (let i = 0; i < this.outputDim; i++) {
      this.lastOutput[i] = activate(this.activation, this.lastPreActivation[i]);
    }
    return this.lastOutput;
  }
  backward(gradOutput) {
    if (this.lastInput === null) {
      throw new Error('backward called before forward');
    }
    const gradPre = new Float64Array(this.outputDim);
    for (let i = 0; i < this.outputDim; i++) {
      const derivative = activationDerivative(this.activation, this.lastPreActivation[i], this.lastOutput[i]);
      gradPre[i] = gradOutput[i] * derivative;
    }
    for (let i = 0; i < this.outputDim; i++) {
      this.gradBias[i] += gradPre[i];
      for (let j = 0; j < this.inputDim; j++) {
        this.gradWeights[i][j] += gradPre[i] * this.lastInput[j];
      }
    }
    const gradInput = new Float64Array(this.inputDim);
    for (let i = 0; i < this.outputDim; i++) {
      for (let j = 0; j < this.inputDim; j++) {
        gradInput[j] += this.weights[i][j] * gradPre[i];
      }
    }
    return gradInput;
  }
  zeroGrad() {
    this.gradWeights = zeros(this.outputDim, this.inputDim);
    this.gradBias = new Float64Array(this.outputDim);
  }
  applyGradients(optimizer, scale = 1) {
    const scaledWeights = this.gradWeights.map((row) => Float64Array.from(row, (value) => value * scale));
    const scaledBias = Float64Array.from(this.gradBias, (value) => value * scale);
    optimizer.updateMatrix(this.weights, scaledWeights);
    optimizer.update(this.bias, scaledBias);
    this.zeroGrad();
  }
  parameterCount() {
    return this.outputDim * this.inputDim + this.outputDim;
  }
  toJSON() {
    return {
      inputDim: this.inputDim,
      outputDim: this.outputDim,
      activation: this.activation,
      weights: this.weights.map((row) => Array.from(row)),
      bias: Array.from(this.bias),
    };
  }
  static fromJSON(data) {
    const layer = new DenseLayer(data.inputDim, data.outputDim, { activation: data.activation });
    layer.weights = data.weights.map((row) => Float64Array.from(row));
    layer.bias = Float64Array.from(data.bias);
    return layer;
  }
}
export class LayerNorm {
  constructor(dim, epsilon = 1e-5) {
    this.dim = dim;
    this.epsilon = epsilon;
    this.gamma = new Float64Array(dim).fill(1);
    this.beta = new Float64Array(dim);
    this.gradGamma = new Float64Array(dim);
    this.gradBeta = new Float64Array(dim);
    this.lastNormalized = null;
    this.lastStd = 1;
    this.lastMean = 0;
  }
  forward(input) {
    let mean = 0;
    for (const value of input) {
      mean += value;
    }
    mean /= this.dim;
    let variance = 0;
    for (const value of input) {
      const diff = value - mean;
      variance += diff * diff;
    }
    variance /= this.dim;
    const std = Math.sqrt(variance + this.epsilon);
    this.lastMean = mean;
    this.lastStd = std;
    this.lastNormalized = new Float64Array(this.dim);
    const out = new Float64Array(this.dim);
    for (let i = 0; i < this.dim; i++) {
      this.lastNormalized[i] = (input[i] - mean) / std;
      out[i] = this.gamma[i] * this.lastNormalized[i] + this.beta[i];
    }
    return out;
  }
  backward(gradOutput) {
    const gradNormalized = new Float64Array(this.dim);
    for (let i = 0; i < this.dim; i++) {
      this.gradGamma[i] += gradOutput[i] * this.lastNormalized[i];
      this.gradBeta[i] += gradOutput[i];
      gradNormalized[i] = gradOutput[i] * this.gamma[i];
    }
    let meanGrad = 0;
    let meanGradNormalized = 0;
    for (let i = 0; i < this.dim; i++) {
      meanGrad += gradNormalized[i];
      meanGradNormalized += gradNormalized[i] * this.lastNormalized[i];
    }
    meanGrad /= this.dim;
    meanGradNormalized /= this.dim;
    const gradInput = new Float64Array(this.dim);
    for (let i = 0; i < this.dim; i++) {
      gradInput[i] = (gradNormalized[i] - meanGrad - this.lastNormalized[i] * meanGradNormalized) / this.lastStd;
    }
    return gradInput;
  }
  zeroGrad() {
    this.gradGamma = new Float64Array(this.dim);
    this.gradBeta = new Float64Array(this.dim);
  }
  applyGradients(optimizer, scale = 1) {
    optimizer.update(this.gamma, Float64Array.from(this.gradGamma, (v) => v * scale));
    optimizer.update(this.beta, Float64Array.from(this.gradBeta, (v) => v * scale));
    this.zeroGrad();
  }
  toJSON() {
    return { dim: this.dim, epsilon: this.epsilon, gamma: Array.from(this.gamma), beta: Array.from(this.beta) };
  }
  static fromJSON(data) {
    const norm = new LayerNorm(data.dim, data.epsilon);
    norm.gamma = Float64Array.from(data.gamma);
    norm.beta = Float64Array.from(data.beta);
    return norm;
  }
}
export class Dropout {
  constructor(rate = 0.1, rng = new Rng(7)) {
    if (rate < 0 || rate >= 1) {
      throw new RangeError('dropout rate must lie in [0,1)');
    }
    this.rate = rate;
    this.rng = rng;
    this.mask = null;
    this.training = true;
  }
  forward(input) {
    if (!this.training || this.rate === 0) {
      this.mask = new Float64Array(input.length).fill(1);
      return Float64Array.from(input);
    }
    const keepScale = 1 / (1 - this.rate);
    this.mask = new Float64Array(input.length);
    const out = new Float64Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const keep = this.rng.float() >= this.rate;
      this.mask[i] = keep ? keepScale : 0;
      out[i] = input[i] * this.mask[i];
    }
    return out;
  }
  backward(gradOutput) {
    const out = new Float64Array(gradOutput.length);
    for (let i = 0; i < gradOutput.length; i++) {
      out[i] = gradOutput[i] * this.mask[i];
    }
    return out;
  }
}
export class Mlp {
  constructor(layerSizes, options = {}) {
    if (layerSizes.length < 2) {
      throw new RangeError('Mlp needs at least input and output sizes');
    }
    this.layerSizes = [...layerSizes];
    this.rng = options.rng ?? new Rng(options.seed ?? 123);
    this.dropoutRate = options.dropoutRate ?? 0;
    this.useLayerNorm = options.layerNorm ?? false;
    this.layers = [];
    this.norms = [];
    this.dropouts = [];
    for (let i = 0; i < layerSizes.length - 1; i++) {
      const isLast = i === layerSizes.length - 2;
      this.layers.push(new DenseLayer(layerSizes[i], layerSizes[i + 1], {
        activation: isLast ? 'identity' : (options.activation ?? 'relu'),
        rng: this.rng,
      }));
      if (!isLast && this.useLayerNorm) {
        this.norms.push(new LayerNorm(layerSizes[i + 1]));
      } else {
        this.norms.push(null);
      }
      if (!isLast && this.dropoutRate > 0) {
        this.dropouts.push(new Dropout(this.dropoutRate, this.rng));
      } else {
        this.dropouts.push(null);
      }
    }
    this.training = true;
  }
  setTraining(training) {
    this.training = training;
    for (const dropout of this.dropouts) {
      if (dropout !== null) {
        dropout.training = training;
      }
    }
  }
  forward(input) {
    let current = input;
    for (let i = 0; i < this.layers.length; i++) {
      current = this.layers[i].forward(current);
      if (this.norms[i] !== null) {
        current = this.norms[i].forward(current);
      }
      if (this.dropouts[i] !== null) {
        current = this.dropouts[i].forward(current);
      }
    }
    return current;
  }
  backward(gradOutput) {
    let current = gradOutput;
    for (let i = this.layers.length - 1; i >= 0; i--) {
      if (this.dropouts[i] !== null) {
        current = this.dropouts[i].backward(current);
      }
      if (this.norms[i] !== null) {
        current = this.norms[i].backward(current);
      }
      current = this.layers[i].backward(current);
    }
    return current;
  }
  zeroGrad() {
    for (const layer of this.layers) {
      layer.zeroGrad();
    }
    for (const norm of this.norms) {
      if (norm !== null) {
        norm.zeroGrad();
      }
    }
  }
  applyGradients(optimizer, scale = 1) {
    for (const layer of this.layers) {
      layer.applyGradients(optimizer, scale);
    }
    for (const norm of this.norms) {
      if (norm !== null) {
        norm.applyGradients(optimizer, scale);
      }
    }
  }
  parameterCount() {
    let total = 0;
    for (const layer of this.layers) {
      total += layer.parameterCount();
    }
    return total;
  }
  predictProba(input) {
    const wasTraining = this.training;
    this.setTraining(false);
    const logits = this.forward(input);
    this.setTraining(wasTraining);
    return softmax(logits);
  }
  predict(input) {
    return argmax(this.predictProba(input));
  }
  trainBatch(batch, optimizer) {
    if (batch.length === 0) {
      throw new RangeError('trainBatch requires samples');
    }
    this.setTraining(true);
    this.zeroGrad();
    let totalLoss = 0;
    let correct = 0;
    for (const sample of batch) {
      const logits = this.forward(sample.input);
      const probs = softmax(logits);
      totalLoss += -Math.log(Math.max(probs[sample.label], 1e-12));
      if (argmax(probs) === sample.label) {
        correct++;
      }
      const grad = Float64Array.from(probs);
      grad[sample.label] -= 1;
      this.backward(grad);
    }
    this.applyGradients(optimizer, 1 / batch.length);
    return { loss: totalLoss / batch.length, accuracy: correct / batch.length };
  }
  evaluate(samples) {
    if (samples.length === 0) {
      return { loss: 0, accuracy: 0 };
    }
    this.setTraining(false);
    let totalLoss = 0;
    let correct = 0;
    for (const sample of samples) {
      const probs = softmax(this.forward(sample.input));
      totalLoss += -Math.log(Math.max(probs[sample.label], 1e-12));
      if (argmax(probs) === sample.label) {
        correct++;
      }
    }
    return { loss: totalLoss / samples.length, accuracy: correct / samples.length };
  }
  toJSON() {
    return {
      layerSizes: this.layerSizes,
      dropoutRate: this.dropoutRate,
      layerNorm: this.useLayerNorm,
      layers: this.layers.map((layer) => layer.toJSON()),
      norms: this.norms.map((norm) => (norm === null ? null : norm.toJSON())),
    };
  }
  static fromJSON(data) {
    const mlp = new Mlp(data.layerSizes, { dropoutRate: data.dropoutRate, layerNorm: data.layerNorm });
    mlp.layers = data.layers.map((layer) => DenseLayer.fromJSON(layer));
    mlp.norms = data.norms.map((norm) => (norm === null ? null : LayerNorm.fromJSON(norm)));
    return mlp;
  }
}
export class GruCell {
  constructor(inputDim, hiddenDim, rng = new Rng(99)) {
    this.inputDim = inputDim;
    this.hiddenDim = hiddenDim;
    const makeMatrix = (rows, cols) => {
      const scale = xavierScale(cols, rows);
      const matrix = [];
      for (let i = 0; i < rows; i++) {
        const row = new Float64Array(cols);
        for (let j = 0; j < cols; j++) {
          row[j] = rng.gaussian(0, scale);
        }
        matrix.push(row);
      }
      return matrix;
    };
    this.wz = makeMatrix(hiddenDim, inputDim);
    this.uz = makeMatrix(hiddenDim, hiddenDim);
    this.wr = makeMatrix(hiddenDim, inputDim);
    this.ur = makeMatrix(hiddenDim, hiddenDim);
    this.wh = makeMatrix(hiddenDim, inputDim);
    this.uh = makeMatrix(hiddenDim, hiddenDim);
    this.bz = new Float64Array(hiddenDim);
    this.br = new Float64Array(hiddenDim);
    this.bh = new Float64Array(hiddenDim);
  }
  step(input, previousHidden) {
    const zPre = matVecAdd(this.wz, input, this.bz);
    const zRec = matVecAdd(this.uz, previousHidden, new Float64Array(this.hiddenDim));
    const rPre = matVecAdd(this.wr, input, this.br);
    const rRec = matVecAdd(this.ur, previousHidden, new Float64Array(this.hiddenDim));
    const z = new Float64Array(this.hiddenDim);
    const r = new Float64Array(this.hiddenDim);
    for (let i = 0; i < this.hiddenDim; i++) {
      z[i] = sigmoid(zPre[i] + zRec[i]);
      r[i] = sigmoid(rPre[i] + rRec[i]);
    }
    const gatedHidden = new Float64Array(this.hiddenDim);
    for (let i = 0; i < this.hiddenDim; i++) {
      gatedHidden[i] = r[i] * previousHidden[i];
    }
    const hPre = matVecAdd(this.wh, input, this.bh);
    const hRec = matVecAdd(this.uh, gatedHidden, new Float64Array(this.hiddenDim));
    const candidate = new Float64Array(this.hiddenDim);
    const hidden = new Float64Array(this.hiddenDim);
    for (let i = 0; i < this.hiddenDim; i++) {
      candidate[i] = Math.tanh(hPre[i] + hRec[i]);
      hidden[i] = (1 - z[i]) * previousHidden[i] + z[i] * candidate[i];
    }
    return { hidden, updateGate: z, resetGate: r, candidate };
  }
  runSequence(inputs, initialHidden = null) {
    let hidden = initialHidden === null ? new Float64Array(this.hiddenDim) : Float64Array.from(initialHidden);
    const outputs = [];
    for (const input of inputs) {
      const result = this.step(input, hidden);
      hidden = result.hidden;
      outputs.push(hidden);
    }
    return outputs;
  }
  parameterCount() {
    const inputPart = 3 * this.hiddenDim * this.inputDim;
    const recurrentPart = 3 * this.hiddenDim * this.hiddenDim;
    return inputPart + recurrentPart + 3 * this.hiddenDim;
  }
}
export class AcousticCtcModel {
  constructor(options) {
    this.featureDim = options.featureDim;
    this.vocabSize = options.vocabSize;
    this.blank = options.blank ?? 0;
    this.contextLeft = options.contextLeft ?? 2;
    this.contextRight = options.contextRight ?? 2;
    this.hiddenSizes = options.hiddenSizes ?? [64, 64];
    this.normalize = options.normalize ?? true;
    const splicedDim = this.featureDim * (this.contextLeft + this.contextRight + 1);
    this.mlp = new Mlp([splicedDim, ...this.hiddenSizes, this.vocabSize], {
      seed: options.seed ?? 2024,
      activation: options.activation ?? 'relu',
      dropoutRate: options.dropoutRate ?? 0,
      layerNorm: options.layerNorm ?? false,
    });
    this.optimizer = options.optimizer ?? new Adam({ learningRate: options.learningRate ?? 0.005 });
  }
  prepareFeatures(features) {
    const normalized = this.normalize ? cepstralMeanVarianceNormalization(features) : features;
    return spliceContext(normalized, this.contextLeft, this.contextRight);
  }
  logits(features) {
    this.mlp.setTraining(false);
    return this.prepareFeatures(features).map((row) => Float64Array.from(this.mlp.forward(row)));
  }
  loss(features, label) {
    const logits = this.logits(features);
    return ctcLossAndGradient(logits, label, this.blank).loss;
  }
  trainUtterance(features, label) {
    const prepared = this.prepareFeatures(features);
    this.mlp.setTraining(true);
    this.mlp.zeroGrad();
    const logits = prepared.map((row) => Float64Array.from(this.mlp.forward(row)));
    const result = ctcLossAndGradient(logits, label, this.blank);
    if (!Number.isFinite(result.loss)) {
      return { loss: result.loss, skipped: true };
    }
    for (let t = prepared.length - 1; t >= 0; t--) {
      this.mlp.forward(prepared[t]);
      this.mlp.backward(result.gradient[t]);
    }
    const scale = 1 / Math.max(prepared.length, 1);
    this.mlp.applyGradients(this.optimizer, scale);
    return { loss: result.loss, skipped: false };
  }
  trainEpoch(dataset, rng = new Rng(5)) {
    const order = rng.shuffle(dataset.map((_, index) => index));
    let totalLoss = 0;
    let count = 0;
    for (const index of order) {
      const item = dataset[index];
      const result = this.trainUtterance(item.features, item.label);
      if (!result.skipped) {
        totalLoss += result.loss;
        count++;
      }
    }
    return { meanLoss: count > 0 ? totalLoss / count : Infinity, utterances: count };
  }
  decodeGreedy(features) {
    return greedyDecode(this.logits(features), { blank: this.blank });
  }
  decodeBeam(features, options = {}) {
    return beamSearchDecode(this.logits(features), { blank: this.blank, ...options });
  }
  toJSON() {
    return {
      featureDim: this.featureDim,
      vocabSize: this.vocabSize,
      blank: this.blank,
      contextLeft: this.contextLeft,
      contextRight: this.contextRight,
      hiddenSizes: this.hiddenSizes,
      normalize: this.normalize,
      mlp: this.mlp.toJSON(),
    };
  }
  static fromJSON(data) {
    const model = new AcousticCtcModel(data);
    model.mlp = Mlp.fromJSON(data.mlp);
    return model;
  }
}
export function clipGradientNorm(gradientRows, maxNorm) {
  let sumSquares = 0;
  for (const row of gradientRows) {
    for (const value of row) {
      sumSquares += value * value;
    }
  }
  const normValue = Math.sqrt(sumSquares);
  if (normValue <= maxNorm || normValue === 0) {
    return { rows: gradientRows, norm: normValue, clipped: false };
  }
  const scale = maxNorm / normValue;
  const rows = gradientRows.map((row) => Float64Array.from(row, (value) => value * scale));
  return { rows, norm: normValue, clipped: true };
}
export function labelSmoothingLoss(probs, label, smoothing = 0.1) {
  const vocab = probs.length;
  let loss = 0;
  for (let i = 0; i < vocab; i++) {
    const target = i === label ? 1 - smoothing + smoothing / vocab : smoothing / vocab;
    loss -= target * Math.log(Math.max(probs[i], 1e-12));
  }
  return loss;
}
