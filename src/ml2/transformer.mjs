import { Var, add, addConstant, crossEntropy, dropoutVar, matmul, transpose2d } from './autograd.mjs';
import { KVCache, MultiHeadAttention } from './attention.mjs';
import { EmbeddingModule, LayerNormModule, Linear, MLP, countParams } from './nn.mjs';
import { LearnedPositional, SinusoidalPositional } from './positional.mjs';
import { Rng } from './rng.mjs';
export function normalizeConfig(config = {}) {
  const normalized = {
    vocabSize: config.vocabSize ?? 64,
    dModel: config.dModel ?? 64,
    nHead: config.nHead ?? 4,
    nLayer: config.nLayer ?? 2,
    maxSeq: config.maxSeq ?? 128,
    mlpRatio: config.mlpRatio ?? 4,
    dropout: config.dropout ?? 0,
    posType: config.posType ?? 'learned',
    tieWeights: config.tieWeights ?? false,
    activation: config.activation ?? 'gelu',
    seed: config.seed ?? 1337,
    initStd: config.initStd ?? 0.02,
  };
  if (!Number.isInteger(normalized.vocabSize) || normalized.vocabSize < 2) {
    throw new RangeError('vocabSize must be an integer >= 2');
  }
  if (!Number.isInteger(normalized.dModel) || normalized.dModel < 4) {
    throw new RangeError('dModel must be an integer >= 4');
  }
  if (normalized.dModel % normalized.nHead !== 0) {
    throw new RangeError('dModel must be divisible by nHead');
  }
  if (!Number.isInteger(normalized.nLayer) || normalized.nLayer < 1) {
    throw new RangeError('nLayer must be a positive integer');
  }
  if (!Number.isInteger(normalized.maxSeq) || normalized.maxSeq < 1) {
    throw new RangeError('maxSeq must be a positive integer');
  }
  if (!(normalized.mlpRatio > 0)) {
    throw new RangeError('mlpRatio must be positive');
  }
  if (normalized.dropout < 0 || normalized.dropout >= 1) {
    throw new RangeError('dropout must be in [0, 1)');
  }
  const validPos = ['learned', 'sinusoidal', 'rope', 'none'];
  if (!validPos.includes(normalized.posType)) {
    throw new RangeError(`posType must be one of ${validPos.join(', ')}`);
  }
  if (normalized.posType === 'rope' && (normalized.dModel / normalized.nHead) % 2 !== 0) {
    throw new RangeError('RoPE requires an even head dimension');
  }
  return normalized;
}
export class TransformerBlock {
  constructor(config, rng) {
    this.config = config;
    this.ln1 = new LayerNormModule(config.dModel);
    this.attn = new MultiHeadAttention(config.dModel, config.nHead, rng, {
      dropout: config.dropout,
      rope: config.posType === 'rope',
      maxLength: config.maxSeq,
      std: config.initStd,
    });
    this.ln2 = new LayerNormModule(config.dModel);
    const hidden = Math.max(config.dModel, Math.round(config.dModel * config.mlpRatio));
    this.mlp = new MLP(config.dModel, hidden, rng, {
      activation: config.activation,
      dropout: config.dropout,
      std: config.initStd,
    });
  }
  forward(x, options = {}) {
    const normed = this.ln1.forward(x);
    const attended = this.attn.forward(normed, options);
    let residual = add(x, attended);
    const normed2 = this.ln2.forward(residual);
    const feedForward = this.mlp.forward(normed2, options.rng, options.training === true);
    residual = add(residual, feedForward);
    return residual;
  }
  forwardToken(vector, position, cache, layerIndex) {
    const normed = this.ln1.forwardVector(vector);
    const attended = this.attn.forwardToken(normed, position, cache, layerIndex);
    const residual = new Float64Array(vector.length);
    for (let i = 0; i < vector.length; i++) {
      residual[i] = vector[i] + attended[i];
    }
    const normed2 = this.ln2.forwardVector(residual);
    const feedForward = this.mlp.forwardVector(normed2);
    const out = new Float64Array(vector.length);
    for (let i = 0; i < vector.length; i++) {
      out[i] = residual[i] + feedForward[i];
    }
    return out;
  }
  params(prefix = 'block') {
    return [
      ...this.ln1.params(`${prefix}.ln1`),
      ...this.attn.params(`${prefix}.attn`),
      ...this.ln2.params(`${prefix}.ln2`),
      ...this.mlp.params(`${prefix}.mlp`),
    ];
  }
  paramCount() {
    return countParams(this.params());
  }
}
export class GPT {
  constructor(config = {}) {
    this.config = normalizeConfig(config);
    const rng = new Rng(this.config.seed);
    this.rng = rng;
    this.tokEmb = new EmbeddingModule(this.config.vocabSize, this.config.dModel, rng, this.config.initStd);
    if (this.config.posType === 'learned') {
      this.posEmb = new LearnedPositional(this.config.maxSeq, this.config.dModel, rng, this.config.initStd);
    } else if (this.config.posType === 'sinusoidal') {
      this.posEmb = new SinusoidalPositional(this.config.maxSeq, this.config.dModel);
    } else {
      this.posEmb = null;
    }
    this.embDropout = this.config.dropout;
    this.blocks = [];
    for (let layer = 0; layer < this.config.nLayer; layer++) {
      this.blocks.push(new TransformerBlock(this.config, rng));
    }
    this.lnF = new LayerNormModule(this.config.dModel);
    if (this.config.tieWeights) {
      this.lmHead = null;
    } else {
      this.lmHead = new Linear(this.config.dModel, this.config.vocabSize, rng, {
        std: this.config.initStd,
      });
    }
  }
  embed(ids, options = {}) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new RangeError('ids must be a non-empty array');
    }
    if (ids.length > this.config.maxSeq) {
      throw new RangeError(`sequence length ${ids.length} exceeds maxSeq ${this.config.maxSeq}`);
    }
    let x = this.tokEmb.forward(ids);
    if (this.config.posType === 'learned') {
      x = add(x, this.posEmb.forward(ids.length, options.startPosition ?? 0));
    } else if (this.config.posType === 'sinusoidal') {
      const table = this.posEmb.slice(ids.length, options.startPosition ?? 0);
      x = addConstant(x, table);
    }
    if (this.embDropout > 0 && options.training) {
      x = dropoutVar(x, this.embDropout, options.rng ?? this.rng, true);
    }
    return x;
  }
  hidden(ids, options = {}) {
    let x = this.embed(ids, options);
    for (const block of this.blocks) {
      x = block.forward(x, options);
    }
    return this.lnF.forward(x);
  }
  forward(ids, options = {}) {
    const hidden = this.hidden(ids, options);
    if (this.config.tieWeights) {
      return matmul(hidden, transpose2d(this.tokEmb.weight));
    }
    return this.lmHead.forward(hidden);
  }
  logitsFor(ids, options = {}) {
    return this.forward(ids, options).data;
  }
  nextTokenLogits(ids, options = {}) {
    const logits = this.forward(ids, options);
    const vocab = this.config.vocabSize;
    const start = (ids.length - 1) * vocab;
    return logits.data.slice(start, start + vocab);
  }
  loss(ids, targets, options = {}) {
    if (ids.length !== targets.length) {
      throw new RangeError('ids and targets must have equal length');
    }
    const logits = this.forward(ids, options);
    return crossEntropy(logits, targets, options.labelSmoothing ?? 0);
  }
  lossValue(ids, targets, options = {}) {
    return this.loss(ids, targets, options).item();
  }
  params() {
    const list = [...this.tokEmb.params('tokEmb')];
    if (this.config.posType === 'learned') {
      list.push(...this.posEmb.params('posEmb'));
    }
    this.blocks.forEach((block, index) => {
      list.push(...block.params(`blocks.${index}`));
    });
    list.push(...this.lnF.params('lnF'));
    if (!this.config.tieWeights) {
      list.push(...this.lmHead.params('lmHead'));
    }
    return list;
  }
  paramCount() {
    return countParams(this.params());
  }
  zeroGrad() {
    for (const entry of this.params()) {
      entry.var.zeroGrad();
    }
  }
  createCache() {
    const headDim = this.config.dModel / this.config.nHead;
    return new KVCache(this.config.nLayer, this.config.nHead, headDim, this.config.maxSeq);
  }
  forwardToken(tokenId, position, cache) {
    if (!Number.isInteger(tokenId) || tokenId < 0 || tokenId >= this.config.vocabSize) {
      throw new RangeError(`token id ${tokenId} out of range`);
    }
    if (position < 0 || position >= this.config.maxSeq) {
      throw new RangeError(`position ${position} out of range`);
    }
    let vector = Float64Array.from(this.tokEmb.vector(tokenId));
    if (this.config.posType === 'learned') {
      const pos = this.posEmb.vector(position);
      for (let i = 0; i < vector.length; i++) {
        vector[i] += pos[i];
      }
    } else if (this.config.posType === 'sinusoidal') {
      const pos = this.posEmb.vector(position);
      for (let i = 0; i < vector.length; i++) {
        vector[i] += pos[i];
      }
    }
    for (let layer = 0; layer < this.blocks.length; layer++) {
      vector = this.blocks[layer].forwardToken(vector, position, cache, layer);
    }
    cache.setLength(position + 1);
    const normed = this.lnF.forwardVector(vector);
    if (this.config.tieWeights) {
      const logits = new Float64Array(this.config.vocabSize);
      for (let v = 0; v < this.config.vocabSize; v++) {
        let sum = 0;
        for (let d = 0; d < this.config.dModel; d++) {
          sum += normed[d] * this.tokEmb.weight.data[v * this.config.dModel + d];
        }
        logits[v] = sum;
      }
      return logits;
    }
    return this.lmHead.forwardVector(normed);
  }
  prefill(ids, cache = this.createCache()) {
    let logits = null;
    ids.forEach((id, position) => {
      logits = this.forwardToken(id, position, cache);
    });
    return { logits, cache };
  }
  attentionWeights(ids, layerIndex = 0) {
    let x = this.embed(ids);
    for (let layer = 0; layer < layerIndex; layer++) {
      x = this.blocks[layer].forward(x);
    }
    const normed = this.blocks[layerIndex].ln1.forward(x);
    const result = this.blocks[layerIndex].attn.forward(normed, { returnWeights: true });
    return result.weights;
  }
  describe() {
    return {
      config: { ...this.config },
      paramCount: this.paramCount(),
      headDim: this.config.dModel / this.config.nHead,
      tiedWeights: this.config.tieWeights,
    };
  }
}
export function createGPT(config) {
  return new GPT(config);
}
export function estimateFlops(config, seqLength) {
  const normalized = normalizeConfig(config);
  const d = normalized.dModel;
  const hidden = Math.round(d * normalized.mlpRatio);
  const perBlock = seqLength * (4 * d * d + 2 * seqLength * d + 2 * d * hidden);
  const head = seqLength * d * normalized.vocabSize;
  return 2 * (normalized.nLayer * perBlock + head);
}
export function scalarFromVar(value) {
  if (!(value instanceof Var)) {
    throw new TypeError('expected a Var');
  }
  return value.item();
}
