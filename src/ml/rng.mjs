export function hashSeed(seed) {
  let h = 2166136261 >>> 0;
  const text = String(seed);
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return h >>> 0;
}
export class Rng {
  constructor(seed = 42) {
    this.seed = seed;
    this.state = hashSeed(seed) || 0x9e3779b9;
    this.spareGaussian = null;
    this.calls = 0;
  }
  nextUint32() {
    let x = this.state >>> 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    this.calls += 1;
    return this.state;
  }
  next() {
    return this.nextUint32() / 4294967296;
  }
  range(min, max) {
    if (!(max > min)) throw new RangeError("range requires max > min");
    return min + this.next() * (max - min);
  }
  int(min, maxExclusive) {
    if (!Number.isInteger(min) || !Number.isInteger(maxExclusive)) {
      throw new TypeError("int bounds must be integers");
    }
    if (maxExclusive <= min) throw new RangeError("empty integer range");
    return min + Math.floor(this.next() * (maxExclusive - min));
  }
  gaussian(mean = 0, std = 1) {
    if (std < 0) throw new RangeError("std must be non-negative");
    if (this.spareGaussian !== null) {
      const value = this.spareGaussian;
      this.spareGaussian = null;
      return mean + std * value;
    }
    let u = 0;
    let v = 0;
    let s = 0;
    do {
      u = this.next() * 2 - 1;
      v = this.next() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const mul = Math.sqrt((-2 * Math.log(s)) / s);
    this.spareGaussian = v * mul;
    return mean + std * u * mul;
  }
  bernoulli(p) {
    if (p < 0 || p > 1) throw new RangeError("p must lie in [0,1]");
    return this.next() < p ? 1 : 0;
  }
  choice(array) {
    if (!array.length) throw new RangeError("cannot choose from empty array");
    return array[this.int(0, array.length)];
  }
  shuffle(array) {
    const out = Array.from(array);
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(0, i + 1);
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
  shuffleInPlace(array) {
    for (let i = array.length - 1; i > 0; i--) {
      const j = this.int(0, i + 1);
      const tmp = array[i];
      array[i] = array[j];
      array[j] = tmp;
    }
    return array;
  }
  permutation(n) {
    const out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = i;
    return this.shuffleInPlace(out);
  }
  sample(array, k, replace = false) {
    if (k < 0) throw new RangeError("k must be non-negative");
    if (!replace && k > array.length) throw new RangeError("sample larger than population");
    if (replace) {
      const out = new Array(k);
      for (let i = 0; i < k; i++) out[i] = this.choice(array);
      return out;
    }
    return this.shuffle(array).slice(0, k);
  }
  weightedChoice(items, weights) {
    if (items.length !== weights.length) throw new RangeError("weights length mismatch");
    let total = 0;
    for (const w of weights) {
      if (w < 0) throw new RangeError("weights must be non-negative");
      total += w;
    }
    if (total <= 0) throw new RangeError("weights must sum to a positive value");
    let r = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      r -= weights[i];
      if (r <= 0) return items[i];
    }
    return items[items.length - 1];
  }
  uniformArray(n, min = -1, max = 1) {
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) out[i] = this.range(min, max);
    return out;
  }
  gaussianArray(n, mean = 0, std = 1) {
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) out[i] = this.gaussian(mean, std);
    return out;
  }
  fork(label = "") {
    return new Rng(`${this.seed}:${label}:${this.nextUint32()}`);
  }
  snapshot() {
    return { seed: this.seed, state: this.state, calls: this.calls, spareGaussian: this.spareGaussian };
  }
  restore(snapshot) {
    this.seed = snapshot.seed;
    this.state = snapshot.state >>> 0;
    this.calls = snapshot.calls;
    this.spareGaussian = snapshot.spareGaussian;
    return this;
  }
}
export function mulberry32(seed) {
  let a = hashSeed(seed);
  return function nextRandom() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function xavierLimit(fanIn, fanOut) {
  if (fanIn <= 0 || fanOut <= 0) throw new RangeError("fan sizes must be positive");
  return Math.sqrt(6 / (fanIn + fanOut));
}
export function heStd(fanIn) {
  if (fanIn <= 0) throw new RangeError("fanIn must be positive");
  return Math.sqrt(2 / fanIn);
}
export function initWeights(rng, count, fanIn, fanOut, scheme = "xavier") {
  const out = new Float64Array(count);
  if (scheme === "xavier") {
    const limit = xavierLimit(fanIn, fanOut);
    for (let i = 0; i < count; i++) out[i] = rng.range(-limit, limit);
  } else if (scheme === "he") {
    const std = heStd(fanIn);
    for (let i = 0; i < count; i++) out[i] = rng.gaussian(0, std);
  } else if (scheme === "lecun") {
    const std = Math.sqrt(1 / fanIn);
    for (let i = 0; i < count; i++) out[i] = rng.gaussian(0, std);
  } else if (scheme === "small") {
    for (let i = 0; i < count; i++) out[i] = rng.gaussian(0, 0.01);
  } else if (scheme === "zeros") {
    out.fill(0);
  } else if (scheme === "ones") {
    out.fill(1);
  } else {
    throw new RangeError(`unknown init scheme: ${scheme}`);
  }
  return out;
}
export function ensureRng(seedOrRng) {
  if (seedOrRng instanceof Rng) return seedOrRng;
  return new Rng(seedOrRng ?? 42);
}
