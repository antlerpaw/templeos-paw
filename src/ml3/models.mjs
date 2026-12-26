import { SeededRNG } from "./rng.mjs";
import { sinusoidalBatch } from "./embeddings.mjs";
import {
  Variable,
  activation,
  add,
  addBias,
  addChannelBias,
  concatChannels,
  concatCols,
  conv2dVar,
  embeddingLookup,
  layerNorm,
  matmul,
  scale,
  upsampleNearestVar,
  zeroGrads,
} from "./autograd.mjs";
export function xavierStd(fanIn, fanOut) {
  return Math.sqrt(2 / (fanIn + fanOut));
}
export function heStd(fanIn) {
  return Math.sqrt(2 / fanIn);
}
export function initWeight(rows, cols, rng, kind = "xavier") {
  const data = new Float64Array(rows * cols);
  const std = kind === "he" ? heStd(rows) : xavierStd(rows, cols);
  rng.fillGaussian(data, 0, std);
  return new Variable(data, [rows, cols], { requiresGrad: true });
}
export function initConvWeight(outChannels, inChannels, kernel, rng, scaleFactor = 1) {
  const fanIn = inChannels * kernel * kernel;
  const fanOut = outChannels * kernel * kernel;
  const data = new Float64Array(outChannels * inChannels * kernel * kernel);
  rng.fillGaussian(data, 0, xavierStd(fanIn, fanOut) * scaleFactor);
  return new Variable(data, [outChannels, inChannels, kernel, kernel], { requiresGrad: true });
}
export function initBias(size) {
  return new Variable(new Float64Array(size), [size], { requiresGrad: true });
}
export class Linear {
  constructor(inFeatures, outFeatures, rng, options = {}) {
    this.inFeatures = inFeatures;
    this.outFeatures = outFeatures;
    this.weight = initWeight(inFeatures, outFeatures, rng, options.init ?? "xavier");
    if (options.smallOutput) {
      for (let i = 0; i < this.weight.data.length; i++) {
        this.weight.data[i] *= 0.1;
      }
    }
    this.bias = options.bias === false ? null : initBias(outFeatures);
    this.name = options.name ?? "linear";
  }
  params() {
    return this.bias ? [this.weight, this.bias] : [this.weight];
  }
  namedParams(prefix = this.name) {
    const entries = [[`${prefix}.weight`, this.weight]];
    if (this.bias) {
      entries.push([`${prefix}.bias`, this.bias]);
    }
    return entries;
  }
  forward(input) {
    const projected = matmul(input, this.weight);
    return this.bias ? addBias(projected, this.bias) : projected;
  }
}
export class ConvLayer {
  constructor(inChannels, outChannels, kernel, rng, options = {}) {
    this.inChannels = inChannels;
    this.outChannels = outChannels;
    this.kernel = kernel;
    this.stride = options.stride ?? 1;
    this.padding = options.padding ?? Math.floor(kernel / 2);
    this.weight = initConvWeight(outChannels, inChannels, kernel, rng, options.scaleFactor ?? 1);
    this.bias = initBias(outChannels);
    this.name = options.name ?? "conv";
  }
  params() {
    return [this.weight, this.bias];
  }
  namedParams(prefix = this.name) {
    return [
      [`${prefix}.weight`, this.weight],
      [`${prefix}.bias`, this.bias],
    ];
  }
  forward(input) {
    return conv2dVar(input, this.weight, this.bias, {
      stride: this.stride,
      padding: this.padding,
    });
  }
}
export class TimeConditioner {
  constructor(timeDim, hiddenDim, rng, name = "time") {
    this.timeDim = timeDim;
    this.hiddenDim = hiddenDim;
    this.first = new Linear(timeDim, hiddenDim, rng, { name: `${name}.first` });
    this.second = new Linear(hiddenDim, hiddenDim, rng, { name: `${name}.second` });
    this.name = name;
  }
  params() {
    return [...this.first.params(), ...this.second.params()];
  }
  namedParams(prefix = this.name) {
    return [
      ...this.first.namedParams(`${prefix}.first`),
      ...this.second.namedParams(`${prefix}.second`),
    ];
  }
  forward(timesteps) {
    const raw = sinusoidalBatch(timesteps, this.timeDim);
    const input = Variable.constant(raw, [timesteps.length, this.timeDim]);
    const hidden = activation(this.first.forward(input), "silu");
    return this.second.forward(hidden);
  }
}
export class MLPDenoiser {
  constructor(options = {}) {
    this.kind = "mlp";
    this.inputDim = options.inputDim ?? 2;
    this.hiddenDim = options.hiddenDim ?? 128;
    this.depth = options.depth ?? 3;
    this.timeDim = options.timeDim ?? 32;
    this.numClasses = options.numClasses ?? 0;
    this.classDim = options.classDim ?? (this.numClasses > 0 ? 16 : 0);
    this.activationName = options.activation ?? "silu";
    this.useLayerNorm = options.layerNorm ?? true;
    this.config = {
      kind: this.kind,
      inputDim: this.inputDim,
      hiddenDim: this.hiddenDim,
      depth: this.depth,
      timeDim: this.timeDim,
      numClasses: this.numClasses,
      classDim: this.classDim,
      activation: this.activationName,
      layerNorm: this.useLayerNorm,
    };
    const rng = options.rng ?? new SeededRNG(options.seed ?? 42);
    this.timeConditioner = new TimeConditioner(this.timeDim, this.hiddenDim, rng, "time");
    if (this.numClasses > 0) {
      const table = new Float64Array((this.numClasses + 1) * this.classDim);
      rng.fillGaussian(table, 0, 0.5);
      this.classEmbedding = new Variable(table, [this.numClasses + 1, this.classDim], {
        requiresGrad: true,
        name: "classEmbedding",
      });
      this.classProjector = new Linear(this.classDim, this.hiddenDim, rng, { name: "classProjector" });
    } else {
      this.classEmbedding = null;
      this.classProjector = null;
    }
    this.inputLayer = new Linear(this.inputDim, this.hiddenDim, rng, { name: "input" });
    this.hiddenLayers = [];
    this.normGammas = [];
    this.normBetas = [];
    for (let i = 0; i < this.depth; i++) {
      this.hiddenLayers.push(new Linear(this.hiddenDim, this.hiddenDim, rng, { name: `hidden${i}` }));
      const gamma = new Variable(new Float64Array(this.hiddenDim).fill(1), [this.hiddenDim], {
        requiresGrad: true,
      });
      const beta = initBias(this.hiddenDim);
      this.normGammas.push(gamma);
      this.normBetas.push(beta);
    }
    this.outputLayer = new Linear(this.hiddenDim, this.inputDim, rng, {
      name: "output",
      smallOutput: true,
    });
  }
  nullLabel() {
    return this.numClasses;
  }
  namedParams() {
    const entries = [];
    entries.push(...this.timeConditioner.namedParams("time"));
    if (this.classEmbedding) {
      entries.push(["classEmbedding", this.classEmbedding]);
      entries.push(...this.classProjector.namedParams("classProjector"));
    }
    entries.push(...this.inputLayer.namedParams("input"));
    for (let i = 0; i < this.hiddenLayers.length; i++) {
      entries.push(...this.hiddenLayers[i].namedParams(`hidden${i}`));
      entries.push([`norm${i}.gamma`, this.normGammas[i]]);
      entries.push([`norm${i}.beta`, this.normBetas[i]]);
    }
    entries.push(...this.outputLayer.namedParams("output"));
    return entries;
  }
  params() {
    return this.namedParams().map((entry) => entry[1]);
  }
  countParams() {
    let total = 0;
    for (const param of this.params()) {
      total += param.size;
    }
    return total;
  }
  zeroGrad() {
    zeroGrads(this.params());
  }
  forward(x, timesteps, labels = null) {
    if (x.rank !== 2 || x.shape[1] !== this.inputDim) {
      throw new RangeError(`MLPDenoiser expects [N, ${this.inputDim}]`);
    }
    const batchSize = x.shape[0];
    if (timesteps.length !== batchSize) {
      throw new RangeError("timesteps length must match batch");
    }
    let hidden = this.inputLayer.forward(x);
    const timeHidden = this.timeConditioner.forward(timesteps);
    hidden = add(hidden, timeHidden);
    if (this.numClasses > 0) {
      const effectiveLabels = labels ?? new Int32Array(batchSize).fill(this.nullLabel());
      const embedded = embeddingLookup(this.classEmbedding, effectiveLabels);
      const projected = this.classProjector.forward(embedded);
      hidden = add(hidden, projected);
    }
    hidden = activation(hidden, this.activationName);
    for (let i = 0; i < this.hiddenLayers.length; i++) {
      let block = this.hiddenLayers[i].forward(hidden);
      if (this.useLayerNorm) {
        block = layerNorm(block, this.normGammas[i], this.normBetas[i]);
      }
      block = activation(block, this.activationName);
      hidden = add(hidden, scale(block, 0.7));
    }
    return this.outputLayer.forward(hidden);
  }
  predictArray(xFlat, batchSize, timesteps, labels = null) {
    const x = Variable.constant(Float64Array.from(xFlat), [batchSize, this.inputDim]);
    const output = this.forward(x, timesteps, labels);
    return Float64Array.from(output.data);
  }
  weightsMap() {
    const map = {};
    for (const [name, param] of this.namedParams()) {
      map[name] = { shape: Array.from(param.shape), data: Array.from(param.data) };
    }
    return map;
  }
  setWeightsMap(map) {
    for (const [name, param] of this.namedParams()) {
      const entry = map[name];
      if (!entry) {
        throw new RangeError(`missing weight ${name}`);
      }
      if (entry.data.length !== param.size) {
        throw new RangeError(`weight ${name} size mismatch`);
      }
      param.data.set(entry.data);
      param.zeroGrad();
    }
    return this;
  }
}
export class ResidualConvBlock {
  constructor(inChannels, outChannels, timeHiddenDim, rng, options = {}) {
    this.inChannels = inChannels;
    this.outChannels = outChannels;
    this.name = options.name ?? "block";
    this.conv1 = new ConvLayer(inChannels, outChannels, 3, rng, { name: `${this.name}.conv1` });
    this.conv2 = new ConvLayer(outChannels, outChannels, 3, rng, {
      name: `${this.name}.conv2`,
      scaleFactor: 0.7,
    });
    this.timeProjector = new Linear(timeHiddenDim, outChannels, rng, {
      name: `${this.name}.timeProjector`,
    });
    if (inChannels !== outChannels) {
      this.shortcut = new ConvLayer(inChannels, outChannels, 1, rng, {
        name: `${this.name}.shortcut`,
        padding: 0,
      });
    } else {
      this.shortcut = null;
    }
  }
  namedParams(prefix = this.name) {
    const entries = [];
    entries.push(...this.conv1.namedParams(`${prefix}.conv1`));
    entries.push(...this.conv2.namedParams(`${prefix}.conv2`));
    entries.push(...this.timeProjector.namedParams(`${prefix}.timeProjector`));
    if (this.shortcut) {
      entries.push(...this.shortcut.namedParams(`${prefix}.shortcut`));
    }
    return entries;
  }
  params() {
    return this.namedParams().map((entry) => entry[1]);
  }
  forward(input, timeHidden) {
    let hidden = activation(this.conv1.forward(input), "silu");
    const timeChannels = this.timeProjector.forward(timeHidden);
    hidden = addChannelBias(hidden, timeChannels);
    hidden = activation(hidden, "silu");
    hidden = this.conv2.forward(hidden);
    const residual = this.shortcut ? this.shortcut.forward(input) : input;
    return activation(add(hidden, residual), "silu");
  }
}
export class UNetLite {
  constructor(options = {}) {
    this.kind = "unet_lite";
    this.channels = options.channels ?? 1;
    this.baseChannels = options.baseChannels ?? 8;
    this.imageSize = options.imageSize ?? 8;
    this.timeDim = options.timeDim ?? 32;
    this.timeHiddenDim = options.timeHiddenDim ?? 32;
    this.numClasses = options.numClasses ?? 0;
    this.classDim = options.classDim ?? (this.numClasses > 0 ? 16 : 0);
    this.inputDim = this.channels * this.imageSize * this.imageSize;
    if (this.imageSize % 2 !== 0) {
      throw new RangeError("UNetLite imageSize must be even");
    }
    this.config = {
      kind: this.kind,
      channels: this.channels,
      baseChannels: this.baseChannels,
      imageSize: this.imageSize,
      timeDim: this.timeDim,
      timeHiddenDim: this.timeHiddenDim,
      numClasses: this.numClasses,
      classDim: this.classDim,
    };
    const rng = options.rng ?? new SeededRNG(options.seed ?? 123);
    const base = this.baseChannels;
    this.timeConditioner = new TimeConditioner(this.timeDim, this.timeHiddenDim, rng, "time");
    if (this.numClasses > 0) {
      const table = new Float64Array((this.numClasses + 1) * this.classDim);
      rng.fillGaussian(table, 0, 0.5);
      this.classEmbedding = new Variable(table, [this.numClasses + 1, this.classDim], {
        requiresGrad: true,
      });
      this.classProjector = new Linear(this.classDim, this.timeHiddenDim, rng, {
        name: "classProjector",
      });
    } else {
      this.classEmbedding = null;
      this.classProjector = null;
    }
    this.stem = new ConvLayer(this.channels, base, 3, rng, { name: "stem" });
    this.encoder = new ResidualConvBlock(base, base, this.timeHiddenDim, rng, { name: "encoder" });
    this.downsample = new ConvLayer(base, base * 2, 3, rng, {
      name: "downsample",
      stride: 2,
      padding: 1,
    });
    this.bottleneck = new ResidualConvBlock(base * 2, base * 2, this.timeHiddenDim, rng, {
      name: "bottleneck",
    });
    this.decoder = new ResidualConvBlock(base * 2 + base, base, this.timeHiddenDim, rng, {
      name: "decoder",
    });
    this.outputLayer = new ConvLayer(base, this.channels, 3, rng, {
      name: "output",
      scaleFactor: 0.3,
    });
  }
  nullLabel() {
    return this.numClasses;
  }
  namedParams() {
    const entries = [];
    entries.push(...this.timeConditioner.namedParams("time"));
    if (this.classEmbedding) {
      entries.push(["classEmbedding", this.classEmbedding]);
      entries.push(...this.classProjector.namedParams("classProjector"));
    }
    entries.push(...this.stem.namedParams("stem"));
    entries.push(...this.encoder.namedParams("encoder"));
    entries.push(...this.downsample.namedParams("downsample"));
    entries.push(...this.bottleneck.namedParams("bottleneck"));
    entries.push(...this.decoder.namedParams("decoder"));
    entries.push(...this.outputLayer.namedParams("output"));
    return entries;
  }
  params() {
    return this.namedParams().map((entry) => entry[1]);
  }
  countParams() {
    let total = 0;
    for (const param of this.params()) {
      total += param.size;
    }
    return total;
  }
  zeroGrad() {
    zeroGrads(this.params());
  }
  conditioning(timesteps, labels, batchSize) {
    let timeHidden = this.timeConditioner.forward(timesteps);
    if (this.numClasses > 0) {
      const effectiveLabels = labels ?? new Int32Array(batchSize).fill(this.nullLabel());
      const embedded = embeddingLookup(this.classEmbedding, effectiveLabels);
      timeHidden = add(timeHidden, this.classProjector.forward(embedded));
    }
    return timeHidden;
  }
  forward(x, timesteps, labels = null) {
    let input = x;
    if (x.rank === 2) {
      const batchSize = x.shape[0];
      input = new Variable(x.data, [batchSize, this.channels, this.imageSize, this.imageSize], {
        parents: x.parents,
        requiresGrad: x.requiresGrad,
      });
      if (x.parents.length > 0 || x.requiresGrad) {
        const source = x;
        input.parents = [
          {
            variable: source,
            backward: (upstream) => {
              for (let i = 0; i < source.size; i++) {
                source.grad[i] += upstream[i];
              }
            },
          },
        ];
      }
    }
    if (input.rank !== 4) {
      throw new RangeError("UNetLite expects [N,C,H,W] or [N,D]");
    }
    const batchSize = input.shape[0];
    const timeHidden = this.conditioning(timesteps, labels, batchSize);
    const stem = activation(this.stem.forward(input), "silu");
    const encoded = this.encoder.forward(stem, timeHidden);
    const down = activation(this.downsample.forward(encoded), "silu");
    const middle = this.bottleneck.forward(down, timeHidden);
    const up = upsampleNearestVar(middle, 2);
    const joined = concatChannels([up, encoded]);
    const decoded = this.decoder.forward(joined, timeHidden);
    const output = this.outputLayer.forward(decoded);
    if (x.rank === 2) {
      const sourceOutput = output;
      const flat = new Variable(Float64Array.from(output.data), [batchSize, this.inputDim], {
        requiresGrad: true,
        parents: [
          {
            variable: sourceOutput,
            backward: (upstream) => {
              for (let i = 0; i < sourceOutput.size; i++) {
                sourceOutput.grad[i] += upstream[i];
              }
            },
          },
        ],
      });
      return flat;
    }
    return output;
  }
  predictArray(xFlat, batchSize, timesteps, labels = null) {
    const x = Variable.constant(Float64Array.from(xFlat), [batchSize, this.inputDim]);
    const output = this.forward(x, timesteps, labels);
    return Float64Array.from(output.data);
  }
  weightsMap() {
    const map = {};
    for (const [name, param] of this.namedParams()) {
      map[name] = { shape: Array.from(param.shape), data: Array.from(param.data) };
    }
    return map;
  }
  setWeightsMap(map) {
    for (const [name, param] of this.namedParams()) {
      const entry = map[name];
      if (!entry) {
        throw new RangeError(`missing weight ${name}`);
      }
      if (entry.data.length !== param.size) {
        throw new RangeError(`weight ${name} size mismatch`);
      }
      param.data.set(entry.data);
      param.zeroGrad();
    }
    return this;
  }
}
export class EMA {
  constructor(model, decay = 0.999) {
    if (decay < 0 || decay >= 1) {
      throw new RangeError("EMA decay must lie in [0, 1)");
    }
    this.decay = decay;
    this.shadow = new Map();
    this.numUpdates = 0;
    for (const [name, param] of model.namedParams()) {
      this.shadow.set(name, Float64Array.from(param.data));
    }
  }
  update(model) {
    this.numUpdates += 1;
    const effectiveDecay = Math.min(this.decay, (1 + this.numUpdates) / (10 + this.numUpdates));
    for (const [name, param] of model.namedParams()) {
      const shadow = this.shadow.get(name);
      if (!shadow) {
        throw new RangeError(`EMA missing shadow for ${name}`);
      }
      for (let i = 0; i < param.size; i++) {
        shadow[i] = effectiveDecay * shadow[i] + (1 - effectiveDecay) * param.data[i];
      }
    }
    return this;
  }
  updateWithFixedDecay(model) {
    this.numUpdates += 1;
    for (const [name, param] of model.namedParams()) {
      const shadow = this.shadow.get(name);
      for (let i = 0; i < param.size; i++) {
        shadow[i] = this.decay * shadow[i] + (1 - this.decay) * param.data[i];
      }
    }
    return this;
  }
  applyTo(model) {
    const backup = new Map();
    for (const [name, param] of model.namedParams()) {
      backup.set(name, Float64Array.from(param.data));
      param.data.set(this.shadow.get(name));
    }
    return backup;
  }
  restore(model, backup) {
    for (const [name, param] of model.namedParams()) {
      const saved = backup.get(name);
      if (saved) {
        param.data.set(saved);
      }
    }
    return model;
  }
  distanceTo(model) {
    let total = 0;
    let count = 0;
    for (const [name, param] of model.namedParams()) {
      const shadow = this.shadow.get(name);
      for (let i = 0; i < param.size; i++) {
        total += (param.data[i] - shadow[i]) ** 2;
        count += 1;
      }
    }
    return Math.sqrt(total / Math.max(count, 1));
  }
  toJSON() {
    const shadow = {};
    for (const [name, values] of this.shadow.entries()) {
      shadow[name] = Array.from(values);
    }
    return { decay: this.decay, numUpdates: this.numUpdates, shadow };
  }
  static fromJSON(model, json) {
    const ema = new EMA(model, json.decay);
    ema.numUpdates = json.numUpdates ?? 0;
    for (const [name, values] of Object.entries(json.shadow ?? {})) {
      if (ema.shadow.has(name)) {
        ema.shadow.set(name, Float64Array.from(values));
      }
    }
    return ema;
  }
}
export function createModel(config, seed = 42) {
  const options = { ...config, seed };
  if (config.kind === "unet_lite") {
    return new UNetLite(options);
  }
  return new MLPDenoiser(options);
}
export function modelSummary(model) {
  const entries = model.namedParams();
  let largest = null;
  for (const [name, param] of entries) {
    if (!largest || param.size > largest.size) {
      largest = { name, size: param.size, shape: Array.from(param.shape) };
    }
  }
  return {
    kind: model.kind,
    inputDim: model.inputDim,
    numClasses: model.numClasses,
    parameterTensors: entries.length,
    parameterCount: model.countParams(),
    largestTensor: largest,
    config: { ...model.config },
  };
}
