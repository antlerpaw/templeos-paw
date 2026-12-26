import { Rng } from './rng.mjs';
export function shapeSize(shape) {
  let size = 1;
  for (const dim of shape) {
    if (!Number.isInteger(dim) || dim < 0) {
      throw new RangeError(`invalid shape dimension ${dim}`);
    }
    size *= dim;
  }
  return size;
}
export function stridesFor(shape) {
  const strides = new Array(shape.length).fill(1);
  for (let i = shape.length - 2; i >= 0; i--) {
    strides[i] = strides[i + 1] * shape[i + 1];
  }
  return strides;
}
export function unravelIndex(flat, shape) {
  const strides = stridesFor(shape);
  const index = new Array(shape.length);
  let rest = flat;
  for (let i = 0; i < shape.length; i++) {
    index[i] = Math.floor(rest / strides[i]);
    rest -= index[i] * strides[i];
  }
  return index;
}
export function ravelIndex(index, shape) {
  if (index.length !== shape.length) {
    throw new RangeError('index rank does not match shape rank');
  }
  const strides = stridesFor(shape);
  let flat = 0;
  for (let i = 0; i < shape.length; i++) {
    if (index[i] < 0 || index[i] >= shape[i]) {
      throw new RangeError(`index ${index[i]} out of bounds for dim ${shape[i]}`);
    }
    flat += index[i] * strides[i];
  }
  return flat;
}
export function broadcastShapes(a, b) {
  const rank = Math.max(a.length, b.length);
  const out = new Array(rank);
  for (let i = 0; i < rank; i++) {
    const da = a[a.length - 1 - i] ?? 1;
    const db = b[b.length - 1 - i] ?? 1;
    if (da !== db && da !== 1 && db !== 1) {
      throw new RangeError(`shapes [${a}] and [${b}] are not broadcastable`);
    }
    out[rank - 1 - i] = Math.max(da, db);
  }
  return out;
}
export function broadcastOffset(flat, outShape, inShape) {
  const outIndex = unravelIndex(flat, outShape);
  const offset = outShape.length - inShape.length;
  const inIndex = new Array(inShape.length);
  for (let i = 0; i < inShape.length; i++) {
    inIndex[i] = inShape[i] === 1 ? 0 : outIndex[offset + i];
  }
  return ravelIndex(inIndex, inShape);
}
export class Tensor {
  constructor(shape, data) {
    this.shape = Array.from(shape);
    const size = shapeSize(this.shape);
    if (data === undefined) {
      this.data = new Float64Array(size);
    } else if (data instanceof Float64Array) {
      if (data.length !== size) {
        throw new RangeError(`data length ${data.length} does not match shape [${shape}]`);
      }
      this.data = data;
    } else {
      const flat = Float64Array.from(data);
      if (flat.length !== size) {
        throw new RangeError(`data length ${flat.length} does not match shape [${shape}]`);
      }
      this.data = flat;
    }
  }
  get size() {
    return this.data.length;
  }
  get rank() {
    return this.shape.length;
  }
  clone() {
    return new Tensor(this.shape, Float64Array.from(this.data));
  }
  get(index) {
    return this.data[ravelIndex(index, this.shape)];
  }
  set(index, value) {
    this.data[ravelIndex(index, this.shape)] = value;
    return this;
  }
  fill(value) {
    this.data.fill(value);
    return this;
  }
  reshape(shape) {
    const target = Array.from(shape);
    let inferAt = -1;
    let known = 1;
    for (let i = 0; i < target.length; i++) {
      if (target[i] === -1) {
        if (inferAt !== -1) {
          throw new RangeError('reshape allows at most one -1');
        }
        inferAt = i;
      } else {
        known *= target[i];
      }
    }
    if (inferAt !== -1) {
      if (this.size % known !== 0) {
        throw new RangeError(`cannot reshape ${this.size} elements into [${shape}]`);
      }
      target[inferAt] = this.size / known;
    }
    if (shapeSize(target) !== this.size) {
      throw new RangeError(`cannot reshape [${this.shape}] into [${shape}]`);
    }
    return new Tensor(target, Float64Array.from(this.data));
  }
  flatten() {
    return this.reshape([this.size]);
  }
  transpose(perm) {
    const axes = perm ?? this.shape.map((_, i) => this.rank - 1 - i);
    if (axes.length !== this.rank) {
      throw new RangeError('transpose permutation rank mismatch');
    }
    const seen = new Set(axes);
    if (seen.size !== this.rank) {
      throw new RangeError('transpose permutation must be a permutation');
    }
    const outShape = axes.map((axis) => this.shape[axis]);
    const out = new Tensor(outShape);
    for (let flat = 0; flat < this.size; flat++) {
      const index = unravelIndex(flat, this.shape);
      const outIndex = axes.map((axis) => index[axis]);
      out.data[ravelIndex(outIndex, outShape)] = this.data[flat];
    }
    return out;
  }
  squeeze(axis) {
    if (axis === undefined) {
      return this.reshape(this.shape.filter((dim) => dim !== 1));
    }
    const ax = axis < 0 ? this.rank + axis : axis;
    if (this.shape[ax] !== 1) {
      throw new RangeError('squeeze axis must have size 1');
    }
    return this.reshape(this.shape.filter((_, i) => i !== ax));
  }
  unsqueeze(axis) {
    const ax = axis < 0 ? this.rank + 1 + axis : axis;
    const shape = Array.from(this.shape);
    shape.splice(ax, 0, 1);
    return this.reshape(shape);
  }
  toNested() {
    const build = (offset, dims) => {
      if (dims.length === 0) {
        return this.data[offset];
      }
      if (dims.length === 1) {
        return Array.from(this.data.slice(offset, offset + dims[0]));
      }
      const stride = shapeSize(dims.slice(1));
      const out = [];
      for (let i = 0; i < dims[0]; i++) {
        out.push(build(offset + i * stride, dims.slice(1)));
      }
      return out;
    };
    return build(0, this.shape);
  }
  static fromNested(nested) {
    const shape = [];
    let cursor = nested;
    while (Array.isArray(cursor)) {
      shape.push(cursor.length);
      cursor = cursor[0];
    }
    const flat = [];
    const walk = (node, depth) => {
      if (depth === shape.length) {
        flat.push(node);
        return;
      }
      if (!Array.isArray(node) || node.length !== shape[depth]) {
        throw new RangeError('nested array is ragged');
      }
      for (const child of node) {
        walk(child, depth + 1);
      }
    };
    walk(nested, 0);
    return new Tensor(shape, Float64Array.from(flat));
  }
  static scalar(value) {
    return new Tensor([], Float64Array.from([value]));
  }
  item() {
    if (this.size !== 1) {
      throw new RangeError('item requires a single-element tensor');
    }
    return this.data[0];
  }
}
export function zeros(shape) {
  return new Tensor(shape);
}
export function ones(shape) {
  return new Tensor(shape).fill(1);
}
export function full(shape, value) {
  return new Tensor(shape).fill(value);
}
export function arange(start, stop, step = 1) {
  if (stop === undefined) {
    stop = start;
    start = 0;
  }
  if (step === 0) {
    throw new RangeError('arange step must be non-zero');
  }
  const values = [];
  if (step > 0) {
    for (let v = start; v < stop; v += step) {
      values.push(v);
    }
  } else {
    for (let v = start; v > stop; v += step) {
      values.push(v);
    }
  }
  return new Tensor([values.length], Float64Array.from(values));
}
export function linspace(start, stop, count) {
  if (!Number.isInteger(count) || count <= 0) {
    throw new RangeError('linspace count must be positive');
  }
  const out = new Tensor([count]);
  if (count === 1) {
    out.data[0] = start;
    return out;
  }
  const step = (stop - start) / (count - 1);
  for (let i = 0; i < count; i++) {
    out.data[i] = start + step * i;
  }
  return out;
}
export function eye(size) {
  const out = new Tensor([size, size]);
  for (let i = 0; i < size; i++) {
    out.data[i * size + i] = 1;
  }
  return out;
}
export function randn(shape, rng = new Rng(0), std = 1) {
  const out = new Tensor(shape);
  rng.fillNormal(out.data, 0, std);
  return out;
}
export function randUniform(shape, rng = new Rng(0), low = -1, high = 1) {
  const out = new Tensor(shape);
  rng.fillUniform(out.data, low, high);
  return out;
}
function binaryOp(a, b, fn) {
  const shape = broadcastShapes(a.shape, b.shape);
  const out = new Tensor(shape);
  for (let i = 0; i < out.size; i++) {
    const av = a.data[broadcastOffset(i, shape, a.shape)];
    const bv = b.data[broadcastOffset(i, shape, b.shape)];
    out.data[i] = fn(av, bv);
  }
  return out;
}
export function add(a, b) {
  return binaryOp(a, b, (x, y) => x + y);
}
export function sub(a, b) {
  return binaryOp(a, b, (x, y) => x - y);
}
export function mul(a, b) {
  return binaryOp(a, b, (x, y) => x * y);
}
export function div(a, b) {
  return binaryOp(a, b, (x, y) => x / y);
}
export function powTensor(a, exponent) {
  return unaryOp(a, (x) => Math.pow(x, exponent));
}
function unaryOp(a, fn) {
  const out = new Tensor(a.shape);
  for (let i = 0; i < a.size; i++) {
    out.data[i] = fn(a.data[i]);
  }
  return out;
}
export function neg(a) {
  return unaryOp(a, (x) => -x);
}
export function scale(a, factor) {
  return unaryOp(a, (x) => x * factor);
}
export function expTensor(a) {
  return unaryOp(a, (x) => Math.exp(x));
}
export function logTensor(a) {
  return unaryOp(a, (x) => Math.log(x));
}
export function sqrtTensor(a) {
  return unaryOp(a, (x) => Math.sqrt(x));
}
export function absTensor(a) {
  return unaryOp(a, (x) => Math.abs(x));
}
export function relu(a) {
  return unaryOp(a, (x) => (x > 0 ? x : 0));
}
export function sigmoid(x) {
  if (x >= 0) {
    return 1 / (1 + Math.exp(-x));
  }
  const e = Math.exp(x);
  return e / (1 + e);
}
export function sigmoidTensor(a) {
  return unaryOp(a, sigmoid);
}
export function tanhTensor(a) {
  return unaryOp(a, (x) => Math.tanh(x));
}
export function erfApprox(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  return sign * (1 - poly * Math.exp(-ax * ax));
}
export function geluValue(x) {
  return 0.5 * x * (1 + erfApprox(x / Math.SQRT2));
}
export function geluDerivative(x) {
  const cdf = 0.5 * (1 + erfApprox(x / Math.SQRT2));
  const pdf = Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
  return cdf + x * pdf;
}
export function gelu(a) {
  return unaryOp(a, geluValue);
}
export function geluTanhValue(x) {
  const inner = Math.sqrt(2 / Math.PI) * (x + 0.044715 * x * x * x);
  return 0.5 * x * (1 + Math.tanh(inner));
}
export function siluValue(x) {
  return x * sigmoid(x);
}
export function silu(a) {
  return unaryOp(a, siluValue);
}
export function clampTensor(a, low, high) {
  return unaryOp(a, (x) => Math.min(high, Math.max(low, x)));
}
export function matmul(a, b) {
  if (a.rank < 2 || b.rank < 2) {
    throw new RangeError('matmul requires rank >= 2 tensors');
  }
  const m = a.shape[a.rank - 2];
  const k = a.shape[a.rank - 1];
  const k2 = b.shape[b.rank - 2];
  const n = b.shape[b.rank - 1];
  if (k !== k2) {
    throw new RangeError(`matmul inner dims mismatch ${k} vs ${k2}`);
  }
  const batchA = a.shape.slice(0, -2);
  const batchB = b.shape.slice(0, -2);
  const batch = broadcastShapes(batchA, batchB);
  const outShape = [...batch, m, n];
  const out = new Tensor(outShape);
  const batchCount = shapeSize(batch);
  for (let batchFlat = 0; batchFlat < batchCount; batchFlat++) {
    const aBase = batch.length === 0 ? 0 : broadcastOffset(batchFlat, batch, batchA) * m * k;
    const bBase = batch.length === 0 ? 0 : broadcastOffset(batchFlat, batch, batchB) * k * n;
    const oBase = batchFlat * m * n;
    for (let i = 0; i < m; i++) {
      for (let p = 0; p < k; p++) {
        const av = a.data[aBase + i * k + p];
        if (av === 0) {
          continue;
        }
        for (let j = 0; j < n; j++) {
          out.data[oBase + i * n + j] += av * b.data[bBase + p * n + j];
        }
      }
    }
  }
  return out;
}
export function matVec(matrix, vector) {
  if (matrix.rank !== 2 || vector.length !== matrix.shape[1]) {
    throw new RangeError('matVec shape mismatch');
  }
  const rows = matrix.shape[0];
  const cols = matrix.shape[1];
  const out = new Float64Array(rows);
  for (let i = 0; i < rows; i++) {
    let sum = 0;
    for (let j = 0; j < cols; j++) {
      sum += matrix.data[i * cols + j] * vector[j];
    }
    out[i] = sum;
  }
  return out;
}
export function vecMat(vector, matrix) {
  if (matrix.rank !== 2 || vector.length !== matrix.shape[0]) {
    throw new RangeError('vecMat shape mismatch');
  }
  const rows = matrix.shape[0];
  const cols = matrix.shape[1];
  const out = new Float64Array(cols);
  for (let i = 0; i < rows; i++) {
    const v = vector[i];
    for (let j = 0; j < cols; j++) {
      out[j] += v * matrix.data[i * cols + j];
    }
  }
  return out;
}
export function dot(a, b) {
  if (a.length !== b.length) {
    throw new RangeError('dot length mismatch');
  }
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += a[i] * b[i];
  }
  return sum;
}
export function outer(a, b) {
  const out = new Tensor([a.length, b.length]);
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      out.data[i * b.length + j] = a[i] * b[j];
    }
  }
  return out;
}
function reduceAxis(a, axis, init, combine, finalize) {
  const ax = axis < 0 ? a.rank + axis : axis;
  if (ax < 0 || ax >= a.rank) {
    throw new RangeError(`axis ${axis} out of range`);
  }
  const outShape = a.shape.filter((_, i) => i !== ax);
  const out = new Tensor(outShape).fill(init);
  const counts = new Float64Array(out.size);
  for (let flat = 0; flat < a.size; flat++) {
    const index = unravelIndex(flat, a.shape);
    const outIndex = index.filter((_, i) => i !== ax);
    const outFlat = outShape.length === 0 ? 0 : ravelIndex(outIndex, outShape);
    out.data[outFlat] = combine(out.data[outFlat], a.data[flat]);
    counts[outFlat] += 1;
  }
  if (finalize) {
    for (let i = 0; i < out.size; i++) {
      out.data[i] = finalize(out.data[i], counts[i]);
    }
  }
  return out;
}
export function sumAxis(a, axis) {
  return reduceAxis(a, axis, 0, (acc, v) => acc + v, null);
}
export function meanAxis(a, axis) {
  return reduceAxis(a, axis, 0, (acc, v) => acc + v, (acc, count) => acc / count);
}
export function maxAxis(a, axis) {
  return reduceAxis(a, axis, -Infinity, (acc, v) => Math.max(acc, v), null);
}
export function minAxis(a, axis) {
  return reduceAxis(a, axis, Infinity, (acc, v) => Math.min(acc, v), null);
}
export function sumAll(a) {
  let sum = 0;
  for (const value of a.data) {
    sum += value;
  }
  return sum;
}
export function meanAll(a) {
  return sumAll(a) / a.size;
}
export function varianceAll(a) {
  const mean = meanAll(a);
  let acc = 0;
  for (const value of a.data) {
    const d = value - mean;
    acc += d * d;
  }
  return acc / a.size;
}
export function stdAll(a) {
  return Math.sqrt(varianceAll(a));
}
export function norm(a) {
  let acc = 0;
  for (const value of a.data) {
    acc += value * value;
  }
  return Math.sqrt(acc);
}
export function argmax(values) {
  let best = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i] > values[best]) {
      best = i;
    }
  }
  return best;
}
export function argmin(values) {
  let best = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i] < values[best]) {
      best = i;
    }
  }
  return best;
}
export function softmaxRowsData(data, rows, cols) {
  const out = new Float64Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    let max = -Infinity;
    for (let c = 0; c < cols; c++) {
      max = Math.max(max, data[r * cols + c]);
    }
    let sum = 0;
    for (let c = 0; c < cols; c++) {
      const e = Math.exp(data[r * cols + c] - max);
      out[r * cols + c] = e;
      sum += e;
    }
    for (let c = 0; c < cols; c++) {
      out[r * cols + c] /= sum;
    }
  }
  return out;
}
export function softmax(a, axis = -1) {
  const ax = axis < 0 ? a.rank + axis : axis;
  if (ax !== a.rank - 1) {
    const perm = a.shape.map((_, i) => i);
    perm.splice(ax, 1);
    perm.push(ax);
    const moved = a.transpose(perm);
    const soft = softmax(moved, -1);
    const inverse = new Array(a.rank);
    perm.forEach((axisIndex, position) => {
      inverse[axisIndex] = position;
    });
    return soft.transpose(inverse);
  }
  const cols = a.shape[ax];
  const rows = a.size / cols;
  return new Tensor(a.shape, softmaxRowsData(a.data, rows, cols));
}
export function logSoftmax(a, axis = -1) {
  const probs = softmax(a, axis);
  return unaryOp(probs, (x) => Math.log(Math.max(x, 1e-300)));
}
export function layerNormRows(a, gamma, beta, eps = 1e-5) {
  if (a.rank !== 2) {
    throw new RangeError('layerNormRows requires a 2D tensor');
  }
  const rows = a.shape[0];
  const cols = a.shape[1];
  const out = new Tensor(a.shape);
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
    for (let c = 0; c < cols; c++) {
      const normalized = (a.data[r * cols + c] - mean) * invStd;
      const g = gamma ? gamma[c] : 1;
      const b = beta ? beta[c] : 0;
      out.data[r * cols + c] = normalized * g + b;
    }
  }
  return out;
}
export function rmsNormRows(a, gamma, eps = 1e-6) {
  if (a.rank !== 2) {
    throw new RangeError('rmsNormRows requires a 2D tensor');
  }
  const rows = a.shape[0];
  const cols = a.shape[1];
  const out = new Tensor(a.shape);
  for (let r = 0; r < rows; r++) {
    let acc = 0;
    for (let c = 0; c < cols; c++) {
      const v = a.data[r * cols + c];
      acc += v * v;
    }
    const inv = 1 / Math.sqrt(acc / cols + eps);
    for (let c = 0; c < cols; c++) {
      const g = gamma ? gamma[c] : 1;
      out.data[r * cols + c] = a.data[r * cols + c] * inv * g;
    }
  }
  return out;
}
export function concat(tensors, axis = 0) {
  if (tensors.length === 0) {
    throw new RangeError('concat requires at least one tensor');
  }
  const rank = tensors[0].rank;
  const ax = axis < 0 ? rank + axis : axis;
  const outShape = Array.from(tensors[0].shape);
  let total = 0;
  for (const tensor of tensors) {
    if (tensor.rank !== rank) {
      throw new RangeError('concat rank mismatch');
    }
    for (let i = 0; i < rank; i++) {
      if (i !== ax && tensor.shape[i] !== outShape[i]) {
        throw new RangeError('concat shape mismatch outside axis');
      }
    }
    total += tensor.shape[ax];
  }
  outShape[ax] = total;
  const out = new Tensor(outShape);
  let offset = 0;
  for (const tensor of tensors) {
    for (let flat = 0; flat < tensor.size; flat++) {
      const index = unravelIndex(flat, tensor.shape);
      index[ax] += offset;
      out.data[ravelIndex(index, outShape)] = tensor.data[flat];
    }
    offset += tensor.shape[ax];
  }
  return out;
}
export function stack(tensors, axis = 0) {
  const expanded = tensors.map((tensor) => tensor.unsqueeze(axis));
  return concat(expanded, axis);
}
export function sliceAxis(a, axis, start, end) {
  const ax = axis < 0 ? a.rank + axis : axis;
  const dim = a.shape[ax];
  const from = start < 0 ? dim + start : start;
  const to = end === undefined ? dim : end < 0 ? dim + end : end;
  if (from < 0 || to > dim || to < from) {
    throw new RangeError('slice bounds out of range');
  }
  const outShape = Array.from(a.shape);
  outShape[ax] = to - from;
  const out = new Tensor(outShape);
  for (let flat = 0; flat < out.size; flat++) {
    const index = unravelIndex(flat, outShape);
    index[ax] += from;
    out.data[flat] = a.data[ravelIndex(index, a.shape)];
  }
  return out;
}
export function oneHot(ids, classes) {
  const out = new Tensor([ids.length, classes]);
  ids.forEach((id, row) => {
    if (id < 0 || id >= classes) {
      throw new RangeError(`class id ${id} out of range`);
    }
    out.data[row * classes + id] = 1;
  });
  return out;
}
export function crossEntropyRows(logits, targets) {
  if (logits.rank !== 2 || logits.shape[0] !== targets.length) {
    throw new RangeError('crossEntropyRows shape mismatch');
  }
  const rows = logits.shape[0];
  const cols = logits.shape[1];
  let total = 0;
  for (let r = 0; r < rows; r++) {
    let max = -Infinity;
    for (let c = 0; c < cols; c++) {
      max = Math.max(max, logits.data[r * cols + c]);
    }
    let sum = 0;
    for (let c = 0; c < cols; c++) {
      sum += Math.exp(logits.data[r * cols + c] - max);
    }
    total += max + Math.log(sum) - logits.data[r * cols + targets[r]];
  }
  return total / rows;
}
export function allClose(a, b, tolerance = 1e-9) {
  if (a.shape.join(',') !== b.shape.join(',')) {
    return false;
  }
  for (let i = 0; i < a.size; i++) {
    if (Math.abs(a.data[i] - b.data[i]) > tolerance) {
      return false;
    }
  }
  return true;
}
export function maxAbsDiff(a, b) {
  let max = 0;
  for (let i = 0; i < a.size; i++) {
    max = Math.max(max, Math.abs(a.data[i] - b.data[i]));
  }
  return max;
}
