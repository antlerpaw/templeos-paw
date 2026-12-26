import { SeededRNG, clamp } from "./rng.mjs";

export const ACTIVATIONS = {
  relu: {
    apply: (x) => (x > 0 ? x : 0),
    derivative: (x) => (x > 0 ? 1 : 0),
  },
  leakyRelu: {
    apply: (x) => (x > 0 ? x : 0.01 * x),
    derivative: (x) => (x > 0 ? 1 : 0.01),
  },
  tanh: {
    apply: (x) => Math.tanh(x),
    derivative: (x) => 1 - Math.tanh(x) * Math.tanh(x),
  },
  sigmoid: {
    apply: (x) => 1 / (1 + Math.exp(-x)),
    derivative: (x) => {
      const s = 1 / (1 + Math.exp(-x));
      return s * (1 - s);
    },
  },
  elu: {
    apply: (x) => (x > 0 ? x : Math.exp(x) - 1),
    derivative: (x) => (x > 0 ? 1 : Math.exp(x)),
  },
  identity: {
    apply: (x) => x,
    derivative: () => 1,
  },
};

export function huberLoss(error, delta = 1) {
  const absError = Math.abs(error);
  if (absError <= delta) {
    return 0.5 * error * error;
  }
  return delta * (absError - 0.5 * delta);
}

export function huberGradient(error, delta = 1) {
  return clamp(error, -delta, delta);
}

export class AdamOptimizer {
  constructor(options = {}) {
    this.lr = options.lr ?? 0.001;
    this.beta1 = options.beta1 ?? 0.9;
    this.beta2 = options.beta2 ?? 0.999;
    this.epsilon = options.epsilon ?? 1e-8;
    this.weightDecay = options.weightDecay ?? 0;
    this.stepCount = 0;
    this.m = null;
    this.v = null;
  }

  ensureState(shapes) {
    if (this.m !== null) {
      return;
    }
    this.m = shapes.map((shape) => new Array(shape).fill(0));
    this.v = shapes.map((shape) => new Array(shape).fill(0));
  }

  step(params, grads) {
    this.ensureState(params.map((p) => p.length));
    this.stepCount += 1;
    const biasCorrection1 = 1 - Math.pow(this.beta1, this.stepCount);
    const biasCorrection2 = 1 - Math.pow(this.beta2, this.stepCount);
    for (let layer = 0; layer < params.length; layer += 1) {
      for (let i = 0; i < params[layer].length; i += 1) {
        let grad = grads[layer][i];
        if (this.weightDecay > 0) {
          grad += this.weightDecay * params[layer][i];
        }
        this.m[layer][i] =
          this.beta1 * this.m[layer][i] + (1 - this.beta1) * grad;
        this.v[layer][i] =
          this.beta2 * this.v[layer][i] + (1 - this.beta2) * grad * grad;
        const mHat = this.m[layer][i] / biasCorrection1;
        const vHat = this.v[layer][i] / biasCorrection2;
        params[layer][i] -= (this.lr * mHat) / (Math.sqrt(vHat) + this.epsilon);
      }
    }
  }

  reset() {
    this.stepCount = 0;
    this.m = null;
    this.v = null;
  }
}

export class SGDOptimizer {
  constructor(options = {}) {
    this.lr = options.lr ?? 0.01;
    this.momentum = options.momentum ?? 0;
    this.weightDecay = options.weightDecay ?? 0;
    this.velocity = null;
    this.stepCount = 0;
  }

  ensureState(shapes) {
    if (this.velocity !== null) {
      return;
    }
    this.velocity = shapes.map((shape) => new Array(shape).fill(0));
  }

  step(params, grads) {
    this.ensureState(params.map((p) => p.length));
    this.stepCount += 1;
    for (let layer = 0; layer < params.length; layer += 1) {
      for (let i = 0; i < params[layer].length; i += 1) {
        let grad = grads[layer][i];
        if (this.weightDecay > 0) {
          grad += this.weightDecay * params[layer][i];
        }
        this.velocity[layer][i] =
          this.momentum * this.velocity[layer][i] - this.lr * grad;
        params[layer][i] += this.velocity[layer][i];
      }
    }
  }

  reset() {
    this.velocity = null;
    this.stepCount = 0;
  }
}

export class MLP {
  constructor(sizes, options = {}) {
    if (!Array.isArray(sizes) || sizes.length < 2) {
      throw new RangeError("MLP sizes must have at least input and output");
    }
    for (const size of sizes) {
      if (!Number.isInteger(size) || size <= 0) {
        throw new RangeError("layer sizes must be positive integers");
      }
    }
    this.sizes = Array.from(sizes);
    this.activationName = options.activation ?? "relu";
    this.outputActivationName = options.outputActivation ?? "identity";
    if (!ACTIVATIONS[this.activationName]) {
      throw new RangeError(`unknown activation ${this.activationName}`);
    }
    if (!ACTIVATIONS[this.outputActivationName]) {
      throw new RangeError(`unknown output activation ${this.outputActivationName}`);
    }
    const rng = options.rng ?? new SeededRNG(options.seed ?? 1);
    this.weights = [];
    this.biases = [];
    for (let layer = 0; layer < sizes.length - 1; layer += 1) {
      const fanIn = sizes[layer];
      const fanOut = sizes[layer + 1];
      const isOutput = layer === sizes.length - 2;
      let scale;
      if (isOutput) {
        scale = Math.sqrt(1 / fanIn) * (options.outputScale ?? 1);
      } else if (this.activationName === "tanh" || this.activationName === "sigmoid") {
        scale = Math.sqrt(1 / fanIn);
      } else {
        scale = Math.sqrt(2 / fanIn);
      }
      const matrix = new Array(fanOut * fanIn);
      for (let i = 0; i < matrix.length; i += 1) {
        matrix[i] = rng.gaussian(0, scale);
      }
      this.weights.push(matrix);
      this.biases.push(new Array(fanOut).fill(0));
    }
    const optimizerKind = options.optimizer ?? "adam";
    if (optimizerKind === "sgd") {
      this.optimizer = new SGDOptimizer(options);
    } else {
      this.optimizer = new AdamOptimizer(options);
    }
    this.gradClip = options.gradClip ?? null;
  }

  parameterCount() {
    let total = 0;
    for (let layer = 0; layer < this.weights.length; layer += 1) {
      total += this.weights[layer].length + this.biases[layer].length;
    }
    return total;
  }

  forwardCache(input) {
    if (input.length !== this.sizes[0]) {
      throw new RangeError(
        `expected input dim ${this.sizes[0]}, got ${input.length}`,
      );
    }
    const activations = [Array.from(input)];
    const preActivations = [];
    let current = Array.from(input);
    for (let layer = 0; layer < this.weights.length; layer += 1) {
      const fanIn = this.sizes[layer];
      const fanOut = this.sizes[layer + 1];
      const weights = this.weights[layer];
      const biases = this.biases[layer];
      const z = new Array(fanOut);
      for (let out = 0; out < fanOut; out += 1) {
        let acc = biases[out];
        const offset = out * fanIn;
        for (let i = 0; i < fanIn; i += 1) {
          acc += weights[offset + i] * current[i];
        }
        z[out] = acc;
      }
      preActivations.push(z);
      const isOutput = layer === this.weights.length - 1;
      const activation = isOutput
        ? ACTIVATIONS[this.outputActivationName]
        : ACTIVATIONS[this.activationName];
      current = z.map((value) => activation.apply(value));
      activations.push(current);
    }
    return { output: current, activations, preActivations };
  }

  forward(input) {
    return this.forwardCache(input).output;
  }

  predict(input) {
    return this.forward(input);
  }

  backward(cache, gradOutput) {
    const gradWeights = this.weights.map((w) => new Array(w.length).fill(0));
    const gradBiases = this.biases.map((b) => new Array(b.length).fill(0));
    let delta = Array.from(gradOutput);
    for (let layer = this.weights.length - 1; layer >= 0; layer -= 1) {
      const isOutput = layer === this.weights.length - 1;
      const activation = isOutput
        ? ACTIVATIONS[this.outputActivationName]
        : ACTIVATIONS[this.activationName];
      const z = cache.preActivations[layer];
      const localDelta = delta.map(
        (value, i) => value * activation.derivative(z[i]),
      );
      const prevActivation = cache.activations[layer];
      const fanIn = this.sizes[layer];
      const fanOut = this.sizes[layer + 1];
      for (let out = 0; out < fanOut; out += 1) {
        gradBiases[layer][out] = localDelta[out];
        const offset = out * fanIn;
        for (let i = 0; i < fanIn; i += 1) {
          gradWeights[layer][offset + i] = localDelta[out] * prevActivation[i];
        }
      }
      if (layer > 0) {
        const prevDelta = new Array(fanIn).fill(0);
        const weights = this.weights[layer];
        for (let i = 0; i < fanIn; i += 1) {
          let acc = 0;
          for (let out = 0; out < fanOut; out += 1) {
            acc += weights[out * fanIn + i] * localDelta[out];
          }
          prevDelta[i] = acc;
        }
        delta = prevDelta;
      }
    }
    return { gradWeights, gradBiases };
  }

  applyGradients(gradWeights, gradBiases, scale = 1) {
    const params = [];
    const grads = [];
    for (let layer = 0; layer < this.weights.length; layer += 1) {
      params.push(this.weights[layer]);
      grads.push(gradWeights[layer].map((g) => g * scale));
      params.push(this.biases[layer]);
      grads.push(gradBiases[layer].map((g) => g * scale));
    }
    if (this.gradClip !== null) {
      let normSquared = 0;
      for (const grad of grads) {
        for (const value of grad) {
          normSquared += value * value;
        }
      }
      const normValue = Math.sqrt(normSquared);
      if (normValue > this.gradClip) {
        const factor = this.gradClip / normValue;
        for (const grad of grads) {
          for (let i = 0; i < grad.length; i += 1) {
            grad[i] *= factor;
          }
        }
      }
    }
    this.optimizer.step(params, grads);
  }

  trainWithOutputGradient(input, gradOutput) {
    const cache = this.forwardCache(input);
    const { gradWeights, gradBiases } = this.backward(cache, gradOutput);
    this.applyGradients(gradWeights, gradBiases);
    return cache.output;
  }

  trainSample(input, target, options = {}) {
    const lossKind = options.loss ?? "mse";
    const cache = this.forwardCache(input);
    const output = cache.output;
    if (target.length !== output.length) {
      throw new RangeError("target dimension mismatch");
    }
    let loss = 0;
    const gradOutput = new Array(output.length);
    for (let i = 0; i < output.length; i += 1) {
      const error = output[i] - target[i];
      if (lossKind === "huber") {
        loss += huberLoss(error, options.huberDelta ?? 1);
        gradOutput[i] = huberGradient(error, options.huberDelta ?? 1);
      } else {
        loss += 0.5 * error * error;
        gradOutput[i] = error;
      }
    }
    const { gradWeights, gradBiases } = this.backward(cache, gradOutput);
    this.applyGradients(gradWeights, gradBiases);
    return loss;
  }

  trainBatch(inputs, targets, options = {}) {
    if (inputs.length === 0) {
      return 0;
    }
    if (inputs.length !== targets.length) {
      throw new RangeError("inputs and targets must align");
    }
    const lossKind = options.loss ?? "mse";
    const accumWeights = this.weights.map((w) => new Array(w.length).fill(0));
    const accumBiases = this.biases.map((b) => new Array(b.length).fill(0));
    let totalLoss = 0;
    for (let sample = 0; sample < inputs.length; sample += 1) {
      const cache = this.forwardCache(inputs[sample]);
      const output = cache.output;
      const target = targets[sample];
      const gradOutput = new Array(output.length);
      for (let i = 0; i < output.length; i += 1) {
        const error = output[i] - target[i];
        if (lossKind === "huber") {
          totalLoss += huberLoss(error, options.huberDelta ?? 1);
          gradOutput[i] = huberGradient(error, options.huberDelta ?? 1);
        } else {
          totalLoss += 0.5 * error * error;
          gradOutput[i] = error;
        }
        gradOutput[i] /= inputs.length;
      }
      const { gradWeights, gradBiases } = this.backward(cache, gradOutput);
      for (let layer = 0; layer < this.weights.length; layer += 1) {
        for (let i = 0; i < accumWeights[layer].length; i += 1) {
          accumWeights[layer][i] += gradWeights[layer][i];
        }
        for (let i = 0; i < accumBiases[layer].length; i += 1) {
          accumBiases[layer][i] += gradBiases[layer][i];
        }
      }
    }
    this.applyGradients(accumWeights, accumBiases);
    return totalLoss / inputs.length;
  }

  trainBatchWithGradients(inputs, gradOutputs) {
    if (inputs.length === 0) {
      return;
    }
    const accumWeights = this.weights.map((w) => new Array(w.length).fill(0));
    const accumBiases = this.biases.map((b) => new Array(b.length).fill(0));
    for (let sample = 0; sample < inputs.length; sample += 1) {
      const cache = this.forwardCache(inputs[sample]);
      const scaled = gradOutputs[sample].map((g) => g / inputs.length);
      const { gradWeights, gradBiases } = this.backward(cache, scaled);
      for (let layer = 0; layer < this.weights.length; layer += 1) {
        for (let i = 0; i < accumWeights[layer].length; i += 1) {
          accumWeights[layer][i] += gradWeights[layer][i];
        }
        for (let i = 0; i < accumBiases[layer].length; i += 1) {
          accumBiases[layer][i] += gradBiases[layer][i];
        }
      }
    }
    this.applyGradients(accumWeights, accumBiases);
  }

  getWeights() {
    return {
      sizes: Array.from(this.sizes),
      activation: this.activationName,
      outputActivation: this.outputActivationName,
      weights: this.weights.map((w) => Array.from(w)),
      biases: this.biases.map((b) => Array.from(b)),
    };
  }

  setWeights(data) {
    if (JSON.stringify(data.sizes) !== JSON.stringify(this.sizes)) {
      throw new RangeError("weight sizes do not match network architecture");
    }
    this.weights = data.weights.map((w) => Array.from(w));
    this.biases = data.biases.map((b) => Array.from(b));
    if (this.optimizer && typeof this.optimizer.reset === "function") {
      this.optimizer.reset();
    }
    return this;
  }

  clone(options = {}) {
    const copy = new MLP(this.sizes, {
      activation: this.activationName,
      outputActivation: this.outputActivationName,
      lr: this.optimizer.lr,
      ...options,
    });
    copy.weights = this.weights.map((w) => Array.from(w));
    copy.biases = this.biases.map((b) => Array.from(b));
    return copy;
  }

  copyFrom(other) {
    if (JSON.stringify(other.sizes) !== JSON.stringify(this.sizes)) {
      throw new RangeError("cannot copy from different architecture");
    }
    this.weights = other.weights.map((w) => Array.from(w));
    this.biases = other.biases.map((b) => Array.from(b));
    return this;
  }

  softUpdateFrom(other, tau) {
    if (tau < 0 || tau > 1) {
      throw new RangeError("tau must lie in [0, 1]");
    }
    for (let layer = 0; layer < this.weights.length; layer += 1) {
      for (let i = 0; i < this.weights[layer].length; i += 1) {
        this.weights[layer][i] =
          tau * other.weights[layer][i] + (1 - tau) * this.weights[layer][i];
      }
      for (let i = 0; i < this.biases[layer].length; i += 1) {
        this.biases[layer][i] =
          tau * other.biases[layer][i] + (1 - tau) * this.biases[layer][i];
      }
    }
    return this;
  }

  gradientCheck(input, target, epsilon = 1e-5) {
    const cache = this.forwardCache(input);
    const gradOutput = cache.output.map((value, i) => value - target[i]);
    const { gradWeights } = this.backward(cache, gradOutput);
    const lossAt = () => {
      const output = this.forward(input);
      let loss = 0;
      for (let i = 0; i < output.length; i += 1) {
        loss += 0.5 * (output[i] - target[i]) * (output[i] - target[i]);
      }
      return loss;
    };
    let maxError = 0;
    for (let layer = 0; layer < this.weights.length; layer += 1) {
      for (let i = 0; i < this.weights[layer].length; i += 1) {
        const original = this.weights[layer][i];
        this.weights[layer][i] = original + epsilon;
        const lossPlus = lossAt();
        this.weights[layer][i] = original - epsilon;
        const lossMinus = lossAt();
        this.weights[layer][i] = original;
        const numeric = (lossPlus - lossMinus) / (2 * epsilon);
        maxError = Math.max(maxError, Math.abs(numeric - gradWeights[layer][i]));
      }
    }
    return maxError;
  }
}

export class LinearModel {
  constructor(inputDim, outputDim, options = {}) {
    this.inputDim = inputDim;
    this.outputDim = outputDim;
    const rng = options.rng ?? new SeededRNG(options.seed ?? 1);
    const scale = options.scale ?? 0.01;
    this.weights = [];
    for (let out = 0; out < outputDim; out += 1) {
      const row = [];
      for (let i = 0; i < inputDim; i += 1) {
        row.push(rng.gaussian(0, scale));
      }
      this.weights.push(row);
    }
    this.bias = new Array(outputDim).fill(0);
  }

  forward(input) {
    const out = new Array(this.outputDim);
    for (let o = 0; o < this.outputDim; o += 1) {
      let acc = this.bias[o];
      for (let i = 0; i < this.inputDim; i += 1) {
        acc += this.weights[o][i] * input[i];
      }
      out[o] = acc;
    }
    return out;
  }

  update(input, gradOutput, lr) {
    for (let o = 0; o < this.outputDim; o += 1) {
      for (let i = 0; i < this.inputDim; i += 1) {
        this.weights[o][i] -= lr * gradOutput[o] * input[i];
      }
      this.bias[o] -= lr * gradOutput[o];
    }
  }

  clone() {
    const copy = new LinearModel(this.inputDim, this.outputDim, { seed: 0 });
    copy.weights = this.weights.map((row) => Array.from(row));
    copy.bias = Array.from(this.bias);
    return copy;
  }

  getWeights() {
    return {
      inputDim: this.inputDim,
      outputDim: this.outputDim,
      weights: this.weights.map((row) => Array.from(row)),
      bias: Array.from(this.bias),
    };
  }

  setWeights(data) {
    this.weights = data.weights.map((row) => Array.from(row));
    this.bias = Array.from(data.bias);
    return this;
  }
}
