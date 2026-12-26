import { broadcastOffset, broadcastShapes, erfApprox, geluDerivative, geluValue, shapeSize, sigmoid, softmaxRowsData } from './tensor.mjs';
let nextVarId = 1;
export class Var {
  constructor(shape, data, parents = [], backwardFn = null) {
    this.id = nextVarId++;
    this.shape = Array.from(shape);
    const size = shapeSize(this.shape);
    if (data === undefined) {
      this.data = new Float64Array(size);
    } else if (data instanceof Float64Array) {
      if (data.length !== size) {
        throw new RangeError(`Var data length ${data.length} != shape size ${size}`);
      }
      this.data = data;
    } else {
      this.data = Float64Array.from(data);
      if (this.data.length !== size) {
        throw new RangeError(`Var data length ${this.data.length} != shape size ${size}`);
      }
    }
    this.grad = new Float64Array(size);
    this.parents = parents;
    this.backwardFn = backwardFn;
    this.requiresGrad = true;
  }
  get size() {
    return this.data.length;
  }
  get rank() {
    return this.shape.length;
  }
  item() {
    if (this.size !== 1) {
      throw new RangeError('item requires a scalar Var');
    }
    return this.data[0];
  }
  zeroGrad() {
    this.grad.fill(0);
    return this;
  }
  detach() {
    const copy = new Var(this.shape, Float64Array.from(this.data));
    copy.requiresGrad = false;
    return copy;
  }
  clone() {
    return new Var(this.shape, Float64Array.from(this.data));
  }
  backward(seed) {
    const order = [];
    const seen = new Set();
    const visit = (node) => {
      if (seen.has(node.id)) {
        return;
      }
      seen.add(node.id);
      for (const parent of node.parents) {
        visit(parent);
      }
      order.push(node);
    };
    visit(this);
    if (seed === undefined) {
      if (this.size !== 1) {
        throw new RangeError('backward on non-scalar requires a seed gradient');
      }
      this.grad[0] += 1;
    } else {
      if (seed.length !== this.size) {
        throw new RangeError('seed gradient length mismatch');
      }
      for (let i = 0; i < this.size; i++) {
        this.grad[i] += seed[i];
      }
    }
    for (let i = order.length - 1; i >= 0; i--) {
      const node = order[i];
      if (node.backwardFn) {
        node.backwardFn(node.grad);
      }
    }
    return this;
  }
}
export function variable(shape, data) {
  return new Var(shape, data);
}
export function constant(shape, data) {
  const value = new Var(shape, data);
  value.requiresGrad = false;
  return value;
}
export function scalarVar(value) {
  return new Var([], Float64Array.from([value]));
}
function reduceGradToShape(grad, gradShape, targetShape) {
  const out = new Float64Array(shapeSize(targetShape));
  for (let i = 0; i < grad.length; i++) {
    out[broadcastOffset(i, gradShape, targetShape)] += grad[i];
  }
  return out;
}
function accumulate(target, contribution) {
  for (let i = 0; i < target.grad.length; i++) {
    target.grad[i] += contribution[i];
  }
}
function binary(a, b, forward, gradA, gradB) {
  const shape = broadcastShapes(a.shape, b.shape);
  const data = new Float64Array(shapeSize(shape));
  const aValues = new Float64Array(data.length);
  const bValues = new Float64Array(data.length);
  for (let i = 0; i < data.length; i++) {
    aValues[i] = a.data[broadcastOffset(i, shape, a.shape)];
    bValues[i] = b.data[broadcastOffset(i, shape, b.shape)];
    data[i] = forward(aValues[i], bValues[i]);
  }
  const out = new Var(shape, data, [a, b], (grad) => {
    const ga = new Float64Array(grad.length);
    const gb = new Float64Array(grad.length);
    for (let i = 0; i < grad.length; i++) {
      ga[i] = grad[i] * gradA(aValues[i], bValues[i]);
      gb[i] = grad[i] * gradB(aValues[i], bValues[i]);
    }
    accumulate(a, reduceGradToShape(ga, shape, a.shape));
    accumulate(b, reduceGradToShape(gb, shape, b.shape));
  });
  return out;
}
export function add(a, b) {
  return binary(a, b, (x, y) => x + y, () => 1, () => 1);
}
export function sub(a, b) {
  return binary(a, b, (x, y) => x - y, () => 1, () => -1);
}
export function mul(a, b) {
  return binary(a, b, (x, y) => x * y, (x, y) => y, (x) => x);
}
export function div(a, b) {
  return binary(a, b, (x, y) => x / y, (x, y) => 1 / y, (x, y) => -x / (y * y));
}
function unary(a, forward, derivative) {
  const data = new Float64Array(a.size);
  for (let i = 0; i < a.size; i++) {
    data[i] = forward(a.data[i]);
  }
  return new Var(a.shape, data, [a], (grad) => {
    const ga = new Float64Array(a.size);
    for (let i = 0; i < a.size; i++) {
      ga[i] = grad[i] * derivative(a.data[i], data[i]);
    }
    accumulate(a, ga);
  });
}
export function neg(a) {
  return unary(a, (x) => -x, () => -1);
}
export function scale(a, factor) {
  return unary(a, (x) => x * factor, () => factor);
}
export function addScalar(a, value) {
  return unary(a, (x) => x + value, () => 1);
}
export function expVar(a) {
  return unary(a, (x) => Math.exp(x), (x, y) => y);
}
export function logVar(a) {
  return unary(a, (x) => Math.log(x), (x) => 1 / x);
}
export function sqrtVar(a) {
  return unary(a, (x) => Math.sqrt(x), (x, y) => 0.5 / y);
}
export function powVar(a, exponent) {
  return unary(a, (x) => Math.pow(x, exponent), (x) => exponent * Math.pow(x, exponent - 1));
}
export function reluVar(a) {
  return unary(a, (x) => (x > 0 ? x : 0), (x) => (x > 0 ? 1 : 0));
}
export function sigmoidVar(a) {
  return unary(a, (x) => sigmoid(x), (x, y) => y * (1 - y));
}
export function tanhVar(a) {
  return unary(a, (x) => Math.tanh(x), (x, y) => 1 - y * y);
}
export function geluVar(a) {
  return unary(a, (x) => geluValue(x), (x) => geluDerivative(x));
}
export function siluVar(a) {
  return unary(a, (x) => x * sigmoid(x), (x) => {
    const s = sigmoid(x);
    return s + x * s * (1 - s);
  });
}
export function clampVar(a, low, high) {
  return unary(a, (x) => Math.min(high, Math.max(low, x)), (x) => (x > low && x < high ? 1 : 0));
}
export function matmul(a, b) {
  if (a.rank !== 2 || b.rank !== 2) {
    throw new RangeError('autograd matmul supports 2D operands');
  }
  const m = a.shape[0];
  const k = a.shape[1];
  const k2 = b.shape[0];
  const n = b.shape[1];
  if (k !== k2) {
    throw new RangeError(`matmul inner dims mismatch ${k} vs ${k2}`);
  }
  const data = new Float64Array(m * n);
  for (let i = 0; i < m; i++) {
    for (let p = 0; p < k; p++) {
      const av = a.data[i * k + p];
      if (av === 0) {
        continue;
      }
      for (let j = 0; j < n; j++) {
        data[i * n + j] += av * b.data[p * n + j];
      }
    }
  }
  return new Var([m, n], data, [a, b], (grad) => {
    const ga = new Float64Array(m * k);
    const gb = new Float64Array(k * n);
    for (let i = 0; i < m; i++) {
      for (let j = 0; j < n; j++) {
        const g = grad[i * n + j];
        if (g === 0) {
          continue;
        }
        for (let p = 0; p < k; p++) {
          ga[i * k + p] += g * b.data[p * n + j];
          gb[p * n + j] += a.data[i * k + p] * g;
        }
      }
    }
    accumulate(a, ga);
    accumulate(b, gb);
  });
}
export function transpose2d(a) {
  if (a.rank !== 2) {
    throw new RangeError('transpose2d requires a 2D Var');
  }
  const rows = a.shape[0];
  const cols = a.shape[1];
  const data = new Float64Array(rows * cols);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      data[j * rows + i] = a.data[i * cols + j];
    }
  }
  return new Var([cols, rows], data, [a], (grad) => {
    const ga = new Float64Array(rows * cols);
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        ga[i * cols + j] = grad[j * rows + i];
      }
    }
    accumulate(a, ga);
  });
}
export function reshapeVar(a, shape) {
  if (shapeSize(shape) !== a.size) {
    throw new RangeError('reshape size mismatch');
  }
  return new Var(shape, Float64Array.from(a.data), [a], (grad) => {
    accumulate(a, Float64Array.from(grad));
  });
}
export function sumAll(a) {
  let total = 0;
  for (const value of a.data) {
    total += value;
  }
  return new Var([], Float64Array.from([total]), [a], (grad) => {
    const ga = new Float64Array(a.size).fill(grad[0]);
    accumulate(a, ga);
  });
}
export function meanAll(a) {
  const summed = sumAll(a);
  return scale(summed, 1 / a.size);
}
export function sumRows(a) {
  if (a.rank !== 2) {
    throw new RangeError('sumRows requires 2D');
  }
  const rows = a.shape[0];
  const cols = a.shape[1];
  const data = new Float64Array(cols);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      data[c] += a.data[r * cols + c];
    }
  }
  return new Var([cols], data, [a], (grad) => {
    const ga = new Float64Array(rows * cols);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        ga[r * cols + c] = grad[c];
      }
    }
    accumulate(a, ga);
  });
}
export function softmaxRows(a) {
  if (a.rank !== 2) {
    throw new RangeError('softmaxRows requires 2D');
  }
  const rows = a.shape[0];
  const cols = a.shape[1];
  const data = softmaxRowsData(a.data, rows, cols);
  return new Var(a.shape, data, [a], (grad) => {
    const ga = new Float64Array(rows * cols);
    for (let r = 0; r < rows; r++) {
      let dotGrad = 0;
      for (let c = 0; c < cols; c++) {
        dotGrad += grad[r * cols + c] * data[r * cols + c];
      }
      for (let c = 0; c < cols; c++) {
        const p = data[r * cols + c];
        ga[r * cols + c] = p * (grad[r * cols + c] - dotGrad);
      }
    }
    accumulate(a, ga);
  });
}
export function logSoftmaxRows(a) {
  const probs = softmaxRows(a);
  return unary(probs, (x) => Math.log(Math.max(x, 1e-300)), (x) => 1 / Math.max(x, 1e-300));
}
export function layerNorm(a, gamma, beta, eps = 1e-5) {
  if (a.rank !== 2) {
    throw new RangeError('layerNorm requires 2D input');
  }
  const rows = a.shape[0];
  const cols = a.shape[1];
  if (gamma.shape[0] !== cols || beta.shape[0] !== cols) {
    throw new RangeError('layerNorm gamma/beta size mismatch');
  }
  const means = new Float64Array(rows);
  const invStds = new Float64Array(rows);
  const normalized = new Float64Array(rows * cols);
  const data = new Float64Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    let mean = 0;
    for (let c = 0; c < cols; c++) {
      mean += a.data[r * cols + c];
    }
    mean /= cols;
    let variance = 0;
    for (let c = 0; c < cols; c++) {
      const d = a.data[r * cols + c] - mean;
      variance += d * d;
    }
    variance /= cols;
    const invStd = 1 / Math.sqrt(variance + eps);
    means[r] = mean;
    invStds[r] = invStd;
    for (let c = 0; c < cols; c++) {
      const xhat = (a.data[r * cols + c] - mean) * invStd;
      normalized[r * cols + c] = xhat;
      data[r * cols + c] = xhat * gamma.data[c] + beta.data[c];
    }
  }
  return new Var(a.shape, data, [a, gamma, beta], (grad) => {
    const ga = new Float64Array(rows * cols);
    const gGamma = new Float64Array(cols);
    const gBeta = new Float64Array(cols);
    for (let r = 0; r < rows; r++) {
      let sumDxhat = 0;
      let sumDxhatXhat = 0;
      for (let c = 0; c < cols; c++) {
        const g = grad[r * cols + c];
        gGamma[c] += g * normalized[r * cols + c];
        gBeta[c] += g;
        const dxhat = g * gamma.data[c];
        sumDxhat += dxhat;
        sumDxhatXhat += dxhat * normalized[r * cols + c];
      }
      const invStd = invStds[r];
      for (let c = 0; c < cols; c++) {
        const dxhat = grad[r * cols + c] * gamma.data[c];
        const xhat = normalized[r * cols + c];
        ga[r * cols + c] = (invStd / cols) * (cols * dxhat - sumDxhat - xhat * sumDxhatXhat);
      }
    }
    accumulate(a, ga);
    accumulate(gamma, gGamma);
    accumulate(beta, gBeta);
  });
}
export function rmsNorm(a, gamma, eps = 1e-6) {
  if (a.rank !== 2) {
    throw new RangeError('rmsNorm requires 2D input');
  }
  const rows = a.shape[0];
  const cols = a.shape[1];
  const invRms = new Float64Array(rows);
  const data = new Float64Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    let acc = 0;
    for (let c = 0; c < cols; c++) {
      const v = a.data[r * cols + c];
      acc += v * v;
    }
    const inv = 1 / Math.sqrt(acc / cols + eps);
    invRms[r] = inv;
    for (let c = 0; c < cols; c++) {
      data[r * cols + c] = a.data[r * cols + c] * inv * gamma.data[c];
    }
  }
  return new Var(a.shape, data, [a, gamma], (grad) => {
    const ga = new Float64Array(rows * cols);
    const gGamma = new Float64Array(cols);
    for (let r = 0; r < rows; r++) {
      const inv = invRms[r];
      let weighted = 0;
      for (let c = 0; c < cols; c++) {
        const xhat = a.data[r * cols + c] * inv;
        gGamma[c] += grad[r * cols + c] * xhat;
        weighted += grad[r * cols + c] * gamma.data[c] * xhat;
      }
      for (let c = 0; c < cols; c++) {
        const xhat = a.data[r * cols + c] * inv;
        const dxhat = grad[r * cols + c] * gamma.data[c];
        ga[r * cols + c] = inv * (dxhat - xhat * weighted / cols);
      }
    }
    accumulate(a, ga);
    accumulate(gamma, gGamma);
  });
}
export function embeddingLookup(table, ids) {
  if (table.rank !== 2) {
    throw new RangeError('embedding table must be 2D');
  }
  const vocab = table.shape[0];
  const dim = table.shape[1];
  const data = new Float64Array(ids.length * dim);
  ids.forEach((id, row) => {
    if (!Number.isInteger(id) || id < 0 || id >= vocab) {
      throw new RangeError(`embedding id ${id} out of range`);
    }
    for (let c = 0; c < dim; c++) {
      data[row * dim + c] = table.data[id * dim + c];
    }
  });
  return new Var([ids.length, dim], data, [table], (grad) => {
    const gTable = new Float64Array(vocab * dim);
    ids.forEach((id, row) => {
      for (let c = 0; c < dim; c++) {
        gTable[id * dim + c] += grad[row * dim + c];
      }
    });
    accumulate(table, gTable);
  });
}
export function sliceCols(a, start, end) {
  if (a.rank !== 2) {
    throw new RangeError('sliceCols requires 2D');
  }
  const rows = a.shape[0];
  const cols = a.shape[1];
  if (start < 0 || end > cols || end <= start) {
    throw new RangeError('sliceCols bounds invalid');
  }
  const width = end - start;
  const data = new Float64Array(rows * width);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < width; c++) {
      data[r * width + c] = a.data[r * cols + start + c];
    }
  }
  return new Var([rows, width], data, [a], (grad) => {
    const ga = new Float64Array(rows * cols);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < width; c++) {
        ga[r * cols + start + c] = grad[r * width + c];
      }
    }
    accumulate(a, ga);
  });
}
export function sliceRows(a, start, end) {
  if (a.rank !== 2) {
    throw new RangeError('sliceRows requires 2D');
  }
  const rows = a.shape[0];
  const cols = a.shape[1];
  if (start < 0 || end > rows || end <= start) {
    throw new RangeError('sliceRows bounds invalid');
  }
  const height = end - start;
  const data = new Float64Array(height * cols);
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < cols; c++) {
      data[r * cols + c] = a.data[(start + r) * cols + c];
    }
  }
  return new Var([height, cols], data, [a], (grad) => {
    const ga = new Float64Array(rows * cols);
    for (let r = 0; r < height; r++) {
      for (let c = 0; c < cols; c++) {
        ga[(start + r) * cols + c] = grad[r * cols + c];
      }
    }
    accumulate(a, ga);
  });
}
export function concatCols(parts) {
  if (parts.length === 0) {
    throw new RangeError('concatCols requires parts');
  }
  const rows = parts[0].shape[0];
  let totalCols = 0;
  for (const part of parts) {
    if (part.rank !== 2 || part.shape[0] !== rows) {
      throw new RangeError('concatCols row mismatch');
    }
    totalCols += part.shape[1];
  }
  const data = new Float64Array(rows * totalCols);
  let offset = 0;
  for (const part of parts) {
    const width = part.shape[1];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < width; c++) {
        data[r * totalCols + offset + c] = part.data[r * width + c];
      }
    }
    offset += width;
  }
  return new Var([rows, totalCols], data, parts, (grad) => {
    let colOffset = 0;
    for (const part of parts) {
      const width = part.shape[1];
      const gPart = new Float64Array(rows * width);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < width; c++) {
          gPart[r * width + c] = grad[r * totalCols + colOffset + c];
        }
      }
      accumulate(part, gPart);
      colOffset += width;
    }
  });
}
export function concatRows(parts) {
  if (parts.length === 0) {
    throw new RangeError('concatRows requires parts');
  }
  const cols = parts[0].shape[1];
  let totalRows = 0;
  for (const part of parts) {
    if (part.rank !== 2 || part.shape[1] !== cols) {
      throw new RangeError('concatRows column mismatch');
    }
    totalRows += part.shape[0];
  }
  const data = new Float64Array(totalRows * cols);
  let rowOffset = 0;
  for (const part of parts) {
    data.set(part.data, rowOffset * cols);
    rowOffset += part.shape[0];
  }
  return new Var([totalRows, cols], data, parts, (grad) => {
    let offset = 0;
    for (const part of parts) {
      const gPart = grad.slice(offset * cols, (offset + part.shape[0]) * cols);
      accumulate(part, gPart);
      offset += part.shape[0];
    }
  });
}
export function crossEntropy(logits, targets, labelSmoothing = 0) {
  if (logits.rank !== 2 || logits.shape[0] !== targets.length) {
    throw new RangeError('crossEntropy shape mismatch');
  }
  if (labelSmoothing < 0 || labelSmoothing >= 1) {
    throw new RangeError('labelSmoothing must be in [0, 1)');
  }
  const rows = logits.shape[0];
  const cols = logits.shape[1];
  const probs = softmaxRowsData(logits.data, rows, cols);
  let total = 0;
  for (let r = 0; r < rows; r++) {
    const target = targets[r];
    if (!Number.isInteger(target) || target < 0 || target >= cols) {
      throw new RangeError(`target ${target} out of range`);
    }
    const smooth = labelSmoothing / cols;
    for (let c = 0; c < cols; c++) {
      const weight = c === target ? 1 - labelSmoothing + smooth : smooth;
      if (weight > 0) {
        total -= weight * Math.log(Math.max(probs[r * cols + c], 1e-300));
      }
    }
  }
  const loss = total / rows;
  return new Var([], Float64Array.from([loss]), [logits], (grad) => {
    const gLogits = new Float64Array(rows * cols);
    const smooth = labelSmoothing / cols;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const weight = c === targets[r] ? 1 - labelSmoothing + smooth : smooth;
        gLogits[r * cols + c] = grad[0] * (probs[r * cols + c] - weight) / rows;
      }
    }
    accumulate(logits, gLogits);
  });
}
export function mseLoss(prediction, targetData) {
  if (prediction.size !== targetData.length) {
    throw new RangeError('mseLoss size mismatch');
  }
  let total = 0;
  for (let i = 0; i < prediction.size; i++) {
    const d = prediction.data[i] - targetData[i];
    total += d * d;
  }
  const loss = total / prediction.size;
  return new Var([], Float64Array.from([loss]), [prediction], (grad) => {
    const g = new Float64Array(prediction.size);
    for (let i = 0; i < prediction.size; i++) {
      g[i] = grad[0] * 2 * (prediction.data[i] - targetData[i]) / prediction.size;
    }
    accumulate(prediction, g);
  });
}
export function dropoutVar(a, probability, rng, training = true) {
  if (probability < 0 || probability >= 1) {
    throw new RangeError('dropout probability must be in [0, 1)');
  }
  if (!training || probability === 0) {
    return scale(a, 1);
  }
  const keepScale = 1 / (1 - probability);
  const mask = new Float64Array(a.size);
  const data = new Float64Array(a.size);
  for (let i = 0; i < a.size; i++) {
    mask[i] = rng.next() >= probability ? keepScale : 0;
    data[i] = a.data[i] * mask[i];
  }
  return new Var(a.shape, data, [a], (grad) => {
    const ga = new Float64Array(a.size);
    for (let i = 0; i < a.size; i++) {
      ga[i] = grad[i] * mask[i];
    }
    accumulate(a, ga);
  });
}
export function rotatePairs(a, cosTable, sinTable, startPosition = 0) {
  if (a.rank !== 2 || a.shape[1] % 2 !== 0) {
    throw new RangeError('rotatePairs requires 2D with even width');
  }
  const rows = a.shape[0];
  const cols = a.shape[1];
  const half = cols / 2;
  const data = new Float64Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const pos = startPosition + r;
    for (let i = 0; i < half; i++) {
      const cos = cosTable[pos * half + i];
      const sin = sinTable[pos * half + i];
      const x0 = a.data[r * cols + 2 * i];
      const x1 = a.data[r * cols + 2 * i + 1];
      data[r * cols + 2 * i] = x0 * cos - x1 * sin;
      data[r * cols + 2 * i + 1] = x0 * sin + x1 * cos;
    }
  }
  return new Var(a.shape, data, [a], (grad) => {
    const ga = new Float64Array(rows * cols);
    for (let r = 0; r < rows; r++) {
      const pos = startPosition + r;
      for (let i = 0; i < half; i++) {
        const cos = cosTable[pos * half + i];
        const sin = sinTable[pos * half + i];
        const g0 = grad[r * cols + 2 * i];
        const g1 = grad[r * cols + 2 * i + 1];
        ga[r * cols + 2 * i] = g0 * cos + g1 * sin;
        ga[r * cols + 2 * i + 1] = -g0 * sin + g1 * cos;
      }
    }
    accumulate(a, ga);
  });
}
export function addConstant(a, constantData) {
  if (constantData.length !== a.size) {
    throw new RangeError('addConstant size mismatch');
  }
  const data = new Float64Array(a.size);
  for (let i = 0; i < a.size; i++) {
    data[i] = a.data[i] + constantData[i];
  }
  return new Var(a.shape, data, [a], (grad) => {
    accumulate(a, Float64Array.from(grad));
  });
}
export function erfVar(a) {
  return unary(a, (x) => erfApprox(x), (x) => 2 * Math.exp(-x * x) / Math.sqrt(Math.PI));
}
export function gradNormOf(vars) {
  let acc = 0;
  for (const value of vars) {
    for (const g of value.grad) {
      acc += g * g;
    }
  }
  return Math.sqrt(acc);
}
export function zeroGrads(vars) {
  for (const value of vars) {
    value.zeroGrad();
  }
}
