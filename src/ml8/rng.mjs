export function mulberry32(seed) {
  let state = seed >>> 0;
  if (state === 0) {
    state = 0x9e3779b9;
  }
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export class Rng {
  constructor(seed = 1234) {
    this.seed = seed >>> 0;
    this.nextFloat = mulberry32(this.seed);
    this.gaussianCache = null;
  }
  float() {
    return this.nextFloat();
  }
  range(lo, hi) {
    if (!(hi > lo)) {
      throw new RangeError('range requires hi > lo');
    }
    return lo + (hi - lo) * this.nextFloat();
  }
  int(lo, hiExclusive) {
    if (!Number.isInteger(lo) || !Number.isInteger(hiExclusive)) {
      throw new TypeError('int bounds must be integers');
    }
    if (hiExclusive <= lo) {
      throw new RangeError('int requires hiExclusive > lo');
    }
    return lo + Math.floor(this.nextFloat() * (hiExclusive - lo));
  }
  gaussian(mean = 0, std = 1) {
    if (std < 0) {
      throw new RangeError('std must be non-negative');
    }
    if (this.gaussianCache !== null) {
      const value = this.gaussianCache;
      this.gaussianCache = null;
      return mean + std * value;
    }
    let u = 0;
    let v = 0;
    let s = 0;
    do {
      u = 2 * this.nextFloat() - 1;
      v = 2 * this.nextFloat() - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const mul = Math.sqrt((-2 * Math.log(s)) / s);
    this.gaussianCache = v * mul;
    return mean + std * u * mul;
  }
  choice(items) {
    if (!items || items.length === 0) {
      throw new RangeError('choice requires non-empty items');
    }
    return items[this.int(0, items.length)];
  }
  weightedChoice(items, weights) {
    if (items.length !== weights.length || items.length === 0) {
      throw new RangeError('weightedChoice length mismatch');
    }
    let total = 0;
    for (const w of weights) {
      if (w < 0 || !Number.isFinite(w)) {
        throw new RangeError('weights must be finite and non-negative');
      }
      total += w;
    }
    if (total <= 0) {
      throw new RangeError('weights must sum to a positive value');
    }
    let draw = this.nextFloat() * total;
    for (let i = 0; i < items.length; i++) {
      draw -= weights[i];
      if (draw <= 0) {
        return items[i];
      }
    }
    return items[items.length - 1];
  }
  shuffle(items) {
    const out = Array.from(items);
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(0, i + 1);
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
  sample(items, k) {
    if (k < 0 || k > items.length) {
      throw new RangeError('sample size out of range');
    }
    return this.shuffle(items).slice(0, k);
  }
  bernoulli(p) {
    if (p < 0 || p > 1) {
      throw new RangeError('p must lie in [0,1]');
    }
    return this.nextFloat() < p;
  }
  exponential(rate = 1) {
    if (rate <= 0) {
      throw new RangeError('rate must be positive');
    }
    const u = Math.max(this.nextFloat(), Number.EPSILON);
    return -Math.log(u) / rate;
  }
  fillGaussian(length, mean = 0, std = 1) {
    const out = new Float64Array(length);
    for (let i = 0; i < length; i++) {
      out[i] = this.gaussian(mean, std);
    }
    return out;
  }
  fillUniform(length, lo = -1, hi = 1) {
    const out = new Float64Array(length);
    for (let i = 0; i < length; i++) {
      out[i] = this.range(lo, hi);
    }
    return out;
  }
}
export function xavierScale(fanIn, fanOut) {
  if (fanIn <= 0 || fanOut <= 0) {
    throw new RangeError('fan dimensions must be positive');
  }
  return Math.sqrt(2 / (fanIn + fanOut));
}
export function heScale(fanIn) {
  if (fanIn <= 0) {
    throw new RangeError('fanIn must be positive');
  }
  return Math.sqrt(2 / fanIn);
}
