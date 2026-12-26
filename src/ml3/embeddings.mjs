import { SeededRNG } from "./rng.mjs";
export function sinusoidalEmbedding(timestep, dim, maxPeriod = 10000) {
  if (!Number.isInteger(dim) || dim <= 0) {
    throw new RangeError("embedding dim must be positive");
  }
  const half = Math.ceil(dim / 2);
  const out = new Float64Array(dim);
  for (let i = 0; i < half; i++) {
    const frequency = Math.exp(-Math.log(maxPeriod) * i / Math.max(half - 1, 1));
    const angle = timestep * frequency;
    out[i] = Math.sin(angle);
    if (i + half < dim) {
      out[i + half] = Math.cos(angle);
    }
  }
  return out;
}
export function sinusoidalBatch(timesteps, dim, maxPeriod = 10000) {
  const out = new Float64Array(timesteps.length * dim);
  for (let row = 0; row < timesteps.length; row++) {
    const embedding = sinusoidalEmbedding(timesteps[row], dim, maxPeriod);
    out.set(embedding, row * dim);
  }
  return out;
}
export function interleavedSinusoidal(timestep, dim, maxPeriod = 10000) {
  const out = new Float64Array(dim);
  for (let i = 0; i < dim; i += 2) {
    const frequency = Math.exp(-Math.log(maxPeriod) * i / dim);
    out[i] = Math.sin(timestep * frequency);
    if (i + 1 < dim) {
      out[i + 1] = Math.cos(timestep * frequency);
    }
  }
  return out;
}
export function fourierFeatures(values, dim, scale = 1, rng = new SeededRNG(7)) {
  if (dim % 2 !== 0) {
    throw new RangeError("fourierFeatures dim must be even");
  }
  const half = dim / 2;
  const frequencies = new Float64Array(half);
  for (let i = 0; i < half; i++) {
    frequencies[i] = rng.gaussian(0, scale);
  }
  const out = new Float64Array(values.length * dim);
  for (let row = 0; row < values.length; row++) {
    for (let i = 0; i < half; i++) {
      const angle = 2 * Math.PI * values[row] * frequencies[i];
      out[row * dim + i] = Math.sin(angle);
      out[row * dim + half + i] = Math.cos(angle);
    }
  }
  return out;
}
export function positionalEmbedding2d(height, width, dim) {
  if (dim % 4 !== 0) {
    throw new RangeError("2d positional dim must be divisible by 4");
  }
  const quarter = dim / 4;
  const out = new Float64Array(height * width * dim);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const base = (y * width + x) * dim;
      for (let i = 0; i < quarter; i++) {
        const frequency = Math.exp(-Math.log(10000) * i / Math.max(quarter - 1, 1));
        out[base + i] = Math.sin(y * frequency);
        out[base + quarter + i] = Math.cos(y * frequency);
        out[base + 2 * quarter + i] = Math.sin(x * frequency);
        out[base + 3 * quarter + i] = Math.cos(x * frequency);
      }
    }
  }
  return out;
}
export function oneHotBatch(labels, numClasses) {
  const out = new Float64Array(labels.length * numClasses);
  for (let row = 0; row < labels.length; row++) {
    const label = labels[row];
    if (label < 0 || label >= numClasses) {
      throw new RangeError("label out of range for oneHotBatch");
    }
    out[row * numClasses + label] = 1;
  }
  return out;
}
export function labelDropout(labels, nullLabel, probability, rng = new SeededRNG(0)) {
  const out = new Int32Array(labels.length);
  for (let i = 0; i < labels.length; i++) {
    out[i] = rng.bernoulli(probability) ? nullLabel : labels[i];
  }
  return out;
}
export function scaleEmbedding(values, factor) {
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) {
    out[i] = values[i] * factor;
  }
  return out;
}
export function embeddingNorm(values) {
  let total = 0;
  for (const value of values) {
    total += value * value;
  }
  return Math.sqrt(total);
}
export function normalizeEmbedding(values) {
  const norm = embeddingNorm(values);
  if (norm === 0) {
    return Float64Array.from(values);
  }
  return scaleEmbedding(values, 1 / norm);
}
export function timeEmbeddingTable(T, dim, maxPeriod = 10000) {
  const table = new Float64Array(T * dim);
  for (let t = 0; t < T; t++) {
    table.set(sinusoidalEmbedding(t, dim, maxPeriod), t * dim);
  }
  return table;
}
export function logSnrEmbedding(logSnr, dim) {
  const out = new Float64Array(dim);
  const half = Math.ceil(dim / 2);
  for (let i = 0; i < half; i++) {
    const frequency = Math.exp(-Math.log(100) * i / Math.max(half - 1, 1));
    out[i] = Math.sin(logSnr * frequency);
    if (i + half < dim) {
      out[i + half] = Math.cos(logSnr * frequency);
    }
  }
  return out;
}
