import { RNG, clamp } from "./rng.mjs";
export class Tensor {
  constructor(data, rows, cols, parents = [], backwardFn = null) {
    this.data = data instanceof Float64Array ? data : Float64Array.from(data);
    this.rows = rows;
    this.cols = cols;
    this.grad = new Float64Array(rows * cols);
    this.parents = parents;
    this.backwardFn = backwardFn;
    if (this.data.length !== rows * cols) throw new RangeError("tensor size mismatch");
  }
  static zeros(rows, cols) {
    return new Tensor(new Float64Array(rows * cols), rows, cols);
  }
  static ones(rows, cols) {
    const data = new Float64Array(rows * cols);
    data.fill(1);
    return new Tensor(data, rows, cols);
  }
  static from2D(matrix) {
    const rows = matrix.length;
    const cols = rows ? matrix[0].length : 0;
    const data = new Float64Array(rows * cols);
    for (let r = 0; r < rows; r++) {
      if (matrix[r].length !== cols) throw new RangeError("ragged matrix");
      for (let c = 0; c < cols; c++) data[r * cols + c] = matrix[r][c];
    }
    return new Tensor(data, rows, cols);
  }
  static fromFlat(values, rows, cols) {
    return new Tensor(Float64Array.from(values), rows, cols);
  }
  static randn(rows, cols, rng, scale = 0.1) {
    const data = new Float64Array(rows * cols);
    for (let i = 0; i < data.length; i++) data[i] = rng.gaussian(0, scale);
    return new Tensor(data, rows, cols);
  }
  static xavier(rows, cols, rng) {
    return Tensor.randn(rows, cols, rng, Math.sqrt(2 / Math.max(1, rows + cols)));
  }
  static he(rows, cols, rng) {
    return Tensor.randn(rows, cols, rng, Math.sqrt(2 / Math.max(1, rows)));
  }
  to2D() {
    const out = [];
    for (let r = 0; r < this.rows; r++) {
      const row = [];
      for (let c = 0; c < this.cols; c++) row.push(this.data[r * this.cols + c]);
      out.push(row);
    }
    return out;
  }
  row(index) {
    return this.data.slice(index * this.cols, (index + 1) * this.cols);
  }
  item() {
    return this.data[0];
  }
  zeroGrad() {
    this.grad.fill(0);
  }
  detach() {
    return new Tensor(Float64Array.from(this.data), this.rows, this.cols);
  }
  backward(seed = null) {
    const order = [];
    const seen = new Set();
    const visit = (tensor) => {
      if (seen.has(tensor)) return;
      seen.add(tensor);
      for (const parent of tensor.parents) visit(parent);
      order.push(tensor);
    };
    visit(this);
    if (seed) {
      for (let i = 0; i < this.grad.length; i++) this.grad[i] += seed[i];
    } else {
      for (let i = 0; i < this.grad.length; i++) this.grad[i] += 1;
    }
    for (let i = order.length - 1; i >= 0; i--) {
      const tensor = order[i];
      if (tensor.backwardFn) tensor.backwardFn(tensor.grad);
    }
  }
}
function makeTensor(data, rows, cols, parents, backwardFn) {
  return new Tensor(data, rows, cols, parents, backwardFn);
}
export function matmul(a, b) {
  if (a.cols !== b.rows) throw new RangeError("matmul shape mismatch");
  const rows = a.rows;
  const inner = a.cols;
  const cols = b.cols;
  const data = new Float64Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < inner; k++) {
      const av = a.data[r * inner + k];
      if (av === 0) continue;
      for (let c = 0; c < cols; c++) data[r * cols + c] += av * b.data[k * cols + c];
    }
  }
  return makeTensor(data, rows, cols, [a, b], (grad) => {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const g = grad[r * cols + c];
        if (g === 0) continue;
        for (let k = 0; k < inner; k++) {
          a.grad[r * inner + k] += g * b.data[k * cols + c];
          b.grad[k * cols + c] += g * a.data[r * inner + k];
        }
      }
    }
  });
}
export function transpose(a) {
  const data = new Float64Array(a.rows * a.cols);
  for (let r = 0; r < a.rows; r++) {
    for (let c = 0; c < a.cols; c++) data[c * a.rows + r] = a.data[r * a.cols + c];
  }
  return makeTensor(data, a.cols, a.rows, [a], (grad) => {
    for (let r = 0; r < a.rows; r++) {
      for (let c = 0; c < a.cols; c++) a.grad[r * a.cols + c] += grad[c * a.rows + r];
    }
  });
}
export function add(a, b) {
  if (a.rows !== b.rows || a.cols !== b.cols) throw new RangeError("add shape mismatch");
  const data = new Float64Array(a.data.length);
  for (let i = 0; i < data.length; i++) data[i] = a.data[i] + b.data[i];
  return makeTensor(data, a.rows, a.cols, [a, b], (grad) => {
    for (let i = 0; i < grad.length; i++) {
      a.grad[i] += grad[i];
      b.grad[i] += grad[i];
    }
  });
}
export function sub(a, b) {
  if (a.rows !== b.rows || a.cols !== b.cols) throw new RangeError("sub shape mismatch");
  const data = new Float64Array(a.data.length);
  for (let i = 0; i < data.length; i++) data[i] = a.data[i] - b.data[i];
  return makeTensor(data, a.rows, a.cols, [a, b], (grad) => {
    for (let i = 0; i < grad.length; i++) {
      a.grad[i] += grad[i];
      b.grad[i] -= grad[i];
    }
  });
}
export function mulElem(a, b) {
  if (a.rows !== b.rows || a.cols !== b.cols) throw new RangeError("mul shape mismatch");
  const data = new Float64Array(a.data.length);
  for (let i = 0; i < data.length; i++) data[i] = a.data[i] * b.data[i];
  return makeTensor(data, a.rows, a.cols, [a, b], (grad) => {
    for (let i = 0; i < grad.length; i++) {
      a.grad[i] += grad[i] * b.data[i];
      b.grad[i] += grad[i] * a.data[i];
    }
  });
}
export function scale(a, factor) {
  const data = new Float64Array(a.data.length);
  for (let i = 0; i < data.length; i++) data[i] = a.data[i] * factor;
  return makeTensor(data, a.rows, a.cols, [a], (grad) => {
    for (let i = 0; i < grad.length; i++) a.grad[i] += grad[i] * factor;
  });
}
export function addBias(a, bias) {
  if (bias.cols !== a.cols || bias.rows !== 1) throw new RangeError("bias shape mismatch");
  const data = new Float64Array(a.data.length);
  for (let r = 0; r < a.rows; r++) {
    for (let c = 0; c < a.cols; c++) data[r * a.cols + c] = a.data[r * a.cols + c] + bias.data[c];
  }
  return makeTensor(data, a.rows, a.cols, [a, bias], (grad) => {
    for (let r = 0; r < a.rows; r++) {
      for (let c = 0; c < a.cols; c++) {
        a.grad[r * a.cols + c] += grad[r * a.cols + c];
        bias.grad[c] += grad[r * a.cols + c];
      }
    }
  });
}
export function addRowVector(a, vector) {
  return addBias(a, vector);
}
export function linear(x, weight, bias = null) {
  const projected = matmul(x, weight);
  return bias ? addBias(projected, bias) : projected;
}
function unary(a, forward, derivative) {
  const data = new Float64Array(a.data.length);
  for (let i = 0; i < data.length; i++) data[i] = forward(a.data[i]);
  return makeTensor(data, a.rows, a.cols, [a], (grad) => {
    for (let i = 0; i < grad.length; i++) a.grad[i] += grad[i] * derivative(a.data[i], data[i]);
  });
}
export function relu(a) {
  return unary(a, (x) => Math.max(0, x), (x) => (x > 0 ? 1 : 0));
}
export function leakyRelu(a, alpha = 0.01) {
  return unary(a, (x) => (x > 0 ? x : alpha * x), (x) => (x > 0 ? 1 : alpha));
}
export function tanh(a) {
  return unary(a, (x) => Math.tanh(x), (x, y) => 1 - y * y);
}
export function sigmoid(a) {
  return unary(a, (x) => 1 / (1 + Math.exp(-clamp(x, -30, 30))), (x, y) => y * (1 - y));
}
export function gelu(a) {
  const forward = (x) => 0.5 * x * (1 + Math.tanh(0.7978845608 * (x + 0.044715 * x * x * x)));
  const derivative = (x) => {
    const inner = 0.7978845608 * (x + 0.044715 * x * x * x);
    const t = Math.tanh(inner);
    const dInner = 0.7978845608 * (1 + 3 * 0.044715 * x * x);
    return 0.5 * (1 + t) + 0.5 * x * (1 - t * t) * dInner;
  };
  return unary(a, forward, derivative);
}
export function silu(a) {
  const forward = (x) => x / (1 + Math.exp(-clamp(x, -30, 30)));
  const derivative = (x, y) => {
    const s = 1 / (1 + Math.exp(-clamp(x, -30, 30)));
    return s + x * s * (1 - s);
  };
  return unary(a, forward, derivative);
}
export function expTensor(a) {
  return unary(a, (x) => Math.exp(clamp(x, -30, 30)), (x, y) => y);
}
export function logTensor(a) {
  return unary(a, (x) => Math.log(Math.max(1e-12, x)), (x) => 1 / Math.max(1e-12, x));
}
export function square(a) {
  return unary(a, (x) => x * x, (x) => 2 * x);
}
export function softmaxRows(a) {
  const data = new Float64Array(a.data.length);
  for (let r = 0; r < a.rows; r++) {
    let max = -Infinity;
    for (let c = 0; c < a.cols; c++) max = Math.max(max, a.data[r * a.cols + c]);
    let sum = 0;
    for (let c = 0; c < a.cols; c++) {
      data[r * a.cols + c] = Math.exp(a.data[r * a.cols + c] - max);
      sum += data[r * a.cols + c];
    }
    for (let c = 0; c < a.cols; c++) data[r * a.cols + c] /= sum;
  }
  return makeTensor(data, a.rows, a.cols, [a], (grad) => {
    for (let r = 0; r < a.rows; r++) {
      let dot = 0;
      for (let c = 0; c < a.cols; c++) dot += grad[r * a.cols + c] * data[r * a.cols + c];
      for (let c = 0; c < a.cols; c++) {
        a.grad[r * a.cols + c] += data[r * a.cols + c] * (grad[r * a.cols + c] - dot);
      }
    }
  });
}
export function addConstantMatrix(a, constant) {
  const data = new Float64Array(a.data.length);
  for (let i = 0; i < data.length; i++) data[i] = a.data[i] + constant[i];
  return makeTensor(data, a.rows, a.cols, [a], (grad) => {
    for (let i = 0; i < grad.length; i++) a.grad[i] += grad[i];
  });
}
export function causalMaskScores(a) {
  const data = Float64Array.from(a.data);
  for (let r = 0; r < a.rows; r++) {
    for (let c = r + 1; c < a.cols; c++) data[r * a.cols + c] = -1e9;
  }
  return makeTensor(data, a.rows, a.cols, [a], (grad) => {
    for (let r = 0; r < a.rows; r++) {
      for (let c = 0; c <= r && c < a.cols; c++) a.grad[r * a.cols + c] += grad[r * a.cols + c];
    }
  });
}
export function sliceCols(a, start, end) {
  const cols = end - start;
  const data = new Float64Array(a.rows * cols);
  for (let r = 0; r < a.rows; r++) {
    for (let c = 0; c < cols; c++) data[r * cols + c] = a.data[r * a.cols + start + c];
  }
  return makeTensor(data, a.rows, cols, [a], (grad) => {
    for (let r = 0; r < a.rows; r++) {
      for (let c = 0; c < cols; c++) a.grad[r * a.cols + start + c] += grad[r * cols + c];
    }
  });
}
export function concatCols(parts) {
  const rows = parts[0].rows;
  let cols = 0;
  for (const part of parts) {
    if (part.rows !== rows) throw new RangeError("concat rows mismatch");
    cols += part.cols;
  }
  const data = new Float64Array(rows * cols);
  let offset = 0;
  for (const part of parts) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < part.cols; c++) data[r * cols + offset + c] = part.data[r * part.cols + c];
    }
    offset += part.cols;
  }
  return makeTensor(data, rows, cols, parts, (grad) => {
    let start = 0;
    for (const part of parts) {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < part.cols; c++) part.grad[r * part.cols + c] += grad[r * cols + start + c];
      }
      start += part.cols;
    }
  });
}
export function sliceRows(a, start, end) {
  const rows = end - start;
  const data = new Float64Array(rows * a.cols);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < a.cols; c++) data[r * a.cols + c] = a.data[(start + r) * a.cols + c];
  }
  return makeTensor(data, rows, a.cols, [a], (grad) => {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < a.cols; c++) a.grad[(start + r) * a.cols + c] += grad[r * a.cols + c];
    }
  });
}
export function stepRows(a, step, offset = 0) {
  const indices = [];
  for (let r = offset; r < a.rows; r += step) indices.push(r);
  const data = new Float64Array(indices.length * a.cols);
  indices.forEach((sourceRow, r) => {
    for (let c = 0; c < a.cols; c++) data[r * a.cols + c] = a.data[sourceRow * a.cols + c];
  });
  return makeTensor(data, indices.length, a.cols, [a], (grad) => {
    indices.forEach((sourceRow, r) => {
      for (let c = 0; c < a.cols; c++) a.grad[sourceRow * a.cols + c] += grad[r * a.cols + c];
    });
  });
}
export function repeatRows(a, repeats) {
  const rows = a.rows * repeats;
  const data = new Float64Array(rows * a.cols);
  for (let r = 0; r < a.rows; r++) {
    for (let k = 0; k < repeats; k++) {
      for (let c = 0; c < a.cols; c++) data[(r * repeats + k) * a.cols + c] = a.data[r * a.cols + c];
    }
  }
  return makeTensor(data, rows, a.cols, [a], (grad) => {
    for (let r = 0; r < a.rows; r++) {
      for (let k = 0; k < repeats; k++) {
        for (let c = 0; c < a.cols; c++) a.grad[r * a.cols + c] += grad[(r * repeats + k) * a.cols + c];
      }
    }
  });
}
export function shiftRows(a, shift) {
  const data = new Float64Array(a.data.length);
  for (let r = 0; r < a.rows; r++) {
    const source = r + shift;
    if (source < 0 || source >= a.rows) continue;
    for (let c = 0; c < a.cols; c++) data[r * a.cols + c] = a.data[source * a.cols + c];
  }
  return makeTensor(data, a.rows, a.cols, [a], (grad) => {
    for (let r = 0; r < a.rows; r++) {
      const source = r + shift;
      if (source < 0 || source >= a.rows) continue;
      for (let c = 0; c < a.cols; c++) a.grad[source * a.cols + c] += grad[r * a.cols + c];
    }
  });
}
export function embeddingLookup(table, indices) {
  const rows = indices.length;
  const cols = table.cols;
  const data = new Float64Array(rows * cols);
  indices.forEach((index, r) => {
    const safe = clamp(Math.floor(index), 0, table.rows - 1);
    for (let c = 0; c < cols; c++) data[r * cols + c] = table.data[safe * cols + c];
  });
  return makeTensor(data, rows, cols, [table], (grad) => {
    indices.forEach((index, r) => {
      const safe = clamp(Math.floor(index), 0, table.rows - 1);
      for (let c = 0; c < cols; c++) table.grad[safe * cols + c] += grad[r * cols + c];
    });
  });
}
export function broadcastRow(vector, rows) {
  if (vector.rows !== 1) throw new RangeError("broadcast needs one row");
  const data = new Float64Array(rows * vector.cols);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < vector.cols; c++) data[r * vector.cols + c] = vector.data[c];
  }
  return makeTensor(data, rows, vector.cols, [vector], (grad) => {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < vector.cols; c++) vector.grad[c] += grad[r * vector.cols + c];
    }
  });
}
export function layerNorm(x, gamma, beta, eps = 1e-5) {
  const rows = x.rows;
  const cols = x.cols;
  const data = new Float64Array(x.data.length);
  const means = new Float64Array(rows);
  const invStds = new Float64Array(rows);
  const normalized = new Float64Array(x.data.length);
  for (let r = 0; r < rows; r++) {
    let mean = 0;
    for (let c = 0; c < cols; c++) mean += x.data[r * cols + c];
    mean /= cols;
    let variance = 0;
    for (let c = 0; c < cols; c++) variance += (x.data[r * cols + c] - mean) ** 2;
    variance /= cols;
    const invStd = 1 / Math.sqrt(variance + eps);
    means[r] = mean;
    invStds[r] = invStd;
    for (let c = 0; c < cols; c++) {
      normalized[r * cols + c] = (x.data[r * cols + c] - mean) * invStd;
      data[r * cols + c] = normalized[r * cols + c] * gamma.data[c] + beta.data[c];
    }
  }
  return makeTensor(data, rows, cols, [x, gamma, beta], (grad) => {
    for (let r = 0; r < rows; r++) {
      let sumGradNorm = 0;
      let sumGradNormTimesXhat = 0;
      const gradNorm = new Float64Array(cols);
      for (let c = 0; c < cols; c++) {
        gradNorm[c] = grad[r * cols + c] * gamma.data[c];
        gamma.grad[c] += grad[r * cols + c] * normalized[r * cols + c];
        beta.grad[c] += grad[r * cols + c];
        sumGradNorm += gradNorm[c];
        sumGradNormTimesXhat += gradNorm[c] * normalized[r * cols + c];
      }
      for (let c = 0; c < cols; c++) {
        const term = cols * gradNorm[c] - sumGradNorm - normalized[r * cols + c] * sumGradNormTimesXhat;
        x.grad[r * cols + c] += (invStds[r] / cols) * term;
      }
    }
  });
}
export function mseLoss(prediction, target) {
  const targetData = target instanceof Tensor ? target.data : target;
  const count = prediction.data.length;
  let sum = 0;
  for (let i = 0; i < count; i++) sum += (prediction.data[i] - targetData[i]) ** 2;
  const data = Float64Array.of(sum / count);
  const parents = target instanceof Tensor ? [prediction, target] : [prediction];
  return makeTensor(data, 1, 1, parents, (grad) => {
    for (let i = 0; i < count; i++) {
      const derivative = (2 * (prediction.data[i] - targetData[i]) / count) * grad[0];
      prediction.grad[i] += derivative;
      if (target instanceof Tensor) target.grad[i] -= derivative;
    }
  });
}
export function maeLoss(prediction, target) {
  const targetData = target instanceof Tensor ? target.data : target;
  const count = prediction.data.length;
  let sum = 0;
  for (let i = 0; i < count; i++) sum += Math.abs(prediction.data[i] - targetData[i]);
  return makeTensor(Float64Array.of(sum / count), 1, 1, [prediction], (grad) => {
    for (let i = 0; i < count; i++) {
      prediction.grad[i] += (Math.sign(prediction.data[i] - targetData[i]) / count) * grad[0];
    }
  });
}
export function huberLoss(prediction, target, delta = 1) {
  const targetData = target instanceof Tensor ? target.data : target;
  const count = prediction.data.length;
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const error = Math.abs(prediction.data[i] - targetData[i]);
    sum += error <= delta ? 0.5 * error * error : delta * (error - 0.5 * delta);
  }
  return makeTensor(Float64Array.of(sum / count), 1, 1, [prediction], (grad) => {
    for (let i = 0; i < count; i++) {
      const error = prediction.data[i] - targetData[i];
      const derivative = clamp(error, -delta, delta) / count;
      prediction.grad[i] += derivative * grad[0];
    }
  });
}
export function crossEntropyLoss(logits, targets) {
  const rows = logits.rows;
  const cols = logits.cols;
  const probs = new Float64Array(logits.data.length);
  let loss = 0;
  for (let r = 0; r < rows; r++) {
    let max = -Infinity;
    for (let c = 0; c < cols; c++) max = Math.max(max, logits.data[r * cols + c]);
    let sum = 0;
    for (let c = 0; c < cols; c++) {
      probs[r * cols + c] = Math.exp(logits.data[r * cols + c] - max);
      sum += probs[r * cols + c];
    }
    for (let c = 0; c < cols; c++) probs[r * cols + c] /= sum;
    loss -= Math.log(Math.max(1e-12, probs[r * cols + targets[r]]));
  }
  loss /= rows;
  return makeTensor(Float64Array.of(loss), 1, 1, [logits], (grad) => {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const indicator = c === targets[r] ? 1 : 0;
        logits.grad[r * cols + c] += ((probs[r * cols + c] - indicator) / rows) * grad[0];
      }
    }
  });
}
export function sumAll(a) {
  let sum = 0;
  for (const value of a.data) sum += value;
  return makeTensor(Float64Array.of(sum), 1, 1, [a], (grad) => {
    for (let i = 0; i < a.grad.length; i++) a.grad[i] += grad[0];
  });
}
export function meanAll(a) {
  return scale(sumAll(a), 1 / a.data.length);
}
export function addScalars(a, b) {
  return add(a, b);
}
export function weightedSum(terms) {
  let result = scale(terms[0].tensor, terms[0].weight);
  for (let i = 1; i < terms.length; i++) result = add(result, scale(terms[i].tensor, terms[i].weight));
  return result;
}
export function straightThrough(source, replacementData) {
  const data = Float64Array.from(replacementData);
  return makeTensor(data, source.rows, source.cols, [source], (grad) => {
    for (let i = 0; i < grad.length; i++) source.grad[i] += grad[i];
  });
}
export function dropout(a, probability, rng, training = true) {
  if (!training || probability <= 0) return scale(a, 1);
  const keepScale = 1 / (1 - probability);
  const mask = new Float64Array(a.data.length);
  const data = new Float64Array(a.data.length);
  for (let i = 0; i < data.length; i++) {
    mask[i] = rng.next() >= probability ? keepScale : 0;
    data[i] = a.data[i] * mask[i];
  }
  return makeTensor(data, a.rows, a.cols, [a], (grad) => {
    for (let i = 0; i < grad.length; i++) a.grad[i] += grad[i] * mask[i];
  });
}
export class Adam {
  constructor(params, options = {}) {
    this.params = params;
    this.lr = options.lr ?? 0.003;
    this.beta1 = options.beta1 ?? 0.9;
    this.beta2 = options.beta2 ?? 0.999;
    this.eps = options.eps ?? 1e-8;
    this.weightDecay = options.weightDecay ?? 0;
    this.stepCount = 0;
    this.m = params.map((param) => new Float64Array(param.data.length));
    this.v = params.map((param) => new Float64Array(param.data.length));
  }
  zeroGrad() {
    for (const param of this.params) param.zeroGrad();
  }
  step() {
    this.stepCount++;
    const biasCorrection1 = 1 - this.beta1 ** this.stepCount;
    const biasCorrection2 = 1 - this.beta2 ** this.stepCount;
    this.params.forEach((param, index) => {
      const m = this.m[index];
      const v = this.v[index];
      for (let i = 0; i < param.data.length; i++) {
        const grad = param.grad[i] + this.weightDecay * param.data[i];
        m[i] = this.beta1 * m[i] + (1 - this.beta1) * grad;
        v[i] = this.beta2 * v[i] + (1 - this.beta2) * grad * grad;
        const mHat = m[i] / biasCorrection1;
        const vHat = v[i] / biasCorrection2;
        param.data[i] -= (this.lr * mHat) / (Math.sqrt(vHat) + this.eps);
      }
    });
  }
  setLearningRate(lr) {
    this.lr = lr;
  }
}
export class SGD {
  constructor(params, options = {}) {
    this.params = params;
    this.lr = options.lr ?? 0.01;
    this.momentum = options.momentum ?? 0.9;
    this.velocity = params.map((param) => new Float64Array(param.data.length));
  }
  zeroGrad() {
    for (const param of this.params) param.zeroGrad();
  }
  step() {
    this.params.forEach((param, index) => {
      const velocity = this.velocity[index];
      for (let i = 0; i < param.data.length; i++) {
        velocity[i] = this.momentum * velocity[i] - this.lr * param.grad[i];
        param.data[i] += velocity[i];
      }
    });
  }
}
export function clipGradNorm(params, maxNorm) {
  let total = 0;
  for (const param of params) {
    for (const grad of param.grad) total += grad * grad;
  }
  const norm = Math.sqrt(total);
  if (norm > maxNorm && norm > 0) {
    const factor = maxNorm / norm;
    for (const param of params) {
      for (let i = 0; i < param.grad.length; i++) param.grad[i] *= factor;
    }
  }
  return norm;
}
export function parameterCount(params) {
  let total = 0;
  for (const param of params) total += param.data.length;
  return total;
}
export function serializeParams(params, precision = 6) {
  return params.map((param) => ({
    rows: param.rows,
    cols: param.cols,
    data: Array.from(param.data, (value) => Number(value.toFixed(precision))),
  }));
}
export function deserializeParams(serialized) {
  return serialized.map((entry) => new Tensor(Float64Array.from(entry.data), entry.rows, entry.cols));
}
export function copyParamsInto(targets, sources) {
  if (targets.length !== sources.length) throw new RangeError("param list length mismatch");
  targets.forEach((target, index) => {
    if (target.data.length !== sources[index].data.length) throw new RangeError("param shape mismatch");
    target.data.set(sources[index].data);
  });
}
export function makeLinearParams(inputDim, outputDim, rng) {
  return { weight: Tensor.xavier(inputDim, outputDim, rng), bias: Tensor.zeros(1, outputDim) };
}
export function applyLinearParams(x, params) {
  return linear(x, params.weight, params.bias);
}
export function collectLinearParams(params) {
  return [params.weight, params.bias];
}
export function randomTensorLike(shape, rng, scaleValue = 1) {
  return Tensor.randn(shape.rows, shape.cols, rng, scaleValue);
}
export function tensorStats(tensor) {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (const value of tensor.data) {
    min = Math.min(min, value);
    max = Math.max(max, value);
    sum += value;
  }
  const mean = sum / tensor.data.length;
  let variance = 0;
  for (const value of tensor.data) variance += (value - mean) ** 2;
  variance /= tensor.data.length;
  return { min, max, mean, std: Math.sqrt(variance), rows: tensor.rows, cols: tensor.cols };
}
export function assertFiniteTensor(tensor, label = "tensor") {
  for (const value of tensor.data) {
    if (!Number.isFinite(value)) throw new Error(`non-finite value in ${label}`);
  }
  return true;
}
export function gradientCheck(buildLoss, param, index, epsilon = 1e-5) {
  const original = param.data[index];
  param.data[index] = original + epsilon;
  const plus = buildLoss().item();
  param.data[index] = original - epsilon;
  const minus = buildLoss().item();
  param.data[index] = original;
  const numeric = (plus - minus) / (2 * epsilon);
  param.zeroGrad();
  const loss = buildLoss();
  loss.backward();
  const analytic = param.grad[index];
  return { numeric, analytic, error: Math.abs(numeric - analytic) };
}
