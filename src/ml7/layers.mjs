import { Tensor } from "./tensor.mjs";
import { RNG, xavierStd, kaimingStd } from "./rng.mjs";

export class Linear {
  constructor(inFeatures, outFeatures, opts = {}) {
    const rng = opts.rng || new RNG(opts.seed ?? 7);
    this.inFeatures = inFeatures;
    this.outFeatures = outFeatures;
    this.name = opts.name || "linear";
    const init = opts.init || "xavier";
    const std = init === "kaiming" ? kaimingStd(inFeatures) : xavierStd(inFeatures, outFeatures);
    const w = new Float64Array(inFeatures * outFeatures);
    if (init === "truncNormal") rng.fillTruncatedNormal(w, opts.std || 0.02);
    else rng.fillNormal(w, 0, std);
    this.weight = new Tensor(w, [inFeatures, outFeatures], {
      requiresGrad: true,
      name: `${this.name}.weight`,
      decay: true,
    });
    this.bias = opts.bias === false
      ? null
      : new Tensor(new Float64Array(outFeatures), [1, outFeatures], {
          requiresGrad: true,
          name: `${this.name}.bias`,
          decay: false,
        });
  }
  forward(x) {
    if (x.cols !== this.inFeatures) throw new RangeError(`Linear expected ${this.inFeatures} got ${x.cols}`);
    let y = x.matmul(this.weight);
    if (this.bias) y = y.add(this.bias);
    return y;
  }
  params() {
    return this.bias ? [this.weight, this.bias] : [this.weight];
  }
  paramCount() {
    return this.params().reduce((s, p) => s + p.size, 0);
  }
}

export class LayerNorm {
  constructor(dim, opts = {}) {
    this.dim = dim;
    this.eps = opts.eps ?? 1e-5;
    this.name = opts.name || "ln";
    this.gamma = new Tensor(new Float64Array(dim).fill(1), [1, dim], {
      requiresGrad: true,
      name: `${this.name}.gamma`,
      decay: false,
    });
    this.beta = new Tensor(new Float64Array(dim), [1, dim], {
      requiresGrad: true,
      name: `${this.name}.beta`,
      decay: false,
    });
  }
  forward(x) {
    if (x.cols !== this.dim) throw new RangeError(`LayerNorm expected ${this.dim} got ${x.cols}`);
    return x.layerNorm(this.gamma, this.beta, this.eps);
  }
  params() {
    return [this.gamma, this.beta];
  }
  paramCount() {
    return 2 * this.dim;
  }
}

export class RMSNorm {
  constructor(dim, opts = {}) {
    this.dim = dim;
    this.eps = opts.eps ?? 1e-6;
    this.name = opts.name || "rmsnorm";
    this.gamma = new Tensor(new Float64Array(dim).fill(1), [1, dim], {
      requiresGrad: true,
      name: `${this.name}.gamma`,
      decay: false,
    });
  }
  forward(x) {
    const { rows, cols } = x;
    const out = new Float64Array(x.size);
    const xhat = new Float64Array(x.size);
    const invRms = new Float64Array(rows);
    for (let i = 0; i < rows; i++) {
      let ss = 0;
      for (let j = 0; j < cols; j++) ss += x.data[i * cols + j] * x.data[i * cols + j];
      const inv = 1 / Math.sqrt(ss / cols + this.eps);
      invRms[i] = inv;
      for (let j = 0; j < cols; j++) {
        xhat[i * cols + j] = x.data[i * cols + j] * inv;
        out[i * cols + j] = xhat[i * cols + j] * this.gamma.data[j];
      }
    }
    const gamma = this.gamma;
    return new Tensor(out, [...x.shape], {
      parents: [
        {
          t: x,
          backward: (g) => {
            const og = new Float64Array(x.size);
            for (let i = 0; i < rows; i++) {
              let dot = 0;
              const dxh = new Float64Array(cols);
              for (let j = 0; j < cols; j++) {
                dxh[j] = g[i * cols + j] * gamma.data[j];
                dot += dxh[j] * xhat[i * cols + j];
              }
              for (let j = 0; j < cols; j++) {
                og[i * cols + j] = invRms[i] * (dxh[j] - (xhat[i * cols + j] * dot) / cols);
              }
            }
            for (let i = 0; i < x.grad.length; i++) x.grad[i] += og[i];
          },
        },
        {
          t: gamma,
          backward: (g) => {
            const og = new Float64Array(cols);
            for (let i = 0; i < rows; i++)
              for (let j = 0; j < cols; j++) og[j] += g[i * cols + j] * xhat[i * cols + j];
            for (let j = 0; j < cols; j++) gamma.grad[j] += og[j];
          },
        },
      ],
    });
  }
  params() {
    return [this.gamma];
  }
  paramCount() {
    return this.dim;
  }
}

export class Dropout {
  constructor(p = 0.1, rng = new RNG(3)) {
    if (p < 0 || p >= 1) throw new RangeError("dropout p in [0,1)");
    this.p = p;
    this.rng = rng;
  }
  forward(x, training = true) {
    return x.dropout(this.p, this.rng, training);
  }
  params() {
    return [];
  }
  paramCount() {
    return 0;
  }
}

export class MLP {
  constructor(dim, hiddenDim = null, opts = {}) {
    const rng = opts.rng || new RNG(opts.seed ?? 11);
    this.dim = dim;
    this.hiddenDim = hiddenDim || dim * 4;
    this.name = opts.name || "mlp";
    this.fc1 = new Linear(dim, this.hiddenDim, { rng, name: `${this.name}.fc1`, init: "truncNormal", std: 0.02 });
    this.fc2 = new Linear(this.hiddenDim, dim, { rng, name: `${this.name}.fc2`, init: "truncNormal", std: 0.02 });
    this.dropout = new Dropout(opts.dropout ?? 0, rng.fork("mlp-drop"));
    this.activation = opts.activation || "gelu";
  }
  forward(x, training = true) {
    let h = this.fc1.forward(x);
    if (this.activation === "gelu") h = h.gelu();
    else if (this.activation === "relu") h = h.relu();
    else if (this.activation === "silu") h = h.silu();
    else if (this.activation === "tanh") h = h.tanh();
    else throw new RangeError(`unknown activation ${this.activation}`);
    h = this.dropout.forward(h, training);
    h = this.fc2.forward(h);
    h = this.dropout.forward(h, training);
    return h;
  }
  params() {
    return [...this.fc1.params(), ...this.fc2.params()];
  }
  paramCount() {
    return this.params().reduce((s, p) => s + p.size, 0);
  }
}

export class Sequential {
  constructor(layers) {
    this.layers = layers;
  }
  forward(x, training = true) {
    let h = x;
    for (const layer of this.layers) {
      h = layer.forward.length >= 2 ? layer.forward(h, training) : layer.forward(h);
    }
    return h;
  }
  params() {
    return this.layers.flatMap((l) => (l.params ? l.params() : []));
  }
  paramCount() {
    return this.params().reduce((s, p) => s + p.size, 0);
  }
}

export class Embedding {
  constructor(numEmbeddings, dim, opts = {}) {
    const rng = opts.rng || new RNG(opts.seed ?? 5);
    this.numEmbeddings = numEmbeddings;
    this.dim = dim;
    this.name = opts.name || "embedding";
    const w = new Float64Array(numEmbeddings * dim);
    rng.fillTruncatedNormal(w, opts.std || 0.02);
    this.weight = new Tensor(w, [numEmbeddings, dim], {
      requiresGrad: true,
      name: `${this.name}.weight`,
      decay: false,
    });
  }
  forward(indices) {
    const rows = indices.length;
    const out = new Float64Array(rows * this.dim);
    for (let i = 0; i < rows; i++) {
      const idx = indices[i];
      if (idx < 0 || idx >= this.numEmbeddings) throw new RangeError("embedding index out of range");
      out.set(this.weight.data.subarray(idx * this.dim, (idx + 1) * this.dim), i * this.dim);
    }
    const weight = this.weight;
    const dim = this.dim;
    return new Tensor(out, [rows, dim], {
      parents: [
        {
          t: weight,
          backward: (g) => {
            for (let i = 0; i < rows; i++) {
              const idx = indices[i];
              for (let j = 0; j < dim; j++) weight.grad[idx * dim + j] += g[i * dim + j];
            }
          },
        },
      ],
    });
  }
  params() {
    return [this.weight];
  }
  paramCount() {
    return this.weight.size;
  }
}

export function sinusoidalPositionalEncoding(numPositions, dim) {
  const data = new Float64Array(numPositions * dim);
  for (let pos = 0; pos < numPositions; pos++) {
    for (let i = 0; i < dim; i++) {
      const angle = pos / Math.pow(10000, (2 * Math.floor(i / 2)) / dim);
      data[pos * dim + i] = i % 2 === 0 ? Math.sin(angle) : Math.cos(angle);
    }
  }
  return new Tensor(data, [numPositions, dim]);
}

export function interpolatePositionalEmbedding(posData, oldGridH, oldGridW, newGridH, newGridW, dim, hasCls = true) {
  const offset = hasCls ? 1 : 0;
  const out = new Float64Array((newGridH * newGridW + offset) * dim);
  if (hasCls) out.set(posData.subarray(0, dim), 0);
  for (let ny = 0; ny < newGridH; ny++) {
    for (let nx = 0; nx < newGridW; nx++) {
      const fy = newGridH === 1 ? 0 : (ny * (oldGridH - 1)) / (newGridH - 1);
      const fx = newGridW === 1 ? 0 : (nx * (oldGridW - 1)) / (newGridW - 1);
      const y0 = Math.floor(fy);
      const x0 = Math.floor(fx);
      const y1 = Math.min(oldGridH - 1, y0 + 1);
      const x1 = Math.min(oldGridW - 1, x0 + 1);
      const dy = fy - y0;
      const dx = fx - x0;
      const outIdx = (offset + ny * newGridW + nx) * dim;
      for (let d = 0; d < dim; d++) {
        const v00 = posData[(offset + y0 * oldGridW + x0) * dim + d];
        const v01 = posData[(offset + y0 * oldGridW + x1) * dim + d];
        const v10 = posData[(offset + y1 * oldGridW + x0) * dim + d];
        const v11 = posData[(offset + y1 * oldGridW + x1) * dim + d];
        out[outIdx + d] =
          v00 * (1 - dx) * (1 - dy) + v01 * dx * (1 - dy) + v10 * (1 - dx) * dy + v11 * dx * dy;
      }
    }
  }
  return out;
}

export class ClassificationHead {
  constructor(dim, numClasses, opts = {}) {
    const rng = opts.rng || new RNG(opts.seed ?? 13);
    this.dim = dim;
    this.numClasses = numClasses;
    this.norm = opts.preNorm === false ? null : new LayerNorm(dim, { name: "head.norm" });
    this.linear = new Linear(dim, numClasses, { rng, name: "head.linear", init: "truncNormal", std: 0.02 });
    this.dropout = new Dropout(opts.dropout ?? 0, rng.fork("head-drop"));
  }
  forward(x, training = true) {
    let h = this.norm ? this.norm.forward(x) : x;
    h = this.dropout.forward(h, training);
    return this.linear.forward(h);
  }
  params() {
    const ps = [];
    if (this.norm) ps.push(...this.norm.params());
    ps.push(...this.linear.params());
    return ps;
  }
  paramCount() {
    return this.params().reduce((s, p) => s + p.size, 0);
  }
}

export function initWeightsTruncNormal(params, rng, std = 0.02) {
  for (const p of params) {
    if (p.name && p.name.endsWith(".weight") && p.rows > 1) {
      rng.fillTruncatedNormal(p.data, std);
    } else if (p.name && (p.name.endsWith(".bias") || p.name.endsWith(".beta"))) {
      p.data.fill(0);
    } else if (p.name && p.name.endsWith(".gamma")) {
      p.data.fill(1);
    }
  }
}

export function countParams(params) {
  return params.reduce((s, p) => s + p.data.length, 0);
}
export function paramSummary(params) {
  return params.map((p) => ({
    name: p.name || "(unnamed)",
    shape: p.shape ? [...p.shape] : [p.data.length],
    size: p.data.length,
    decay: Boolean(p.decay),
  }));
}
