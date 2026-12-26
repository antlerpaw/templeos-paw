import { Tensor, concatRows } from "./tensor.mjs";
import { Linear, LayerNorm, MLP, Dropout, ClassificationHead, sinusoidalPositionalEncoding } from "./layers.mjs";
import { MultiHeadSelfAttention } from "./attention.mjs";
import { patchifyToMatrix, validateImage } from "./image.mjs";
import { RNG, softmaxArray, argmax } from "./rng.mjs";

export class PatchEmbedding {
  constructor(imageSize, patchSize, inChannels, dim, opts = {}) {
    if (imageSize % patchSize !== 0) throw new RangeError("imageSize must be divisible by patchSize");
    const rng = opts.rng || new RNG(opts.seed ?? 23);
    this.imageSize = imageSize;
    this.patchSize = patchSize;
    this.inChannels = inChannels;
    this.dim = dim;
    this.gridSize = imageSize / patchSize;
    this.numPatches = this.gridSize * this.gridSize;
    this.patchDim = patchSize * patchSize * inChannels;
    this.proj = new Linear(this.patchDim, dim, {
      rng,
      name: "patchEmbed.proj",
      init: "truncNormal",
      std: 0.02,
    });
  }
  forward(img) {
    validateImage(img);
    if (img.h !== this.imageSize || img.w !== this.imageSize) {
      throw new RangeError(`expected ${this.imageSize}x${this.imageSize} got ${img.h}x${img.w}`);
    }
    if (img.c !== this.inChannels) throw new RangeError(`expected ${this.inChannels} channels got ${img.c}`);
    const { data, rows, cols } = patchifyToMatrix(img, this.patchSize);
    const patches = new Tensor(data, [rows, cols]);
    return this.proj.forward(patches);
  }
  params() {
    return this.proj.params();
  }
  paramCount() {
    return this.proj.paramCount();
  }
}

export class TransformerEncoderBlock {
  constructor(dim, numHeads, opts = {}) {
    const rng = opts.rng || new RNG(opts.seed ?? 29);
    this.dim = dim;
    this.name = opts.name || "block";
    this.norm1 = new LayerNorm(dim, { name: `${this.name}.norm1` });
    this.attn = new MultiHeadSelfAttention(dim, numHeads, {
      rng,
      name: `${this.name}.attn`,
      attnDropout: opts.attnDropout ?? 0,
      projDropout: opts.dropout ?? 0,
    });
    this.norm2 = new LayerNorm(dim, { name: `${this.name}.norm2` });
    this.mlp = new MLP(dim, opts.mlpDim || dim * 4, {
      rng,
      name: `${this.name}.mlp`,
      dropout: opts.dropout ?? 0,
      activation: opts.activation || "gelu",
    });
    this.dropPathP = opts.dropPath ?? 0;
    this.rng = rng.fork("droppath");
    this.preNorm = opts.preNorm !== false;
  }
  _residual(x, branchOut, training) {
    if (training && this.dropPathP > 0) {
      if (this.rng.random() < this.dropPathP) return x.scale(1);
      return x.add(branchOut.scale(1 / (1 - this.dropPathP)));
    }
    return x.add(branchOut);
  }
  forward(x, training = true) {
    if (this.preNorm) {
      const attnOut = this.attn.forward(this.norm1.forward(x), training);
      let h = this._residual(x, attnOut, training);
      const mlpOut = this.mlp.forward(this.norm2.forward(h), training);
      h = this._residual(h, mlpOut, training);
      return h;
    }
    let h = this.norm1.forward(this._residual(x, this.attn.forward(x, training), training));
    h = this.norm2.forward(this._residual(h, this.mlp.forward(h, training), training));
    return h;
  }
  params() {
    return [
      ...this.norm1.params(),
      ...this.attn.params(),
      ...this.norm2.params(),
      ...this.mlp.params(),
    ];
  }
  paramCount() {
    return this.params().reduce((s, p) => s + p.size, 0);
  }
}

export const VIT_PRESETS = {
  "vit-tiny": { dim: 32, depth: 2, numHeads: 4, mlpDim: 64 },
  "vit-small": { dim: 64, depth: 4, numHeads: 4, mlpDim: 128 },
  "vit-base-lite": { dim: 96, depth: 6, numHeads: 6, mlpDim: 192 },
  "vit-micro": { dim: 16, depth: 1, numHeads: 2, mlpDim: 32 },
};

export class VisionTransformer {
  constructor(opts = {}) {
    const preset = opts.preset ? VIT_PRESETS[opts.preset] : {};
    if (opts.preset && !preset) throw new RangeError(`unknown preset ${opts.preset}`);
    this.imageSize = opts.imageSize ?? 12;
    this.patchSize = opts.patchSize ?? 4;
    this.inChannels = opts.inChannels ?? 1;
    this.numClasses = opts.numClasses ?? 4;
    this.dim = opts.dim ?? preset.dim ?? 32;
    this.depth = opts.depth ?? preset.depth ?? 2;
    this.numHeads = opts.numHeads ?? preset.numHeads ?? 4;
    this.mlpDim = opts.mlpDim ?? preset.mlpDim ?? this.dim * 4;
    this.dropoutP = opts.dropout ?? 0;
    this.pool = opts.pool || "cls";
    if (this.pool !== "cls" && this.pool !== "mean") throw new RangeError("pool must be cls or mean");
    const rng = opts.rng || new RNG(opts.seed ?? 42);
    this.rng = rng;
    this.patchEmbed = new PatchEmbedding(this.imageSize, this.patchSize, this.inChannels, this.dim, { rng });
    this.numPatches = this.patchEmbed.numPatches;
    this.gridSize = this.patchEmbed.gridSize;
    const clsData = new Float64Array(this.dim);
    rng.fillTruncatedNormal(clsData, 0.02);
    this.clsToken = new Tensor(clsData, [1, this.dim], {
      requiresGrad: true,
      name: "clsToken",
      decay: false,
    });
    const posData = new Float64Array((this.numPatches + 1) * this.dim);
    if (opts.posEmbed === "sinusoidal") {
      const sin = sinusoidalPositionalEncoding(this.numPatches + 1, this.dim);
      posData.set(sin.data);
    } else {
      rng.fillTruncatedNormal(posData, 0.02);
    }
    this.posEmbed = new Tensor(posData, [this.numPatches + 1, this.dim], {
      requiresGrad: opts.posEmbed !== "sinusoidal",
      name: "posEmbed",
      decay: false,
    });
    this.posDropout = new Dropout(opts.posDropout ?? this.dropoutP, rng.fork("pos-drop"));
    this.blocks = [];
    for (let i = 0; i < this.depth; i++) {
      const dropPath = this.depth > 1 ? ((opts.dropPath ?? 0) * i) / (this.depth - 1) : 0;
      this.blocks.push(
        new TransformerEncoderBlock(this.dim, this.numHeads, {
          rng,
          name: `blocks.${i}`,
          mlpDim: this.mlpDim,
          dropout: this.dropoutP,
          attnDropout: opts.attnDropout ?? 0,
          dropPath,
          activation: opts.activation || "gelu",
        }),
      );
    }
    this.head = new ClassificationHead(this.dim, this.numClasses, {
      rng,
      dropout: opts.headDropout ?? 0,
    });
    this.config = {
      imageSize: this.imageSize,
      patchSize: this.patchSize,
      inChannels: this.inChannels,
      numClasses: this.numClasses,
      dim: this.dim,
      depth: this.depth,
      numHeads: this.numHeads,
      mlpDim: this.mlpDim,
      pool: this.pool,
    };
  }
  embed(img, training = true) {
    const patches = this.patchEmbed.forward(img);
    let tokens = concatRows([this.clsToken.scale(1), patches]);
    tokens = tokens.add(this.posEmbed);
    tokens = this.posDropout.forward(tokens, training);
    return tokens;
  }
  encode(img, training = true) {
    let tokens = this.embed(img, training);
    for (const block of this.blocks) tokens = block.forward(tokens, training);
    return tokens;
  }
  forward(img, training = true) {
    const tokens = this.encode(img, training);
    let pooled;
    if (this.pool === "cls") {
      pooled = tokens.sliceRows(0, 1);
    } else {
      const patchTokens = tokens.sliceRows(1, tokens.rows);
      pooled = patchTokens.sumRows().scale(1 / patchTokens.rows);
    }
    return this.head.forward(pooled, training);
  }
  forwardBatch(images, training = true) {
    const logits = images.map((img) => this.forward(img, training));
    return concatRows(logits);
  }
  predictLogits(img) {
    return Array.from(this.forward(img, false).data);
  }
  predictProba(img, temperature = 1) {
    return softmaxArray(this.predictLogits(img), temperature);
  }
  predict(img) {
    return argmax(this.predictLogits(img));
  }
  predictBatch(images) {
    return images.map((img) => this.predict(img));
  }
  getAttentionMaps(img) {
    this.forward(img, false);
    return this.blocks.map((b) => b.attn.lastAttention);
  }
  getTokenEmbeddings(img) {
    return this.encode(img, false).toArray2D();
  }
  params() {
    const ps = [...this.patchEmbed.params(), this.clsToken];
    if (this.posEmbed.requiresGrad) ps.push(this.posEmbed);
    for (const block of this.blocks) ps.push(...block.params());
    ps.push(...this.head.params());
    return ps;
  }
  namedParams() {
    return this.params().map((p) => ({ name: p.name, param: p }));
  }
  paramCount() {
    return this.params().reduce((s, p) => s + p.size, 0);
  }
  zeroGrad() {
    for (const p of this.params()) p.grad.fill(0);
  }
  summary() {
    const lines = [];
    lines.push(
      `ViT image=${this.imageSize} patch=${this.patchSize} grid=${this.gridSize}x${this.gridSize} ` +
        `dim=${this.dim} depth=${this.depth} heads=${this.numHeads} classes=${this.numClasses}`,
    );
    lines.push(`patchEmbed: ${this.patchEmbed.paramCount()} params`);
    this.blocks.forEach((b, i) => lines.push(`block ${i}: ${b.paramCount()} params`));
    lines.push(`head: ${this.head.paramCount()} params`);
    lines.push(`total: ${this.paramCount()} params`);
    return lines.join("\n");
  }
}

export function createViT(opts = {}) {
  return new VisionTransformer(opts);
}

export class DistilledViT extends VisionTransformer {
  constructor(opts = {}) {
    super(opts);
    const rng = this.rng;
    const distData = new Float64Array(this.dim);
    rng.fillTruncatedNormal(distData, 0.02);
    this.distToken = new Tensor(distData, [1, this.dim], {
      requiresGrad: true,
      name: "distToken",
      decay: false,
    });
    this.distHead = new ClassificationHead(this.dim, this.numClasses, { rng });
  }
  forward(img, training = true) {
    const patches = this.patchEmbed.forward(img);
    let tokens = concatRows([this.clsToken.scale(1), this.distToken.scale(1), patches]);
    const pos = this.posEmbed;
    const posRows = [];
    posRows.push(pos.sliceRows(0, 1));
    posRows.push(pos.sliceRows(0, 1));
    posRows.push(pos.sliceRows(1, pos.rows));
    tokens = tokens.add(concatRows(posRows));
    tokens = this.posDropout.forward(tokens, training);
    for (const block of this.blocks) tokens = block.forward(tokens, training);
    const clsLogits = this.head.forward(tokens.sliceRows(0, 1), training);
    const distLogits = this.distHead.forward(tokens.sliceRows(1, 2), training);
    return clsLogits.add(distLogits).scale(0.5);
  }
  params() {
    return [...super.params(), this.distToken, ...this.distHead.params()];
  }
}
