import { RNG, clamp } from "./rng.mjs";
import {
  Adam, Tensor, add, clipGradNorm, gelu, linear, mseLoss, relu, repeatRows,
  serializeParams, deserializeParams, shiftRows, sliceRows, stepRows,
  straightThrough, tanh, weightedSum,
} from "./tensor.mjs";
export function conv1dKernel3(x, weights, bias, activation = "gelu") {
  const center = linear(x, weights.center);
  const previous = linear(shiftRows(x, -1), weights.previous);
  const next = linear(shiftRows(x, 1), weights.next);
  let combined = add(add(center, previous), next);
  if (bias) {
    const biasTensor = bias;
    const rows = combined.rows;
    const cols = combined.cols;
    const data = new Float64Array(combined.data.length);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) data[r * cols + c] = combined.data[r * cols + c] + biasTensor.data[c];
    }
    combined = new Tensor(data, rows, cols, [combined, biasTensor], (grad) => {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          combined.grad[r * cols + c] += grad[r * cols + c];
          biasTensor.grad[c] += grad[r * cols + c];
        }
      }
    });
  }
  if (activation === "relu") return relu(combined);
  if (activation === "tanh") return tanh(combined);
  if (activation === "none") return combined;
  return gelu(combined);
}
function makeConvWeights(inputDim, outputDim, rng) {
  return {
    previous: Tensor.xavier(inputDim, outputDim, rng),
    center: Tensor.xavier(inputDim, outputDim, rng),
    next: Tensor.xavier(inputDim, outputDim, rng),
    bias: Tensor.zeros(1, outputDim),
  };
}
function convParamList(weights) {
  return [weights.previous, weights.center, weights.next, weights.bias];
}
export class VectorQuantizer {
  constructor(options = {}) {
    this.codebookSize = options.codebookSize ?? 64;
    this.latentDim = options.latentDim ?? 16;
    this.beta = options.beta ?? 0.25;
    this.decay = options.decay ?? 0.99;
    this.epsilon = options.epsilon ?? 1e-5;
    const rng = options.rng ?? new RNG(options.seed ?? 11);
    this.codebook = new Float64Array(this.codebookSize * this.latentDim);
    for (let i = 0; i < this.codebook.length; i++) this.codebook[i] = rng.gaussian(0, 0.3);
    this.clusterCounts = new Float64Array(this.codebookSize).fill(1);
    this.clusterSums = Float64Array.from(this.codebook);
    this.usageCounts = new Float64Array(this.codebookSize);
    this.totalAssignments = 0;
  }
  codeVector(index) {
    return this.codebook.slice(index * this.latentDim, (index + 1) * this.latentDim);
  }
  distancesFor(vector) {
    const distances = new Float64Array(this.codebookSize);
    for (let code = 0; code < this.codebookSize; code++) {
      let sum = 0;
      for (let dim = 0; dim < this.latentDim; dim++) {
        const diff = vector[dim] - this.codebook[code * this.latentDim + dim];
        sum += diff * diff;
      }
      distances[code] = sum;
    }
    return distances;
  }
  nearestIndex(vector) {
    const distances = this.distancesFor(vector);
    let best = 0;
    for (let code = 1; code < this.codebookSize; code++) {
      if (distances[code] < distances[best]) best = code;
    }
    return { index: best, distance: distances[best], distances };
  }
  quantizeMatrix(zData, rows) {
    const indices = [];
    const quantized = new Float64Array(rows * this.latentDim);
    let commitment = 0;
    let codebookLoss = 0;
    for (let r = 0; r < rows; r++) {
      const vector = zData.slice(r * this.latentDim, (r + 1) * this.latentDim);
      const nearest = this.nearestIndex(vector);
      indices.push(nearest.index);
      commitment += nearest.distance;
      codebookLoss += nearest.distance;
      for (let dim = 0; dim < this.latentDim; dim++) {
        quantized[r * this.latentDim + dim] = this.codebook[nearest.index * this.latentDim + dim];
      }
    }
    const normalizer = Math.max(1, rows * this.latentDim);
    return { indices, quantized, commitmentLoss: commitment / normalizer, codebookLoss: codebookLoss / normalizer };
  }
  emaUpdate(zData, indices) {
    const counts = new Float64Array(this.codebookSize);
    const sums = new Float64Array(this.codebookSize * this.latentDim);
    indices.forEach((index, row) => {
      counts[index]++;
      this.usageCounts[index]++;
      this.totalAssignments++;
      for (let dim = 0; dim < this.latentDim; dim++) {
        sums[index * this.latentDim + dim] += zData[row * this.latentDim + dim];
      }
    });
    let totalCounts = 0;
    for (let code = 0; code < this.codebookSize; code++) {
      this.clusterCounts[code] = this.decay * this.clusterCounts[code] + (1 - this.decay) * counts[code];
      totalCounts += this.clusterCounts[code];
      for (let dim = 0; dim < this.latentDim; dim++) {
        const position = code * this.latentDim + dim;
        this.clusterSums[position] = this.decay * this.clusterSums[position] + (1 - this.decay) * sums[position];
      }
    }
    for (let code = 0; code < this.codebookSize; code++) {
      const smoothedCount = (this.clusterCounts[code] + this.epsilon)
        / (totalCounts + this.codebookSize * this.epsilon) * Math.max(1, totalCounts);
      for (let dim = 0; dim < this.latentDim; dim++) {
        const position = code * this.latentDim + dim;
        this.codebook[position] = this.clusterSums[position] / Math.max(this.epsilon, smoothedCount);
      }
    }
    return counts;
  }
  resetDeadCodes(zData, rows, rng, threshold = 0.01) {
    let reset = 0;
    for (let code = 0; code < this.codebookSize; code++) {
      const usage = this.totalAssignments ? this.usageCounts[code] / this.totalAssignments : 0;
      if (usage >= threshold || rows === 0) continue;
      const sourceRow = rng.int(0, rows);
      for (let dim = 0; dim < this.latentDim; dim++) {
        const value = zData[sourceRow * this.latentDim + dim] + rng.gaussian(0, 0.01);
        this.codebook[code * this.latentDim + dim] = value;
        this.clusterSums[code * this.latentDim + dim] = value;
      }
      this.clusterCounts[code] = 1;
      reset++;
    }
    return reset;
  }
  usageStats(indices = null) {
    const counts = new Float64Array(this.codebookSize);
    if (indices) {
      for (const index of indices) counts[index]++;
    } else {
      counts.set(this.usageCounts);
    }
    const total = counts.reduce((sum, value) => sum + value, 0);
    let entropy = 0;
    let used = 0;
    let maxUsage = 0;
    for (const count of counts) {
      if (count > 0) {
        used++;
        const probability = count / Math.max(1, total);
        entropy -= probability * Math.log(probability);
        maxUsage = Math.max(maxUsage, probability);
      }
    }
    return {
      usedCodes: used,
      codebookSize: this.codebookSize,
      usageFraction: used / this.codebookSize,
      entropy,
      perplexity: Math.exp(entropy),
      maxUsage,
      totalAssignments: total,
    };
  }
  initializeFromData(frames, rng) {
    if (!frames.length) return;
    for (let code = 0; code < this.codebookSize; code++) {
      const frame = frames[rng.int(0, frames.length)];
      for (let dim = 0; dim < this.latentDim; dim++) {
        const value = (frame[dim % frame.length] ?? 0) + rng.gaussian(0, 0.02);
        this.codebook[code * this.latentDim + dim] = value;
        this.clusterSums[code * this.latentDim + dim] = value;
      }
      this.clusterCounts[code] = 1;
    }
  }
  serialize() {
    return {
      codebookSize: this.codebookSize,
      latentDim: this.latentDim,
      beta: this.beta,
      decay: this.decay,
      codebook: Array.from(this.codebook),
      clusterCounts: Array.from(this.clusterCounts),
      clusterSums: Array.from(this.clusterSums),
      usageCounts: Array.from(this.usageCounts),
      totalAssignments: this.totalAssignments,
    };
  }
  static deserialize(data) {
    const quantizer = new VectorQuantizer(data);
    quantizer.codebook.set(data.codebook);
    quantizer.clusterCounts.set(data.clusterCounts);
    quantizer.clusterSums.set(data.clusterSums);
    quantizer.usageCounts.set(data.usageCounts);
    quantizer.totalAssignments = data.totalAssignments;
    return quantizer;
  }
}
export class VQVAE {
  constructor(options = {}) {
    this.inputDim = options.inputDim ?? 24;
    this.hiddenDim = options.hiddenDim ?? 48;
    this.latentDim = options.latentDim ?? 16;
    this.codebookSize = options.codebookSize ?? 64;
    this.beta = options.beta ?? 0.25;
    this.rng = options.rng ?? new RNG(options.seed ?? 21);
    this.encoderIn = makeConvWeights(this.inputDim, this.hiddenDim, this.rng);
    this.encoderLatent = makeConvWeights(this.hiddenDim, this.latentDim, this.rng);
    this.decoderHidden = makeConvWeights(this.latentDim, this.hiddenDim, this.rng);
    this.decoderOut = makeConvWeights(this.hiddenDim, this.inputDim, this.rng);
    this.quantizer = new VectorQuantizer({
      codebookSize: this.codebookSize,
      latentDim: this.latentDim,
      beta: this.beta,
      decay: options.decay ?? 0.99,
      rng: this.rng.fork("codebook"),
    });
    this.optimizer = new Adam(this.parameters(), { lr: options.lr ?? 0.005, weightDecay: options.weightDecay ?? 0 });
    this.trainingSteps = 0;
    this.lossHistory = [];
    this.codebookInitialized = false;
  }
  parameters() {
    return [
      ...convParamList(this.encoderIn),
      ...convParamList(this.encoderLatent),
      ...convParamList(this.decoderHidden),
      ...convParamList(this.decoderOut),
    ];
  }
  encodeTensor(x) {
    const hidden = conv1dKernel3(x, this.encoderIn, this.encoderIn.bias, "gelu");
    const downsampled = stepRows(hidden, 2, 0);
    const latent = conv1dKernel3(downsampled, this.encoderLatent, this.encoderLatent.bias, "tanh");
    return latent;
  }
  encode(frames) {
    const x = Tensor.from2D(frames);
    const z = this.encodeTensor(x);
    const quantized = this.quantizer.quantizeMatrix(z.data, z.rows);
    return { z: z.to2D(), indices: quantized.indices, quantized: quantized.quantized, latentFrames: z.rows };
  }
  decodeTensor(quantizedTensor, outputFrames = null) {
    const hidden = conv1dKernel3(quantizedTensor, this.decoderHidden, this.decoderHidden.bias, "gelu");
    const upsampled = repeatRows(hidden, 2);
    const trimmed = outputFrames && upsampled.rows > outputFrames ? sliceRows(upsampled, 0, outputFrames) : upsampled;
    return conv1dKernel3(trimmed, this.decoderOut, this.decoderOut.bias, "none");
  }
  decodeTokens(indices, outputFrames = null) {
    const data = new Float64Array(indices.length * this.latentDim);
    indices.forEach((index, row) => {
      const vector = this.quantizer.codeVector(clamp(index, 0, this.codebookSize - 1));
      data.set(vector, row * this.latentDim);
    });
    const tensor = new Tensor(data, indices.length, this.latentDim);
    return this.decodeTensor(tensor, outputFrames ?? indices.length * 2).to2D();
  }
  forward(frames) {
    const x = Tensor.from2D(frames);
    const z = this.encodeTensor(x);
    const quantizedInfo = this.quantizer.quantizeMatrix(z.data, z.rows);
    const quantizedTensor = straightThrough(z, quantizedInfo.quantized);
    const reconstruction = this.decodeTensor(quantizedTensor, frames.length);
    const reconLoss = mseLoss(reconstruction, x.data);
    const commitmentTarget = quantizedInfo.quantized;
    const commitmentLoss = mseLoss(z, commitmentTarget);
    const loss = weightedSum([
      { tensor: reconLoss, weight: 1 },
      { tensor: commitmentLoss, weight: this.beta },
    ]);
    return {
      loss,
      reconLoss: reconLoss.item(),
      commitmentLoss: commitmentLoss.item(),
      indices: quantizedInfo.indices,
      reconstruction: reconstruction.to2D(),
      z,
      x,
    };
  }
  trainStep(frames, options = {}) {
    const result = this.forward(frames);
    this.optimizer.zeroGrad();
    result.loss.backward();
    clipGradNorm(this.parameters(), options.maxGradNorm ?? 5);
    this.optimizer.step();
    this.quantizer.emaUpdate(result.z.data, result.indices);
    if (options.resetDeadCodes && this.trainingSteps % 20 === 19) {
      this.quantizer.resetDeadCodes(result.z.data, result.z.rows, this.rng);
    }
    this.trainingSteps++;
    const record = {
      step: this.trainingSteps,
      loss: result.loss.item(),
      reconLoss: result.reconLoss,
      commitmentLoss: result.commitmentLoss,
      usedCodes: this.quantizer.usageStats(result.indices).usedCodes,
    };
    this.lossHistory.push(record);
    return record;
  }
  initializeCodebookFromSequences(sequences) {
    const latentFrames = [];
    for (const sequence of sequences) {
      const frames = sequence.frames ?? sequence;
      if (!frames.length) continue;
      const z = this.encodeTensor(Tensor.from2D(frames));
      for (const row of z.to2D()) latentFrames.push(row);
    }
    if (latentFrames.length) {
      this.quantizer.initializeFromData(latentFrames, this.rng);
      this.codebookInitialized = true;
    }
    return latentFrames.length;
  }
  train(sequences, options = {}) {
    if (!this.codebookInitialized && options.initializeCodebook !== false) {
      this.initializeCodebookFromSequences(sequences);
    }
    const epochs = options.epochs ?? 10;
    const history = [];
    for (let epoch = 0; epoch < epochs; epoch++) {
      const order = this.rng.shuffle(sequences);
      let epochLoss = 0;
      let batches = 0;
      for (const sequence of order) {
        const frames = sequence.frames ?? sequence;
        if (!frames.length) continue;
        const record = this.trainStep(frames, { resetDeadCodes: true, ...options });
        epochLoss += record.loss;
        batches++;
      }
      history.push({ epoch, loss: batches ? epochLoss / batches : 0 });
      if (options.onEpoch) options.onEpoch(history[history.length - 1]);
    }
    return history;
  }
  reconstruct(frames) {
    const encoded = this.encode(frames);
    return this.decodeTokens(encoded.indices, frames.length);
  }
  tokenizeSequences(sequences) {
    return sequences.map((sequence) => {
      const frames = sequence.frames ?? sequence;
      return { tokens: this.encode(frames).indices, prompt: sequence.prompt ?? "", kind: sequence.kind ?? "" };
    });
  }
  codebookUsage(allIndices = null) {
    if (!allIndices) return this.quantizer.usageStats();
    const flat = [];
    for (const indices of allIndices) flat.push(...indices);
    return this.quantizer.usageStats(flat);
  }
  compressionRatio(frames) {
    const encoded = this.encode(frames);
    const originalValues = frames.length * this.inputDim;
    const tokenBits = encoded.indices.length * Math.log2(this.codebookSize);
    return { tokens: encoded.indices.length, originalValues, tokenBits, ratio: originalValues / Math.max(1, encoded.indices.length) };
  }
  serialize() {
    return {
      kind: "vqvae-lite",
      inputDim: this.inputDim,
      hiddenDim: this.hiddenDim,
      latentDim: this.latentDim,
      codebookSize: this.codebookSize,
      beta: this.beta,
      trainingSteps: this.trainingSteps,
      params: serializeParams(this.parameters()),
      quantizer: this.quantizer.serialize(),
      lossHistory: this.lossHistory.slice(-50),
    };
  }
  static deserialize(data) {
    const model = new VQVAE({
      inputDim: data.inputDim,
      hiddenDim: data.hiddenDim,
      latentDim: data.latentDim,
      codebookSize: data.codebookSize,
      beta: data.beta,
    });
    const params = deserializeParams(data.params);
    const targets = model.parameters();
    targets.forEach((target, index) => target.data.set(params[index].data));
    model.quantizer = VectorQuantizer.deserialize(data.quantizer);
    model.trainingSteps = data.trainingSteps ?? 0;
    model.lossHistory = data.lossHistory ?? [];
    model.optimizer = new Adam(model.parameters(), { lr: 0.005 });
    return model;
  }
}
export function residualQuantize(vector, quantizers) {
  let residual = Float64Array.from(vector);
  const indices = [];
  const reconstruction = new Float64Array(vector.length);
  for (const quantizer of quantizers) {
    const nearest = quantizer.nearestIndex(residual);
    indices.push(nearest.index);
    const code = quantizer.codeVector(nearest.index);
    for (let dim = 0; dim < vector.length; dim++) {
      reconstruction[dim] += code[dim];
      residual[dim] -= code[dim];
    }
  }
  return { indices, reconstruction, residual };
}
export function multiCodebookUsage(quantizers) {
  return quantizers.map((quantizer) => quantizer.usageStats());
}
