import { Tensor, concatCols } from "./tensor.mjs";
import { Linear, Dropout } from "./layers.mjs";
import { RNG } from "./rng.mjs";

export function scaledDotProductAttention(q, k, v, opts = {}) {
  const dk = q.cols;
  const scale = opts.scale ?? 1 / Math.sqrt(dk);
  let scores = q.matmul(k.transpose()).scale(scale);
  if (opts.mask) {
    const masked = Float64Array.from(scores.data);
    for (let i = 0; i < scores.rows; i++)
      for (let j = 0; j < scores.cols; j++) {
        if (!opts.mask[i][j]) masked[i * scores.cols + j] = -1e9;
      }
    const base = scores;
    scores = new Tensor(masked, [...scores.shape], {
      parents: [{ t: base, backward: (g) => addGrad(base, g) }],
    });
  }
  let weights = scores.softmaxRows();
  const weightsData = Float64Array.from(weights.data);
  if (opts.dropoutP && opts.training) {
    weights = weights.dropout(opts.dropoutP, opts.rng || new RNG(1), true);
  }
  const output = weights.matmul(v);
  return { output, weights: weightsData, weightShape: [...scores.shape] };
}

function addGrad(tensor, grad) {
  for (let i = 0; i < tensor.grad.length; i++) tensor.grad[i] += grad[i];
}

export function causalMask(n) {
  const mask = [];
  for (let i = 0; i < n; i++) {
    const row = [];
    for (let j = 0; j < n; j++) row.push(j <= i);
    mask.push(row);
  }
  return mask;
}
export function paddingMask(lengths, maxLen) {
  return lengths.map((len) => Array.from({ length: maxLen }, (_, j) => j < len));
}

export class MultiHeadSelfAttention {
  constructor(dim, numHeads, opts = {}) {
    if (dim % numHeads !== 0) throw new RangeError(`dim ${dim} not divisible by heads ${numHeads}`);
    const rng = opts.rng || new RNG(opts.seed ?? 17);
    this.dim = dim;
    this.numHeads = numHeads;
    this.headDim = dim / numHeads;
    this.name = opts.name || "attn";
    this.qkv = new Linear(dim, dim * 3, { rng, name: `${this.name}.qkv`, init: "truncNormal", std: 0.02 });
    this.proj = new Linear(dim, dim, { rng, name: `${this.name}.proj`, init: "truncNormal", std: 0.02 });
    this.attnDropoutP = opts.attnDropout ?? 0;
    this.projDropout = new Dropout(opts.projDropout ?? 0, rng.fork("proj-drop"));
    this.rng = rng.fork("attn");
    this.lastAttention = null;
  }
  forward(x, training = true, opts = {}) {
    const n = x.rows;
    const qkv = this.qkv.forward(x);
    const qFull = qkv.sliceCols(0, this.dim);
    const kFull = qkv.sliceCols(this.dim, this.dim * 2);
    const vFull = qkv.sliceCols(this.dim * 2, this.dim * 3);
    const headOutputs = [];
    const headWeights = [];
    for (let h = 0; h < this.numHeads; h++) {
      const start = h * this.headDim;
      const end = start + this.headDim;
      const q = qFull.sliceCols(start, end);
      const k = kFull.sliceCols(start, end);
      const v = vFull.sliceCols(start, end);
      const { output, weights } = scaledDotProductAttention(q, k, v, {
        mask: opts.mask || null,
        dropoutP: this.attnDropoutP,
        training,
        rng: this.rng,
      });
      headOutputs.push(output);
      headWeights.push({ data: weights, rows: n, cols: n });
    }
    this.lastAttention = headWeights;
    const concat = this.numHeads === 1 ? headOutputs[0] : concatCols(headOutputs);
    let out = this.proj.forward(concat);
    out = this.projDropout.forward(out, training);
    return out;
  }
  params() {
    return [...this.qkv.params(), ...this.proj.params()];
  }
  paramCount() {
    return this.params().reduce((s, p) => s + p.size, 0);
  }
}

export class CrossAttention {
  constructor(dim, numHeads, opts = {}) {
    if (dim % numHeads !== 0) throw new RangeError("dim not divisible by heads");
    const rng = opts.rng || new RNG(opts.seed ?? 19);
    this.dim = dim;
    this.numHeads = numHeads;
    this.headDim = dim / numHeads;
    this.name = opts.name || "cross-attn";
    this.qProj = new Linear(dim, dim, { rng, name: `${this.name}.q`, init: "truncNormal", std: 0.02 });
    this.kProj = new Linear(dim, dim, { rng, name: `${this.name}.k`, init: "truncNormal", std: 0.02 });
    this.vProj = new Linear(dim, dim, { rng, name: `${this.name}.v`, init: "truncNormal", std: 0.02 });
    this.outProj = new Linear(dim, dim, { rng, name: `${this.name}.out`, init: "truncNormal", std: 0.02 });
    this.lastAttention = null;
  }
  forward(query, context, training = true) {
    const qFull = this.qProj.forward(query);
    const kFull = this.kProj.forward(context);
    const vFull = this.vProj.forward(context);
    const headOutputs = [];
    const headWeights = [];
    for (let h = 0; h < this.numHeads; h++) {
      const start = h * this.headDim;
      const end = start + this.headDim;
      const { output, weights } = scaledDotProductAttention(
        qFull.sliceCols(start, end),
        kFull.sliceCols(start, end),
        vFull.sliceCols(start, end),
        { training },
      );
      headOutputs.push(output);
      headWeights.push({ data: weights, rows: query.rows, cols: context.rows });
    }
    this.lastAttention = headWeights;
    const concat = this.numHeads === 1 ? headOutputs[0] : concatCols(headOutputs);
    return this.outProj.forward(concat);
  }
  params() {
    return [
      ...this.qProj.params(),
      ...this.kProj.params(),
      ...this.vProj.params(),
      ...this.outProj.params(),
    ];
  }
  paramCount() {
    return this.params().reduce((s, p) => s + p.size, 0);
  }
}

export function averageHeads(headWeights) {
  if (!headWeights.length) throw new RangeError("no heads");
  const { rows, cols } = headWeights[0];
  const out = new Float64Array(rows * cols);
  for (const hw of headWeights) {
    for (let i = 0; i < out.length; i++) out[i] += hw.data[i] / headWeights.length;
  }
  return { data: out, rows, cols };
}

export function attentionEntropy(weights, rows, cols) {
  const entropies = [];
  for (let i = 0; i < rows; i++) {
    let h = 0;
    for (let j = 0; j < cols; j++) {
      const p = weights[i * cols + j];
      if (p > 1e-12) h -= p * Math.log(p);
    }
    entropies.push(h);
  }
  return entropies;
}

export function attentionDistance(weights, rows, cols, gridW) {
  let total = 0;
  let count = 0;
  for (let i = 0; i < rows; i++) {
    const iy = Math.floor(i / gridW);
    const ix = i % gridW;
    let dist = 0;
    for (let j = 0; j < cols; j++) {
      const jy = Math.floor(j / gridW);
      const jx = j % gridW;
      dist += weights[i * cols + j] * Math.sqrt((iy - jy) ** 2 + (ix - jx) ** 2);
    }
    total += dist;
    count++;
  }
  return count ? total / count : 0;
}

export function headDiversity(headWeights) {
  if (headWeights.length < 2) return 0;
  let total = 0;
  let pairs = 0;
  for (let a = 0; a < headWeights.length; a++) {
    for (let b = a + 1; b < headWeights.length; b++) {
      const da = headWeights[a].data;
      const db = headWeights[b].data;
      let dot = 0;
      let na = 0;
      let nb = 0;
      for (let i = 0; i < da.length; i++) {
        dot += da[i] * db[i];
        na += da[i] * da[i];
        nb += db[i] * db[i];
      }
      const cos = dot / (Math.sqrt(na * nb) || 1);
      total += 1 - cos;
      pairs++;
    }
  }
  return total / pairs;
}

export function matMulData(a, aRows, aCols, b, bCols) {
  const out = new Float64Array(aRows * bCols);
  for (let i = 0; i < aRows; i++)
    for (let p = 0; p < aCols; p++) {
      const av = a[i * aCols + p];
      for (let j = 0; j < bCols; j++) out[i * bCols + j] += av * b[p * bCols + j];
    }
  return out;
}

export function attentionRollout(layerAttentions, opts = {}) {
  if (!layerAttentions.length) throw new RangeError("no layers");
  const discardRatio = opts.discardRatio ?? 0;
  let result = null;
  let n = 0;
  for (const headWeights of layerAttentions) {
    const avg = averageHeads(headWeights);
    n = avg.rows;
    const withResidual = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      let rowSum = 0;
      for (let j = 0; j < n; j++) {
        let v = avg.data[i * n + j] + (i === j ? 1 : 0);
        withResidual[i * n + j] = v;
        rowSum += v;
      }
      for (let j = 0; j < n; j++) withResidual[i * n + j] /= rowSum;
    }
    if (discardRatio > 0) {
      for (let i = 0; i < n; i++) {
        const row = Array.from(withResidual.subarray(i * n, (i + 1) * n));
        const sorted = [...row].sort((a, b) => a - b);
        const threshold = sorted[Math.floor(discardRatio * n)] || 0;
        let sum = 0;
        for (let j = 0; j < n; j++) {
          if (withResidual[i * n + j] < threshold) withResidual[i * n + j] = 0;
          sum += withResidual[i * n + j];
        }
        if (sum > 0) for (let j = 0; j < n; j++) withResidual[i * n + j] /= sum;
      }
    }
    result = result === null ? withResidual : matMulData(withResidual, n, n, result, n);
  }
  return { data: result, rows: n, cols: n };
}

export function clsAttentionMap(rollout, gridH, gridW) {
  const n = rollout.cols;
  if (n !== gridH * gridW + 1) throw new RangeError("rollout size does not match grid + cls");
  const map = new Float64Array(gridH * gridW);
  for (let j = 0; j < gridH * gridW; j++) map[j] = rollout.data[1 + j];
  return { data: map, h: gridH, w: gridW };
}

export function normalizeHeatmap(map) {
  let mn = Infinity;
  let mx = -Infinity;
  for (const v of map.data) {
    mn = Math.min(mn, v);
    mx = Math.max(mx, v);
  }
  const range = mx - mn || 1;
  const out = new Float64Array(map.data.length);
  for (let i = 0; i < out.length; i++) out[i] = (map.data[i] - mn) / range;
  return { data: out, h: map.h, w: map.w };
}

export function upsampleHeatmap(map, targetH, targetW) {
  const out = new Float64Array(targetH * targetW);
  for (let y = 0; y < targetH; y++) {
    const fy = targetH === 1 ? 0 : (y * (map.h - 1)) / (targetH - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(map.h - 1, y0 + 1);
    const dy = fy - y0;
    for (let x = 0; x < targetW; x++) {
      const fx = targetW === 1 ? 0 : (x * (map.w - 1)) / (targetW - 1);
      const x0 = Math.floor(fx);
      const x1 = Math.min(map.w - 1, x0 + 1);
      const dx = fx - x0;
      const v00 = map.data[y0 * map.w + x0];
      const v01 = map.data[y0 * map.w + x1];
      const v10 = map.data[y1 * map.w + x0];
      const v11 = map.data[y1 * map.w + x1];
      out[y * targetW + x] =
        v00 * (1 - dx) * (1 - dy) + v01 * dx * (1 - dy) + v10 * (1 - dx) * dy + v11 * dx * dy;
    }
  }
  return { data: out, h: targetH, w: targetW };
}
