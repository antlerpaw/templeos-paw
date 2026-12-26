import { Rng } from './rng.mjs';
export function shapeSize(shape) {
  let size = 1;
  for (const dim of shape) {
    if (!Number.isInteger(dim) || dim <= 0) throw new RangeError(`bad shape ${shape}`);
    size *= dim;
  }
  return size;
}
export function shapesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
export function broadcastShape(a, b) {
  if (shapesEqual(a, b)) return [...a];
  if (a.length === 2 && b.length === 2) {
    const rows = Math.max(a[0], b[0]);
    const cols = Math.max(a[1], b[1]);
    const aOk = (a[0] === rows || a[0] === 1) && (a[1] === cols || a[1] === 1);
    const bOk = (b[0] === rows || b[0] === 1) && (b[1] === cols || b[1] === 1);
    if (aOk && bOk) return [rows, cols];
  }
  if (a.length === 1 && b.length === 1 && (a[0] === 1 || b[0] === 1)) {
    return [Math.max(a[0], b[0])];
  }
  throw new RangeError(`cannot broadcast ${a} with ${b}`);
}
function makeTensor(data, shape, parents, backwardFn) {
  const out = new Tensor(data, shape);
  out._parents = parents;
  out._backwardFn = backwardFn;
  out.requiresGrad = parents.some((p) => p.requiresGrad);
  return out;
}
function reduceGradTo(grad, shape) {
  if (shapesEqual(grad.shape, shape)) return grad;
  if (shape.length === 2 && grad.shape.length === 2) {
    const [rows, cols] = grad.shape;
    if (shape[0] === 1 && shape[1] === cols) {
      const ones = Tensor.constant(new Float64Array(rows).fill(1), [1, rows]);
      return ones.matmul(grad);
    }
    if (shape[1] === 1 && shape[0] === rows) {
      const ones = Tensor.constant(new Float64Array(cols).fill(1), [cols, 1]);
      return grad.matmul(ones);
    }
    if (shape[0] === 1 && shape[1] === 1) {
      return grad.sumAll().reshape([1, 1]);
    }
  }
  if (shape.length === 1 && shape[0] === 1) return grad.sumAll().reshape([1]);
  throw new RangeError(`cannot reduce grad ${grad.shape} to ${shape}`);
}
export class Tensor {
  constructor(data, shape) {
    const size = shapeSize(shape);
    const flat = data instanceof Float64Array ? data : Float64Array.from(data);
    if (flat.length !== size) {
      throw new RangeError(`data length ${flat.length} does not match shape ${shape}`);
    }
    this.data = flat;
    this.shape = [...shape];
    this.grad = new Float64Array(size);
    this.requiresGrad = true;
    this._parents = [];
    this._backwardFn = null;
    this._gradTensor = null;
    this.name = '';
  }
  static fromArray(rows) {
    if (!Array.isArray(rows) || !rows.length) throw new TypeError('fromArray needs rows');
    if (typeof rows[0] === 'number') return new Tensor(Float64Array.from(rows), [rows.length]);
    const cols = rows[0].length;
    const flat = new Float64Array(rows.length * cols);
    rows.forEach((row, r) => {
      if (row.length !== cols) throw new RangeError('ragged array');
      row.forEach((value, c) => { flat[r * cols + c] = value; });
    });
    return new Tensor(flat, [rows.length, cols]);
  }
  static constant(data, shape) {
    const out = new Tensor(data instanceof Float64Array ? Float64Array.from(data) : data, shape);
    out.requiresGrad = false;
    return out;
  }
  static zeros(shape) {
    return new Tensor(new Float64Array(shapeSize(shape)), shape);
  }
  static ones(shape) {
    return new Tensor(new Float64Array(shapeSize(shape)).fill(1), shape);
  }
  static full(shape, value) {
    return new Tensor(new Float64Array(shapeSize(shape)).fill(value), shape);
  }
  static scalar(value) {
    return new Tensor(Float64Array.from([value]), [1, 1]);
  }
  static constantScalar(value) {
    return Tensor.constant(Float64Array.from([value]), [1, 1]);
  }
  static randn(shape, rng = new Rng(1), std = 1, mean = 0) {
    const size = shapeSize(shape);
    const data = new Float64Array(size);
    for (let i = 0; i < size; i++) data[i] = rng.gaussian(mean, std);
    return new Tensor(data, shape);
  }
  static uniform(shape, rng = new Rng(1), low = -1, high = 1) {
    const size = shapeSize(shape);
    const data = new Float64Array(size);
    for (let i = 0; i < size; i++) data[i] = rng.uniform(low, high);
    return new Tensor(data, shape);
  }
  static eye(n) {
    const data = new Float64Array(n * n);
    for (let i = 0; i < n; i++) data[i * n + i] = 1;
    return new Tensor(data, [n, n]);
  }
  get size() {
    return this.data.length;
  }
  get rows() {
    if (this.shape.length !== 2) throw new RangeError('rows needs a matrix');
    return this.shape[0];
  }
  get cols() {
    if (this.shape.length !== 2) throw new RangeError('cols needs a matrix');
    return this.shape[1];
  }
  item() {
    if (this.size !== 1) throw new RangeError('item needs a single element');
    return this.data[0];
  }
  at(row, col) {
    return this.data[row * this.cols + col];
  }
  toArray() {
    if (this.shape.length === 1) return Array.from(this.data);
    const out = [];
    for (let r = 0; r < this.rows; r++) {
      out.push(Array.from(this.data.slice(r * this.cols, (r + 1) * this.cols)));
    }
    return out;
  }
  flatCopy() {
    return Float64Array.from(this.data);
  }
  detach() {
    return Tensor.constant(Float64Array.from(this.data), [...this.shape]);
  }
  cloneData() {
    const out = new Tensor(Float64Array.from(this.data), [...this.shape]);
    out.requiresGrad = this.requiresGrad;
    return out;
  }
  zeroGrad() {
    this.grad.fill(0);
    this._gradTensor = null;
    return this;
  }
  setName(name) {
    this.name = name;
    return this;
  }
  isFinite() {
    for (const value of this.data) if (!Number.isFinite(value)) return false;
    return true;
  }
  norm() {
    let sum = 0;
    for (const value of this.data) sum += value * value;
    return Math.sqrt(sum);
  }
  gradNorm() {
    let sum = 0;
    for (const value of this.grad) sum += value * value;
    return Math.sqrt(sum);
  }
  meanValue() {
    let sum = 0;
    for (const value of this.data) sum += value;
    return sum / this.size;
  }
  stdValue() {
    const mean = this.meanValue();
    let sum = 0;
    for (const value of this.data) sum += (value - mean) * (value - mean);
    return Math.sqrt(sum / this.size);
  }
  minValue() {
    let best = Infinity;
    for (const value of this.data) if (value < best) best = value;
    return best;
  }
  maxValue() {
    let best = -Infinity;
    for (const value of this.data) if (value > best) best = value;
    return best;
  }
  backward(options = {}) {
    const topo = [];
    const seen = new Set();
    const visit = (node) => {
      if (seen.has(node)) return;
      seen.add(node);
      for (const parent of node._parents) visit(parent);
      topo.push(node);
    };
    visit(this);
    for (const node of topo) node._gradTensor = null;
    const seedData = options.seed ? Float64Array.from(options.seed) : new Float64Array(this.size).fill(1);
    this._gradTensor = Tensor.constant(seedData, [...this.shape]);
    for (let i = topo.length - 1; i >= 0; i--) {
      const node = topo[i];
      if (!node._backwardFn || !node._gradTensor) continue;
      const contributions = node._backwardFn(node._gradTensor);
      for (const [parent, contribution] of contributions) {
        if (!parent.requiresGrad) continue;
        if (!shapesEqual(contribution.shape, parent.shape)) {
          throw new RangeError(`grad shape ${contribution.shape} != parent ${parent.shape}`);
        }
        if (parent._gradTensor) parent._gradTensor = parent._gradTensor.add(contribution);
        else parent._gradTensor = contribution;
      }
    }
    if (options.materialize !== false) {
      for (const node of topo) {
        if (!node.requiresGrad) continue;
        const incoming = node._gradTensor ? node._gradTensor.data : null;
        for (let i = 0; i < node.grad.length; i++) {
          const value = incoming ? incoming[i] : 0;
          node.grad[i] = options.accumulate ? node.grad[i] + value : value;
        }
      }
    }
    return this;
  }
  broadcastTo(shape) {
    if (shapesEqual(this.shape, shape)) return this;
    if (this.shape.length === 2 && shape.length === 2) {
      if (this.shape[0] === 1 && this.shape[1] === shape[1]) {
        const ones = Tensor.constant(new Float64Array(shape[0]).fill(1), [shape[0], 1]);
        return ones.matmul(this);
      }
      if (this.shape[1] === 1 && this.shape[0] === shape[0]) {
        const ones = Tensor.constant(new Float64Array(shape[1]).fill(1), [1, shape[1]]);
        return this.matmul(ones);
      }
    }
    const data = new Float64Array(shapeSize(shape)).fill(this.size === 1 ? this.data[0] : 0);
    if (this.size !== 1) throw new RangeError(`cannot broadcast ${this.shape} to ${shape}`);
    const self = this;
    return makeTensor(data, shape, [self], (grad) => [[self, reduceGradTo(grad, self.shape)]]);
  }
  _binary(other, forward, gradSelf, gradOther) {
    const rhs = other instanceof Tensor ? other : Tensor.constantScalar(other);
    const shape = broadcastShape(this.shape, rhs.shape);
    const a = this.broadcastTo(shape);
    const b = rhs.broadcastTo(shape);
    const data = new Float64Array(a.size);
    for (let i = 0; i < a.size; i++) data[i] = forward(a.data[i], b.data[i]);
    const parents = a === b ? [a] : [a, b];
    const out = makeTensor(data, shape, parents, (grad) => {
      const result = [];
      if (gradSelf && a.requiresGrad) result.push([a, gradSelf(grad, a, b, out)]);
      if (gradOther && b !== a && b.requiresGrad) result.push([b, gradOther(grad, a, b, out)]);
      if (gradOther && b === a && gradSelf) {
        const extra = gradOther(grad, a, b, out);
        result[0] = [a, result[0][1].add(extra)];
      }
      return result;
    });
    return out;
  }
  add(other) {
    return this._binary(other, (a, b) => a + b, (g) => g, (g) => g);
  }
  sub(other) {
    return this._binary(other, (a, b) => a - b, (g) => g, (g) => g.neg());
  }
  mul(other) {
    return this._binary(other, (a, b) => a * b, (g, a, b) => g.mul(b), (g, a) => g.mul(a));
  }
  div(other) {
    return this._binary(
      other,
      (a, b) => a / b,
      (g, a, b) => g.div(b),
      (g, a, b) => g.mul(a).neg().div(b.mul(b)),
    );
  }
  scale(factor) {
    return this.mul(Tensor.constantScalar(factor));
  }
  _unary(forward, derivative) {
    const data = new Float64Array(this.size);
    for (let i = 0; i < this.size; i++) data[i] = forward(this.data[i]);
    const self = this;
    const out = makeTensor(data, [...this.shape], [self], (grad) => {
      return [[self, derivative(grad, self, out)]];
    });
    return out;
  }
  neg() {
    return this._unary((x) => -x, (g) => g.neg());
  }
  abs() {
    const signs = new Float64Array(this.size);
    for (let i = 0; i < this.size; i++) signs[i] = this.data[i] >= 0 ? 1 : -1;
    const mask = Tensor.constant(signs, [...this.shape]);
    return this._unary((x) => Math.abs(x), (g) => g.mul(mask));
  }
  square() {
    return this._unary((x) => x * x, (g, x) => g.mul(x).scale(2));
  }
  sqrt() {
    return this._unary(
      (x) => Math.sqrt(Math.max(x, 0)),
      (g, x, out) => g.div(out.scale(2).add(Tensor.constantScalar(1e-12))),
    );
  }
  exp() {
    return this._unary((x) => Math.exp(x), (g, x, out) => g.mul(out));
  }
  log() {
    return this._unary((x) => Math.log(Math.max(x, 1e-12)), (g, x) => g.div(x));
  }
  tanh() {
    return this._unary(
      (x) => Math.tanh(x),
      (g, x, out) => g.mul(out.square().neg().add(Tensor.constantScalar(1))),
    );
  }
  sigmoid() {
    return this._unary(
      (x) => 1 / (1 + Math.exp(-x)),
      (g, x, out) => g.mul(out).mul(out.neg().add(Tensor.constantScalar(1))),
    );
  }
  relu() {
    const maskData = new Float64Array(this.size);
    for (let i = 0; i < this.size; i++) maskData[i] = this.data[i] > 0 ? 1 : 0;
    const mask = Tensor.constant(maskData, [...this.shape]);
    return this._unary((x) => Math.max(x, 0), (g) => g.mul(mask));
  }
  leakyRelu(alpha = 0.2) {
    const maskData = new Float64Array(this.size);
    for (let i = 0; i < this.size; i++) maskData[i] = this.data[i] > 0 ? 1 : alpha;
    const mask = Tensor.constant(maskData, [...this.shape]);
    return this._unary((x) => (x > 0 ? x : alpha * x), (g) => g.mul(mask));
  }
  elu(alpha = 1) {
    return this._unary(
      (x) => (x > 0 ? x : alpha * (Math.exp(x) - 1)),
      (g, x, out) => {
        const maskData = new Float64Array(x.size);
        for (let i = 0; i < x.size; i++) maskData[i] = x.data[i] > 0 ? 1 : 0;
        const mask = Tensor.constant(maskData, [...x.shape]);
        const negPart = out.add(Tensor.constantScalar(alpha)).mul(mask.neg().add(Tensor.constantScalar(1)));
        return g.mul(mask.add(negPart));
      },
    );
  }
  softplus() {
    return this._unary(
      (x) => (x > 20 ? x : Math.log1p(Math.exp(x))),
      (g, x) => g.mul(x.sigmoid()),
    );
  }
  sin() {
    return this._unary((x) => Math.sin(x), (g, x) => g.mul(x.cos()));
  }
  cos() {
    return this._unary((x) => Math.cos(x), (g, x) => g.mul(x.sin()).neg());
  }
  powScalar(power) {
    return this._unary(
      (x) => Math.pow(x, power),
      (g, x) => g.mul(x.powScalar(power - 1)).scale(power),
    );
  }
  clamp(low, high) {
    const maskData = new Float64Array(this.size);
    for (let i = 0; i < this.size; i++) {
      maskData[i] = this.data[i] > low && this.data[i] < high ? 1 : 0;
    }
    const mask = Tensor.constant(maskData, [...this.shape]);
    return this._unary((x) => Math.min(high, Math.max(low, x)), (g) => g.mul(mask));
  }
  matmul(other) {
    if (this.shape.length !== 2 || other.shape.length !== 2) {
      throw new RangeError('matmul needs matrices');
    }
    const [m, k] = this.shape;
    const [k2, n] = other.shape;
    if (k !== k2) throw new RangeError(`matmul inner mismatch ${this.shape} x ${other.shape}`);
    const data = new Float64Array(m * n);
    if (other._csr === undefined && k * n > 4096) {
      let nonZero = 0;
      for (let i = 0; i < other.data.length; i++) if (other.data[i] !== 0) nonZero += 1;
      if (nonZero / other.data.length < 0.2) {
        const rowsCsr = new Array(k);
        for (let p = 0; p < k; p++) {
          const entries = [];
          for (let j = 0; j < n; j++) {
            const value = other.data[p * n + j];
            if (value !== 0) entries.push(j, value);
          }
          rowsCsr[p] = entries;
        }
        other._csr = rowsCsr;
      } else {
        other._csr = null;
      }
    }
    if (other._csr) {
      for (let i = 0; i < m; i++) {
        const outOffset = i * n;
        for (let p = 0; p < k; p++) {
          const a = this.data[i * k + p];
          if (a === 0) continue;
          const entries = other._csr[p];
          for (let e = 0; e < entries.length; e += 2) {
            data[outOffset + entries[e]] += a * entries[e + 1];
          }
        }
      }
    } else {
      for (let i = 0; i < m; i++) {
        for (let p = 0; p < k; p++) {
          const a = this.data[i * k + p];
          if (a === 0) continue;
          const rowOffset = p * n;
          const outOffset = i * n;
          for (let j = 0; j < n; j++) data[outOffset + j] += a * other.data[rowOffset + j];
        }
      }
    }
    const self = this;
    const parents = self === other ? [self] : [self, other];
    return makeTensor(data, [m, n], parents, (grad) => {
      if (self === other) {
        const gradSelf = grad.matmul(other.transpose());
        return [[self, gradSelf.add(self.transpose().matmul(grad))]];
      }
      const result = [];
      if (self.requiresGrad) result.push([self, grad.matmul(other.transpose())]);
      if (other.requiresGrad) result.push([other, self.transpose().matmul(grad)]);
      return result;
    });
  }
  transpose() {
    if (this.shape.length !== 2) throw new RangeError('transpose needs a matrix');
    if (!this.requiresGrad && this._transposeCache) return this._transposeCache;
    const [rows, cols] = this.shape;
    const data = new Float64Array(rows * cols);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) data[c * rows + r] = this.data[r * cols + c];
    }
    const self = this;
    const out = makeTensor(data, [cols, rows], [self], (grad) => [[self, grad.transpose()]]);
    if (!this.requiresGrad) {
      out.requiresGrad = false;
      this._transposeCache = out;
      if (this._csr) {
        const transposed = Array.from({ length: cols }, () => []);
        this._csr.forEach((entries, row) => {
          for (let e = 0; e < entries.length; e += 2) {
            transposed[entries[e]].push(row, entries[e + 1]);
          }
        });
        out._csr = transposed;
      }
    }
    return out;
  }
  reshape(shape) {
    if (shapeSize(shape) !== this.size) throw new RangeError('reshape size mismatch');
    const self = this;
    return makeTensor(Float64Array.from(this.data), shape, [self], (grad) => {
      return [[self, grad.reshape(self.shape)]];
    });
  }
  sumAll() {
    let total = 0;
    for (const value of this.data) total += value;
    const self = this;
    return makeTensor(Float64Array.from([total]), [1, 1], [self], (grad) => {
      return [[self, grad.broadcastTo(self.shape)]];
    });
  }
  meanAll() {
    return this.sumAll().scale(1 / this.size);
  }
  sumAxis(axis) {
    if (this.shape.length !== 2) throw new RangeError('sumAxis needs a matrix');
    const [rows, cols] = this.shape;
    const self = this;
    if (axis === 0) {
      const data = new Float64Array(cols);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) data[c] += this.data[r * cols + c];
      }
      return makeTensor(data, [1, cols], [self], (grad) => [[self, grad.broadcastTo(self.shape)]]);
    }
    if (axis === 1) {
      const data = new Float64Array(rows);
      for (let r = 0; r < rows; r++) {
        let sum = 0;
        for (let c = 0; c < cols; c++) sum += this.data[r * cols + c];
        data[r] = sum;
      }
      return makeTensor(data, [rows, 1], [self], (grad) => [[self, grad.broadcastTo(self.shape)]]);
    }
    throw new RangeError('axis must be 0 or 1');
  }
  meanAxis(axis) {
    const count = axis === 0 ? this.rows : this.cols;
    return this.sumAxis(axis).scale(1 / count);
  }
  concatRows(other) {
    if (this.cols !== other.cols) throw new RangeError('concatRows col mismatch');
    const data = new Float64Array((this.rows + other.rows) * this.cols);
    data.set(this.data, 0);
    data.set(other.data, this.data.length);
    const self = this;
    return makeTensor(data, [this.rows + other.rows, this.cols], [self, other], (grad) => {
      return [
        [self, grad.sliceRows(0, self.rows)],
        [other, grad.sliceRows(self.rows, self.rows + other.rows)],
      ];
    });
  }
  concatCols(other) {
    if (this.rows !== other.rows) throw new RangeError('concatCols row mismatch');
    const cols = this.cols + other.cols;
    const data = new Float64Array(this.rows * cols);
    for (let r = 0; r < this.rows; r++) {
      data.set(this.data.slice(r * this.cols, (r + 1) * this.cols), r * cols);
      data.set(other.data.slice(r * other.cols, (r + 1) * other.cols), r * cols + this.cols);
    }
    const self = this;
    return makeTensor(data, [this.rows, cols], [self, other], (grad) => {
      return [
        [self, grad.sliceCols(0, self.cols)],
        [other, grad.sliceCols(self.cols, cols)],
      ];
    });
  }
  sliceRows(start, end) {
    if (start < 0 || end > this.rows || end <= start) throw new RangeError('bad row slice');
    const data = Float64Array.from(this.data.slice(start * this.cols, end * this.cols));
    const self = this;
    return makeTensor(data, [end - start, this.cols], [self], (grad) => {
      return [[self, grad.padRows(start, self.rows - end)]];
    });
  }
  sliceCols(start, end) {
    if (start < 0 || end > this.cols || end <= start) throw new RangeError('bad col slice');
    const width = end - start;
    const data = new Float64Array(this.rows * width);
    for (let r = 0; r < this.rows; r++) {
      data.set(this.data.slice(r * this.cols + start, r * this.cols + end), r * width);
    }
    const self = this;
    return makeTensor(data, [this.rows, width], [self], (grad) => {
      return [[self, grad.padCols(start, self.cols - end)]];
    });
  }
  padRows(top, bottom) {
    const rows = this.rows + top + bottom;
    const data = new Float64Array(rows * this.cols);
    data.set(this.data, top * this.cols);
    const self = this;
    return makeTensor(data, [rows, this.cols], [self], (grad) => {
      return [[self, grad.sliceRows(top, top + self.rows)]];
    });
  }
  padCols(left, right) {
    const cols = this.cols + left + right;
    const data = new Float64Array(this.rows * cols);
    for (let r = 0; r < this.rows; r++) {
      data.set(this.data.slice(r * this.cols, (r + 1) * this.cols), r * cols + left);
    }
    const self = this;
    return makeTensor(data, [this.rows, cols], [self], (grad) => {
      return [[self, grad.sliceCols(left, left + self.cols)]];
    });
  }
  softmaxRows() {
    const shifted = this.sub(this.maxAxisValue(1));
    const exps = shifted.exp();
    const denom = exps.sumAxis(1);
    return exps.div(denom);
  }
  logSoftmaxRows() {
    const max = this.maxAxisValue(1);
    const shifted = this.sub(max);
    const logDenom = shifted.exp().sumAxis(1).log();
    return shifted.sub(logDenom);
  }
  maxAxisValue(axis) {
    if (axis !== 1) throw new RangeError('only axis 1 supported');
    const data = new Float64Array(this.rows);
    for (let r = 0; r < this.rows; r++) {
      let best = -Infinity;
      for (let c = 0; c < this.cols; c++) best = Math.max(best, this.data[r * this.cols + c]);
      data[r] = Tensor.constantScalar(0).data[0] + best;
    }
    return Tensor.constant(data, [this.rows, 1]);
  }
  rowNorms() {
    return this.square().sumAxis(1).sqrt();
  }
  normalizedRows(eps = 1e-8) {
    return this.div(this.rowNorms().add(Tensor.constantScalar(eps)));
  }
}
export function tensorFromRows(rows, requiresGrad = false) {
  const out = Tensor.fromArray(rows);
  out.requiresGrad = requiresGrad;
  return out;
}
export function constantFromRows(rows) {
  return tensorFromRows(rows, false);
}
export function stackRows(tensors) {
  if (!tensors.length) throw new RangeError('stackRows needs tensors');
  let out = tensors[0];
  for (let i = 1; i < tensors.length; i++) out = out.concatRows(tensors[i]);
  return out;
}
export function stackCols(tensors) {
  if (!tensors.length) throw new RangeError('stackCols needs tensors');
  let out = tensors[0];
  for (let i = 1; i < tensors.length; i++) out = out.concatCols(tensors[i]);
  return out;
}
