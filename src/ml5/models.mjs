import { Tensor } from './tensor.mjs';
import { Rng } from './rng.mjs';
import {
  Module, Linear, Activation, Sequential, Dropout, LayerNorm, BatchNorm1d,
  Embedding, FiLM, ResidualBlock, SpectralNormLinear, Conv2dLite, UpsampleNearest,
  applyActivation,
} from './layers.mjs';
import { sampleLatent } from './data.mjs';
function buildMlpTrunk(inputDim, hidden, options) {
  const rng = options.rng;
  const layers = [];
  let current = inputDim;
  for (const width of hidden) {
    if (options.spectralNorm) {
      layers.push(new SpectralNormLinear(current, width, { rng }));
    } else {
      layers.push(new Linear(current, width, { rng, init: options.init || 'xavier' }));
    }
    if (options.norm === 'layer') layers.push(new LayerNorm(width));
    if (options.norm === 'batch') layers.push(new BatchNorm1d(width));
    layers.push(new Activation(options.activation || 'leakyRelu', options.alpha ?? 0.2));
    if (options.dropout) layers.push(new Dropout(options.dropout, rng.fork('dropout')));
    if (options.residual) layers.push(new ResidualBlock(width, { rng }));
    current = width;
  }
  return { trunk: new Sequential(layers), outputDim: current };
}
export class MLPGenerator extends Module {
  constructor(options = {}) {
    super();
    this.latentDim = options.latentDim ?? 8;
    this.outputDim = options.outputDim ?? 2;
    this.hidden = options.hidden || [64, 64];
    this.outputActivation = options.outputActivation || 'identity';
    this.outputScale = options.outputScale ?? 1;
    const rng = options.rng || new Rng(71);
    const built = buildMlpTrunk(this.latentDim, this.hidden, {
      ...options,
      rng,
      activation: options.activation || 'relu',
    });
    this.trunk = built.trunk;
    this.head = new Linear(built.outputDim, this.outputDim, { rng, init: 'small' });
  }
  children() {
    return [this.trunk, this.head];
  }
  parameters() {
    return [...this.trunk.parameters(), ...this.head.parameters()];
  }
  namedParameters(prefix = '') {
    return [
      ...this.trunk.namedParameters(`${prefix}trunk.`),
      ...this.head.namedParameters(`${prefix}head.`),
    ];
  }
  forward(latent) {
    if (latent.cols !== this.latentDim) throw new RangeError('latent dim mismatch');
    const raw = this.head.forward(this.trunk.forward(latent));
    const activated = applyActivation(raw, this.outputActivation);
    return this.outputScale === 1 ? activated : activated.scale(this.outputScale);
  }
  sample(count, rng, distribution = 'normal') {
    const latent = sampleLatent(count, this.latentDim, rng, distribution);
    return this.forward(latent);
  }
  sampleRows(count, rng, distribution = 'normal') {
    return this.sample(count, rng, distribution).toArray();
  }
}
export class MLPDiscriminator extends Module {
  constructor(options = {}) {
    super();
    this.inputDim = options.inputDim ?? 2;
    this.hidden = options.hidden || [64, 64];
    const rng = options.rng || new Rng(73);
    const built = buildMlpTrunk(this.inputDim, this.hidden, {
      ...options,
      rng,
      activation: options.activation || 'leakyRelu',
    });
    this.trunk = built.trunk;
    this.minibatchStd = options.minibatchStd ?? false;
    this.featureDim = built.outputDim + (this.minibatchStd ? 1 : 0);
    this.head = new Linear(this.featureDim, 1, { rng, init: 'small' });
  }
  children() {
    return [this.trunk, this.head];
  }
  parameters() {
    return [...this.trunk.parameters(), ...this.head.parameters()];
  }
  namedParameters(prefix = '') {
    return [
      ...this.trunk.namedParameters(`${prefix}trunk.`),
      ...this.head.namedParameters(`${prefix}head.`),
    ];
  }
  features(input) {
    if (input.cols !== this.inputDim) throw new RangeError('discriminator input mismatch');
    const hidden = this.trunk.forward(input);
    if (!this.minibatchStd) return hidden;
    const mean = hidden.meanAxis(0);
    const variance = hidden.sub(mean).square().meanAxis(0);
    const stdFeature = variance.add(Tensor.constantScalar(1e-8)).sqrt().meanAll();
    const column = stdFeature.reshape([1, 1]).broadcastTo([input.rows, 1]);
    return hidden.concatCols(column);
  }
  forward(input) {
    return this.head.forward(this.features(input));
  }
  probability(input) {
    return this.forward(input).sigmoid();
  }
}
export class ConditionalGenerator extends Module {
  constructor(options = {}) {
    super();
    this.latentDim = options.latentDim ?? 8;
    this.outputDim = options.outputDim ?? 2;
    this.classes = options.classes ?? 8;
    this.embeddingDim = options.embeddingDim ?? 8;
    this.hidden = options.hidden || [64, 64];
    this.outputActivation = options.outputActivation || 'identity';
    this.outputScale = options.outputScale ?? 1;
    this.useFiLM = options.film ?? false;
    const rng = options.rng || new Rng(79);
    this.embedding = new Embedding(this.classes, this.embeddingDim, rng);
    const inputDim = this.latentDim + (this.useFiLM ? 0 : this.embeddingDim);
    const built = buildMlpTrunk(inputDim, this.hidden, {
      ...options,
      rng,
      activation: options.activation || 'relu',
    });
    this.trunk = built.trunk;
    this.film = this.useFiLM
      ? new FiLM(this.embeddingDim, built.outputDim, rng)
      : null;
    this.head = new Linear(built.outputDim, this.outputDim, { rng, init: 'small' });
  }
  children() {
    const out = [this.embedding, this.trunk, this.head];
    if (this.film) out.push(this.film);
    return out;
  }
  parameters() {
    const out = [
      ...this.embedding.parameters(),
      ...this.trunk.parameters(),
      ...this.head.parameters(),
    ];
    if (this.film) out.push(...this.film.parameters());
    return out;
  }
  namedParameters(prefix = '') {
    const out = [
      ...this.embedding.namedParameters(`${prefix}embedding.`),
      ...this.trunk.namedParameters(`${prefix}trunk.`),
      ...this.head.namedParameters(`${prefix}head.`),
    ];
    if (this.film) out.push(...this.film.namedParameters(`${prefix}film.`));
    return out;
  }
  forward(latent, labels) {
    if (!labels) throw new Error('conditional generator needs labels');
    const condition = this.embedding.forward(labels);
    let hidden;
    if (this.useFiLM) {
      hidden = this.trunk.forward(latent);
      hidden = this.film.forward(hidden, condition);
    } else {
      hidden = this.trunk.forward(latent.concatCols(condition));
    }
    const raw = this.head.forward(hidden);
    const activated = applyActivation(raw, this.outputActivation);
    return this.outputScale === 1 ? activated : activated.scale(this.outputScale);
  }
  sample(count, rng, labels = null) {
    const latent = sampleLatent(count, this.latentDim, rng);
    const chosen = labels || Array.from({ length: count }, () => rng.integer(0, this.classes));
    return { samples: this.forward(latent, chosen), labels: chosen, latent };
  }
}
export class ConditionalDiscriminator extends Module {
  constructor(options = {}) {
    super();
    this.inputDim = options.inputDim ?? 2;
    this.classes = options.classes ?? 8;
    this.embeddingDim = options.embeddingDim ?? 8;
    this.hidden = options.hidden || [64, 64];
    this.projection = options.projection ?? true;
    const rng = options.rng || new Rng(83);
    const inputDim = this.inputDim + (this.projection ? 0 : this.embeddingDim);
    const built = buildMlpTrunk(inputDim, this.hidden, {
      ...options,
      rng,
      activation: options.activation || 'leakyRelu',
    });
    this.trunk = built.trunk;
    this.featureDim = built.outputDim;
    this.head = new Linear(built.outputDim, 1, { rng, init: 'small' });
    this.embedding = new Embedding(
      this.classes,
      this.projection ? built.outputDim : this.embeddingDim,
      rng,
    );
  }
  children() {
    return [this.trunk, this.head, this.embedding];
  }
  parameters() {
    return [
      ...this.trunk.parameters(),
      ...this.head.parameters(),
      ...this.embedding.parameters(),
    ];
  }
  namedParameters(prefix = '') {
    return [
      ...this.trunk.namedParameters(`${prefix}trunk.`),
      ...this.head.namedParameters(`${prefix}head.`),
      ...this.embedding.namedParameters(`${prefix}embedding.`),
    ];
  }
  features(input, labels) {
    if (this.projection) return this.trunk.forward(input);
    return this.trunk.forward(input.concatCols(this.embedding.forward(labels)));
  }
  forward(input, labels) {
    if (!labels) throw new Error('conditional discriminator needs labels');
    const features = this.features(input, labels);
    const base = this.head.forward(features);
    if (!this.projection) return base;
    const condition = this.embedding.forward(labels);
    const projectionTerm = features.mul(condition).sumAxis(1).scale(1 / Math.sqrt(this.featureDim));
    return base.add(projectionTerm);
  }
  probability(input, labels) {
    return this.forward(input, labels).sigmoid();
  }
}
export class ConvGenerator8x8 extends Module {
  constructor(options = {}) {
    super();
    this.latentDim = options.latentDim ?? 16;
    this.classes = options.classes ?? 0;
    this.embeddingDim = options.embeddingDim ?? 8;
    const rng = options.rng || new Rng(89);
    this.embedding = this.classes ? new Embedding(this.classes, this.embeddingDim, rng) : null;
    const inputDim = this.latentDim + (this.classes ? this.embeddingDim : 0);
    this.projection = new Linear(inputDim, 16 * 2 * 2, { rng });
    this.norm1 = new LayerNorm(16 * 2 * 2);
    this.up1 = new UpsampleNearest(16, 2, 2, 2);
    this.conv1 = new Conv2dLite({
      inChannels: 16, outChannels: 8, height: 4, width: 4, kernel: 3, padding: 1, rng,
    });
    this.up2 = new UpsampleNearest(8, 4, 4, 2);
    this.conv2 = new Conv2dLite({
      inChannels: 8, outChannels: 4, height: 8, width: 8, kernel: 3, padding: 1, rng,
    });
    this.convOut = new Conv2dLite({
      inChannels: 4, outChannels: 1, height: 8, width: 8, kernel: 3, padding: 1, rng,
    });
    this.outputDim = 64;
  }
  children() {
    const out = [this.projection, this.norm1, this.conv1, this.conv2, this.convOut];
    if (this.embedding) out.push(this.embedding);
    return out;
  }
  parameters() {
    const out = [
      ...this.projection.parameters(),
      ...this.norm1.parameters(),
      ...this.conv1.parameters(),
      ...this.conv2.parameters(),
      ...this.convOut.parameters(),
    ];
    if (this.embedding) out.push(...this.embedding.parameters());
    return out;
  }
  namedParameters(prefix = '') {
    const out = [
      ...this.projection.namedParameters(`${prefix}projection.`),
      ...this.norm1.namedParameters(`${prefix}norm1.`),
      ...this.conv1.namedParameters(`${prefix}conv1.`),
      ...this.conv2.namedParameters(`${prefix}conv2.`),
      ...this.convOut.namedParameters(`${prefix}convOut.`),
    ];
    if (this.embedding) out.push(...this.embedding.namedParameters(`${prefix}embedding.`));
    return out;
  }
  forward(latent, labels = null) {
    let input = latent;
    if (this.embedding) {
      if (!labels) throw new Error('conditional conv generator needs labels');
      input = latent.concatCols(this.embedding.forward(labels));
    }
    let hidden = this.projection.forward(input);
    hidden = this.norm1.forward(hidden).relu();
    hidden = this.up1.forward(hidden);
    hidden = this.conv1.forward(hidden).relu();
    hidden = this.up2.forward(hidden);
    hidden = this.conv2.forward(hidden).relu();
    return this.convOut.forward(hidden).tanh();
  }
  sample(count, rng, labels = null) {
    const latent = sampleLatent(count, this.latentDim, rng);
    return this.forward(latent, labels);
  }
}
export class ConvDiscriminator8x8 extends Module {
  constructor(options = {}) {
    super();
    this.classes = options.classes ?? 0;
    this.embeddingDim = options.embeddingDim ?? 8;
    const rng = options.rng || new Rng(97);
    this.conv1 = new Conv2dLite({
      inChannels: 1, outChannels: 8, height: 8, width: 8, kernel: 3, stride: 2, padding: 1, rng,
    });
    this.conv2 = new Conv2dLite({
      inChannels: 8, outChannels: 16, height: 4, width: 4, kernel: 3, stride: 2, padding: 1, rng,
    });
    this.conv3 = new Conv2dLite({
      inChannels: 16, outChannels: 16, height: 2, width: 2, kernel: 3, stride: 1, padding: 1, rng,
    });
    this.featureDim = 16 * 2 * 2;
    this.head = new Linear(this.featureDim, 1, { rng, init: 'small' });
    this.embedding = this.classes ? new Embedding(this.classes, this.featureDim, rng) : null;
    this.inputDim = 64;
  }
  children() {
    const out = [this.conv1, this.conv2, this.conv3, this.head];
    if (this.embedding) out.push(this.embedding);
    return out;
  }
  parameters() {
    const out = [
      ...this.conv1.parameters(),
      ...this.conv2.parameters(),
      ...this.conv3.parameters(),
      ...this.head.parameters(),
    ];
    if (this.embedding) out.push(...this.embedding.parameters());
    return out;
  }
  namedParameters(prefix = '') {
    const out = [
      ...this.conv1.namedParameters(`${prefix}conv1.`),
      ...this.conv2.namedParameters(`${prefix}conv2.`),
      ...this.conv3.namedParameters(`${prefix}conv3.`),
      ...this.head.namedParameters(`${prefix}head.`),
    ];
    if (this.embedding) out.push(...this.embedding.namedParameters(`${prefix}embedding.`));
    return out;
  }
  features(input) {
    if (input.cols !== 64) throw new RangeError('conv discriminator needs 64 inputs');
    let hidden = this.conv1.forward(input).leakyRelu(0.2);
    hidden = this.conv2.forward(hidden).leakyRelu(0.2);
    hidden = this.conv3.forward(hidden).leakyRelu(0.2);
    return hidden;
  }
  forward(input, labels = null) {
    const features = this.features(input);
    const base = this.head.forward(features);
    if (!this.embedding) return base;
    if (!labels) throw new Error('conditional conv discriminator needs labels');
    const condition = this.embedding.forward(labels);
    const term = features.mul(condition).sumAxis(1).scale(1 / Math.sqrt(this.featureDim));
    return base.add(term);
  }
  probability(input, labels = null) {
    return this.forward(input, labels).sigmoid();
  }
}
export function buildMlpGan(options = {}) {
  const rng = options.rng || new Rng(options.seed ?? 101);
  const generator = new MLPGenerator({ ...options, rng: rng.fork('generator') });
  const discriminator = new MLPDiscriminator({
    inputDim: options.outputDim ?? 2,
    hidden: options.discriminatorHidden || options.hidden,
    rng: rng.fork('discriminator'),
    spectralNorm: options.spectralNorm,
    norm: options.discriminatorNorm,
    dropout: options.dropout,
    minibatchStd: options.minibatchStd,
  });
  return { generator, discriminator };
}
export function buildConditionalGan(options = {}) {
  const rng = options.rng || new Rng(options.seed ?? 103);
  const generator = new ConditionalGenerator({ ...options, rng: rng.fork('cgenerator') });
  const discriminator = new ConditionalDiscriminator({
    inputDim: options.outputDim ?? 2,
    classes: options.classes,
    hidden: options.discriminatorHidden || options.hidden,
    rng: rng.fork('cdiscriminator'),
  });
  return { generator, discriminator };
}
export function buildConvGan8x8(options = {}) {
  const rng = options.rng || new Rng(options.seed ?? 107);
  const generator = new ConvGenerator8x8({ ...options, rng: rng.fork('conv-g') });
  const discriminator = new ConvDiscriminator8x8({
    classes: options.classes,
    rng: rng.fork('conv-d'),
  });
  return { generator, discriminator };
}
export function modelSummary(model) {
  const named = model.namedParameters();
  return {
    name: model.constructor.name,
    parameterCount: model.parameterCount(),
    tensors: named.map(([name, param]) => {
      return { name, shape: [...param.shape], size: param.size, norm: param.norm() };
    }),
  };
}
export function reinitialize(model, rng, scale = 1) {
  for (const param of model.parameters()) {
    const fanIn = param.shape.length === 2 ? param.shape[0] : param.size;
    const std = Math.sqrt(2 / Math.max(1, fanIn)) * scale;
    const isBiasLike = param.shape.length === 2 && param.shape[0] === 1;
    for (let i = 0; i < param.size; i++) {
      param.data[i] = isBiasLike ? 0 : rng.gaussian(0, std);
    }
  }
  return model;
}
export { Tensor };
