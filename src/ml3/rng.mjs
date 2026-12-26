export function hashSeed(seed) {
  if (typeof seed === "number" && Number.isFinite(seed)) {
    let h = Math.floor(Math.abs(seed)) >>> 0;
    h ^= h >>> 16;
    h = Math.imul(h, 0x45d9f3b);
    h ^= h >>> 16;
    h = Math.imul(h, 0x45d9f3b);
    h ^= h >>> 16;
    return h >>> 0;
  }
  const text = String(seed ?? "osaka-ml3");
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 = Math.imul(h2 ^ code, 0x85ebca6b);
    h2 ^= h2 >>> 13;
  }
  return (h1 ^ h2) >>> 0;
}
export function splitmix32(state) {
  let z = (state + 0x9e3779b9) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
  z ^= z >>> 13;
  z = Math.imul(z, 0xc2b2ae35);
  z ^= z >>> 16;
  return z >>> 0;
}
export function mulberry32(seed) {
  let state = hashSeed(seed);
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export class SeededRNG {
  constructor(seed = 1234) {
    this.seed = seed;
    this.state = hashSeed(seed);
    if (this.state === 0) {
      this.state = 0x9e3779b9;
    }
    this.spareGaussian = null;
    this.draws = 0;
  }
  nextUint32() {
    this.draws += 1;
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
  next() {
    return this.nextUint32() / 4294967296;
  }
  range(min, max) {
    if (!(max > min)) {
      throw new RangeError("range requires max > min");
    }
    return min + this.next() * (max - min);
  }
  nextInt(min, maxExclusive) {
    if (!Number.isInteger(min) || !Number.isInteger(maxExclusive)) {
      throw new TypeError("nextInt bounds must be integers");
    }
    if (maxExclusive <= min) {
      throw new RangeError("nextInt requires maxExclusive > min");
    }
    return min + Math.floor(this.next() * (maxExclusive - min));
  }
  bernoulli(probability = 0.5) {
    if (probability < 0 || probability > 1) {
      throw new RangeError("probability must lie in [0, 1]");
    }
    return this.next() < probability;
  }
  sign(probabilityPositive = 0.5) {
    return this.bernoulli(probabilityPositive) ? 1 : -1;
  }
  gaussian(mean = 0, std = 1) {
    if (std < 0) {
      throw new RangeError("std must be non-negative");
    }
    if (this.spareGaussian !== null) {
      const value = this.spareGaussian;
      this.spareGaussian = null;
      return mean + std * value;
    }
    let u = 0;
    let v = 0;
    let radiusSquared = 0;
    do {
      u = this.next() * 2 - 1;
      v = this.next() * 2 - 1;
      radiusSquared = u * u + v * v;
    } while (radiusSquared >= 1 || radiusSquared === 0);
    const factor = Math.sqrt((-2 * Math.log(radiusSquared)) / radiusSquared);
    this.spareGaussian = v * factor;
    return mean + std * u * factor;
  }
  truncatedGaussian(mean = 0, std = 1, low = -2, high = 2) {
    if (!(high > low)) {
      throw new RangeError("truncatedGaussian requires high > low");
    }
    for (let attempt = 0; attempt < 100; attempt++) {
      const value = this.gaussian(mean, std);
      if (value >= low && value <= high) {
        return value;
      }
    }
    return Math.min(high, Math.max(low, mean));
  }
  exponential(rate = 1) {
    if (rate <= 0) {
      throw new RangeError("rate must be positive");
    }
    return -Math.log(1 - this.next()) / rate;
  }
  choice(items) {
    if (!items || items.length === 0) {
      throw new RangeError("choice requires a non-empty collection");
    }
    return items[this.nextInt(0, items.length)];
  }
  weightedChoice(items, weights) {
    if (!items || items.length === 0) {
      throw new RangeError("weightedChoice requires items");
    }
    if (!weights || weights.length !== items.length) {
      throw new RangeError("weights must match items length");
    }
    let total = 0;
    for (const weight of weights) {
      if (weight < 0 || !Number.isFinite(weight)) {
        throw new RangeError("weights must be finite and non-negative");
      }
      total += weight;
    }
    if (total <= 0) {
      throw new RangeError("weights must sum to a positive value");
    }
    let cursor = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      cursor -= weights[i];
      if (cursor <= 0) {
        return items[i];
      }
    }
    return items[items.length - 1];
  }
  shuffle(items) {
    const copy = Array.from(items);
    for (let i = copy.length - 1; i > 0; i--) {
      const j = this.nextInt(0, i + 1);
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }
  shuffleInPlace(items) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = this.nextInt(0, i + 1);
      const tmp = items[i];
      items[i] = items[j];
      items[j] = tmp;
    }
    return items;
  }
  permutation(size) {
    const values = new Int32Array(size);
    for (let i = 0; i < size; i++) {
      values[i] = i;
    }
    for (let i = size - 1; i > 0; i--) {
      const j = this.nextInt(0, i + 1);
      const tmp = values[i];
      values[i] = values[j];
      values[j] = tmp;
    }
    return values;
  }
  sampleIndices(populationSize, count, replacement = false) {
    if (populationSize <= 0) {
      throw new RangeError("populationSize must be positive");
    }
    if (count < 0) {
      throw new RangeError("count must be non-negative");
    }
    if (!replacement && count > populationSize) {
      throw new RangeError("cannot sample more than population without replacement");
    }
    const result = new Int32Array(count);
    if (replacement) {
      for (let i = 0; i < count; i++) {
        result[i] = this.nextInt(0, populationSize);
      }
      return result;
    }
    const pool = this.permutation(populationSize);
    for (let i = 0; i < count; i++) {
      result[i] = pool[i];
    }
    return result;
  }
  fillUniform(target, min = -1, max = 1) {
    for (let i = 0; i < target.length; i++) {
      target[i] = this.range(min, max);
    }
    return target;
  }
  fillGaussian(target, mean = 0, std = 1) {
    for (let i = 0; i < target.length; i++) {
      target[i] = this.gaussian(mean, std);
    }
    return target;
  }
  gaussianArray(length, mean = 0, std = 1) {
    return this.fillGaussian(new Float64Array(length), mean, std);
  }
  uniformArray(length, min = -1, max = 1) {
    return this.fillUniform(new Float64Array(length), min, max);
  }
  fork(label = "") {
    const childSeed = splitmix32((this.nextUint32() ^ hashSeed(label)) >>> 0);
    return new SeededRNG(childSeed);
  }
  getState() {
    return {
      seed: this.seed,
      state: this.state,
      spareGaussian: this.spareGaussian,
      draws: this.draws,
    };
  }
  setState(state) {
    if (!state || typeof state.state !== "number") {
      throw new TypeError("invalid RNG state");
    }
    this.seed = state.seed;
    this.state = state.state >>> 0;
    this.spareGaussian = state.spareGaussian ?? null;
    this.draws = state.draws ?? 0;
    return this;
  }
  reset(seed = this.seed) {
    this.seed = seed;
    this.state = hashSeed(seed);
    if (this.state === 0) {
      this.state = 0x9e3779b9;
    }
    this.spareGaussian = null;
    this.draws = 0;
    return this;
  }
  clone() {
    const copy = new SeededRNG(this.seed);
    copy.setState(this.getState());
    return copy;
  }
}
export function normalPdf(x, mean = 0, std = 1) {
  const z = (x - mean) / std;
  return Math.exp(-0.5 * z * z) / (std * Math.sqrt(2 * Math.PI));
}
export function normalLogPdf(x, mean = 0, std = 1) {
  const z = (x - mean) / std;
  return -0.5 * z * z - Math.log(std) - 0.5 * Math.log(2 * Math.PI);
}
export function sigmoid(x) {
  if (x >= 0) {
    return 1 / (1 + Math.exp(-x));
  }
  const e = Math.exp(x);
  return e / (1 + e);
}
export function logSumExp(values) {
  let maximum = -Infinity;
  for (const value of values) {
    if (value > maximum) {
      maximum = value;
    }
  }
  if (maximum === -Infinity) {
    return -Infinity;
  }
  let total = 0;
  for (const value of values) {
    total += Math.exp(value - maximum);
  }
  return maximum + Math.log(total);
}
