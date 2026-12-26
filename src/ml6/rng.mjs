export function hashString(text) {
  let hash = 2166136261 >>> 0;
  const str = String(text);
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
    hash ^= hash >>> 13;
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 2246822507);
  hash ^= hash >>> 13;
  return hash >>> 0;
}
export function seedFromString(text) {
  return hashString(text) || 1;
}
export class RNG {
  constructor(seed = 1337) {
    this.state = (typeof seed === "string" ? seedFromString(seed) : Math.floor(seed)) >>> 0;
    if (this.state === 0) this.state = 2654435769;
    this.gaussianCache = null;
    this.calls = 0;
  }
  nextUint32() {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    this.calls++;
    return this.state;
  }
  next() {
    return this.nextUint32() / 4294967296;
  }
  range(min, max) {
    return min + this.next() * (max - min);
  }
  int(min, maxExclusive) {
    if (maxExclusive <= min) throw new RangeError("empty integer range");
    return min + Math.floor(this.next() * (maxExclusive - min));
  }
  bool(probability = 0.5) {
    return this.next() < probability;
  }
  sign() {
    return this.next() < 0.5 ? -1 : 1;
  }
  gaussian(mean = 0, std = 1) {
    if (this.gaussianCache !== null) {
      const value = this.gaussianCache;
      this.gaussianCache = null;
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
    const multiplier = Math.sqrt((-2 * Math.log(s)) / s);
    this.gaussianCache = v * multiplier;
    return mean + std * u * multiplier;
  }
  exponential(rate = 1) {
    return -Math.log(1 - this.next()) / rate;
  }
  uniformArray(length, min = -1, max = 1) {
    const out = new Float64Array(length);
    for (let i = 0; i < length; i++) out[i] = this.range(min, max);
    return out;
  }
  gaussianArray(length, mean = 0, std = 1) {
    const out = new Float64Array(length);
    for (let i = 0; i < length; i++) out[i] = this.gaussian(mean, std);
    return out;
  }
  choice(items) {
    if (!items.length) throw new RangeError("choice from empty list");
    return items[this.int(0, items.length)];
  }
  weightedChoice(items, weights) {
    if (items.length !== weights.length) throw new RangeError("weights length mismatch");
    let total = 0;
    for (const weight of weights) total += Math.max(0, weight);
    if (total <= 0) return this.choice(items);
    let draw = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      draw -= Math.max(0, weights[i]);
      if (draw <= 0) return items[i];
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
  shuffleInPlace(items) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = this.int(0, i + 1);
      const tmp = items[i];
      items[i] = items[j];
      items[j] = tmp;
    }
    return items;
  }
  sampleIndices(population, count, replace = false) {
    if (replace) {
      const out = [];
      for (let i = 0; i < count; i++) out.push(this.int(0, population));
      return out;
    }
    const pool = [];
    for (let i = 0; i < population; i++) pool.push(i);
    return this.shuffle(pool).slice(0, Math.min(count, population));
  }
  permutation(length) {
    return this.sampleIndices(length, length, false);
  }
  fork(label = "") {
    const childSeed = (this.nextUint32() ^ hashString(label)) >>> 0;
    return new RNG(childSeed || 1);
  }
  getState() {
    return { state: this.state, gaussianCache: this.gaussianCache, calls: this.calls };
  }
  setState(snapshot) {
    this.state = snapshot.state >>> 0;
    this.gaussianCache = snapshot.gaussianCache ?? null;
    this.calls = snapshot.calls ?? 0;
    return this;
  }
  clone() {
    const copy = new RNG(1);
    copy.setState(this.getState());
    return copy;
  }
}
export function mulberry32(seed) {
  let state = seed >>> 0;
  return function nextRandom() {
    state = (state + 1831565813) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function sigmoidScalar(x) {
  if (x >= 0) return 1 / (1 + Math.exp(-x));
  const e = Math.exp(x);
  return e / (1 + e);
}
export function softmaxArray(values, temperature = 1) {
  const temp = Math.max(1e-8, temperature);
  let max = -Infinity;
  for (const value of values) max = Math.max(max, value / temp);
  const out = new Float64Array(values.length);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    out[i] = Math.exp(values[i] / temp - max);
    sum += out[i];
  }
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}
export function logSoftmaxArray(values) {
  let max = -Infinity;
  for (const value of values) max = Math.max(max, value);
  let sum = 0;
  for (const value of values) sum += Math.exp(value - max);
  const logSum = max + Math.log(sum);
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) out[i] = values[i] - logSum;
  return out;
}
export function argmax(values) {
  let best = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i] > values[best]) best = i;
  }
  return best;
}
export function meanOf(values) {
  let sum = 0;
  for (const value of values) sum += value;
  return values.length ? sum / values.length : 0;
}
export function varianceOf(values) {
  const mean = meanOf(values);
  let sum = 0;
  for (const value of values) sum += (value - mean) * (value - mean);
  return values.length ? sum / values.length : 0;
}
export function stdOf(values) {
  return Math.sqrt(varianceOf(values));
}
export function normalizeVector(values) {
  let norm = 0;
  for (const value of values) norm += value * value;
  norm = Math.sqrt(norm) || 1;
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) out[i] = values[i] / norm;
  return out;
}
export function dotProduct(a, b) {
  let sum = 0;
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) sum += a[i] * b[i];
  return sum;
}
export function cosineSimilarity(a, b) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}
