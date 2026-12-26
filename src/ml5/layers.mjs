import { Tensor } from './tensor.mjs';
import { Rng, initWeightData } from './rng.mjs';
export class Module {
  constructor() {
    this.training = true;
    this.moduleName = this.constructor.name;
  }
  train() {
    this.training = true;
    for (const child of this.children()) child.train();
    return this;
  }
  eval() {
    this.training = false;
    for (const child of this.children()) child.eval();
    return this;
  }
  children() {
    return [];
  }
  parameters() {
    const out = [];
    for (const child of this.children()) out.push(...child.parameters());
    return out;
  }
  namedParameters(prefix = '') {
    const out = [];
    this.children().forEach((child, index) => {
      out.push(...child.namedParameters(`${prefix}${index}.`));
    });
    return out;
  }
  zeroGrad() {
    for (const param of this.parameters()) param.zeroGrad();
    return this;
  }
  parameterCount() {
    return this.parameters().reduce((sum, param) => sum + param.size, 0);
  }
  forward() {
    throw new Error(`${this.moduleName} does not implement forward`);
  }
  call(input, extra) {
    return this.forward(input, extra);
  }
}
export class Linear extends Module {
  constructor(inFeatures, outFeatures, options = {}) {
    super();
    this.inFeatures = inFeatures;
    this.outFeatures = outFeatures;
    const rng = options.rng || new Rng(1);
    const scheme = options.init || 'xavier';
    this.weight = new Tensor(initWeightData(inFeatures, outFeatures, rng, scheme), [
      inFeatures,
      outFeatures,
    ]);
    this.weight.setName('weight');
    this.useBias = options.bias !== false;
    this.bias = this.useBias ? Tensor.zeros([1, outFeatures]) : null;
    if (this.bias) this.bias.setName('bias');
  }
  parameters() {
    return this.bias ? [this.weight, this.bias] : [this.weight];
  }
  namedParameters(prefix = '') {
    const out = [[`${prefix}weight`, this.weight]];
    if (this.bias) out.push([`${prefix}bias`, this.bias]);
    return out;
  }
  forward(input) {
    const projected = input.matmul(this.weight);
    return this.bias ? projected.add(this.bias) : projected;
  }
}
export class Activation extends Module {
  constructor(kind = 'leakyRelu', alpha = 0.2) {
    super();
    this.kind = kind;
    this.alpha = alpha;
  }
  forward(input) {
    if (this.kind === 'relu') return input.relu();
    if (this.kind === 'leakyRelu') return input.leakyRelu(this.alpha);
    if (this.kind === 'tanh') return input.tanh();
    if (this.kind === 'sigmoid') return input.sigmoid();
    if (this.kind === 'elu') return input.elu(this.alpha);
    if (this.kind === 'softplus') return input.softplus();
    if (this.kind === 'identity') return input;
    throw new RangeError(`unknown activation ${this.kind}`);
  }
}
export function applyActivation(input, kind = 'leakyRelu', alpha = 0.2) {
  return new Activation(kind, alpha).forward(input);
}
export class Sequential extends Module {
  constructor(layers) {
    super();
    this.layers = layers;
  }
  children() {
    return this.layers;
  }
  parameters() {
    const out = [];
    for (const layer of this.layers) out.push(...layer.parameters());
    return out;
  }
  namedParameters(prefix = '') {
    const out = [];
    this.layers.forEach((layer, index) => {
      out.push(...layer.namedParameters(`${prefix}${index}.`));
    });
    return out;
  }
  forward(input) {
    let out = input;
    for (const layer of this.layers) out = layer.forward(out);
    return out;
  }
  append(layer) {
    this.layers.push(layer);
    return this;
  }
}
export class Dropout extends Module {
  constructor(probability = 0.1, rng = new Rng(7)) {
    super();
    if (probability < 0 || probability >= 1) throw new RangeError('bad dropout probability');
    this.probability = probability;
    this.rng = rng;
  }
  forward(input) {
    if (!this.training || this.probability === 0) return input;
    const keep = 1 - this.probability;
    const maskData = new Float64Array(input.size);
    for (let i = 0; i < input.size; i++) {
      maskData[i] = this.rng.next() < keep ? 1 / keep : 0;
    }
    return input.mul(Tensor.constant(maskData, [...input.shape]));
  }
}
export class LayerNorm extends Module {
  constructor(features, eps = 1e-5) {
    super();
    this.features = features;
    this.eps = eps;
    this.gamma = Tensor.ones([1, features]);
    this.beta = Tensor.zeros([1, features]);
  }
  parameters() {
    return [this.gamma, this.beta];
  }
  namedParameters(prefix = '') {
    return [[`${prefix}gamma`, this.gamma], [`${prefix}beta`, this.beta]];
  }
  forward(input) {
    const mean = input.meanAxis(1);
    const centered = input.sub(mean);
    const variance = centered.square().meanAxis(1);
    const denom = variance.add(Tensor.constantScalar(this.eps)).sqrt();
    const normalized = centered.div(denom);
    return normalized.mul(this.gamma).add(this.beta);
  }
}
export class BatchNorm1d extends Module {
  constructor(features, options = {}) {
    super();
    this.features = features;
    this.eps = options.eps ?? 1e-5;
    this.momentum = options.momentum ?? 0.1;
    this.gamma = Tensor.ones([1, features]);
    this.beta = Tensor.zeros([1, features]);
    this.runningMean = new Float64Array(features);
    this.runningVar = new Float64Array(features).fill(1);
    this.batchesSeen = 0;
  }
  parameters() {
    return [this.gamma, this.beta];
  }
  namedParameters(prefix = '') {
    return [[`${prefix}gamma`, this.gamma], [`${prefix}beta`, this.beta]];
  }
  forward(input) {
    if (this.training && input.rows > 1) {
      const mean = input.meanAxis(0);
      const centered = input.sub(mean);
      const variance = centered.square().meanAxis(0);
      for (let i = 0; i < this.features; i++) {
        this.runningMean[i] = (1 - this.momentum) * this.runningMean[i] + this.momentum * mean.data[i];
        this.runningVar[i] = (1 - this.momentum) * this.runningVar[i] + this.momentum * variance.data[i];
      }
      this.batchesSeen += 1;
      const denom = variance.add(Tensor.constantScalar(this.eps)).sqrt();
      return centered.div(denom).mul(this.gamma).add(this.beta);
    }
    const mean = Tensor.constant(Float64Array.from(this.runningMean), [1, this.features]);
    const denomData = new Float64Array(this.features);
    for (let i = 0; i < this.features; i++) denomData[i] = Math.sqrt(this.runningVar[i] + this.eps);
    const denom = Tensor.constant(denomData, [1, this.features]);
    return input.sub(mean).div(denom).mul(this.gamma).add(this.beta);
  }
  resetRunningStats() {
    this.runningMean.fill(0);
    this.runningVar.fill(1);
    this.batchesSeen = 0;
  }
}
export class Embedding extends Module {
  constructor(numEmbeddings, embeddingDim, rng = new Rng(3)) {
    super();
    this.numEmbeddings = numEmbeddings;
    this.embeddingDim = embeddingDim;
    this.weight = Tensor.randn([numEmbeddings, embeddingDim], rng, 0.1);
  }
  parameters() {
    return [this.weight];
  }
  namedParameters(prefix = '') {
    return [[`${prefix}weight`, this.weight]];
  }
  forward(labels) {
    const rows = labels.length;
    const oneHot = new Float64Array(rows * this.numEmbeddings);
    labels.forEach((label, row) => {
      if (label < 0 || label >= this.numEmbeddings) throw new RangeError('embedding label range');
      oneHot[row * this.numEmbeddings + label] = 1;
    });
    return Tensor.constant(oneHot, [rows, this.numEmbeddings]).matmul(this.weight);
  }
  lookup(label) {
    return Array.from(this.weight.data.slice(
      label * this.embeddingDim,
      (label + 1) * this.embeddingDim,
    ));
  }
}
export class FiLM extends Module {
  constructor(conditionDim, features, rng = new Rng(5)) {
    super();
    this.features = features;
    this.toGamma = new Linear(conditionDim, features, { rng, init: 'small' });
    this.toBeta = new Linear(conditionDim, features, { rng, init: 'small' });
  }
  children() {
    return [this.toGamma, this.toBeta];
  }
  parameters() {
    return [...this.toGamma.parameters(), ...this.toBeta.parameters()];
  }
  namedParameters(prefix = '') {
    return [
      ...this.toGamma.namedParameters(`${prefix}gamma.`),
      ...this.toBeta.namedParameters(`${prefix}beta.`),
    ];
  }
  forward(input, condition) {
    const gamma = this.toGamma.forward(condition).tanh();
    const beta = this.toBeta.forward(condition);
    return input.mul(gamma.add(Tensor.constantScalar(1))).add(beta);
  }
}
export class ResidualBlock extends Module {
  constructor(features, options = {}) {
    super();
    const rng = options.rng || new Rng(11);
    this.first = new Linear(features, features, { rng });
    this.second = new Linear(features, features, { rng, init: 'small' });
    this.activation = options.activation || 'leakyRelu';
    this.scale = options.scale ?? 0.5;
    this.norm = options.norm ? new LayerNorm(features) : null;
  }
  children() {
    return this.norm ? [this.first, this.second, this.norm] : [this.first, this.second];
  }
  parameters() {
    const out = [...this.first.parameters(), ...this.second.parameters()];
    if (this.norm) out.push(...this.norm.parameters());
    return out;
  }
  namedParameters(prefix = '') {
    const out = [
      ...this.first.namedParameters(`${prefix}first.`),
      ...this.second.namedParameters(`${prefix}second.`),
    ];
    if (this.norm) out.push(...this.norm.namedParameters(`${prefix}norm.`));
    return out;
  }
  forward(input) {
    let hidden = this.norm ? this.norm.forward(input) : input;
    hidden = applyActivation(this.first.forward(hidden), this.activation);
    hidden = this.second.forward(hidden);
    return input.add(hidden.scale(this.scale));
  }
}
export class SpectralNormLinear extends Module {
  constructor(inFeatures, outFeatures, options = {}) {
    super();
    this.linear = new Linear(inFeatures, outFeatures, options);
    this.u = new Float64Array(outFeatures);
    this.v = new Float64Array(inFeatures);
    const rng = options.rng || new Rng(13);
    for (let i = 0; i < outFeatures; i++) this.u[i] = rng.gaussian();
    this.normalizeVector(this.u);
    this.sigma = 1;
    this.powerIterations = options.powerIterations ?? 1;
  }
  normalizeVector(vec) {
    let norm = 0;
    for (const value of vec) norm += value * value;
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < vec.length; i++) vec[i] /= norm;
    return vec;
  }
  children() {
    return [this.linear];
  }
  parameters() {
    return this.linear.parameters();
  }
  namedParameters(prefix = '') {
    return this.linear.namedParameters(prefix);
  }
  updateSigma() {
    const { weight } = this.linear;
    const [rows, cols] = weight.shape;
    for (let iter = 0; iter < this.powerIterations; iter++) {
      this.v.fill(0);
      for (let r = 0; r < rows; r++) {
        let sum = 0;
        for (let c = 0; c < cols; c++) sum += weight.data[r * cols + c] * this.u[c];
        this.v[r] = sum;
      }
      this.normalizeVector(this.v);
      this.u.fill(0);
      for (let c = 0; c < cols; c++) {
        let sum = 0;
        for (let r = 0; r < rows; r++) sum += weight.data[r * cols + c] * this.v[r];
        this.u[c] = sum;
      }
      this.normalizeVector(this.u);
    }
    let sigma = 0;
    for (let r = 0; r < rows; r++) {
      let rowDot = 0;
      for (let c = 0; c < cols; c++) rowDot += weight.data[r * cols + c] * this.u[c];
      sigma += this.v[r] * rowDot;
    }
    this.sigma = Math.abs(sigma) || 1;
    return this.sigma;
  }
  forward(input) {
    if (this.training) this.updateSigma();
    const scaledWeight = this.linear.weight.scale(1 / this.sigma);
    const projected = input.matmul(scaledWeight);
    return this.linear.bias ? projected.add(this.linear.bias) : projected;
  }
}
export class WeightNormLinear extends Module {
  constructor(inFeatures, outFeatures, options = {}) {
    super();
    const rng = options.rng || new Rng(17);
    this.v = new Tensor(initWeightData(inFeatures, outFeatures, rng, 'xavier'), [
      inFeatures,
      outFeatures,
    ]);
    this.g = Tensor.ones([1, outFeatures]);
    this.bias = Tensor.zeros([1, outFeatures]);
    this.inFeatures = inFeatures;
    this.outFeatures = outFeatures;
  }
  parameters() {
    return [this.v, this.g, this.bias];
  }
  namedParameters(prefix = '') {
    return [[`${prefix}v`, this.v], [`${prefix}g`, this.g], [`${prefix}bias`, this.bias]];
  }
  effectiveWeight() {
    const norms = this.v.square().sumAxis(0).sqrt().add(Tensor.constantScalar(1e-8));
    return this.v.div(norms).mul(this.g);
  }
  forward(input) {
    return input.matmul(this.effectiveWeight()).add(this.bias);
  }
}
export class Conv2dLite extends Module {
  constructor(options) {
    super();
    this.inChannels = options.inChannels;
    this.outChannels = options.outChannels;
    this.height = options.height;
    this.width = options.width;
    this.kernel = options.kernel ?? 3;
    this.stride = options.stride ?? 1;
    this.padding = options.padding ?? 0;
    this.outHeight = Math.floor((this.height + 2 * this.padding - this.kernel) / this.stride) + 1;
    this.outWidth = Math.floor((this.width + 2 * this.padding - this.kernel) / this.stride) + 1;
    if (this.outHeight <= 0 || this.outWidth <= 0) throw new RangeError('conv output empty');
    const rng = options.rng || new Rng(19);
    const fanIn = this.inChannels * this.kernel * this.kernel;
    this.weight = Tensor.randn([fanIn, this.outChannels], rng, Math.sqrt(2 / fanIn));
    this.bias = Tensor.zeros([1, this.outChannels]);
    this.selection = this.buildSelection();
    this.permutation = this.buildPermutation();
  }
  inputSize() {
    return this.inChannels * this.height * this.width;
  }
  outputSize() {
    return this.outChannels * this.outHeight * this.outWidth;
  }
  buildSelection() {
    const patches = this.outHeight * this.outWidth;
    const fanIn = this.inChannels * this.kernel * this.kernel;
    const data = new Float64Array(this.inputSize() * patches * fanIn);
    for (let oy = 0; oy < this.outHeight; oy++) {
      for (let ox = 0; ox < this.outWidth; ox++) {
        const patch = oy * this.outWidth + ox;
        for (let channel = 0; channel < this.inChannels; channel++) {
          for (let ky = 0; ky < this.kernel; ky++) {
            for (let kx = 0; kx < this.kernel; kx++) {
              const iy = oy * this.stride + ky - this.padding;
              const ix = ox * this.stride + kx - this.padding;
              if (iy < 0 || iy >= this.height || ix < 0 || ix >= this.width) continue;
              const inputIndex = channel * this.height * this.width + iy * this.width + ix;
              const kernelIndex = channel * this.kernel * this.kernel + ky * this.kernel + kx;
              data[inputIndex * patches * fanIn + patch * fanIn + kernelIndex] = 1;
            }
          }
        }
      }
    }
    return Tensor.constant(data, [this.inputSize(), patches * fanIn]);
  }
  buildPermutation() {
    const patches = this.outHeight * this.outWidth;
    const size = patches * this.outChannels;
    const data = new Float64Array(size * size);
    for (let patch = 0; patch < patches; patch++) {
      for (let channel = 0; channel < this.outChannels; channel++) {
        const from = patch * this.outChannels + channel;
        const to = channel * patches + patch;
        data[from * size + to] = 1;
      }
    }
    return Tensor.constant(data, [size, size]);
  }
  parameters() {
    return [this.weight, this.bias];
  }
  namedParameters(prefix = '') {
    return [[`${prefix}weight`, this.weight], [`${prefix}bias`, this.bias]];
  }
  forward(input) {
    if (input.cols !== this.inputSize()) throw new RangeError('conv input size mismatch');
    const batch = input.rows;
    const patches = this.outHeight * this.outWidth;
    const fanIn = this.inChannels * this.kernel * this.kernel;
    const unfolded = input.matmul(this.selection);
    const patchRows = unfolded.reshape([batch * patches, fanIn]);
    const filtered = patchRows.matmul(this.weight).add(this.bias);
    const spatialMajor = filtered.reshape([batch, patches * this.outChannels]);
    return spatialMajor.matmul(this.permutation);
  }
}
export class UpsampleNearest extends Module {
  constructor(channels, height, width, factor = 2) {
    super();
    this.channels = channels;
    this.height = height;
    this.width = width;
    this.factor = factor;
    this.outHeight = height * factor;
    this.outWidth = width * factor;
    this.selection = this.buildSelection();
  }
  inputSize() {
    return this.channels * this.height * this.width;
  }
  outputSize() {
    return this.channels * this.outHeight * this.outWidth;
  }
  buildSelection() {
    const data = new Float64Array(this.inputSize() * this.outputSize());
    for (let channel = 0; channel < this.channels; channel++) {
      for (let y = 0; y < this.outHeight; y++) {
        for (let x = 0; x < this.outWidth; x++) {
          const sourceY = Math.floor(y / this.factor);
          const sourceX = Math.floor(x / this.factor);
          const inputIndex = channel * this.height * this.width + sourceY * this.width + sourceX;
          const outputIndex = channel * this.outHeight * this.outWidth + y * this.outWidth + x;
          data[inputIndex * this.outputSize() + outputIndex] = 1;
        }
      }
    }
    return Tensor.constant(data, [this.inputSize(), this.outputSize()]);
  }
  forward(input) {
    if (input.cols !== this.inputSize()) throw new RangeError('upsample input mismatch');
    return input.matmul(this.selection);
  }
}
export class AvgPoolLite extends Module {
  constructor(channels, height, width, kernel = 2) {
    super();
    this.channels = channels;
    this.height = height;
    this.width = width;
    this.kernel = kernel;
    this.outHeight = Math.floor(height / kernel);
    this.outWidth = Math.floor(width / kernel);
    const inputSize = channels * height * width;
    const outputSize = channels * this.outHeight * this.outWidth;
    const data = new Float64Array(inputSize * outputSize);
    for (let channel = 0; channel < channels; channel++) {
      for (let oy = 0; oy < this.outHeight; oy++) {
        for (let ox = 0; ox < this.outWidth; ox++) {
          const outIndex = channel * this.outHeight * this.outWidth + oy * this.outWidth + ox;
          for (let ky = 0; ky < kernel; ky++) {
            for (let kx = 0; kx < kernel; kx++) {
              const iy = oy * kernel + ky;
              const ix = ox * kernel + kx;
              const inIndex = channel * height * width + iy * width + ix;
              data[inIndex * outputSize + outIndex] = 1 / (kernel * kernel);
            }
          }
        }
      }
    }
    this.selection = Tensor.constant(data, [inputSize, outputSize]);
    this.outputSizeValue = outputSize;
  }
  forward(input) {
    return input.matmul(this.selection);
  }
}
