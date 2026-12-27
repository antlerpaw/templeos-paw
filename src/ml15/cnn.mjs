import {
  assertImage, clamp, createImage, makeRng, resizeBilinear, toGrayscale,
} from "./tensor.mjs";
import { augmentImage, generateShapeDataset, SHAPE_CLASSES } from "./scenes.mjs";
import { hogDescriptor } from "./features.mjs";
import { classificationMetrics } from "./geometry.mjs";

export function imageToTensor(img, size = 16) {
  const gray = toGrayscale(img);
  const resized = gray.width === size && gray.height === size ? gray : resizeBilinear(gray, size, size);
  const data = new Float64Array(size * size);
  for (let i = 0; i < data.length; i++) data[i] = resized.data[i] / 255;
  return { channels: 1, height: size, width: size, data };
}
export function tensorFromImageChannels(img, size = 16) {
  assertImage(img);
  const resized = resizeBilinear(img, size, size);
  const data = new Float64Array(img.channels * size * size);
  for (let c = 0; c < img.channels; c++) {
    for (let i = 0; i < size * size; i++) {
      data[c * size * size + i] = resized.data[i * img.channels + c] / 255;
    }
  }
  return { channels: img.channels, height: size, width: size, data };
}
export function conv2dForward(input, weights, bias, filters, kernelSize = 3) {
  const { channels: cin, height: h, width: w } = input;
  const pad = Math.floor(kernelSize / 2);
  const out = new Float64Array(filters * h * w);
  for (let f = 0; f < filters; f++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let acc = bias[f];
        for (let c = 0; c < cin; c++) {
          for (let ky = 0; ky < kernelSize; ky++) {
            const sy = y + ky - pad;
            if (sy < 0 || sy >= h) continue;
            for (let kx = 0; kx < kernelSize; kx++) {
              const sx = x + kx - pad;
              if (sx < 0 || sx >= w) continue;
              const wIdx = ((f * cin + c) * kernelSize + ky) * kernelSize + kx;
              acc += weights[wIdx] * input.data[c * h * w + sy * w + sx];
            }
          }
        }
        out[f * h * w + y * w + x] = acc;
      }
    }
  }
  return { channels: filters, height: h, width: w, data: out };
}
export function reluForward(tensor) {
  const out = new Float64Array(tensor.data.length);
  for (let i = 0; i < out.length; i++) out[i] = tensor.data[i] > 0 ? tensor.data[i] : 0;
  return { channels: tensor.channels, height: tensor.height, width: tensor.width, data: out };
}
export function maxPool2Forward(tensor) {
  const { channels, height: h, width: w } = tensor;
  const oh = Math.floor(h / 2);
  const ow = Math.floor(w / 2);
  const out = new Float64Array(channels * oh * ow);
  const argmax = new Int32Array(channels * oh * ow);
  for (let c = 0; c < channels; c++) {
    for (let y = 0; y < oh; y++) {
      for (let x = 0; x < ow; x++) {
        let best = -Infinity;
        let bestIdx = 0;
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            const idx = c * h * w + (y * 2 + dy) * w + (x * 2 + dx);
            if (tensor.data[idx] > best) {
              best = tensor.data[idx];
              bestIdx = idx;
            }
          }
        }
        const oi = c * oh * ow + y * ow + x;
        out[oi] = best;
        argmax[oi] = bestIdx;
      }
    }
  }
  return {
    output: { channels, height: oh, width: ow, data: out },
    argmax,
    inputShape: { channels, height: h, width: w },
  };
}
export function avgPoolForward(tensor, poolSize = 2) {
  const { channels, height: h, width: w } = tensor;
  const oh = Math.floor(h / poolSize);
  const ow = Math.floor(w / poolSize);
  const out = new Float64Array(channels * oh * ow);
  for (let c = 0; c < channels; c++) {
    for (let y = 0; y < oh; y++) {
      for (let x = 0; x < ow; x++) {
        let sum = 0;
        for (let dy = 0; dy < poolSize; dy++) {
          for (let dx = 0; dx < poolSize; dx++) {
            sum += tensor.data[c * h * w + (y * poolSize + dy) * w + (x * poolSize + dx)];
          }
        }
        out[c * oh * ow + y * ow + x] = sum / (poolSize * poolSize);
      }
    }
  }
  return { channels, height: oh, width: ow, data: out };
}
export function softmax(logits) {
  const max = Math.max(...logits);
  const exps = logits.map((v) => Math.exp(v - max));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map((v) => v / sum);
}
export function crossEntropyLoss(probs, label) {
  return -Math.log(Math.max(1e-12, probs[label]));
}
function heInit(rng, count, fanIn) {
  const scale = Math.sqrt(2 / fanIn);
  const arr = new Float64Array(count);
  for (let i = 0; i < count; i++) arr[i] = rng.gaussian(0, scale);
  return arr;
}
export class ShapeCNN {
  constructor(options = {}) {
    this.inputSize = options.inputSize ?? 16;
    this.inputChannels = options.inputChannels ?? 1;
    this.filters1 = options.filters1 ?? 8;
    this.filters2 = options.filters2 ?? 0;
    this.numClasses = options.numClasses ?? SHAPE_CLASSES.length;
    this.classes = options.classes ?? SHAPE_CLASSES.slice(0, this.numClasses);
    this.kernelSize = 3;
    const rng = makeRng(options.seed ?? 1234);
    this.conv1W = heInit(rng, this.filters1 * this.inputChannels * 9, this.inputChannels * 9);
    this.conv1B = new Float64Array(this.filters1);
    let spatial = Math.floor(this.inputSize / 2);
    let channels = this.filters1;
    if (this.filters2 > 0) {
      this.conv2W = heInit(rng, this.filters2 * this.filters1 * 9, this.filters1 * 9);
      this.conv2B = new Float64Array(this.filters2);
      spatial = Math.floor(spatial / 2);
      channels = this.filters2;
    } else {
      this.conv2W = null;
      this.conv2B = null;
    }
    this.flatSize = channels * spatial * spatial;
    this.denseW = heInit(rng, this.numClasses * this.flatSize, this.flatSize);
    this.denseB = new Float64Array(this.numClasses);
    this.adamState = new Map();
    this.stepCount = 0;
    this.history = [];
  }
  paramArrays() {
    const params = [
      ["conv1W", this.conv1W], ["conv1B", this.conv1B],
      ["denseW", this.denseW], ["denseB", this.denseB],
    ];
    if (this.conv2W) {
      params.push(["conv2W", this.conv2W], ["conv2B", this.conv2B]);
    }
    return params;
  }
  forward(input) {
    const conv1Pre = conv2dForward(input, this.conv1W, this.conv1B, this.filters1);
    const conv1Act = reluForward(conv1Pre);
    const pool1 = maxPool2Forward(conv1Act);
    let current = pool1.output;
    let conv2Pre = null;
    let pool2 = null;
    if (this.filters2 > 0) {
      conv2Pre = conv2dForward(current, this.conv2W, this.conv2B, this.filters2);
      const conv2Act = reluForward(conv2Pre);
      pool2 = maxPool2Forward(conv2Act);
      current = pool2.output;
    }
    const flat = current.data;
    const logits = [];
    for (let c = 0; c < this.numClasses; c++) {
      let acc = this.denseB[c];
      const offset = c * this.flatSize;
      for (let i = 0; i < this.flatSize; i++) acc += this.denseW[offset + i] * flat[i];
      logits.push(acc);
    }
    const probs = softmax(logits);
    return { logits, probs, cache: { input, conv1Pre, pool1, conv2Pre, pool2, flat } };
  }
  predictProbaImage(img) {
    const input = this.inputChannels === 1
      ? imageToTensor(img, this.inputSize)
      : tensorFromImageChannels(img, this.inputSize);
    return this.forward(input).probs;
  }
  predictImage(img) {
    const probs = this.predictProbaImage(img);
    let best = 0;
    for (let i = 1; i < probs.length; i++) if (probs[i] > probs[best]) best = i;
    return { label: best, labelName: this.classes[best], confidence: probs[best], probs };
  }
  lossAndGradients(input, label) {
    const { probs, cache } = this.forward(input);
    const loss = crossEntropyLoss(probs, label);
    const dLogits = probs.slice();
    dLogits[label] -= 1;
    const grads = new Map();
    const dDenseW = new Float64Array(this.denseW.length);
    const dDenseB = new Float64Array(this.numClasses);
    const dFlat = new Float64Array(this.flatSize);
    for (let c = 0; c < this.numClasses; c++) {
      dDenseB[c] = dLogits[c];
      const offset = c * this.flatSize;
      for (let i = 0; i < this.flatSize; i++) {
        dDenseW[offset + i] = dLogits[c] * cache.flat[i];
        dFlat[i] += dLogits[c] * this.denseW[offset + i];
      }
    }
    grads.set("denseW", dDenseW);
    grads.set("denseB", dDenseB);
    let dCurrent;
    if (this.filters2 > 0) {
      const dPool2Out = {
        channels: this.filters2,
        height: cache.pool2.output.height,
        width: cache.pool2.output.width,
        data: dFlat,
      };
      const dConv2Act = unpool(dPool2Out, cache.pool2);
      const dConv2Pre = reluBackward(dConv2Act, cache.conv2Pre);
      const conv2Grad = conv2dBackward(cache.pool1.output, this.conv2W, dConv2Pre, this.filters2);
      grads.set("conv2W", conv2Grad.dWeights);
      grads.set("conv2B", conv2Grad.dBias);
      dCurrent = conv2Grad.dInput;
    } else {
      dCurrent = {
        channels: this.filters1,
        height: cache.pool1.output.height,
        width: cache.pool1.output.width,
        data: dFlat,
      };
    }
    const dConv1Act = unpool(dCurrent, cache.pool1);
    const dConv1Pre = reluBackward(dConv1Act, cache.conv1Pre);
    const conv1Grad = conv2dBackward(cache.input, this.conv1W, dConv1Pre, this.filters1);
    grads.set("conv1W", conv1Grad.dWeights);
    grads.set("conv1B", conv1Grad.dBias);
    return { loss, probs, grads };
  }
  applyGradients(grads, learningRate, options = {}) {
    const weightDecay = options.weightDecay ?? 1e-4;
    const optimizer = options.optimizer ?? "adam";
    this.stepCount++;
    for (const [name, params] of this.paramArrays()) {
      const grad = grads.get(name);
      if (!grad) continue;
      if (optimizer === "sgd") {
        const momentum = options.momentum ?? 0.9;
        if (!this.adamState.has(name)) this.adamState.set(name, { velocity: new Float64Array(params.length) });
        const state = this.adamState.get(name);
        for (let i = 0; i < params.length; i++) {
          const g = grad[i] + weightDecay * params[i];
          state.velocity[i] = momentum * state.velocity[i] - learningRate * g;
          params[i] += state.velocity[i];
        }
      } else {
        if (!this.adamState.has(name)) {
          this.adamState.set(name, {
            m: new Float64Array(params.length),
            v: new Float64Array(params.length),
          });
        }
        const state = this.adamState.get(name);
        const beta1 = 0.9;
        const beta2 = 0.999;
        const eps = 1e-8;
        const biasCorr1 = 1 - Math.pow(beta1, this.stepCount);
        const biasCorr2 = 1 - Math.pow(beta2, this.stepCount);
        for (let i = 0; i < params.length; i++) {
          const g = grad[i] + weightDecay * params[i];
          state.m[i] = beta1 * state.m[i] + (1 - beta1) * g;
          state.v[i] = beta2 * state.v[i] + (1 - beta2) * g * g;
          const mHat = state.m[i] / biasCorr1;
          const vHat = state.v[i] / biasCorr2;
          params[i] -= (learningRate * mHat) / (Math.sqrt(vHat) + eps);
        }
      }
    }
  }
  trainBatch(samples, learningRate, options = {}) {
    const accum = new Map();
    for (const [name, params] of this.paramArrays()) accum.set(name, new Float64Array(params.length));
    let totalLoss = 0;
    let correct = 0;
    for (const sample of samples) {
      const input = sample.tensor || imageToTensor(sample.image, this.inputSize);
      const { loss, probs, grads } = this.lossAndGradients(input, sample.label);
      totalLoss += loss;
      let pred = 0;
      for (let i = 1; i < probs.length; i++) if (probs[i] > probs[pred]) pred = i;
      if (pred === sample.label) correct++;
      for (const [name, grad] of grads) {
        const acc = accum.get(name);
        for (let i = 0; i < grad.length; i++) acc[i] += grad[i] / samples.length;
      }
    }
    this.applyGradients(accum, learningRate, options);
    return { loss: totalLoss / samples.length, accuracy: correct / samples.length };
  }
  train(samples, options = {}) {
    const epochs = options.epochs ?? 12;
    const batchSize = options.batchSize ?? 16;
    const baseLr = options.learningRate ?? 0.005;
    const rng = makeRng(options.seed ?? 99);
    const prepared = samples.map((s) => ({
      ...s,
      tensor: s.tensor || imageToTensor(s.image, this.inputSize),
    }));
    for (let epoch = 0; epoch < epochs; epoch++) {
      const lr = baseLr * Math.pow(options.lrDecay ?? 0.92, epoch);
      let epochSamples = prepared;
      if (options.augment) {
        epochSamples = samples.map((s, i) => {
          const augmented = augmentImage(s.image, {
            seed: Math.floor(rng.next() * 1e9) + i,
            maxShift: 2, maxAngle: 8, noiseStd: 6, brightness: 15,
          });
          return { ...s, tensor: imageToTensor(augmented, this.inputSize) };
        });
      }
      const order = rng.shuffle(epochSamples.map((_, i) => i));
      let epochLoss = 0;
      let epochAcc = 0;
      let batches = 0;
      for (let start = 0; start < order.length; start += batchSize) {
        const batch = order.slice(start, start + batchSize).map((i) => epochSamples[i]);
        const result = this.trainBatch(batch, lr, options);
        epochLoss += result.loss;
        epochAcc += result.accuracy;
        batches++;
      }
      const record = { epoch, loss: epochLoss / batches, accuracy: epochAcc / batches, learningRate: lr };
      this.history.push(record);
      if (options.onEpoch) options.onEpoch(record);
    }
    return this.history;
  }
  evaluate(samples) {
    const predicted = [];
    const actual = [];
    let totalLoss = 0;
    for (const sample of samples) {
      const input = sample.tensor || imageToTensor(sample.image, this.inputSize);
      const { probs } = this.forward(input);
      let pred = 0;
      for (let i = 1; i < probs.length; i++) if (probs[i] > probs[pred]) pred = i;
      predicted.push(pred);
      actual.push(sample.label);
      totalLoss += crossEntropyLoss(probs, sample.label);
    }
    const metrics = classificationMetrics(predicted, actual, this.numClasses);
    return { ...metrics, loss: samples.length ? totalLoss / samples.length : 0, predicted, actual };
  }
  toCheckpoint() {
    const params = {};
    for (const [name, arr] of this.paramArrays()) params[name] = Array.from(arr);
    return {
      type: "ShapeCNN",
      version: 1,
      inputSize: this.inputSize,
      inputChannels: this.inputChannels,
      filters1: this.filters1,
      filters2: this.filters2,
      numClasses: this.numClasses,
      classes: this.classes,
      params,
      history: this.history,
    };
  }
  static fromCheckpoint(checkpoint) {
    const model = new ShapeCNN({
      inputSize: checkpoint.inputSize,
      inputChannels: checkpoint.inputChannels,
      filters1: checkpoint.filters1,
      filters2: checkpoint.filters2,
      numClasses: checkpoint.numClasses,
      classes: checkpoint.classes,
    });
    for (const [name, arr] of model.paramArrays()) {
      const saved = checkpoint.params[name];
      if (!saved || saved.length !== arr.length) throw new RangeError(`checkpoint param ${name} mismatch`);
      arr.set(saved);
    }
    model.history = checkpoint.history || [];
    return model;
  }
}
function unpool(dOutput, poolCache) {
  const { channels, height, width } = poolCache.inputShape;
  const data = new Float64Array(channels * height * width);
  for (let i = 0; i < dOutput.data.length; i++) {
    data[poolCache.argmax[i]] += dOutput.data[i];
  }
  return { channels, height, width, data };
}
function reluBackward(dOutput, preActivation) {
  const data = new Float64Array(dOutput.data.length);
  for (let i = 0; i < data.length; i++) {
    data[i] = preActivation.data[i] > 0 ? dOutput.data[i] : 0;
  }
  return { channels: dOutput.channels, height: dOutput.height, width: dOutput.width, data };
}
export function conv2dBackward(input, weights, dOutput, filters, kernelSize = 3) {
  const { channels: cin, height: h, width: w } = input;
  const pad = Math.floor(kernelSize / 2);
  const dWeights = new Float64Array(weights.length);
  const dBias = new Float64Array(filters);
  const dInputData = new Float64Array(input.data.length);
  for (let f = 0; f < filters; f++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dOut = dOutput.data[f * h * w + y * w + x];
        if (dOut === 0) continue;
        dBias[f] += dOut;
        for (let c = 0; c < cin; c++) {
          for (let ky = 0; ky < kernelSize; ky++) {
            const sy = y + ky - pad;
            if (sy < 0 || sy >= h) continue;
            for (let kx = 0; kx < kernelSize; kx++) {
              const sx = x + kx - pad;
              if (sx < 0 || sx >= w) continue;
              const wIdx = ((f * cin + c) * kernelSize + ky) * kernelSize + kx;
              const inIdx = c * h * w + sy * w + sx;
              dWeights[wIdx] += dOut * input.data[inIdx];
              dInputData[inIdx] += dOut * weights[wIdx];
            }
          }
        }
      }
    }
  }
  return {
    dWeights,
    dBias,
    dInput: { channels: cin, height: h, width: w, data: dInputData },
  };
}
export function trainShapeClassifier(options = {}) {
  const dataset = generateShapeDataset({
    perClass: options.perClass ?? 40,
    size: options.imageSize ?? 28,
    seed: options.datasetSeed ?? 11,
    noiseStd: options.noiseStd ?? 8,
  });
  const model = new ShapeCNN({
    inputSize: options.inputSize ?? 16,
    filters1: options.filters1 ?? 8,
    filters2: options.filters2 ?? 0,
    numClasses: dataset.classes.length,
    classes: dataset.classes,
    seed: options.modelSeed ?? 1234,
  });
  model.train(dataset.train, {
    epochs: options.epochs ?? 12,
    batchSize: options.batchSize ?? 16,
    learningRate: options.learningRate ?? 0.005,
    augment: options.augment ?? false,
    seed: options.trainSeed ?? 99,
  });
  const trainMetrics = model.evaluate(dataset.train);
  const testMetrics = model.evaluate(dataset.test);
  return { model, dataset, trainMetrics, testMetrics };
}
export class KnnClassifier {
  constructor(k = 3) {
    this.k = k;
    this.samples = [];
  }
  fit(samples) {
    this.samples = samples.map((s) => ({
      features: s.features || hogDescriptor(resizeBilinear(toGrayscale(s.image), 32, 32), { cellSize: 8 }),
      label: s.label,
    }));
    return this;
  }
  predictFeatures(features) {
    const distances = this.samples.map((s) => {
      let sum = 0;
      for (let i = 0; i < Math.min(features.length, s.features.length); i++) {
        sum += (features[i] - s.features[i]) ** 2;
      }
      return { distance: Math.sqrt(sum), label: s.label };
    });
    distances.sort((a, b) => a.distance - b.distance);
    const votes = new Map();
    for (const neighbor of distances.slice(0, this.k)) {
      const weight = 1 / (neighbor.distance + 1e-6);
      votes.set(neighbor.label, (votes.get(neighbor.label) || 0) + weight);
    }
    let bestLabel = 0;
    let bestVote = -1;
    for (const [label, vote] of votes) {
      if (vote > bestVote) {
        bestVote = vote;
        bestLabel = label;
      }
    }
    return { label: bestLabel, neighbors: distances.slice(0, this.k) };
  }
  predictImage(img) {
    const features = hogDescriptor(resizeBilinear(toGrayscale(img), 32, 32), { cellSize: 8 });
    return this.predictFeatures(features);
  }
  evaluate(samples) {
    const predicted = samples.map((s) => this.predictImage(s.image).label);
    const actual = samples.map((s) => s.label);
    const numClasses = Math.max(...actual, ...predicted) + 1;
    return classificationMetrics(predicted, actual, numClasses);
  }
}
export class SoftmaxRegression {
  constructor(inputDim, numClasses, seed = 5) {
    const rng = makeRng(seed);
    this.inputDim = inputDim;
    this.numClasses = numClasses;
    this.weights = heInit(rng, numClasses * inputDim, inputDim);
    this.bias = new Float64Array(numClasses);
  }
  predictProba(features) {
    const logits = [];
    for (let c = 0; c < this.numClasses; c++) {
      let acc = this.bias[c];
      for (let i = 0; i < this.inputDim; i++) acc += this.weights[c * this.inputDim + i] * features[i];
      logits.push(acc);
    }
    return softmax(logits);
  }
  train(samples, options = {}) {
    const epochs = options.epochs ?? 50;
    const lr = options.learningRate ?? 0.1;
    const rng = makeRng(options.seed ?? 1);
    const history = [];
    for (let epoch = 0; epoch < epochs; epoch++) {
      const order = rng.shuffle(samples.map((_, i) => i));
      let loss = 0;
      let correct = 0;
      for (const idxSample of order) {
        const sample = samples[idxSample];
        const probs = this.predictProba(sample.features);
        loss += crossEntropyLoss(probs, sample.label);
        let pred = 0;
        for (let i = 1; i < probs.length; i++) if (probs[i] > probs[pred]) pred = i;
        if (pred === sample.label) correct++;
        const dLogits = probs.slice();
        dLogits[sample.label] -= 1;
        for (let c = 0; c < this.numClasses; c++) {
          this.bias[c] -= (lr * dLogits[c]) / samples.length * 10;
          for (let i = 0; i < this.inputDim; i++) {
            const grad = dLogits[c] * sample.features[i] + 1e-4 * this.weights[c * this.inputDim + i];
            this.weights[c * this.inputDim + i] -= (lr * grad * 10) / samples.length;
          }
        }
      }
      history.push({ epoch, loss: loss / samples.length, accuracy: correct / samples.length });
    }
    return history;
  }
  toCheckpoint() {
    return {
      type: "SoftmaxRegression",
      inputDim: this.inputDim,
      numClasses: this.numClasses,
      weights: Array.from(this.weights),
      bias: Array.from(this.bias),
    };
  }
  static fromCheckpoint(checkpoint) {
    const model = new SoftmaxRegression(checkpoint.inputDim, checkpoint.numClasses);
    model.weights.set(checkpoint.weights);
    model.bias.set(checkpoint.bias);
    return model;
  }
}
export function extractHogDataset(samples) {
  return samples.map((s) => ({
    features: hogDescriptor(resizeBilinear(toGrayscale(s.image), 32, 32), { cellSize: 8 }),
    label: s.label,
  }));
}
export function gradientCheck(model, input, label, epsilon = 1e-5) {
  const { grads } = model.lossAndGradients(input, label);
  const checks = [];
  const probes = [
    ["conv1W", 0], ["conv1W", 3], ["conv1B", 0], ["denseW", 0], ["denseW", 17], ["denseB", 1],
  ];
  const paramMap = new Map(model.paramArrays());
  for (const [name, index] of probes) {
    const params = paramMap.get(name);
    if (!params || index >= params.length) continue;
    const original = params[index];
    params[index] = original + epsilon;
    const lossPlus = crossEntropyLoss(model.forward(input).probs, label);
    params[index] = original - epsilon;
    const lossMinus = crossEntropyLoss(model.forward(input).probs, label);
    params[index] = original;
    const numeric = (lossPlus - lossMinus) / (2 * epsilon);
    const analytic = grads.get(name)[index];
    checks.push({ name, index, numeric, analytic, error: Math.abs(numeric - analytic) });
  }
  return checks;
}
export function slidingWindowCnnDetect(img, model, options = {}) {
  const windowSize = options.windowSize ?? 28;
  const step = options.step ?? 8;
  const threshold = options.threshold ?? 0.7;
  const detections = [];
  for (let y = 0; y + windowSize <= img.height; y += step) {
    for (let x = 0; x + windowSize <= img.width; x += step) {
      const window = createImage(windowSize, windowSize, img.channels);
      for (let wy = 0; wy < windowSize; wy++) {
        for (let wx = 0; wx < windowSize; wx++) {
          for (let c = 0; c < img.channels; c++) {
            window.data[(wy * windowSize + wx) * img.channels + c] =
              img.data[((y + wy) * img.width + (x + wx)) * img.channels + c];
          }
        }
      }
      const pred = model.predictImage(window);
      if (pred.confidence >= threshold) {
        detections.push({
          x, y, width: windowSize, height: windowSize,
          score: pred.confidence, label: pred.label, labelName: pred.labelName,
        });
      }
    }
  }
  return detections;
}
