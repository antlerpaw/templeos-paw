import { Var, embeddingLookup, rotatePairs } from './autograd.mjs';
export function sinusoidalTable(maxLength, dim, base = 10000) {
  if (!Number.isInteger(maxLength) || maxLength <= 0) {
    throw new RangeError('maxLength must be positive');
  }
  if (!Number.isInteger(dim) || dim <= 0) {
    throw new RangeError('dim must be positive');
  }
  const table = new Float64Array(maxLength * dim);
  for (let pos = 0; pos < maxLength; pos++) {
    for (let i = 0; i < dim; i++) {
      const pair = Math.floor(i / 2);
      const exponent = (2 * pair) / dim;
      const angle = pos / Math.pow(base, exponent);
      table[pos * dim + i] = i % 2 === 0 ? Math.sin(angle) : Math.cos(angle);
    }
  }
  return table;
}
export function sinusoidalVector(position, dim, base = 10000) {
  const table = sinusoidalTable(position + 1, dim, base);
  return table.slice(position * dim, (position + 1) * dim);
}
export class SinusoidalPositional {
  constructor(maxLength, dim, base = 10000) {
    this.maxLength = maxLength;
    this.dim = dim;
    this.base = base;
    this.table = sinusoidalTable(maxLength, dim, base);
  }
  slice(length, startPosition = 0) {
    if (startPosition + length > this.maxLength) {
      throw new RangeError('position exceeds sinusoidal table length');
    }
    return this.table.slice(startPosition * this.dim, (startPosition + length) * this.dim);
  }
  vector(position) {
    if (position < 0 || position >= this.maxLength) {
      throw new RangeError('position out of range');
    }
    return this.table.slice(position * this.dim, (position + 1) * this.dim);
  }
  params() {
    return [];
  }
}
export class LearnedPositional {
  constructor(maxLength, dim, rng, std = 0.02) {
    this.maxLength = maxLength;
    this.dim = dim;
    const data = new Float64Array(maxLength * dim);
    rng.fillNormal(data, 0, std);
    this.weight = new Var([maxLength, dim], data);
  }
  forward(length, startPosition = 0) {
    if (startPosition + length > this.maxLength) {
      throw new RangeError('position exceeds learned table length');
    }
    const ids = [];
    for (let i = 0; i < length; i++) {
      ids.push(startPosition + i);
    }
    return embeddingLookup(this.weight, ids);
  }
  vector(position) {
    if (position < 0 || position >= this.maxLength) {
      throw new RangeError('position out of range');
    }
    return this.weight.data.slice(position * this.dim, (position + 1) * this.dim);
  }
  params(prefix = 'pos') {
    return [{ name: `${prefix}.weight`, var: this.weight }];
  }
}
export function ropeFrequencies(headDim, base = 10000) {
  if (headDim % 2 !== 0 || headDim <= 0) {
    throw new RangeError('RoPE headDim must be a positive even number');
  }
  const half = headDim / 2;
  const frequencies = new Float64Array(half);
  for (let i = 0; i < half; i++) {
    frequencies[i] = 1 / Math.pow(base, (2 * i) / headDim);
  }
  return frequencies;
}
export class RotaryEmbedding {
  constructor(headDim, maxLength, base = 10000) {
    this.headDim = headDim;
    this.maxLength = maxLength;
    this.base = base;
    this.half = headDim / 2;
    this.frequencies = ropeFrequencies(headDim, base);
    this.cosTable = new Float64Array(maxLength * this.half);
    this.sinTable = new Float64Array(maxLength * this.half);
    for (let pos = 0; pos < maxLength; pos++) {
      for (let i = 0; i < this.half; i++) {
        const angle = pos * this.frequencies[i];
        this.cosTable[pos * this.half + i] = Math.cos(angle);
        this.sinTable[pos * this.half + i] = Math.sin(angle);
      }
    }
  }
  applyVar(x, startPosition = 0) {
    if (startPosition + x.shape[0] > this.maxLength) {
      throw new RangeError('RoPE position exceeds table length');
    }
    return rotatePairs(x, this.cosTable, this.sinTable, startPosition);
  }
  applyVector(vector, position) {
    if (vector.length !== this.headDim) {
      throw new RangeError('RoPE vector length mismatch');
    }
    if (position < 0 || position >= this.maxLength) {
      throw new RangeError('RoPE position out of range');
    }
    const out = new Float64Array(this.headDim);
    for (let i = 0; i < this.half; i++) {
      const cos = this.cosTable[position * this.half + i];
      const sin = this.sinTable[position * this.half + i];
      const x0 = vector[2 * i];
      const x1 = vector[2 * i + 1];
      out[2 * i] = x0 * cos - x1 * sin;
      out[2 * i + 1] = x0 * sin + x1 * cos;
    }
    return out;
  }
  applyRows(data, rows, startPosition = 0) {
    const out = new Float64Array(rows * this.headDim);
    for (let r = 0; r < rows; r++) {
      const row = data.slice(r * this.headDim, (r + 1) * this.headDim);
      out.set(this.applyVector(row, startPosition + r), r * this.headDim);
    }
    return out;
  }
  params() {
    return [];
  }
}
export function alibiSlopes(nHead) {
  if (!Number.isInteger(nHead) || nHead <= 0) {
    throw new RangeError('nHead must be positive');
  }
  const slopes = new Float64Array(nHead);
  const closestPowerOfTwo = Math.pow(2, Math.floor(Math.log2(nHead)));
  for (let i = 0; i < nHead; i++) {
    if (i < closestPowerOfTwo) {
      slopes[i] = Math.pow(2, -8 * (i + 1) / closestPowerOfTwo);
    } else {
      const extraIndex = i - closestPowerOfTwo;
      slopes[i] = Math.pow(2, -8 * (2 * extraIndex + 1) / (2 * closestPowerOfTwo));
    }
  }
  return slopes;
}
export function alibiBias(length, slope, queryOffset = 0) {
  const bias = new Float64Array(length * length);
  for (let i = 0; i < length; i++) {
    for (let j = 0; j < length; j++) {
      const distance = Math.abs((queryOffset + i) - j);
      bias[i * length + j] = -slope * distance;
    }
  }
  return bias;
}
export function relativePositionBias(length, maxDistance, table) {
  const bias = new Float64Array(length * length);
  for (let i = 0; i < length; i++) {
    for (let j = 0; j < length; j++) {
      let distance = i - j;
      if (distance > maxDistance) {
        distance = maxDistance;
      }
      if (distance < -maxDistance) {
        distance = -maxDistance;
      }
      bias[i * length + j] = table[distance + maxDistance];
    }
  }
  return bias;
}
export function makePositional(kind, maxLength, dim, rng) {
  if (kind === 'learned') {
    return new LearnedPositional(maxLength, dim, rng);
  }
  if (kind === 'sinusoidal') {
    return new SinusoidalPositional(maxLength, dim);
  }
  if (kind === 'rope' || kind === 'none') {
    return null;
  }
  throw new RangeError(`unknown positional kind ${kind}`);
}
