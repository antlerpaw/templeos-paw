import { Var, add, dropoutVar, embeddingLookup, geluVar, layerNorm, matmul, reluVar, rmsNorm, siluVar, tanhVar } from './autograd.mjs';
import { geluValue } from './tensor.mjs';
export function xavierStd(fanIn, fanOut) {
  return Math.sqrt(2 / (fanIn + fanOut));
}
export function kaimingStd(fanIn) {
  return Math.sqrt(2 / fanIn);
}
export function initMatrix(rows, cols, rng, scheme = 'normal', std = 0.02) {
  const data = new Float64Array(rows * cols);
  if (scheme === 'zeros') {
    return data;
  }
  if (scheme === 'ones') {
    data.fill(1);
    return data;
  }
  if (scheme === 'xavier') {
    const limit = Math.sqrt(6 / (rows + cols));
    rng.fillUniform(data, -limit, limit);
    return data;
  }
  if (scheme === 'kaiming') {
    rng.fillNormal(data, 0, kaimingStd(cols));
    return data;
  }
  if (scheme === 'orthogonal') {
    return orthogonalMatrix(rows, cols, rng, std === 0.02 ? 1 : std);
  }
  rng.fillNormal(data, 0, std);
  return data;
}
export function orthogonalMatrix(rows, cols, rng, gain = 1) {
  const tall = rows >= cols;
  const outer = tall ? rows : cols;
  const inner = tall ? cols : rows;
  const basis = [];
  for (let c = 0; c < inner; c++) {
    const vector = rng.normalArray(outer);
    for (const existing of basis) {
      let projection = 0;
      for (let i = 0; i < outer; i++) {
        projection += vector[i] * existing[i];
      }
      for (let i = 0; i < outer; i++) {
        vector[i] -= projection * existing[i];
      }
    }
    let norm = 0;
    for (let i = 0; i < outer; i++) {
      norm += vector[i] * vector[i];
    }
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < outer; i++) {
      vector[i] = vector[i] / norm * gain;
    }
    basis.push(vector);
  }
  const data = new Float64Array(rows * cols);
  for (let c = 0; c < inner; c++) {
    for (let i = 0; i < outer; i++) {
      if (tall) {
        data[i * cols + c] = basis[c][i];
      } else {
        data[c * cols + i] = basis[c][i];
      }
    }
  }
  return data;
}
export class Linear {
  constructor(inFeatures, outFeatures, rng, options = {}) {
    this.inFeatures = inFeatures;
    this.outFeatures = outFeatures;
    const scheme = options.scheme ?? 'normal';
    const std = options.std ?? 0.02;
    const weightData = initMatrix(inFeatures, outFeatures, rng, scheme, std);
    this.weight = new Var([inFeatures, outFeatures], weightData);
    this.useBias = options.bias !== false;
    if (this.useBias) {
      this.bias = new Var([outFeatures], new Float64Array(outFeatures));
    } else {
      this.bias = null;
    }
  }
  forward(x) {
    if (x.shape[1] !== this.inFeatures) {
      throw new RangeError(`Linear expected ${this.inFeatures} inputs, got ${x.shape[1]}`);
    }
    const projected = matmul(x, this.weight);
    if (!this.useBias) {
      return projected;
    }
    return add(projected, this.bias);
  }
  forwardVector(vector) {
    if (vector.length !== this.inFeatures) {
      throw new RangeError('Linear vector length mismatch');
    }
    const out = new Float64Array(this.outFeatures);
    for (let j = 0; j < this.outFeatures; j++) {
      let sum = this.useBias ? this.bias.data[j] : 0;
      for (let i = 0; i < this.inFeatures; i++) {
        sum += vector[i] * this.weight.data[i * this.outFeatures + j];
      }
      out[j] = sum;
    }
    return out;
  }
  params(prefix = 'linear') {
    const list = [{ name: `${prefix}.weight`, var: this.weight }];
    if (this.useBias) {
      list.push({ name: `${prefix}.bias`, var: this.bias });
    }
    return list;
  }
  paramCount() {
    return this.weight.size + (this.useBias ? this.bias.size : 0);
  }
}
export class LayerNormModule {
  constructor(dim, eps = 1e-5) {
    this.dim = dim;
    this.eps = eps;
    this.gamma = new Var([dim], new Float64Array(dim).fill(1));
    this.beta = new Var([dim], new Float64Array(dim));
  }
  forward(x) {
    return layerNorm(x, this.gamma, this.beta, this.eps);
  }
  forwardVector(vector) {
    if (vector.length !== this.dim) {
      throw new RangeError('LayerNorm vector length mismatch');
    }
    let mean = 0;
    for (const value of vector) {
      mean += value;
    }
    mean /= this.dim;
    let variance = 0;
    for (const value of vector) {
      const d = value - mean;
      variance += d * d;
    }
    variance /= this.dim;
    const invStd = 1 / Math.sqrt(variance + this.eps);
    const out = new Float64Array(this.dim);
    for (let i = 0; i < this.dim; i++) {
      out[i] = (vector[i] - mean) * invStd * this.gamma.data[i] + this.beta.data[i];
    }
    return out;
  }
  params(prefix = 'ln') {
    return [
      { name: `${prefix}.gamma`, var: this.gamma },
      { name: `${prefix}.beta`, var: this.beta },
    ];
  }
  paramCount() {
    return this.gamma.size + this.beta.size;
  }
}
export class RMSNormModule {
  constructor(dim, eps = 1e-6) {
    this.dim = dim;
    this.eps = eps;
    this.gamma = new Var([dim], new Float64Array(dim).fill(1));
  }
  forward(x) {
    return rmsNorm(x, this.gamma, this.eps);
  }
  forwardVector(vector) {
    let acc = 0;
    for (const value of vector) {
      acc += value * value;
    }
    const inv = 1 / Math.sqrt(acc / this.dim + this.eps);
    const out = new Float64Array(this.dim);
    for (let i = 0; i < this.dim; i++) {
      out[i] = vector[i] * inv * this.gamma.data[i];
    }
    return out;
  }
  params(prefix = 'rms') {
    return [{ name: `${prefix}.gamma`, var: this.gamma }];
  }
  paramCount() {
    return this.gamma.size;
  }
}
export class EmbeddingModule {
  constructor(vocabSize, dim, rng, std = 0.02) {
    this.vocabSize = vocabSize;
    this.dim = dim;
    const data = new Float64Array(vocabSize * dim);
    rng.fillNormal(data, 0, std);
    this.weight = new Var([vocabSize, dim], data);
  }
  forward(ids) {
    return embeddingLookup(this.weight, ids);
  }
  vector(id) {
    if (id < 0 || id >= this.vocabSize) {
      throw new RangeError(`embedding id ${id} out of range`);
    }
    return this.weight.data.slice(id * this.dim, (id + 1) * this.dim);
  }
  params(prefix = 'emb') {
    return [{ name: `${prefix}.weight`, var: this.weight }];
  }
  paramCount() {
    return this.weight.size;
  }
}
export function activationVar(name, x) {
  if (name === 'gelu') {
    return geluVar(x);
  }
  if (name === 'relu') {
    return reluVar(x);
  }
  if (name === 'silu') {
    return siluVar(x);
  }
  if (name === 'tanh') {
    return tanhVar(x);
  }
  if (name === 'identity') {
    return x;
  }
  throw new RangeError(`unknown activation ${name}`);
}
export class MLP {
  constructor(dim, hiddenDim, rng, options = {}) {
    this.dim = dim;
    this.hiddenDim = hiddenDim;
    this.activation = options.activation ?? 'gelu';
    this.dropout = options.dropout ?? 0;
    this.fc1 = new Linear(dim, hiddenDim, rng, options);
    this.fc2 = new Linear(hiddenDim, dim, rng, options);
  }
  forward(x, rng = null, training = false) {
    let hidden = this.fc1.forward(x);
    hidden = activationVar(this.activation, hidden);
    if (this.dropout > 0 && training) {
      if (!rng) {
        throw new TypeError('dropout MLP requires an rng in training mode');
      }
      hidden = dropoutVar(hidden, this.dropout, rng, true);
    }
    return this.fc2.forward(hidden);
  }
  forwardVector(vector) {
    const hidden = this.fc1.forwardVector(vector);
    for (let i = 0; i < hidden.length; i++) {
      hidden[i] = activationValue(this.activation, hidden[i]);
    }
    return this.fc2.forwardVector(hidden);
  }
  params(prefix = 'mlp') {
    return [...this.fc1.params(`${prefix}.fc1`), ...this.fc2.params(`${prefix}.fc2`)];
  }
  paramCount() {
    return this.fc1.paramCount() + this.fc2.paramCount();
  }
}
export function activationValue(name, x) {
  if (name === 'gelu') {
    return geluValue(x);
  }
  if (name === 'relu') {
    return x > 0 ? x : 0;
  }
  if (name === 'silu') {
    return x / (1 + Math.exp(-x));
  }
  if (name === 'tanh') {
    return Math.tanh(x);
  }
  if (name === 'identity') {
    return x;
  }
  throw new RangeError(`unknown activation ${name}`);
}
export class DropoutModule {
  constructor(probability) {
    if (probability < 0 || probability >= 1) {
      throw new RangeError('dropout probability must be in [0, 1)');
    }
    this.probability = probability;
  }
  forward(x, rng, training = false) {
    return dropoutVar(x, this.probability, rng, training);
  }
  params() {
    return [];
  }
}
export function countParams(paramList) {
  let total = 0;
  for (const entry of paramList) {
    total += entry.var.size;
  }
  return total;
}
export function zeroParamGrads(paramList) {
  for (const entry of paramList) {
    entry.var.zeroGrad();
  }
}
export function paramStats(paramList) {
  let count = 0;
  let sumSquares = 0;
  let maxAbs = 0;
  let gradSquares = 0;
  for (const entry of paramList) {
    for (let i = 0; i < entry.var.size; i++) {
      const value = entry.var.data[i];
      const grad = entry.var.grad[i];
      count += 1;
      sumSquares += value * value;
      gradSquares += grad * grad;
      maxAbs = Math.max(maxAbs, Math.abs(value));
    }
  }
  return {
    count,
    rms: Math.sqrt(sumSquares / Math.max(count, 1)),
    maxAbs,
    gradNorm: Math.sqrt(gradSquares),
  };
}
