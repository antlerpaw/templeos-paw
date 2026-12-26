import { RNG, gelu, geluDerivative, sigmoid } from "./rng.mjs";

let nextTensorId = 1;

export class Tensor {
  constructor(data, shape, opts = {}) {
    if (!Array.isArray(shape) || shape.length !== 2) throw new TypeError("Tensor shape must be [rows, cols]");
    const [r, c] = shape;
    if (!Number.isInteger(r) || !Number.isInteger(c) || r <= 0 || c <= 0) throw new RangeError("bad shape");
    this.data = data instanceof Float64Array ? data : Float64Array.from(data);
    if (this.data.length !== r * c) throw new RangeError(`data length ${this.data.length} != ${r}x${c}`);
    this.shape = [r, c];
    this.rows = r;
    this.cols = c;
    this.grad = new Float64Array(r * c);
    this.requiresGrad = Boolean(opts.requiresGrad);
    this.name = opts.name || "";
    this.decay = opts.decay !== undefined ? Boolean(opts.decay) : true;
    this._parents = opts.parents || [];
    this.id = nextTensorId++;
  }
  static zeros(rows, cols, opts = {}) {
    return new Tensor(new Float64Array(rows * cols), [rows, cols], opts);
  }
  static ones(rows, cols, opts = {}) {
    const d = new Float64Array(rows * cols).fill(1);
    return new Tensor(d, [rows, cols], opts);
  }
  static full(rows, cols, value, opts = {}) {
    const d = new Float64Array(rows * cols).fill(value);
    return new Tensor(d, [rows, cols], opts);
  }
  static fromArray2D(arr, opts = {}) {
    const rows = arr.length;
    const cols = arr[0].length;
    const d = new Float64Array(rows * cols);
    for (let i = 0; i < rows; i++) {
      if (arr[i].length !== cols) throw new RangeError("ragged array");
      for (let j = 0; j < cols; j++) d[i * cols + j] = arr[i][j];
    }
    return new Tensor(d, [rows, cols], opts);
  }
  static fromFlat(arr, rows, cols, opts = {}) {
    return new Tensor(Float64Array.from(arr), [rows, cols], opts);
  }
  static randn(rows, cols, rng = new RNG(1), std = 1, opts = {}) {
    const d = new Float64Array(rows * cols);
    rng.fillNormal(d, 0, std);
    return new Tensor(d, [rows, cols], opts);
  }
  static uniform(rows, cols, rng = new RNG(1), bound = 1, opts = {}) {
    const d = new Float64Array(rows * cols);
    rng.fillUniform(d, -bound, bound);
    return new Tensor(d, [rows, cols], opts);
  }
  static eye(n, opts = {}) {
    const t = Tensor.zeros(n, n, opts);
    for (let i = 0; i < n; i++) t.data[i * n + i] = 1;
    return t;
  }
  get size() {
    return this.data.length;
  }
  at(i, j) {
    return this.data[i * this.cols + j];
  }
  set(i, j, v) {
    this.data[i * this.cols + j] = v;
  }
  toArray2D() {
    const out = [];
    for (let i = 0; i < this.rows; i++) {
      out.push(Array.from(this.data.subarray(i * this.cols, (i + 1) * this.cols)));
    }
    return out;
  }
  clone() {
    return new Tensor(Float64Array.from(this.data), [...this.shape], {
      requiresGrad: this.requiresGrad,
      name: this.name,
      decay: this.decay,
    });
  }
  detach() {
    return new Tensor(Float64Array.from(this.data), [...this.shape]);
  }
  zeroGrad() {
    this.grad.fill(0);
  }
  _checkSame(other, op) {
    if (this.rows !== other.rows || this.cols !== other.cols) {
      throw new RangeError(`${op}: shape mismatch ${this.shape} vs ${other.shape}`);
    }
  }
  add(other) {
    if (typeof other === "number") return this.addScalar(other);
    const broadcastRow = other.rows === 1 && other.cols === this.cols && this.rows > 1;
    const broadcastCol = other.cols === 1 && other.rows === this.rows && this.cols > 1;
    if (!broadcastRow && !broadcastCol) this._checkSame(other, "add");
    const out = new Float64Array(this.size);
    for (let i = 0; i < this.rows; i++) {
      for (let j = 0; j < this.cols; j++) {
        const ov = broadcastRow ? other.data[j] : broadcastCol ? other.data[i] : other.data[i * this.cols + j];
        out[i * this.cols + j] = this.data[i * this.cols + j] + ov;
      }
    }
    const self = this;
    return new Tensor(out, [...this.shape], {
      parents: [
        { t: self, backward: (g) => accumulate(self, g) },
        {
          t: other,
          backward: (g) => {
            if (broadcastRow) {
              const og = new Float64Array(other.cols);
              for (let i = 0; i < self.rows; i++)
                for (let j = 0; j < self.cols; j++) og[j] += g[i * self.cols + j];
              accumulate(other, og);
            } else if (broadcastCol) {
              const og = new Float64Array(other.rows);
              for (let i = 0; i < self.rows; i++)
                for (let j = 0; j < self.cols; j++) og[i] += g[i * self.cols + j];
              accumulate(other, og);
            } else accumulate(other, g);
          },
        },
      ],
    });
  }
  addScalar(s) {
    const out = Float64Array.from(this.data, (v) => v + s);
    const self = this;
    return new Tensor(out, [...this.shape], {
      parents: [{ t: self, backward: (g) => accumulate(self, g) }],
    });
  }
  sub(other) {
    if (typeof other === "number") return this.addScalar(-other);
    return this.add(other.scale(-1));
  }
  scale(s) {
    const out = Float64Array.from(this.data, (v) => v * s);
    const self = this;
    return new Tensor(out, [...this.shape], {
      parents: [
        {
          t: self,
          backward: (g) => accumulate(self, Float64Array.from(g, (v) => v * s)),
        },
      ],
    });
  }
  mul(other) {
    if (typeof other === "number") return this.scale(other);
    const broadcastRow = other.rows === 1 && other.cols === this.cols && this.rows > 1;
    if (!broadcastRow) this._checkSame(other, "mul");
    const out = new Float64Array(this.size);
    for (let i = 0; i < this.rows; i++) {
      for (let j = 0; j < this.cols; j++) {
        const ov = broadcastRow ? other.data[j] : other.data[i * this.cols + j];
        out[i * this.cols + j] = this.data[i * this.cols + j] * ov;
      }
    }
    const self = this;
    return new Tensor(out, [...this.shape], {
      parents: [
        {
          t: self,
          backward: (g) => {
            const og = new Float64Array(self.size);
            for (let i = 0; i < self.rows; i++)
              for (let j = 0; j < self.cols; j++) {
                const ov = broadcastRow ? other.data[j] : other.data[i * self.cols + j];
                og[i * self.cols + j] = g[i * self.cols + j] * ov;
              }
            accumulate(self, og);
          },
        },
        {
          t: other,
          backward: (g) => {
            if (broadcastRow) {
              const og = new Float64Array(other.cols);
              for (let i = 0; i < self.rows; i++)
                for (let j = 0; j < self.cols; j++) og[j] += g[i * self.cols + j] * self.data[i * self.cols + j];
              accumulate(other, og);
            } else {
              const og = new Float64Array(other.size);
              for (let i = 0; i < other.size; i++) og[i] = g[i] * self.data[i];
              accumulate(other, og);
            }
          },
        },
      ],
    });
  }
  divScalar(s) {
    if (s === 0) throw new RangeError("division by zero");
    return this.scale(1 / s);
  }
  matmul(other) {
    if (this.cols !== other.rows) throw new RangeError(`matmul ${this.shape} x ${other.shape}`);
    const m = this.rows;
    const k = this.cols;
    const n = other.cols;
    const out = new Float64Array(m * n);
    for (let i = 0; i < m; i++) {
      for (let p = 0; p < k; p++) {
        const a = this.data[i * k + p];
        if (a === 0) continue;
        const oRow = p * n;
        const outRow = i * n;
        for (let j = 0; j < n; j++) out[outRow + j] += a * other.data[oRow + j];
      }
    }
    const self = this;
    return new Tensor(out, [m, n], {
      parents: [
        {
          t: self,
          backward: (g) => {
            const og = new Float64Array(m * k);
            for (let i = 0; i < m; i++)
              for (let p = 0; p < k; p++) {
                let s = 0;
                for (let j = 0; j < n; j++) s += g[i * n + j] * other.data[p * n + j];
                og[i * k + p] = s;
              }
            accumulate(self, og);
          },
        },
        {
          t: other,
          backward: (g) => {
            const og = new Float64Array(k * n);
            for (let p = 0; p < k; p++)
              for (let j = 0; j < n; j++) {
                let s = 0;
                for (let i = 0; i < m; i++) s += self.data[i * k + p] * g[i * n + j];
                og[p * n + j] = s;
              }
            accumulate(other, og);
          },
        },
      ],
    });
  }
  transpose() {
    const out = new Float64Array(this.size);
    for (let i = 0; i < this.rows; i++)
      for (let j = 0; j < this.cols; j++) out[j * this.rows + i] = this.data[i * this.cols + j];
    const self = this;
    return new Tensor(out, [this.cols, this.rows], {
      parents: [
        {
          t: self,
          backward: (g) => {
            const og = new Float64Array(self.size);
            for (let i = 0; i < self.rows; i++)
              for (let j = 0; j < self.cols; j++) og[i * self.cols + j] = g[j * self.rows + i];
            accumulate(self, og);
          },
        },
      ],
    });
  }
  get T() {
    return this.transpose();
  }
  _unary(fn, deriv) {
    const out = new Float64Array(this.size);
    for (let i = 0; i < this.size; i++) out[i] = fn(this.data[i]);
    const self = this;
    return new Tensor(out, [...this.shape], {
      parents: [
        {
          t: self,
          backward: (g) => {
            const og = new Float64Array(self.size);
            for (let i = 0; i < self.size; i++) og[i] = g[i] * deriv(self.data[i], out[i]);
            accumulate(self, og);
          },
        },
      ],
    });
  }
  relu() {
    return this._unary(
      (x) => (x > 0 ? x : 0),
      (x) => (x > 0 ? 1 : 0),
    );
  }
  leakyRelu(alpha = 0.01) {
    return this._unary(
      (x) => (x > 0 ? x : alpha * x),
      (x) => (x > 0 ? 1 : alpha),
    );
  }
  gelu() {
    return this._unary(gelu, (x) => geluDerivative(x));
  }
  sigmoid() {
    return this._unary(sigmoid, (_x, y) => y * (1 - y));
  }
  tanh() {
    return this._unary(Math.tanh, (_x, y) => 1 - y * y);
  }
  silu() {
    return this._unary(
      (x) => x * sigmoid(x),
      (x) => {
        const s = sigmoid(x);
        return s + x * s * (1 - s);
      },
    );
  }
  exp() {
    return this._unary(Math.exp, (_x, y) => y);
  }
  log() {
    return this._unary(
      (x) => Math.log(Math.max(x, 1e-12)),
      (x) => 1 / Math.max(x, 1e-12),
    );
  }
  square() {
    return this._unary(
      (x) => x * x,
      (x) => 2 * x,
    );
  }
  abs() {
    return this._unary(Math.abs, (x) => (x >= 0 ? 1 : -1));
  }
  softmaxRows() {
    const { rows, cols } = this;
    const out = new Float64Array(this.size);
    for (let i = 0; i < rows; i++) {
      let m = -Infinity;
      for (let j = 0; j < cols; j++) m = Math.max(m, this.data[i * cols + j]);
      let s = 0;
      for (let j = 0; j < cols; j++) {
        out[i * cols + j] = Math.exp(this.data[i * cols + j] - m);
        s += out[i * cols + j];
      }
      for (let j = 0; j < cols; j++) out[i * cols + j] /= s;
    }
    const self = this;
    return new Tensor(out, [...this.shape], {
      parents: [
        {
          t: self,
          backward: (g) => {
            const og = new Float64Array(self.size);
            for (let i = 0; i < rows; i++) {
              let dot = 0;
              for (let j = 0; j < cols; j++) dot += g[i * cols + j] * out[i * cols + j];
              for (let j = 0; j < cols; j++) og[i * cols + j] = out[i * cols + j] * (g[i * cols + j] - dot);
            }
            accumulate(self, og);
          },
        },
      ],
    });
  }
  logSoftmaxRows() {
    const { rows, cols } = this;
    const out = new Float64Array(this.size);
    for (let i = 0; i < rows; i++) {
      let m = -Infinity;
      for (let j = 0; j < cols; j++) m = Math.max(m, this.data[i * cols + j]);
      let s = 0;
      for (let j = 0; j < cols; j++) s += Math.exp(this.data[i * cols + j] - m);
      const lse = m + Math.log(s);
      for (let j = 0; j < cols; j++) out[i * cols + j] = this.data[i * cols + j] - lse;
    }
    const self = this;
    return new Tensor(out, [...this.shape], {
      parents: [
        {
          t: self,
          backward: (g) => {
            const og = new Float64Array(self.size);
            for (let i = 0; i < rows; i++) {
              let rowSum = 0;
              for (let j = 0; j < cols; j++) rowSum += g[i * cols + j];
              for (let j = 0; j < cols; j++) {
                og[i * cols + j] = g[i * cols + j] - Math.exp(out[i * cols + j]) * rowSum;
              }
            }
            accumulate(self, og);
          },
        },
      ],
    });
  }
  sumAll() {
    let s = 0;
    for (const v of this.data) s += v;
    const self = this;
    return new Tensor(Float64Array.from([s]), [1, 1], {
      parents: [
        {
          t: self,
          backward: (g) => accumulate(self, new Float64Array(self.size).fill(g[0])),
        },
      ],
    });
  }
  meanAll() {
    return this.sumAll().scale(1 / this.size);
  }
  sumRows() {
    const out = new Float64Array(this.cols);
    for (let i = 0; i < this.rows; i++)
      for (let j = 0; j < this.cols; j++) out[j] += this.data[i * this.cols + j];
    const self = this;
    return new Tensor(out, [1, this.cols], {
      parents: [
        {
          t: self,
          backward: (g) => {
            const og = new Float64Array(self.size);
            for (let i = 0; i < self.rows; i++)
              for (let j = 0; j < self.cols; j++) og[i * self.cols + j] = g[j];
            accumulate(self, og);
          },
        },
      ],
    });
  }
  meanRows() {
    const out = new Float64Array(this.rows);
    for (let i = 0; i < this.rows; i++) {
      let s = 0;
      for (let j = 0; j < this.cols; j++) s += this.data[i * this.cols + j];
      out[i] = s / this.cols;
    }
    const self = this;
    return new Tensor(out, [this.rows, 1], {
      parents: [
        {
          t: self,
          backward: (g) => {
            const og = new Float64Array(self.size);
            for (let i = 0; i < self.rows; i++)
              for (let j = 0; j < self.cols; j++) og[i * self.cols + j] = g[i] / self.cols;
            accumulate(self, og);
          },
        },
      ],
    });
  }
  sliceRows(start, end) {
    if (start < 0 || end > this.rows || end <= start) throw new RangeError("bad row slice");
    const rows = end - start;
    const out = new Float64Array(rows * this.cols);
    out.set(this.data.subarray(start * this.cols, end * this.cols));
    const self = this;
    return new Tensor(out, [rows, this.cols], {
      parents: [
        {
          t: self,
          backward: (g) => {
            const og = new Float64Array(self.size);
            og.set(g, start * self.cols);
            accumulate(self, og);
          },
        },
      ],
    });
  }
  sliceCols(start, end) {
    if (start < 0 || end > this.cols || end <= start) throw new RangeError("bad col slice");
    const cols = end - start;
    const out = new Float64Array(this.rows * cols);
    for (let i = 0; i < this.rows; i++)
      for (let j = 0; j < cols; j++) out[i * cols + j] = this.data[i * this.cols + start + j];
    const self = this;
    return new Tensor(out, [this.rows, cols], {
      parents: [
        {
          t: self,
          backward: (g) => {
            const og = new Float64Array(self.size);
            for (let i = 0; i < self.rows; i++)
              for (let j = 0; j < cols; j++) og[i * self.cols + start + j] = g[i * cols + j];
            accumulate(self, og);
          },
        },
      ],
    });
  }
  reshape(rows, cols) {
    if (rows * cols !== this.size) throw new RangeError("reshape size mismatch");
    const self = this;
    return new Tensor(Float64Array.from(this.data), [rows, cols], {
      parents: [{ t: self, backward: (g) => accumulate(self, Float64Array.from(g)) }],
    });
  }
  dropout(p, rng, training = true) {
    if (p < 0 || p >= 1) throw new RangeError("dropout p in [0,1)");
    if (!training || p === 0) return this.scale(1);
    const keep = 1 - p;
    const mask = new Float64Array(this.size);
    const out = new Float64Array(this.size);
    for (let i = 0; i < this.size; i++) {
      mask[i] = rng.random() < keep ? 1 / keep : 0;
      out[i] = this.data[i] * mask[i];
    }
    const self = this;
    return new Tensor(out, [...this.shape], {
      parents: [
        {
          t: self,
          backward: (g) => {
            const og = new Float64Array(self.size);
            for (let i = 0; i < self.size; i++) og[i] = g[i] * mask[i];
            accumulate(self, og);
          },
        },
      ],
    });
  }
  layerNorm(gamma, beta, eps = 1e-5) {
    if (gamma.cols !== this.cols || beta.cols !== this.cols) throw new RangeError("layerNorm dim mismatch");
    const { rows, cols } = this;
    const out = new Float64Array(this.size);
    const xhat = new Float64Array(this.size);
    const means = new Float64Array(rows);
    const invStd = new Float64Array(rows);
    for (let i = 0; i < rows; i++) {
      let mean = 0;
      for (let j = 0; j < cols; j++) mean += this.data[i * cols + j];
      mean /= cols;
      let variance = 0;
      for (let j = 0; j < cols; j++) {
        const d = this.data[i * cols + j] - mean;
        variance += d * d;
      }
      variance /= cols;
      const inv = 1 / Math.sqrt(variance + eps);
      means[i] = mean;
      invStd[i] = inv;
      for (let j = 0; j < cols; j++) {
        const h = (this.data[i * cols + j] - mean) * inv;
        xhat[i * cols + j] = h;
        out[i * cols + j] = h * gamma.data[j] + beta.data[j];
      }
    }
    const self = this;
    return new Tensor(out, [...this.shape], {
      parents: [
        {
          t: self,
          backward: (g) => {
            const og = new Float64Array(self.size);
            for (let i = 0; i < rows; i++) {
              let sumDxh = 0;
              let sumDxhXhat = 0;
              const dxh = new Float64Array(cols);
              for (let j = 0; j < cols; j++) {
                dxh[j] = g[i * cols + j] * gamma.data[j];
                sumDxh += dxh[j];
                sumDxhXhat += dxh[j] * xhat[i * cols + j];
              }
              for (let j = 0; j < cols; j++) {
                og[i * cols + j] =
                  (invStd[i] / cols) * (cols * dxh[j] - sumDxh - xhat[i * cols + j] * sumDxhXhat);
              }
            }
            accumulate(self, og);
          },
        },
        {
          t: gamma,
          backward: (g) => {
            const og = new Float64Array(cols);
            for (let i = 0; i < rows; i++)
              for (let j = 0; j < cols; j++) og[j] += g[i * cols + j] * xhat[i * cols + j];
            accumulate(gamma, og);
          },
        },
        {
          t: beta,
          backward: (g) => {
            const og = new Float64Array(cols);
            for (let i = 0; i < rows; i++)
              for (let j = 0; j < cols; j++) og[j] += g[i * cols + j];
            accumulate(beta, og);
          },
        },
      ],
    });
  }
  backward() {
    if (this.size !== 1) throw new RangeError("backward() requires scalar tensor");
    const order = [];
    const visited = new Set();
    const visit = (t) => {
      if (visited.has(t.id)) return;
      visited.add(t.id);
      for (const p of t._parents) visit(p.t);
      order.push(t);
    };
    visit(this);
    this.grad[0] += 1;
    for (let i = order.length - 1; i >= 0; i--) {
      const t = order[i];
      for (const p of t._parents) p.backward(t.grad);
    }
  }
  norm() {
    let s = 0;
    for (const v of this.data) s += v * v;
    return Math.sqrt(s);
  }
  gradNorm() {
    let s = 0;
    for (const v of this.grad) s += v * v;
    return Math.sqrt(s);
  }
  mean() {
    let s = 0;
    for (const v of this.data) s += v;
    return s / this.size;
  }
  std() {
    const m = this.mean();
    let s = 0;
    for (const v of this.data) s += (v - m) * (v - m);
    return Math.sqrt(s / this.size);
  }
  isFinite() {
    for (const v of this.data) if (!Number.isFinite(v)) return false;
    return true;
  }
}

function accumulate(tensor, grad) {
  for (let i = 0; i < tensor.grad.length; i++) tensor.grad[i] += grad[i];
}

export function concatRows(tensors) {
  if (!tensors.length) throw new RangeError("concatRows empty");
  const cols = tensors[0].cols;
  let rows = 0;
  for (const t of tensors) {
    if (t.cols !== cols) throw new RangeError("concatRows cols mismatch");
    rows += t.rows;
  }
  const out = new Float64Array(rows * cols);
  let offset = 0;
  for (const t of tensors) {
    out.set(t.data, offset);
    offset += t.size;
  }
  const parents = [];
  let startRow = 0;
  for (const t of tensors) {
    const s = startRow;
    parents.push({
      t,
      backward: (g) => accumulate(t, g.subarray(s * cols, (s + t.rows) * cols)),
    });
    startRow += t.rows;
  }
  return new Tensor(out, [rows, cols], { parents });
}

export function concatCols(tensors) {
  if (!tensors.length) throw new RangeError("concatCols empty");
  const rows = tensors[0].rows;
  let cols = 0;
  for (const t of tensors) {
    if (t.rows !== rows) throw new RangeError("concatCols rows mismatch");
    cols += t.cols;
  }
  const out = new Float64Array(rows * cols);
  let colOffset = 0;
  for (const t of tensors) {
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < t.cols; j++) out[i * cols + colOffset + j] = t.data[i * t.cols + j];
    colOffset += t.cols;
  }
  const parents = [];
  let startCol = 0;
  for (const t of tensors) {
    const s = startCol;
    parents.push({
      t,
      backward: (g) => {
        const og = new Float64Array(t.size);
        for (let i = 0; i < rows; i++)
          for (let j = 0; j < t.cols; j++) og[i * t.cols + j] = g[i * cols + s + j];
        accumulate(t, og);
      },
    });
    startCol += t.cols;
  }
  return new Tensor(out, [rows, cols], { parents });
}

export function crossEntropy(logits, targetDist) {
  if (logits.rows !== 1) throw new RangeError("crossEntropy expects [1,C] logits");
  if (targetDist.length !== logits.cols) throw new RangeError("target length mismatch");
  const logp = logits.logSoftmaxRows();
  let loss = 0;
  for (let j = 0; j < logits.cols; j++) loss -= targetDist[j] * logp.data[j];
  const self = logits;
  return new Tensor(Float64Array.from([loss]), [1, 1], {
    parents: [
      {
        t: self,
        backward: (g) => {
          const og = new Float64Array(logits.cols);
          for (let j = 0; j < logits.cols; j++) {
            og[j] = g[0] * (Math.exp(logp.data[j]) - targetDist[j]);
          }
          accumulate(self, og);
        },
      },
    ],
  });
}

export function mseLoss(pred, target) {
  pred._checkSame(target, "mse");
  return pred.sub(target).square().meanAll();
}

export function numericGradient(fn, tensor, index, eps = 1e-5) {
  const original = tensor.data[index];
  tensor.data[index] = original + eps;
  const plus = fn();
  tensor.data[index] = original - eps;
  const minus = fn();
  tensor.data[index] = original;
  return (plus - minus) / (2 * eps);
}

export function gradCheck(buildLoss, tensor, indices, eps = 1e-5, tol = 1e-4) {
  tensor.zeroGrad();
  const loss = buildLoss();
  loss.backward();
  const analytic = indices.map((i) => tensor.grad[i]);
  const numeric = indices.map((i) =>
    numericGradient(() => buildLoss().data[0], tensor, i, eps),
  );
  let maxDiff = 0;
  for (let i = 0; i < indices.length; i++) {
    maxDiff = Math.max(maxDiff, Math.abs(analytic[i] - numeric[i]));
  }
  return { analytic, numeric, maxDiff, ok: maxDiff < tol };
}
