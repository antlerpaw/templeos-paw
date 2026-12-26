import { ensureRng } from "./rng.mjs";

export function numel(shape) {
  let n = 1;
  for (const d of shape) {
    if (!Number.isInteger(d) || d < 0) throw new RangeError(`bad dimension ${d}`);
    n *= d;
  }
  return n;
}
export function stridesFor(shape) {
  const strides = new Array(shape.length).fill(1);
  for (let i = shape.length - 2; i >= 0; i--) strides[i] = strides[i + 1] * shape[i + 1];
  return strides;
}
export function unravelIndex(flat, shape) {
  const coords = new Array(shape.length);
  let rest = flat;
  for (let i = shape.length - 1; i >= 0; i--) {
    coords[i] = shape[i] === 0 ? 0 : rest % shape[i];
    rest = shape[i] === 0 ? 0 : Math.floor(rest / shape[i]);
  }
  return coords;
}
export function ravelIndex(coords, shape) {
  const strides = stridesFor(shape);
  let flat = 0;
  for (let i = 0; i < coords.length; i++) {
    if (coords[i] < 0 || coords[i] >= shape[i]) throw new RangeError("index out of bounds");
    flat += coords[i] * strides[i];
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
      throw new RangeError(`shapes [${a}] and [${b}] do not broadcast`);
    }
    out[rank - 1 - i] = Math.max(da, db);
  }
  return out;
}
export function broadcastOffset(coords, shape, outShape) {
  const offset = outShape.length - shape.length;
  const strides = stridesFor(shape);
  let flat = 0;
  for (let i = 0; i < shape.length; i++) {
    const coord = shape[i] === 1 ? 0 : coords[offset + i];
    flat += coord * strides[i];
  }
  return flat;
}
function inferShape(nested) {
  if (!Array.isArray(nested)) return [];
  if (nested.length === 0) return [0];
  const first = inferShape(nested[0]);
  for (let i = 1; i < nested.length; i++) {
    const shape = inferShape(nested[i]);
    if (shape.length !== first.length || shape.some((d, j) => d !== first[j])) {
      throw new RangeError("ragged nested array cannot form a tensor");
    }
  }
  return [nested.length, ...first];
}
function flattenNested(nested, out) {
  if (Array.isArray(nested)) {
    for (const item of nested) flattenNested(item, out);
  } else {
    if (typeof nested !== "number" || Number.isNaN(nested)) {
      throw new TypeError("tensor entries must be numbers");
    }
    out.push(nested);
  }
}
export class Tensor {
  constructor(data, shape) {
    this.shape = Array.from(shape);
    this.data = data instanceof Float64Array ? data : Float64Array.from(data);
    if (this.data.length !== numel(this.shape)) {
      throw new RangeError(`data length ${this.data.length} does not match shape [${shape}]`);
    }
  }
  static from(nested) {
    if (nested instanceof Tensor) return nested.clone();
    if (typeof nested === "number") return new Tensor([nested], []);
    const shape = inferShape(nested);
    const flat = [];
    flattenNested(nested, flat);
    return new Tensor(flat, shape);
  }
  static zeros(shape) {
    return new Tensor(new Float64Array(numel(shape)), shape);
  }
  static ones(shape) {
    return new Tensor(new Float64Array(numel(shape)).fill(1), shape);
  }
  static full(shape, value) {
    return new Tensor(new Float64Array(numel(shape)).fill(value), shape);
  }
  static eye(n) {
    const out = Tensor.zeros([n, n]);
    for (let i = 0; i < n; i++) out.data[i * n + i] = 1;
    return out;
  }
  static arange(start, stop, step = 1) {
    if (step === 0) throw new RangeError("step must be non-zero");
    const values = [];
    if (step > 0) for (let v = start; v < stop; v += step) values.push(v);
    else for (let v = start; v > stop; v += step) values.push(v);
    return new Tensor(values, [values.length]);
  }
  static linspace(start, stop, count) {
    if (count < 1) throw new RangeError("count must be positive");
    const out = new Float64Array(count);
    if (count === 1) out[0] = start;
    else for (let i = 0; i < count; i++) out[i] = start + ((stop - start) * i) / (count - 1);
    return new Tensor(out, [count]);
  }
  static random(shape, seed = 42, min = 0, max = 1) {
    const rng = ensureRng(seed);
    return new Tensor(rng.uniformArray(numel(shape), min, max), shape);
  }
  static randn(shape, seed = 42, mean = 0, std = 1) {
    const rng = ensureRng(seed);
    return new Tensor(rng.gaussianArray(numel(shape), mean, std), shape);
  }
  get size() {
    return this.data.length;
  }
  get ndim() {
    return this.shape.length;
  }
  clone() {
    return new Tensor(Float64Array.from(this.data), this.shape);
  }
  toArray() {
    if (this.ndim === 0) return this.data[0];
    const build = (offset, dims) => {
      if (dims.length === 1) return Array.from(this.data.slice(offset, offset + dims[0]));
      const stride = numel(dims.slice(1));
      const out = [];
      for (let i = 0; i < dims[0]; i++) out.push(build(offset + i * stride, dims.slice(1)));
      return out;
    };
    return build(0, this.shape);
  }
  item() {
    if (this.size !== 1) throw new RangeError("item() requires a single element");
    return this.data[0];
  }
  get(...coords) {
    return this.data[ravelIndex(coords, this.shape)];
  }
  set(value, ...coords) {
    this.data[ravelIndex(coords, this.shape)] = value;
    return this;
  }
  reshape(shape) {
    const target = Array.from(shape);
    const unknown = target.indexOf(-1);
    if (unknown >= 0) {
      if (target.filter((d) => d === -1).length > 1) throw new RangeError("only one -1 allowed");
      const known = numel(target.map((d) => (d === -1 ? 1 : d)));
      if (this.size % known !== 0) throw new RangeError("cannot infer reshape dimension");
      target[unknown] = this.size / known;
    }
    if (numel(target) !== this.size) throw new RangeError("reshape changes element count");
    return new Tensor(Float64Array.from(this.data), target);
  }
  flatten() {
    return this.reshape([this.size]);
  }
  transpose(axes = null) {
    const order = axes ?? this.shape.map((_, i) => this.ndim - 1 - i);
    if (order.length !== this.ndim) throw new RangeError("axes length mismatch");
    const seen = new Set(order);
    if (seen.size !== this.ndim || order.some((a) => a < 0 || a >= this.ndim)) {
      throw new RangeError("axes must be a permutation");
    }
    const outShape = order.map((a) => this.shape[a]);
    const out = Tensor.zeros(outShape);
    for (let flat = 0; flat < this.size; flat++) {
      const coords = unravelIndex(flat, this.shape);
      const outCoords = order.map((a) => coords[a]);
      out.data[ravelIndex(outCoords, outShape)] = this.data[flat];
    }
    return out;
  }
  get T() {
    if (this.ndim !== 2) throw new RangeError("T requires a matrix");
    return this.transpose([1, 0]);
  }
  squeeze(axis = null) {
    if (axis === null) return this.reshape(this.shape.filter((d) => d !== 1));
    const ax = axis < 0 ? axis + this.ndim : axis;
    if (this.shape[ax] !== 1) throw new RangeError("squeeze axis is not size 1");
    return this.reshape(this.shape.filter((_, i) => i !== ax));
  }
  expandDims(axis) {
    const ax = axis < 0 ? axis + this.ndim + 1 : axis;
    const shape = [...this.shape.slice(0, ax), 1, ...this.shape.slice(ax)];
    return this.reshape(shape);
  }
  slice(axis, start, stop = null, step = 1) {
    const ax = axis < 0 ? axis + this.ndim : axis;
    if (ax < 0 || ax >= this.ndim) throw new RangeError("axis out of range");
    if (step <= 0) throw new RangeError("only positive slice step is supported");
    const dim = this.shape[ax];
    const from = start < 0 ? Math.max(0, dim + start) : Math.min(start, dim);
    const to = stop === null ? dim : stop < 0 ? Math.max(0, dim + stop) : Math.min(stop, dim);
    const picked = [];
    for (let i = from; i < to; i += step) picked.push(i);
    const outShape = [...this.shape];
    outShape[ax] = picked.length;
    const out = Tensor.zeros(outShape);
    for (let flat = 0; flat < out.size; flat++) {
      const coords = unravelIndex(flat, outShape);
      coords[ax] = picked[coords[ax]];
      out.data[flat] = this.data[ravelIndex(coords, this.shape)];
    }
    return out;
  }
  map(fn) {
    const out = new Float64Array(this.size);
    for (let i = 0; i < this.size; i++) out[i] = fn(this.data[i], i);
    return new Tensor(out, this.shape);
  }
  binary(other, fn) {
    const rhs = other instanceof Tensor ? other : Tensor.from(other);
    const outShape = broadcastShapes(this.shape, rhs.shape);
    const out = new Float64Array(numel(outShape));
    for (let flat = 0; flat < out.length; flat++) {
      const coords = unravelIndex(flat, outShape);
      const a = this.data[broadcastOffset(coords, this.shape, outShape)];
      const b = rhs.data[broadcastOffset(coords, rhs.shape, outShape)];
      out[flat] = fn(a, b);
    }
    return new Tensor(out, outShape);
  }
  add(other) {
    return this.binary(other, (a, b) => a + b);
  }
  sub(other) {
    return this.binary(other, (a, b) => a - b);
  }
  mul(other) {
    return this.binary(other, (a, b) => a * b);
  }
  div(other) {
    return this.binary(other, (a, b) => a / b);
  }
  pow(exponent) {
    if (exponent instanceof Tensor || Array.isArray(exponent)) {
      return this.binary(exponent, (a, b) => a ** b);
    }
    return this.map((v) => v ** exponent);
  }
  neg() {
    return this.map((v) => -v);
  }
  abs() {
    return this.map((v) => Math.abs(v));
  }
  exp() {
    return this.map((v) => Math.exp(v));
  }
  log() {
    return this.map((v) => Math.log(v));
  }
  sqrt() {
    return this.map((v) => Math.sqrt(v));
  }
  square() {
    return this.map((v) => v * v);
  }
  clip(min, max) {
    return this.map((v) => Math.min(max, Math.max(min, v)));
  }
  matmul(other) {
    const rhs = other instanceof Tensor ? other : Tensor.from(other);
    if (this.ndim === 1 && rhs.ndim === 1) {
      if (this.shape[0] !== rhs.shape[0]) throw new RangeError("dot length mismatch");
      let sum = 0;
      for (let i = 0; i < this.size; i++) sum += this.data[i] * rhs.data[i];
      return new Tensor([sum], []);
    }
    if (this.ndim !== 2 || rhs.ndim !== 2) throw new RangeError("matmul supports 1D and 2D tensors");
    const [m, k] = this.shape;
    const [k2, n] = rhs.shape;
    if (k !== k2) throw new RangeError(`matmul inner dims ${k} and ${k2} differ`);
    const out = new Float64Array(m * n);
    for (let i = 0; i < m; i++) {
      for (let p = 0; p < k; p++) {
        const a = this.data[i * k + p];
        if (a === 0) continue;
        const rowOffset = p * n;
        const outOffset = i * n;
        for (let j = 0; j < n; j++) out[outOffset + j] += a * rhs.data[rowOffset + j];
      }
    }
    return new Tensor(out, [m, n]);
  }
  dot(other) {
    return this.matmul(other);
  }
  outer(other) {
    const rhs = other instanceof Tensor ? other : Tensor.from(other);
    if (this.ndim !== 1 || rhs.ndim !== 1) throw new RangeError("outer requires vectors");
    const out = new Float64Array(this.size * rhs.size);
    for (let i = 0; i < this.size; i++) {
      for (let j = 0; j < rhs.size; j++) out[i * rhs.size + j] = this.data[i] * rhs.data[j];
    }
    return new Tensor(out, [this.size, rhs.size]);
  }
  reduce(axis, fn, initial) {
    if (axis === null || axis === undefined) {
      let acc = initial;
      for (const v of this.data) acc = fn(acc, v);
      return new Tensor([acc], []);
    }
    const ax = axis < 0 ? axis + this.ndim : axis;
    if (ax < 0 || ax >= this.ndim) throw new RangeError("axis out of range");
    const outShape = this.shape.filter((_, i) => i !== ax);
    const out = new Float64Array(numel(outShape)).fill(initial);
    for (let flat = 0; flat < this.size; flat++) {
      const coords = unravelIndex(flat, this.shape);
      const outCoords = coords.filter((_, i) => i !== ax);
      const outFlat = outShape.length ? ravelIndex(outCoords, outShape) : 0;
      out[outFlat] = fn(out[outFlat], this.data[flat]);
    }
    return new Tensor(out, outShape);
  }
  sum(axis = null) {
    return this.reduce(axis, (a, b) => a + b, 0);
  }
  prod(axis = null) {
    return this.reduce(axis, (a, b) => a * b, 1);
  }
  max(axis = null) {
    return this.reduce(axis, (a, b) => Math.max(a, b), -Infinity);
  }
  min(axis = null) {
    return this.reduce(axis, (a, b) => Math.min(a, b), Infinity);
  }
  mean(axis = null) {
    const total = this.sum(axis);
    const count = axis === null ? this.size : this.shape[axis < 0 ? axis + this.ndim : axis];
    return total.map((v) => v / count);
  }
  variance(axis = null, ddof = 0) {
    const mu = this.mean(axis);
    if (axis === null) {
      let acc = 0;
      for (const v of this.data) acc += (v - mu.item()) ** 2;
      return new Tensor([acc / (this.size - ddof)], []);
    }
    const ax = axis < 0 ? axis + this.ndim : axis;
    const muExpanded = mu.expandDims(ax);
    const diff = this.sub(muExpanded);
    return diff.square().sum(ax).map((v) => v / (this.shape[ax] - ddof));
  }
  std(axis = null, ddof = 0) {
    return this.variance(axis, ddof).sqrt();
  }
  argmax(axis = null) {
    if (axis === null) {
      let best = 0;
      for (let i = 1; i < this.size; i++) if (this.data[i] > this.data[best]) best = i;
      return best;
    }
    const ax = axis < 0 ? axis + this.ndim : axis;
    const outShape = this.shape.filter((_, i) => i !== ax);
    const out = new Array(numel(outShape)).fill(0);
    const bestValues = new Float64Array(numel(outShape)).fill(-Infinity);
    for (let flat = 0; flat < this.size; flat++) {
      const coords = unravelIndex(flat, this.shape);
      const outCoords = coords.filter((_, i) => i !== ax);
      const outFlat = outShape.length ? ravelIndex(outCoords, outShape) : 0;
      if (this.data[flat] > bestValues[outFlat]) {
        bestValues[outFlat] = this.data[flat];
        out[outFlat] = coords[ax];
      }
    }
    return outShape.length === 1 ? out : new Tensor(out, outShape);
  }
  argmin(axis = null) {
    return this.neg().argmax(axis);
  }
  norm(p = 2) {
    if (p === Infinity) return this.abs().max().item();
    let acc = 0;
    for (const v of this.data) acc += Math.abs(v) ** p;
    return acc ** (1 / p);
  }
  trace() {
    if (this.ndim !== 2 || this.shape[0] !== this.shape[1]) throw new RangeError("trace needs square matrix");
    let sum = 0;
    for (let i = 0; i < this.shape[0]; i++) sum += this.data[i * this.shape[0] + i];
    return sum;
  }
  diag() {
    if (this.ndim === 1) {
      const out = Tensor.zeros([this.size, this.size]);
      for (let i = 0; i < this.size; i++) out.data[i * this.size + i] = this.data[i];
      return out;
    }
    if (this.ndim !== 2) throw new RangeError("diag needs vector or matrix");
    const n = Math.min(this.shape[0], this.shape[1]);
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) out[i] = this.data[i * this.shape[1] + i];
    return new Tensor(out, [n]);
  }
  equals(other, tol = 1e-9) {
    const rhs = other instanceof Tensor ? other : Tensor.from(other);
    if (this.shape.length !== rhs.shape.length) return false;
    if (this.shape.some((d, i) => d !== rhs.shape[i])) return false;
    for (let i = 0; i < this.size; i++) if (Math.abs(this.data[i] - rhs.data[i]) > tol) return false;
    return true;
  }
  toJSON() {
    return { shape: [...this.shape], data: Array.from(this.data) };
  }
  static fromJSON(json) {
    return new Tensor(Float64Array.from(json.data), json.shape);
  }
}
export function concat(tensors, axis = 0) {
  if (!tensors.length) throw new RangeError("concat needs at least one tensor");
  const list = tensors.map((t) => (t instanceof Tensor ? t : Tensor.from(t)));
  const ax = axis < 0 ? axis + list[0].ndim : axis;
  const outShape = [...list[0].shape];
  outShape[ax] = 0;
  for (const t of list) {
    if (t.ndim !== list[0].ndim) throw new RangeError("concat rank mismatch");
    for (let i = 0; i < t.ndim; i++) {
      if (i !== ax && t.shape[i] !== list[0].shape[i]) throw new RangeError("concat shape mismatch");
    }
    outShape[ax] += t.shape[ax];
  }
  const out = Tensor.zeros(outShape);
  let offset = 0;
  for (const t of list) {
    for (let flat = 0; flat < t.size; flat++) {
      const coords = unravelIndex(flat, t.shape);
      coords[ax] += offset;
      out.data[ravelIndex(coords, outShape)] = t.data[flat];
    }
    offset += t.shape[ax];
  }
  return out;
}
export function stack(tensors, axis = 0) {
  const list = tensors.map((t) => (t instanceof Tensor ? t : Tensor.from(t)));
  if (!list.length) throw new RangeError("stack needs at least one tensor");
  const expanded = list.map((t) => t.expandDims(axis));
  return concat(expanded, axis < 0 ? axis + list[0].ndim + 1 : axis);
}
export function solveLinearSystem(aInput, bInput) {
  const a = (aInput instanceof Tensor ? aInput : Tensor.from(aInput)).clone();
  const b = (bInput instanceof Tensor ? bInput : Tensor.from(bInput)).clone();
  if (a.ndim !== 2 || a.shape[0] !== a.shape[1]) throw new RangeError("A must be square");
  const n = a.shape[0];
  const vectorB = b.ndim === 1;
  const rhs = vectorB ? b.reshape([n, 1]) : b;
  if (rhs.shape[0] !== n) throw new RangeError("b length mismatch");
  const m = rhs.shape[1];
  const aug = new Float64Array(n * (n + m));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) aug[i * (n + m) + j] = a.data[i * n + j];
    for (let j = 0; j < m; j++) aug[i * (n + m) + n + j] = rhs.data[i * m + j];
  }
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(aug[row * (n + m) + col]) > Math.abs(aug[pivot * (n + m) + col])) pivot = row;
    }
    if (Math.abs(aug[pivot * (n + m) + col]) < 1e-14) throw new RangeError("singular matrix");
    if (pivot !== col) {
      for (let j = 0; j < n + m; j++) {
        const tmp = aug[col * (n + m) + j];
        aug[col * (n + m) + j] = aug[pivot * (n + m) + j];
        aug[pivot * (n + m) + j] = tmp;
      }
    }
    const pivotValue = aug[col * (n + m) + col];
    for (let row = col + 1; row < n; row++) {
      const factor = aug[row * (n + m) + col] / pivotValue;
      if (factor === 0) continue;
      for (let j = col; j < n + m; j++) aug[row * (n + m) + j] -= factor * aug[col * (n + m) + j];
    }
  }
  const x = new Float64Array(n * m);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = 0; j < m; j++) {
      let sum = aug[i * (n + m) + n + j];
      for (let k = i + 1; k < n; k++) sum -= aug[i * (n + m) + k] * x[k * m + j];
      x[i * m + j] = sum / aug[i * (n + m) + i];
    }
  }
  return vectorB ? new Tensor(x, [n]) : new Tensor(x, [n, m]);
}
export function matrixInverse(aInput) {
  const a = aInput instanceof Tensor ? aInput : Tensor.from(aInput);
  if (a.ndim !== 2 || a.shape[0] !== a.shape[1]) throw new RangeError("inverse needs square matrix");
  return solveLinearSystem(a, Tensor.eye(a.shape[0]));
}
export function determinant(aInput) {
  const a = (aInput instanceof Tensor ? aInput : Tensor.from(aInput)).clone();
  if (a.ndim !== 2 || a.shape[0] !== a.shape[1]) throw new RangeError("det needs square matrix");
  const n = a.shape[0];
  let det = 1;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(a.data[row * n + col]) > Math.abs(a.data[pivot * n + col])) pivot = row;
    }
    if (Math.abs(a.data[pivot * n + col]) < 1e-15) return 0;
    if (pivot !== col) {
      det = -det;
      for (let j = 0; j < n; j++) {
        const tmp = a.data[col * n + j];
        a.data[col * n + j] = a.data[pivot * n + j];
        a.data[pivot * n + j] = tmp;
      }
    }
    const pivotValue = a.data[col * n + col];
    det *= pivotValue;
    for (let row = col + 1; row < n; row++) {
      const factor = a.data[row * n + col] / pivotValue;
      for (let j = col; j < n; j++) a.data[row * n + j] -= factor * a.data[col * n + j];
    }
  }
  return det;
}
export function covarianceMatrix(rows) {
  const x = rows instanceof Tensor ? rows : Tensor.from(rows);
  if (x.ndim !== 2) throw new RangeError("covariance needs a 2D matrix");
  const [n, d] = x.shape;
  const means = x.mean(0);
  const centered = x.sub(means.reshape([1, d]));
  return centered.T.matmul(centered).map((v) => v / Math.max(1, n - 1));
}
export function pairwiseDistances(aInput, bInput) {
  const a = aInput instanceof Tensor ? aInput : Tensor.from(aInput);
  const b = bInput instanceof Tensor ? bInput : Tensor.from(bInput);
  if (a.ndim !== 2 || b.ndim !== 2 || a.shape[1] !== b.shape[1]) {
    throw new RangeError("pairwiseDistances needs matching 2D inputs");
  }
  const out = new Float64Array(a.shape[0] * b.shape[0]);
  for (let i = 0; i < a.shape[0]; i++) {
    for (let j = 0; j < b.shape[0]; j++) {
      let sum = 0;
      for (let k = 0; k < a.shape[1]; k++) {
        const diff = a.data[i * a.shape[1] + k] - b.data[j * b.shape[1] + k];
        sum += diff * diff;
      }
      out[i * b.shape[0] + j] = Math.sqrt(sum);
    }
  }
  return new Tensor(out, [a.shape[0], b.shape[0]]);
}
