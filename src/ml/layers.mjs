import { Variable, matmul, add, mul, customOp, reshapeVar } from "./autograd.mjs";
import { applyActivation } from "./activations.mjs";
import { ensureRng, initWeights } from "./rng.mjs";

export class Layer {
  constructor(name) {
    this.name = name;
    this.training = true;
  }
  forward() {
    throw new Error(`${this.name}.forward not implemented`);
  }
  params() {
    return [];
  }
  train() {
    this.training = true;
    return this;
  }
  eval() {
    this.training = false;
    return this;
  }
  describe() {
    return { type: this.name, params: this.params().map((p) => [...p.shape]) };
  }
}
export class Dense extends Layer {
  constructor(inFeatures, outFeatures, options = {}) {
    super("Dense");
    this.inFeatures = inFeatures;
    this.outFeatures = outFeatures;
    this.activation = options.activation ?? null;
    this.useBias = options.useBias ?? true;
    const rng = ensureRng(options.seed ?? 42);
    const scheme = options.init ?? (this.activation === "relu" || this.activation === "gelu" ? "he" : "xavier");
    const weights = initWeights(rng, inFeatures * outFeatures, inFeatures, outFeatures, scheme);
    this.weight = Variable.parameter(weights, [inFeatures, outFeatures], "weight");
    this.bias = this.useBias
      ? Variable.parameter(new Float64Array(outFeatures), [outFeatures], "bias")
      : null;
  }
  forward(input) {
    const x = input instanceof Variable ? input : Variable.from(input);
    if (x.ndim !== 2 || x.shape[1] !== this.inFeatures) {
      throw new RangeError(`Dense expected [batch, ${this.inFeatures}], got [${x.shape}]`);
    }
    let out = matmul(x, this.weight);
    if (this.bias) out = add(out, this.bias);
    if (this.activation) out = applyActivation(this.activation, out);
    return out;
  }
  params() {
    return this.bias ? [this.weight, this.bias] : [this.weight];
  }
  describe() {
    return {
      type: "Dense",
      inFeatures: this.inFeatures,
      outFeatures: this.outFeatures,
      activation: this.activation,
      useBias: this.useBias,
    };
  }
}
export class ActivationLayer extends Layer {
  constructor(activation) {
    super("Activation");
    this.activation = activation;
  }
  forward(input) {
    return applyActivation(this.activation, input);
  }
  describe() {
    return { type: "Activation", activation: this.activation };
  }
}
export class Flatten extends Layer {
  constructor() {
    super("Flatten");
  }
  forward(input) {
    const x = input instanceof Variable ? input : Variable.from(input);
    if (x.ndim < 2) throw new RangeError("Flatten needs at least 2D input");
    return reshapeVar(x, [x.shape[0], x.size / x.shape[0]]);
  }
  describe() {
    return { type: "Flatten" };
  }
}
export class Reshape extends Layer {
  constructor(shape) {
    super("Reshape");
    this.shape = Array.from(shape);
  }
  forward(input) {
    const x = input instanceof Variable ? input : Variable.from(input);
    return reshapeVar(x, [x.shape[0], ...this.shape]);
  }
  describe() {
    return { type: "Reshape", shape: [...this.shape] };
  }
}
export class Dropout extends Layer {
  constructor(rate = 0.5, options = {}) {
    super("Dropout");
    if (rate < 0 || rate >= 1) throw new RangeError("dropout rate must lie in [0,1)");
    this.rate = rate;
    this.rng = ensureRng(options.seed ?? 1234);
    this.lastMask = null;
  }
  forward(input) {
    const x = input instanceof Variable ? input : Variable.from(input);
    if (!this.training || this.rate === 0) {
      this.lastMask = null;
      return x;
    }
    const keep = 1 - this.rate;
    const mask = new Float64Array(x.size);
    for (let i = 0; i < x.size; i++) mask[i] = this.rng.next() < keep ? 1 / keep : 0;
    this.lastMask = mask;
    const out = new Float64Array(x.size);
    for (let i = 0; i < x.size; i++) out[i] = x.data[i] * mask[i];
    return customOp([x], out, x.shape, [
      (g) => {
        const grad = new Float64Array(x.size);
        for (let i = 0; i < x.size; i++) grad[i] = g[i] * mask[i];
        return grad;
      },
    ]);
  }
  describe() {
    return { type: "Dropout", rate: this.rate };
  }
}
export class LayerNorm extends Layer {
  constructor(normalizedShape, options = {}) {
    super("LayerNorm");
    this.normalizedShape = Array.isArray(normalizedShape) ? normalizedShape : [normalizedShape];
    this.eps = options.eps ?? 1e-5;
    const size = this.normalizedShape.reduce((a, b) => a * b, 1);
    this.gamma = Variable.parameter(new Float64Array(size).fill(1), this.normalizedShape, "gamma");
    this.beta = Variable.parameter(new Float64Array(size), this.normalizedShape, "beta");
  }
  forward(input) {
    const x = input instanceof Variable ? input : Variable.from(input);
    const normSize = this.gamma.size;
    if (x.size % normSize !== 0) throw new RangeError("LayerNorm shape does not divide input");
    const rows = x.size / normSize;
    const means = new Float64Array(rows);
    const invStds = new Float64Array(rows);
    const normalized = new Float64Array(x.size);
    const out = new Float64Array(x.size);
    for (let r = 0; r < rows; r++) {
      let mean = 0;
      for (let j = 0; j < normSize; j++) mean += x.data[r * normSize + j];
      mean /= normSize;
      let variance = 0;
      for (let j = 0; j < normSize; j++) variance += (x.data[r * normSize + j] - mean) ** 2;
      variance /= normSize;
      const invStd = 1 / Math.sqrt(variance + this.eps);
      means[r] = mean;
      invStds[r] = invStd;
      for (let j = 0; j < normSize; j++) {
        normalized[r * normSize + j] = (x.data[r * normSize + j] - mean) * invStd;
        out[r * normSize + j] = normalized[r * normSize + j] * this.gamma.data[j] + this.beta.data[j];
      }
    }
    const gamma = this.gamma;
    const beta = this.beta;
    return customOp([x, gamma, beta], out, x.shape, [
      (g) => {
        const grad = new Float64Array(x.size);
        for (let r = 0; r < rows; r++) {
          let sumDNorm = 0;
          let sumDNormTimesNorm = 0;
          for (let j = 0; j < normSize; j++) {
            const dNorm = g[r * normSize + j] * gamma.data[j];
            sumDNorm += dNorm;
            sumDNormTimesNorm += dNorm * normalized[r * normSize + j];
          }
          for (let j = 0; j < normSize; j++) {
            const dNorm = g[r * normSize + j] * gamma.data[j];
            grad[r * normSize + j] = (invStds[r] / normSize)
              * (normSize * dNorm - sumDNorm - normalized[r * normSize + j] * sumDNormTimesNorm);
          }
        }
        void means;
        return grad;
      },
      (g) => {
        const grad = new Float64Array(normSize);
        for (let r = 0; r < rows; r++) {
          for (let j = 0; j < normSize; j++) grad[j] += g[r * normSize + j] * normalized[r * normSize + j];
        }
        return grad;
      },
      (g) => {
        const grad = new Float64Array(normSize);
        for (let r = 0; r < rows; r++) {
          for (let j = 0; j < normSize; j++) grad[j] += g[r * normSize + j];
        }
        return grad;
      },
    ]);
  }
  params() {
    return [this.gamma, this.beta];
  }
  describe() {
    return { type: "LayerNorm", normalizedShape: [...this.normalizedShape], eps: this.eps };
  }
}
export class BatchNorm1d extends Layer {
  constructor(numFeatures, options = {}) {
    super("BatchNorm1d");
    this.numFeatures = numFeatures;
    this.eps = options.eps ?? 1e-5;
    this.momentum = options.momentum ?? 0.1;
    this.gamma = Variable.parameter(new Float64Array(numFeatures).fill(1), [numFeatures], "gamma");
    this.beta = Variable.parameter(new Float64Array(numFeatures), [numFeatures], "beta");
    this.runningMean = new Float64Array(numFeatures);
    this.runningVar = new Float64Array(numFeatures).fill(1);
  }
  forward(input) {
    const x = input instanceof Variable ? input : Variable.from(input);
    if (x.ndim !== 2 || x.shape[1] !== this.numFeatures) {
      throw new RangeError(`BatchNorm1d expected [batch, ${this.numFeatures}]`);
    }
    const [rows, cols] = x.shape;
    const means = new Float64Array(cols);
    const variances = new Float64Array(cols);
    if (this.training) {
      for (let j = 0; j < cols; j++) {
        let mean = 0;
        for (let i = 0; i < rows; i++) mean += x.data[i * cols + j];
        mean /= rows;
        let variance = 0;
        for (let i = 0; i < rows; i++) variance += (x.data[i * cols + j] - mean) ** 2;
        variance /= rows;
        means[j] = mean;
        variances[j] = variance;
        this.runningMean[j] = (1 - this.momentum) * this.runningMean[j] + this.momentum * mean;
        const unbiased = rows > 1 ? (variance * rows) / (rows - 1) : variance;
        this.runningVar[j] = (1 - this.momentum) * this.runningVar[j] + this.momentum * unbiased;
      }
    } else {
      means.set(this.runningMean);
      variances.set(this.runningVar);
    }
    const normalized = new Float64Array(x.size);
    const out = new Float64Array(x.size);
    const invStds = new Float64Array(cols);
    for (let j = 0; j < cols; j++) invStds[j] = 1 / Math.sqrt(variances[j] + this.eps);
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        normalized[i * cols + j] = (x.data[i * cols + j] - means[j]) * invStds[j];
        out[i * cols + j] = normalized[i * cols + j] * this.gamma.data[j] + this.beta.data[j];
      }
    }
    const gamma = this.gamma;
    const beta = this.beta;
    const training = this.training;
    return customOp([x, gamma, beta], out, x.shape, [
      (g) => {
        const grad = new Float64Array(x.size);
        for (let j = 0; j < cols; j++) {
          if (!training) {
            for (let i = 0; i < rows; i++) grad[i * cols + j] = g[i * cols + j] * gamma.data[j] * invStds[j];
            continue;
          }
          let sumDNorm = 0;
          let sumDNormTimesNorm = 0;
          for (let i = 0; i < rows; i++) {
            const dNorm = g[i * cols + j] * gamma.data[j];
            sumDNorm += dNorm;
            sumDNormTimesNorm += dNorm * normalized[i * cols + j];
          }
          for (let i = 0; i < rows; i++) {
            const dNorm = g[i * cols + j] * gamma.data[j];
            grad[i * cols + j] = (invStds[j] / rows)
              * (rows * dNorm - sumDNorm - normalized[i * cols + j] * sumDNormTimesNorm);
          }
        }
        return grad;
      },
      (g) => {
        const grad = new Float64Array(cols);
        for (let i = 0; i < rows; i++) {
          for (let j = 0; j < cols; j++) grad[j] += g[i * cols + j] * normalized[i * cols + j];
        }
        return grad;
      },
      (g) => {
        const grad = new Float64Array(cols);
        for (let i = 0; i < rows; i++) {
          for (let j = 0; j < cols; j++) grad[j] += g[i * cols + j];
        }
        return grad;
      },
    ]);
  }
  params() {
    return [this.gamma, this.beta];
  }
  describe() {
    return { type: "BatchNorm1d", numFeatures: this.numFeatures, eps: this.eps, momentum: this.momentum };
  }
}
export class Embedding extends Layer {
  constructor(numEmbeddings, embeddingDim, options = {}) {
    super("Embedding");
    this.numEmbeddings = numEmbeddings;
    this.embeddingDim = embeddingDim;
    const rng = ensureRng(options.seed ?? 42);
    const weights = rng.gaussianArray(numEmbeddings * embeddingDim, 0, options.initStd ?? 0.05);
    this.weight = Variable.parameter(weights, [numEmbeddings, embeddingDim], "weight");
    this.paddingIdx = options.paddingIdx ?? null;
    if (this.paddingIdx !== null) {
      for (let j = 0; j < embeddingDim; j++) this.weight.data[this.paddingIdx * embeddingDim + j] = 0;
    }
  }
  forward(indices) {
    const flat = Array.isArray(indices[0]) ? indices.flat() : Array.from(indices);
    const rows = Array.isArray(indices[0]) ? indices.length : 1;
    const seqLen = flat.length / rows;
    const dim = this.embeddingDim;
    const out = new Float64Array(flat.length * dim);
    for (let i = 0; i < flat.length; i++) {
      const idx = flat[i];
      if (!Number.isInteger(idx) || idx < 0 || idx >= this.numEmbeddings) {
        throw new RangeError(`embedding index ${idx} out of range`);
      }
      for (let j = 0; j < dim; j++) out[i * dim + j] = this.weight.data[idx * dim + j];
    }
    const shape = Array.isArray(indices[0]) ? [rows, seqLen, dim] : [flat.length, dim];
    const weight = this.weight;
    const paddingIdx = this.paddingIdx;
    return customOp([weight], out, shape, [
      (g) => {
        const grad = new Float64Array(weight.size);
        for (let i = 0; i < flat.length; i++) {
          const idx = flat[i];
          if (idx === paddingIdx) continue;
          for (let j = 0; j < dim; j++) grad[idx * dim + j] += g[i * dim + j];
        }
        return grad;
      },
    ]);
  }
  params() {
    return [this.weight];
  }
  describe() {
    return {
      type: "Embedding",
      numEmbeddings: this.numEmbeddings,
      embeddingDim: this.embeddingDim,
      paddingIdx: this.paddingIdx,
    };
  }
}
function pair(value, fallback) {
  if (value === undefined || value === null) return fallback;
  return Array.isArray(value) ? value : [value, value];
}
export class Conv2D extends Layer {
  constructor(inChannels, outChannels, kernelSize, options = {}) {
    super("Conv2D");
    this.inChannels = inChannels;
    this.outChannels = outChannels;
    this.kernelSize = pair(kernelSize, [3, 3]);
    this.stride = pair(options.stride, [1, 1]);
    this.padding = pair(options.padding, [0, 0]);
    this.activation = options.activation ?? null;
    this.useBias = options.useBias ?? true;
    const [kh, kw] = this.kernelSize;
    const rng = ensureRng(options.seed ?? 42);
    const fanIn = inChannels * kh * kw;
    const fanOut = outChannels * kh * kw;
    const weights = initWeights(rng, outChannels * fanIn, fanIn, fanOut, options.init ?? "he");
    this.weight = Variable.parameter(weights, [outChannels, inChannels, kh, kw], "weight");
    this.bias = this.useBias
      ? Variable.parameter(new Float64Array(outChannels), [outChannels], "bias")
      : null;
  }
  outputShape(inputShape) {
    const [n, , h, w] = inputShape;
    const [kh, kw] = this.kernelSize;
    const oh = Math.floor((h + 2 * this.padding[0] - kh) / this.stride[0]) + 1;
    const ow = Math.floor((w + 2 * this.padding[1] - kw) / this.stride[1]) + 1;
    if (oh <= 0 || ow <= 0) throw new RangeError("kernel larger than padded input");
    return [n, this.outChannels, oh, ow];
  }
  forward(input) {
    const x = input instanceof Variable ? input : Variable.from(input);
    if (x.ndim !== 4 || x.shape[1] !== this.inChannels) {
      throw new RangeError(`Conv2D expected [N, ${this.inChannels}, H, W], got [${x.shape}]`);
    }
    const [n, c, h, w] = x.shape;
    const [kh, kw] = this.kernelSize;
    const [sh, sw] = this.stride;
    const [ph, pw] = this.padding;
    const outShape = this.outputShape(x.shape);
    const [, f, oh, ow] = outShape;
    const weight = this.weight;
    const bias = this.bias;
    const out = new Float64Array(n * f * oh * ow);
    for (let ni = 0; ni < n; ni++) {
      for (let fi = 0; fi < f; fi++) {
        for (let oy = 0; oy < oh; oy++) {
          for (let ox = 0; ox < ow; ox++) {
            let sum = bias ? bias.data[fi] : 0;
            for (let ci = 0; ci < c; ci++) {
              for (let ky = 0; ky < kh; ky++) {
                const iy = oy * sh + ky - ph;
                if (iy < 0 || iy >= h) continue;
                for (let kx = 0; kx < kw; kx++) {
                  const ix = ox * sw + kx - pw;
                  if (ix < 0 || ix >= w) continue;
                  const xv = x.data[((ni * c + ci) * h + iy) * w + ix];
                  const wv = weight.data[((fi * c + ci) * kh + ky) * kw + kx];
                  sum += xv * wv;
                }
              }
            }
            out[((ni * f + fi) * oh + oy) * ow + ox] = sum;
          }
        }
      }
    }
    const inputs = bias ? [x, weight, bias] : [x, weight];
    const backwardX = (g) => {
      const grad = new Float64Array(x.size);
      for (let ni = 0; ni < n; ni++) {
        for (let fi = 0; fi < f; fi++) {
          for (let oy = 0; oy < oh; oy++) {
            for (let ox = 0; ox < ow; ox++) {
              const gv = g[((ni * f + fi) * oh + oy) * ow + ox];
              if (gv === 0) continue;
              for (let ci = 0; ci < c; ci++) {
                for (let ky = 0; ky < kh; ky++) {
                  const iy = oy * sh + ky - ph;
                  if (iy < 0 || iy >= h) continue;
                  for (let kx = 0; kx < kw; kx++) {
                    const ix = ox * sw + kx - pw;
                    if (ix < 0 || ix >= w) continue;
                    const wv = weight.data[((fi * c + ci) * kh + ky) * kw + kx];
                    grad[((ni * c + ci) * h + iy) * w + ix] += gv * wv;
                  }
                }
              }
            }
          }
        }
      }
      return grad;
    };
    const backwardWeight = (g) => {
      const grad = new Float64Array(weight.size);
      for (let ni = 0; ni < n; ni++) {
        for (let fi = 0; fi < f; fi++) {
          for (let oy = 0; oy < oh; oy++) {
            for (let ox = 0; ox < ow; ox++) {
              const gv = g[((ni * f + fi) * oh + oy) * ow + ox];
              if (gv === 0) continue;
              for (let ci = 0; ci < c; ci++) {
                for (let ky = 0; ky < kh; ky++) {
                  const iy = oy * sh + ky - ph;
                  if (iy < 0 || iy >= h) continue;
                  for (let kx = 0; kx < kw; kx++) {
                    const ix = ox * sw + kx - pw;
                    if (ix < 0 || ix >= w) continue;
                    const xv = x.data[((ni * c + ci) * h + iy) * w + ix];
                    grad[((fi * c + ci) * kh + ky) * kw + kx] += gv * xv;
                  }
                }
              }
            }
          }
        }
      }
      return grad;
    };
    const backwardBias = (g) => {
      const grad = new Float64Array(f);
      for (let ni = 0; ni < n; ni++) {
        for (let fi = 0; fi < f; fi++) {
          for (let oy = 0; oy < oh; oy++) {
            for (let ox = 0; ox < ow; ox++) grad[fi] += g[((ni * f + fi) * oh + oy) * ow + ox];
          }
        }
      }
      return grad;
    };
    const backwardFns = bias ? [backwardX, backwardWeight, backwardBias] : [backwardX, backwardWeight];
    let result = customOp(inputs, out, outShape, backwardFns);
    if (this.activation) result = applyActivation(this.activation, result);
    return result;
  }
  params() {
    return this.bias ? [this.weight, this.bias] : [this.weight];
  }
  describe() {
    return {
      type: "Conv2D",
      inChannels: this.inChannels,
      outChannels: this.outChannels,
      kernelSize: [...this.kernelSize],
      stride: [...this.stride],
      padding: [...this.padding],
      activation: this.activation,
      useBias: this.useBias,
    };
  }
}
export class MaxPool2D extends Layer {
  constructor(kernelSize = 2, options = {}) {
    super("MaxPool2D");
    this.kernelSize = pair(kernelSize, [2, 2]);
    this.stride = pair(options.stride, this.kernelSize);
    this.padding = pair(options.padding, [0, 0]);
  }
  forward(input) {
    const x = input instanceof Variable ? input : Variable.from(input);
    if (x.ndim !== 4) throw new RangeError("MaxPool2D needs [N,C,H,W] input");
    const [n, c, h, w] = x.shape;
    const [kh, kw] = this.kernelSize;
    const [sh, sw] = this.stride;
    const [ph, pw] = this.padding;
    const oh = Math.floor((h + 2 * ph - kh) / sh) + 1;
    const ow = Math.floor((w + 2 * pw - kw) / sw) + 1;
    if (oh <= 0 || ow <= 0) throw new RangeError("pool kernel larger than input");
    const out = new Float64Array(n * c * oh * ow);
    const argmax = new Int32Array(n * c * oh * ow).fill(-1);
    for (let ni = 0; ni < n; ni++) {
      for (let ci = 0; ci < c; ci++) {
        for (let oy = 0; oy < oh; oy++) {
          for (let ox = 0; ox < ow; ox++) {
            let best = -Infinity;
            let bestIndex = -1;
            for (let ky = 0; ky < kh; ky++) {
              const iy = oy * sh + ky - ph;
              if (iy < 0 || iy >= h) continue;
              for (let kx = 0; kx < kw; kx++) {
                const ix = ox * sw + kx - pw;
                if (ix < 0 || ix >= w) continue;
                const index = ((ni * c + ci) * h + iy) * w + ix;
                if (x.data[index] > best) {
                  best = x.data[index];
                  bestIndex = index;
                }
              }
            }
            const outIndex = ((ni * c + ci) * oh + oy) * ow + ox;
            out[outIndex] = best;
            argmax[outIndex] = bestIndex;
          }
        }
      }
    }
    return customOp([x], out, [n, c, oh, ow], [
      (g) => {
        const grad = new Float64Array(x.size);
        for (let i = 0; i < g.length; i++) {
          if (argmax[i] >= 0) grad[argmax[i]] += g[i];
        }
        return grad;
      },
    ]);
  }
  describe() {
    return {
      type: "MaxPool2D",
      kernelSize: [...this.kernelSize],
      stride: [...this.stride],
      padding: [...this.padding],
    };
  }
}
export class AvgPool2D extends Layer {
  constructor(kernelSize = 2, options = {}) {
    super("AvgPool2D");
    this.kernelSize = pair(kernelSize, [2, 2]);
    this.stride = pair(options.stride, this.kernelSize);
  }
  forward(input) {
    const x = input instanceof Variable ? input : Variable.from(input);
    if (x.ndim !== 4) throw new RangeError("AvgPool2D needs [N,C,H,W] input");
    const [n, c, h, w] = x.shape;
    const [kh, kw] = this.kernelSize;
    const [sh, sw] = this.stride;
    const oh = Math.floor((h - kh) / sh) + 1;
    const ow = Math.floor((w - kw) / sw) + 1;
    const out = new Float64Array(n * c * oh * ow);
    const area = kh * kw;
    for (let ni = 0; ni < n; ni++) {
      for (let ci = 0; ci < c; ci++) {
        for (let oy = 0; oy < oh; oy++) {
          for (let ox = 0; ox < ow; ox++) {
            let sum = 0;
            for (let ky = 0; ky < kh; ky++) {
              for (let kx = 0; kx < kw; kx++) {
                sum += x.data[((ni * c + ci) * h + oy * sh + ky) * w + ox * sw + kx];
              }
            }
            out[((ni * c + ci) * oh + oy) * ow + ox] = sum / area;
          }
        }
      }
    }
    return customOp([x], out, [n, c, oh, ow], [
      (g) => {
        const grad = new Float64Array(x.size);
        for (let ni = 0; ni < n; ni++) {
          for (let ci = 0; ci < c; ci++) {
            for (let oy = 0; oy < oh; oy++) {
              for (let ox = 0; ox < ow; ox++) {
                const share = g[((ni * c + ci) * oh + oy) * ow + ox] / area;
                for (let ky = 0; ky < kh; ky++) {
                  for (let kx = 0; kx < kw; kx++) {
                    grad[((ni * c + ci) * h + oy * sh + ky) * w + ox * sw + kx] += share;
                  }
                }
              }
            }
          }
        }
        return grad;
      },
    ]);
  }
  describe() {
    return { type: "AvgPool2D", kernelSize: [...this.kernelSize], stride: [...this.stride] };
  }
}
export class GlobalAvgPool2D extends Layer {
  constructor() {
    super("GlobalAvgPool2D");
  }
  forward(input) {
    const x = input instanceof Variable ? input : Variable.from(input);
    if (x.ndim !== 4) throw new RangeError("GlobalAvgPool2D needs [N,C,H,W]");
    const [n, c, h, w] = x.shape;
    const out = new Float64Array(n * c);
    for (let ni = 0; ni < n; ni++) {
      for (let ci = 0; ci < c; ci++) {
        let sum = 0;
        for (let i = 0; i < h * w; i++) sum += x.data[(ni * c + ci) * h * w + i];
        out[ni * c + ci] = sum / (h * w);
      }
    }
    return customOp([x], out, [n, c], [
      (g) => {
        const grad = new Float64Array(x.size);
        for (let ni = 0; ni < n; ni++) {
          for (let ci = 0; ci < c; ci++) {
            const share = g[ni * c + ci] / (h * w);
            for (let i = 0; i < h * w; i++) grad[(ni * c + ci) * h * w + i] = share;
          }
        }
        return grad;
      },
    ]);
  }
  describe() {
    return { type: "GlobalAvgPool2D" };
  }
}
export class Sequential extends Layer {
  constructor(layers = []) {
    super("Sequential");
    this.layers = [...layers];
  }
  add(layer) {
    this.layers.push(layer);
    return this;
  }
  forward(input) {
    let current = input;
    for (const layer of this.layers) current = layer.forward(current);
    return current;
  }
  params() {
    const out = [];
    for (const layer of this.layers) out.push(...layer.params());
    return out;
  }
  train() {
    this.training = true;
    for (const layer of this.layers) layer.train();
    return this;
  }
  eval() {
    this.training = false;
    for (const layer of this.layers) layer.eval();
    return this;
  }
  describe() {
    return { type: "Sequential", layers: this.layers.map((l) => l.describe()) };
  }
  summary() {
    const lines = [];
    let total = 0;
    this.layers.forEach((layer, i) => {
      const count = layer.params().reduce((sum, p) => sum + p.size, 0);
      total += count;
      lines.push(`${i}: ${layer.name} params=${count}`);
    });
    lines.push(`total params=${total}`);
    return lines.join("\n");
  }
  countParams() {
    return this.params().reduce((sum, p) => sum + p.size, 0);
  }
}
export class ResidualBlock extends Layer {
  constructor(features, options = {}) {
    super("ResidualBlock");
    this.features = features;
    this.activation = options.activation ?? "relu";
    const rng = ensureRng(options.seed ?? 42);
    this.first = new Dense(features, features, { activation: this.activation, seed: rng.int(0, 1e9) });
    this.norm = new LayerNorm(features);
    this.second = new Dense(features, features, { seed: rng.int(0, 1e9) });
    this.dropout = new Dropout(options.dropout ?? 0, { seed: rng.int(0, 1e9) });
  }
  forward(input) {
    const x = input instanceof Variable ? input : Variable.from(input);
    let hidden = this.first.forward(x);
    hidden = this.norm.forward(hidden);
    hidden = this.second.forward(hidden);
    hidden = this.dropout.forward(hidden);
    const summed = add(x, hidden);
    return applyActivation(this.activation, summed);
  }
  params() {
    return [...this.first.params(), ...this.norm.params(), ...this.second.params()];
  }
  train() {
    this.training = true;
    for (const layer of [this.first, this.norm, this.second, this.dropout]) layer.train();
    return this;
  }
  eval() {
    this.training = false;
    for (const layer of [this.first, this.norm, this.second, this.dropout]) layer.eval();
    return this;
  }
  describe() {
    return { type: "ResidualBlock", features: this.features, activation: this.activation };
  }
}
export function mlp(sizes, options = {}) {
  if (sizes.length < 2) throw new RangeError("mlp needs at least input and output sizes");
  const rng = ensureRng(options.seed ?? 42);
  const hiddenActivation = options.hiddenActivation ?? "relu";
  const layers = [];
  for (let i = 0; i < sizes.length - 1; i++) {
    const isLast = i === sizes.length - 2;
    layers.push(new Dense(sizes[i], sizes[i + 1], {
      activation: isLast ? (options.outputActivation ?? null) : hiddenActivation,
      seed: rng.int(0, 1e9),
    }));
    if (!isLast && options.dropout) {
      layers.push(new Dropout(options.dropout, { seed: rng.int(0, 1e9) }));
    }
    if (!isLast && options.layerNorm) layers.push(new LayerNorm(sizes[i + 1]));
  }
  return new Sequential(layers);
}
export { mul as _mulForLayerComposition };
