import { Var, addConstant, concatCols, dropoutVar, matmul, scale, sliceCols, softmaxRows, transpose2d } from './autograd.mjs';
import { Linear } from './nn.mjs';
import { RotaryEmbedding } from './positional.mjs';
import { softmaxRowsData } from './tensor.mjs';
export function causalMask(length, queryOffset = 0, maskValue = -1e9) {
  const mask = new Float64Array(length * length);
  for (let i = 0; i < length; i++) {
    for (let j = 0; j < length; j++) {
      mask[i * length + j] = j <= queryOffset + i ? 0 : maskValue;
    }
  }
  return mask;
}
export function paddingMask(lengths, maxLength, maskValue = -1e9) {
  const mask = new Float64Array(lengths.length * maxLength);
  lengths.forEach((length, row) => {
    for (let j = 0; j < maxLength; j++) {
      mask[row * maxLength + j] = j < length ? 0 : maskValue;
    }
  });
  return mask;
}
export function scaledDotProduct(q, k, v, options = {}) {
  const rows = q.shape[0];
  const headDim = q.shape[1];
  const keyRows = k.shape[0];
  const scores = matmul(q, transpose2d(k));
  let scaled = scale(scores, 1 / Math.sqrt(headDim));
  if (options.causal !== false && rows === keyRows) {
    scaled = addConstant(scaled, causalMask(rows, options.queryOffset ?? 0));
  }
  if (options.bias) {
    scaled = addConstant(scaled, options.bias);
  }
  let weights = softmaxRows(scaled);
  if (options.dropout > 0 && options.training) {
    weights = dropoutVar(weights, options.dropout, options.rng, true);
  }
  const output = matmul(weights, v);
  return { output, weights };
}
export function attentionEntropy(weights) {
  const rows = weights.shape[0];
  const cols = weights.shape[1];
  let total = 0;
  for (let r = 0; r < rows; r++) {
    let entropy = 0;
    for (let c = 0; c < cols; c++) {
      const p = weights.data[r * cols + c];
      if (p > 0) {
        entropy -= p * Math.log(p);
      }
    }
    total += entropy;
  }
  return total / rows;
}
export class KVCache {
  constructor(nLayer, nHead, headDim, maxLength) {
    this.nLayer = nLayer;
    this.nHead = nHead;
    this.headDim = headDim;
    this.maxLength = maxLength;
    this.layers = [];
    for (let layer = 0; layer < nLayer; layer++) {
      const heads = [];
      for (let head = 0; head < nHead; head++) {
        heads.push({ keys: [], values: [] });
      }
      this.layers.push(heads);
    }
    this.length = 0;
  }
  append(layer, head, keyVector, valueVector) {
    if (layer < 0 || layer >= this.nLayer) {
      throw new RangeError('KV cache layer out of range');
    }
    if (head < 0 || head >= this.nHead) {
      throw new RangeError('KV cache head out of range');
    }
    if (keyVector.length !== this.headDim || valueVector.length !== this.headDim) {
      throw new RangeError('KV cache vector length mismatch');
    }
    const slot = this.layers[layer][head];
    if (slot.keys.length >= this.maxLength) {
      throw new RangeError('KV cache capacity exceeded');
    }
    slot.keys.push(Float64Array.from(keyVector));
    slot.values.push(Float64Array.from(valueVector));
    return slot.keys.length;
  }
  setLength(length) {
    this.length = length;
    return this;
  }
  keysFor(layer, head) {
    return this.layers[layer][head].keys;
  }
  valuesFor(layer, head) {
    return this.layers[layer][head].values;
  }
  truncate(length) {
    for (const heads of this.layers) {
      for (const slot of heads) {
        slot.keys.length = Math.min(slot.keys.length, length);
        slot.values.length = Math.min(slot.values.length, length);
      }
    }
    this.length = Math.min(this.length, length);
    return this;
  }
  clear() {
    for (const heads of this.layers) {
      for (const slot of heads) {
        slot.keys.length = 0;
        slot.values.length = 0;
      }
    }
    this.length = 0;
    return this;
  }
  memoryBytes() {
    let vectors = 0;
    for (const heads of this.layers) {
      for (const slot of heads) {
        vectors += slot.keys.length + slot.values.length;
      }
    }
    return vectors * this.headDim * 8;
  }
  clone() {
    const copy = new KVCache(this.nLayer, this.nHead, this.headDim, this.maxLength);
    for (let layer = 0; layer < this.nLayer; layer++) {
      for (let head = 0; head < this.nHead; head++) {
        const slot = this.layers[layer][head];
        for (let i = 0; i < slot.keys.length; i++) {
          copy.append(layer, head, slot.keys[i], slot.values[i]);
        }
      }
    }
    copy.length = this.length;
    return copy;
  }
}
export class MultiHeadAttention {
  constructor(dim, nHead, rng, options = {}) {
    if (dim % nHead !== 0) {
      throw new RangeError(`dim ${dim} must be divisible by nHead ${nHead}`);
    }
    this.dim = dim;
    this.nHead = nHead;
    this.headDim = dim / nHead;
    this.dropout = options.dropout ?? 0;
    this.useRope = options.rope === true;
    this.maxLength = options.maxLength ?? 512;
    this.qProj = new Linear(dim, dim, rng, options);
    this.kProj = new Linear(dim, dim, rng, options);
    this.vProj = new Linear(dim, dim, rng, options);
    this.outProj = new Linear(dim, dim, rng, options);
    if (this.useRope) {
      this.rope = new RotaryEmbedding(this.headDim, this.maxLength);
    } else {
      this.rope = null;
    }
  }
  splitHeads(x) {
    const heads = [];
    for (let head = 0; head < this.nHead; head++) {
      heads.push(sliceCols(x, head * this.headDim, (head + 1) * this.headDim));
    }
    return heads;
  }
  forward(x, options = {}) {
    const q = this.qProj.forward(x);
    const k = this.kProj.forward(x);
    const v = this.vProj.forward(x);
    const qHeads = this.splitHeads(q);
    const kHeads = this.splitHeads(k);
    const vHeads = this.splitHeads(v);
    const outputs = [];
    const allWeights = [];
    for (let head = 0; head < this.nHead; head++) {
      let qHead = qHeads[head];
      let kHead = kHeads[head];
      if (this.useRope) {
        qHead = this.rope.applyVar(qHead, options.startPosition ?? 0);
        kHead = this.rope.applyVar(kHead, options.startPosition ?? 0);
      }
      const result = scaledDotProduct(qHead, kHead, vHeads[head], {
        causal: options.causal !== false,
        dropout: this.dropout,
        training: options.training === true,
        rng: options.rng,
      });
      outputs.push(result.output);
      allWeights.push(result.weights);
    }
    const merged = this.nHead === 1 ? outputs[0] : concatCols(outputs);
    let projected = this.outProj.forward(merged);
    if (this.dropout > 0 && options.training) {
      projected = dropoutVar(projected, this.dropout, options.rng, true);
    }
    if (options.returnWeights) {
      return { output: projected, weights: allWeights };
    }
    return projected;
  }
  crossForward(queryInput, contextInput, options = {}) {
    const q = this.qProj.forward(queryInput);
    const k = this.kProj.forward(contextInput);
    const v = this.vProj.forward(contextInput);
    const qHeads = this.splitHeads(q);
    const kHeads = this.splitHeads(k);
    const vHeads = this.splitHeads(v);
    const outputs = [];
    for (let head = 0; head < this.nHead; head++) {
      const result = scaledDotProduct(qHeads[head], kHeads[head], vHeads[head], {
        causal: false,
        dropout: this.dropout,
        training: options.training === true,
        rng: options.rng,
      });
      outputs.push(result.output);
    }
    const merged = this.nHead === 1 ? outputs[0] : concatCols(outputs);
    return this.outProj.forward(merged);
  }
  forwardToken(vector, position, cache, layerIndex) {
    if (vector.length !== this.dim) {
      throw new RangeError('attention token vector length mismatch');
    }
    const q = this.qProj.forwardVector(vector);
    const k = this.kProj.forwardVector(vector);
    const v = this.vProj.forwardVector(vector);
    const merged = new Float64Array(this.dim);
    const scaleFactor = 1 / Math.sqrt(this.headDim);
    for (let head = 0; head < this.nHead; head++) {
      const offset = head * this.headDim;
      let qHead = q.slice(offset, offset + this.headDim);
      let kHead = k.slice(offset, offset + this.headDim);
      const vHead = v.slice(offset, offset + this.headDim);
      if (this.useRope) {
        qHead = this.rope.applyVector(qHead, position);
        kHead = this.rope.applyVector(kHead, position);
      }
      cache.append(layerIndex, head, kHead, vHead);
      const keys = cache.keysFor(layerIndex, head);
      const values = cache.valuesFor(layerIndex, head);
      const scores = new Float64Array(keys.length);
      for (let t = 0; t < keys.length; t++) {
        let dotProduct = 0;
        for (let d = 0; d < this.headDim; d++) {
          dotProduct += qHead[d] * keys[t][d];
        }
        scores[t] = dotProduct * scaleFactor;
      }
      const weights = softmaxRowsData(scores, 1, keys.length);
      for (let d = 0; d < this.headDim; d++) {
        let sum = 0;
        for (let t = 0; t < keys.length; t++) {
          sum += weights[t] * values[t][d];
        }
        merged[offset + d] = sum;
      }
    }
    return this.outProj.forwardVector(merged);
  }
  params(prefix = 'attn') {
    return [
      ...this.qProj.params(`${prefix}.q`),
      ...this.kProj.params(`${prefix}.k`),
      ...this.vProj.params(`${prefix}.v`),
      ...this.outProj.params(`${prefix}.out`),
    ];
  }
  paramCount() {
    return this.qProj.paramCount() + this.kProj.paramCount() + this.vProj.paramCount() + this.outProj.paramCount();
  }
}
export function groupedQueryHeadCount(nHead, nKvHead) {
  if (nHead % nKvHead !== 0) {
    throw new RangeError('nHead must be a multiple of nKvHead');
  }
  return nHead / nKvHead;
}
export function repeatKvHeads(heads, repeats) {
  const out = [];
  for (const head of heads) {
    for (let i = 0; i < repeats; i++) {
      out.push(head);
    }
  }
  return out;
}
export function slidingWindowMask(length, window, maskValue = -1e9) {
  if (!Number.isInteger(window) || window <= 0) {
    throw new RangeError('window must be a positive integer');
  }
  const mask = new Float64Array(length * length);
  for (let i = 0; i < length; i++) {
    for (let j = 0; j < length; j++) {
      const visible = j <= i && i - j < window;
      mask[i * length + j] = visible ? 0 : maskValue;
    }
  }
  return mask;
}
export function varFromRows(rows) {
  const cols = rows[0].length;
  const data = new Float64Array(rows.length * cols);
  rows.forEach((row, index) => {
    data.set(row, index * cols);
  });
  return new Var([rows.length, cols], data);
}
