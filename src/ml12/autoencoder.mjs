// MLP autoencoder (with optional denoising) trained by full backprop + Adam.
// Reconstruction error is the anomaly score.
import { BaseDetector } from "./base.mjs";
import { assertMatrix, columnMeans, columnSds } from "./linalg.mjs";
import { makeRng } from "./rng.mjs";

const ACTIVATIONS = {
  tanh: {
    apply: (x) => Math.tanh(x),
    derivativeFromOutput: (y) => 1 - y * y,
  },
  relu: {
    apply: (x) => Math.max(0, x),
    derivativeFromOutput: (y) => (y > 0 ? 1 : 0),
  },
  sigmoid: {
    apply: (x) => 1 / (1 + Math.exp(-x)),
    derivativeFromOutput: (y) => y * (1 - y),
  },
  leakyRelu: {
    apply: (x) => (x > 0 ? x : 0.01 * x),
    derivativeFromOutput: (y) => (y > 0 ? 1 : 0.01),
  },
  identity: {
    apply: (x) => x,
    derivativeFromOutput: () => 1,
  },
};

export class DenseLayer {
  constructor(inputDim, outputDim, activation, rng) {
    this.inputDim = inputDim;
    this.outputDim = outputDim;
    this.activationName = activation;
    const limit = Math.sqrt(6 / (inputDim + outputDim));
    this.weights = Array.from({ length: outputDim }, () =>
      Array.from({ length: inputDim }, () => rng.range(-limit, limit)),
    );
    this.biases = new Array(outputDim).fill(0);
    this.resetOptimizerState();
  }

  resetOptimizerState() {
    this.mWeights = this.weights.map((row) => row.map(() => 0));
    this.vWeights = this.weights.map((row) => row.map(() => 0));
    this.mBiases = this.biases.map(() => 0);
    this.vBiases = this.biases.map(() => 0);
    this.step = 0;
  }

  forward(input) {
    const activation = ACTIVATIONS[this.activationName];
    const output = new Array(this.outputDim);
    for (let o = 0; o < this.outputDim; o++) {
      let sum = this.biases[o];
      const row = this.weights[o];
      for (let i = 0; i < this.inputDim; i++) sum += row[i] * input[i];
      output[o] = activation.apply(sum);
    }
    return output;
  }

  backward(input, output, gradOutput) {
    const activation = ACTIVATIONS[this.activationName];
    const gradPre = new Array(this.outputDim);
    for (let o = 0; o < this.outputDim; o++) {
      gradPre[o] =
        gradOutput[o] * activation.derivativeFromOutput(output[o]);
    }
    const gradWeights = this.weights.map((row, o) =>
      row.map((_, i) => gradPre[o] * input[i]),
    );
    const gradInput = new Array(this.inputDim).fill(0);
    for (let o = 0; o < this.outputDim; o++) {
      for (let i = 0; i < this.inputDim; i++) {
        gradInput[i] += gradPre[o] * this.weights[o][i];
      }
    }
    return { gradInput, gradWeights, gradBiases: gradPre.slice() };
  }

  applyGradients(gradWeights, gradBiases, options) {
    const { learningRate, weightDecay, beta1, beta2, epsilon } = options;
    this.step += 1;
    const biasCorrection1 = 1 - Math.pow(beta1, this.step);
    const biasCorrection2 = 1 - Math.pow(beta2, this.step);
    for (let o = 0; o < this.outputDim; o++) {
      for (let i = 0; i < this.inputDim; i++) {
        const grad = gradWeights[o][i] + weightDecay * this.weights[o][i];
        this.mWeights[o][i] =
          beta1 * this.mWeights[o][i] + (1 - beta1) * grad;
        this.vWeights[o][i] =
          beta2 * this.vWeights[o][i] + (1 - beta2) * grad * grad;
        const mHat = this.mWeights[o][i] / biasCorrection1;
        const vHat = this.vWeights[o][i] / biasCorrection2;
        this.weights[o][i] -=
          (learningRate * mHat) / (Math.sqrt(vHat) + epsilon);
      }
      const gradB = gradBiases[o];
      this.mBiases[o] = beta1 * this.mBiases[o] + (1 - beta1) * gradB;
      this.vBiases[o] =
        beta2 * this.vBiases[o] + (1 - beta2) * gradB * gradB;
      const mHatB = this.mBiases[o] / biasCorrection1;
      const vHatB = this.vBiases[o] / biasCorrection2;
      this.biases[o] -=
        (learningRate * mHatB) / (Math.sqrt(vHatB) + epsilon);
    }
  }

  toJSON() {
    return {
      inputDim: this.inputDim,
      outputDim: this.outputDim,
      activationName: this.activationName,
      weights: this.weights,
      biases: this.biases,
    };
  }

  static fromJSON(data) {
    const layer = Object.create(DenseLayer.prototype);
    layer.inputDim = data.inputDim;
    layer.outputDim = data.outputDim;
    layer.activationName = data.activationName;
    layer.weights = data.weights;
    layer.biases = data.biases;
    layer.resetOptimizerState();
    return layer;
  }
}

export class AutoencoderDetector extends BaseDetector {
  constructor(options = {}) {
    super(options);
    this.hiddenDims = options.hiddenDims ?? null;
    this.bottleneckDim = options.bottleneckDim ?? null;
    this.activation = options.activation ?? "tanh";
    this.epochs = options.epochs ?? 60;
    this.batchSize = options.batchSize ?? 32;
    this.learningRate = options.learningRate ?? 0.01;
    this.weightDecay = options.weightDecay ?? 1e-5;
    this.noiseLevel = options.noiseLevel ?? 0;
    this.seed = options.seed ?? 42;
    this.layers = [];
    this.mean = null;
    this.sd = null;
    this.lossHistory = [];
  }

  architecture(dim) {
    if (this.hiddenDims) return [dim, ...this.hiddenDims, dim];
    const bottleneck =
      this.bottleneckDim ?? Math.max(1, Math.floor(dim / 2));
    const wide = Math.max(bottleneck + 1, Math.ceil(dim * 1.5));
    if (dim <= 2) return [dim, wide, bottleneck, wide, dim];
    return [dim, wide, bottleneck, wide, dim];
  }

  buildLayers(dim, rng) {
    const sizes = this.architecture(dim);
    this.layers = [];
    for (let i = 0; i < sizes.length - 1; i++) {
      const isOutput = i === sizes.length - 2;
      this.layers.push(
        new DenseLayer(
          sizes[i],
          sizes[i + 1],
          isOutput ? "identity" : this.activation,
          rng,
        ),
      );
    }
    return sizes;
  }

  normalize(X) {
    return X.map((row) =>
      row.map((v, j) => (v - this.mean[j]) / (this.sd[j] || 1)),
    );
  }

  forwardAll(input) {
    const activations = [input];
    let current = input;
    for (const layer of this.layers) {
      current = layer.forward(current);
      activations.push(current);
    }
    return activations;
  }

  reconstructNormalized(X) {
    return X.map((x) => {
      const activations = this.forwardAll(x);
      return activations[activations.length - 1];
    });
  }

  encode(X) {
    this.checkInput(X);
    const bottleneckIndex = Math.floor(this.layers.length / 2);
    return this.normalize(X).map((x) => {
      let current = x;
      for (let i = 0; i < bottleneckIndex; i++) {
        current = this.layers[i].forward(current);
      }
      return current;
    });
  }

  trainBatch(batch, rng) {
    const gradWeights = this.layers.map((layer) =>
      layer.weights.map((row) => row.map(() => 0)),
    );
    const gradBiases = this.layers.map((layer) => layer.biases.map(() => 0));
    let loss = 0;
    for (const target of batch) {
      let input = target;
      if (this.noiseLevel > 0) {
        input = target.map((v) => v + rng.gaussian(0, this.noiseLevel));
      }
      const activations = this.forwardAll(input);
      const output = activations[activations.length - 1];
      let grad = output.map((value, j) => {
        const diff = value - target[j];
        loss += diff * diff;
        return (2 * diff) / target.length;
      });
      for (let layerIndex = this.layers.length - 1; layerIndex >= 0; layerIndex--) {
        const result = this.layers[layerIndex].backward(
          activations[layerIndex],
          activations[layerIndex + 1],
          grad,
        );
        for (let o = 0; o < gradWeights[layerIndex].length; o++) {
          for (let i = 0; i < gradWeights[layerIndex][o].length; i++) {
            gradWeights[layerIndex][o][i] += result.gradWeights[o][i];
          }
          gradBiases[layerIndex][o] += result.gradBiases[o];
        }
        grad = result.gradInput;
      }
    }
    const scale = 1 / Math.max(1, batch.length);
    this.layers.forEach((layer, layerIndex) => {
      const scaledWeights = gradWeights[layerIndex].map((row) =>
        row.map((v) => v * scale),
      );
      const scaledBiases = gradBiases[layerIndex].map((v) => v * scale);
      layer.applyGradients(scaledWeights, scaledBiases, {
        learningRate: this.learningRate,
        weightDecay: this.weightDecay,
        beta1: 0.9,
        beta2: 0.999,
        epsilon: 1e-8,
      });
    });
    return loss / Math.max(1, batch.length);
  }

  fit(X) {
    const { dim } = assertMatrix(X);
    this.dim = dim;
    this.mean = columnMeans(X);
    this.sd = columnSds(X, this.mean).map((v) => v || 1);
    const normalized = this.normalize(X);
    const rng = makeRng(this.seed);
    this.architectureSizes = this.buildLayers(dim, rng);
    this.lossHistory = [];
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      const order = rng.shuffle(normalized.map((_, i) => i));
      let epochLoss = 0;
      let batches = 0;
      for (let start = 0; start < order.length; start += this.batchSize) {
        const batch = order
          .slice(start, start + this.batchSize)
          .map((i) => normalized[i]);
        epochLoss += this.trainBatch(batch, rng);
        batches += 1;
      }
      this.lossHistory.push(epochLoss / Math.max(1, batches));
    }
    return this.finishFit(X);
  }

  score(X) {
    if (this.layers.length === 0) {
      throw new Error("AutoencoderDetector not fitted");
    }
    this.checkInput(X);
    const normalized = this.normalize(X);
    const reconstructed = this.reconstructNormalized(normalized);
    return normalized.map((row, i) => {
      let sum = 0;
      for (let j = 0; j < row.length; j++) {
        const diff = row[j] - reconstructed[i][j];
        sum += diff * diff;
      }
      return Math.sqrt(sum / row.length);
    });
  }

  featureErrors(X) {
    const normalized = this.normalize(X);
    const reconstructed = this.reconstructNormalized(normalized);
    return normalized.map((row, i) =>
      row.map((value, j) => Math.abs(value - reconstructed[i][j])),
    );
  }

  toJSON() {
    return {
      type: "AutoencoderDetector",
      contamination: this.contamination,
      hiddenDims: this.hiddenDims,
      bottleneckDim: this.bottleneckDim,
      activation: this.activation,
      epochs: this.epochs,
      batchSize: this.batchSize,
      learningRate: this.learningRate,
      weightDecay: this.weightDecay,
      noiseLevel: this.noiseLevel,
      seed: this.seed,
      dim: this.dim,
      mean: this.mean,
      sd: this.sd,
      layers: this.layers.map((layer) => layer.toJSON()),
      lossHistory: this.lossHistory,
      threshold: this.threshold,
      trainScores: this.trainScores,
    };
  }

  static fromJSON(data) {
    const model = new AutoencoderDetector(data);
    model.dim = data.dim;
    model.mean = data.mean;
    model.sd = data.sd;
    model.layers = data.layers.map((layer) => DenseLayer.fromJSON(layer));
    model.lossHistory = data.lossHistory ?? [];
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.fitted = true;
    return model;
  }
}

export class VariationalAutoencoderLite extends BaseDetector {
  // Diagonal-Gaussian VAE-lite: encoder emits mu/logvar heads, decoder is
  // trained with the reparameterisation trick; score = recon + KL term.
  constructor(options = {}) {
    super(options);
    this.latentDim = options.latentDim ?? 2;
    this.hiddenDim = options.hiddenDim ?? 16;
    this.epochs = options.epochs ?? 50;
    this.learningRate = options.learningRate ?? 0.01;
    this.klWeight = options.klWeight ?? 0.1;
    this.seed = options.seed ?? 42;
    this.mean = null;
    this.sd = null;
    this.lossHistory = [];
  }

  build(dim, rng) {
    this.encoder = new DenseLayer(dim, this.hiddenDim, "tanh", rng);
    this.muHead = new DenseLayer(this.hiddenDim, this.latentDim, "identity", rng);
    this.logvarHead = new DenseLayer(
      this.hiddenDim,
      this.latentDim,
      "identity",
      rng,
    );
    this.decoderHidden = new DenseLayer(
      this.latentDim,
      this.hiddenDim,
      "tanh",
      rng,
    );
    this.decoderOut = new DenseLayer(this.hiddenDim, dim, "identity", rng);
  }

  normalize(X) {
    return X.map((row) =>
      row.map((v, j) => (v - this.mean[j]) / (this.sd[j] || 1)),
    );
  }

  encodeParams(x) {
    const hidden = this.encoder.forward(x);
    const mu = this.muHead.forward(hidden);
    const logvar = this.logvarHead
      .forward(hidden)
      .map((v) => Math.max(-8, Math.min(8, v)));
    return { hidden, mu, logvar };
  }

  decode(z) {
    const hidden = this.decoderHidden.forward(z);
    return { hidden, output: this.decoderOut.forward(hidden) };
  }

  fit(X) {
    const { dim } = assertMatrix(X);
    this.dim = dim;
    this.mean = columnMeans(X);
    this.sd = columnSds(X, this.mean).map((v) => v || 1);
    const data = this.normalize(X);
    const rng = makeRng(this.seed);
    this.build(dim, rng);
    const optimizer = {
      learningRate: this.learningRate,
      weightDecay: 1e-5,
      beta1: 0.9,
      beta2: 0.999,
      epsilon: 1e-8,
    };
    this.lossHistory = [];
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      let epochLoss = 0;
      const order = rng.shuffle(data.map((_, i) => i));
      for (const index of order) {
        const x = data[index];
        const { hidden, mu, logvar } = this.encodeParams(x);
        const epsilon = mu.map(() => rng.gaussian());
        const std = logvar.map((v) => Math.exp(0.5 * v));
        const z = mu.map((m, i) => m + std[i] * epsilon[i]);
        const { hidden: decoderHidden, output } = this.decode(z);
        let reconLoss = 0;
        const gradOutput = output.map((value, j) => {
          const diff = value - x[j];
          reconLoss += diff * diff;
          return (2 * diff) / dim / data.length * 32;
        });
        let kl = 0;
        for (let i = 0; i < this.latentDim; i++) {
          kl += -0.5 * (1 + logvar[i] - mu[i] * mu[i] - Math.exp(logvar[i]));
        }
        epochLoss += reconLoss + this.klWeight * kl;
        const outBack = this.decoderOut.backward(
          decoderHidden,
          output,
          gradOutput,
        );
        const hiddenBack = this.decoderHidden.backward(
          z,
          decoderHidden,
          outBack.gradInput,
        );
        const gradZ = hiddenBack.gradInput;
        const gradMu = gradZ.map(
          (g, i) => g + (this.klWeight * mu[i] * 32) / data.length,
        );
        const gradLogvar = gradZ.map(
          (g, i) =>
            g * 0.5 * std[i] * epsilon[i] +
            (this.klWeight * 0.5 * (Math.exp(logvar[i]) - 1) * 32) / data.length,
        );
        const muBack = this.muHead.backward(hidden, mu, gradMu);
        const logvarBack = this.logvarHead.backward(hidden, logvar, gradLogvar);
        const gradHidden = muBack.gradInput.map(
          (g, i) => g + logvarBack.gradInput[i],
        );
        const encoderBack = this.encoder.backward(x, hidden, gradHidden);
        this.decoderOut.applyGradients(
          outBack.gradWeights,
          outBack.gradBiases,
          optimizer,
        );
        this.decoderHidden.applyGradients(
          hiddenBack.gradWeights,
          hiddenBack.gradBiases,
          optimizer,
        );
        this.muHead.applyGradients(muBack.gradWeights, muBack.gradBiases, optimizer);
        this.logvarHead.applyGradients(
          logvarBack.gradWeights,
          logvarBack.gradBiases,
          optimizer,
        );
        this.encoder.applyGradients(
          encoderBack.gradWeights,
          encoderBack.gradBiases,
          optimizer,
        );
      }
      this.lossHistory.push(epochLoss / data.length);
    }
    return this.finishFit(X);
  }

  score(X) {
    if (!this.encoder) throw new Error("VariationalAutoencoderLite not fitted");
    this.checkInput(X);
    return this.normalize(X).map((x) => {
      const { mu, logvar } = this.encodeParams(x);
      const { output } = this.decode(mu);
      let recon = 0;
      for (let j = 0; j < x.length; j++) {
        recon += (x[j] - output[j]) * (x[j] - output[j]);
      }
      let kl = 0;
      for (let i = 0; i < this.latentDim; i++) {
        kl += -0.5 * (1 + logvar[i] - mu[i] * mu[i] - Math.exp(logvar[i]));
      }
      return Math.sqrt(recon / x.length) + this.klWeight * Math.max(0, kl);
    });
  }

  latentMeans(X) {
    return this.normalize(X).map((x) => this.encodeParams(x).mu);
  }

  toJSON() {
    return {
      type: "VariationalAutoencoderLite",
      contamination: this.contamination,
      latentDim: this.latentDim,
      hiddenDim: this.hiddenDim,
      epochs: this.epochs,
      learningRate: this.learningRate,
      klWeight: this.klWeight,
      seed: this.seed,
      dim: this.dim,
      mean: this.mean,
      sd: this.sd,
      encoder: this.encoder.toJSON(),
      muHead: this.muHead.toJSON(),
      logvarHead: this.logvarHead.toJSON(),
      decoderHidden: this.decoderHidden.toJSON(),
      decoderOut: this.decoderOut.toJSON(),
      threshold: this.threshold,
      trainScores: this.trainScores,
    };
  }

  static fromJSON(data) {
    const model = new VariationalAutoencoderLite(data);
    model.dim = data.dim;
    model.mean = data.mean;
    model.sd = data.sd;
    model.encoder = DenseLayer.fromJSON(data.encoder);
    model.muHead = DenseLayer.fromJSON(data.muHead);
    model.logvarHead = DenseLayer.fromJSON(data.logvarHead);
    model.decoderHidden = DenseLayer.fromJSON(data.decoderHidden);
    model.decoderOut = DenseLayer.fromJSON(data.decoderOut);
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.fitted = true;
    return model;
  }
}
