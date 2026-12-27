export function hashSeed(seed) {
  if (typeof seed === "number" && Number.isFinite(seed)) return seed >>> 0;
  const text = String(seed ?? "ml13");
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0) * 4294967296 + (h1 >>> 0);
}
export class SeededRNG {
  constructor(seed = 42) {
    const hashed = hashSeed(seed);
    this.seed = seed;
    this.state = new Uint32Array(4);
    let z = (hashed % 4294967296) >>> 0;
    for (let i = 0; i < 4; i++) {
      z = (z + 0x9e3779b9) >>> 0;
      let x = z;
      x = Math.imul(x ^ (x >>> 16), 0x21f0aaad);
      x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
      this.state[i] = (x ^ (x >>> 15)) >>> 0;
    }
    if (this.state.every((v) => v === 0)) this.state[0] = 0x9e3779b9;
    this.gaussianSpare = null;
    this.draws = 0;
  }
  nextUint32() {
    const s = this.state;
    const result = Math.imul(rotl(Math.imul(s[1], 5), 7), 9) >>> 0;
    const t = (s[1] << 9) >>> 0;
    s[2] ^= s[0];
    s[3] ^= s[1];
    s[1] ^= s[2];
    s[0] ^= s[3];
    s[2] ^= t;
    s[3] = rotl(s[3], 11);
    this.draws++;
    return result >>> 0;
  }
  next() {
    return this.nextUint32() / 4294967296;
  }
  uniform(low = 0, high = 1) {
    if (!(high > low)) throw new RangeError("uniform requires high > low");
    return low + this.next() * (high - low);
  }
  randint(low, highExclusive) {
    if (!Number.isInteger(low) || !Number.isInteger(highExclusive) || highExclusive <= low) {
      throw new RangeError("randint requires integer low < highExclusive");
    }
    const span = highExclusive - low;
    const limit = Math.floor(4294967296 / span) * span;
    let value = this.nextUint32();
    while (value >= limit) value = this.nextUint32();
    return low + (value % span);
  }
  bernoulli(probability = 0.5) {
    if (probability < 0 || probability > 1) throw new RangeError("probability must be in [0,1]");
    return this.next() < probability ? 1 : 0;
  }
  gaussian(mean = 0, std = 1) {
    if (std < 0) throw new RangeError("std must be non-negative");
    if (this.gaussianSpare !== null) {
      const value = this.gaussianSpare;
      this.gaussianSpare = null;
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
    const factor = Math.sqrt((-2 * Math.log(s)) / s);
    this.gaussianSpare = v * factor;
    return mean + std * u * factor;
  }
  exponential(rate = 1) {
    if (!(rate > 0)) throw new RangeError("rate must be positive");
    return -Math.log(1 - this.next()) / rate;
  }
  laplace(location = 0, scale = 1) {
    if (!(scale > 0)) throw new RangeError("scale must be positive");
    const u = this.next() - 0.5;
    return location - scale * Math.sign(u) * Math.log(1 - 2 * Math.abs(u));
  }
  gamma(shape, scale = 1) {
    if (!(shape > 0) || !(scale > 0)) throw new RangeError("gamma parameters must be positive");
    if (shape < 1) {
      const boosted = this.gamma(shape + 1, scale);
      return boosted * Math.pow(Math.max(this.next(), Number.MIN_VALUE), 1 / shape);
    }
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    while (true) {
      let x = this.gaussian();
      let v = 1 + c * x;
      if (v <= 0) continue;
      v = v * v * v;
      const u = this.next();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v * scale;
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v * scale;
    }
  }
  beta(alpha, beta) {
    const x = this.gamma(alpha);
    const y = this.gamma(beta);
    return x / (x + y);
  }
  dirichlet(alphas) {
    if (!Array.isArray(alphas) || alphas.length === 0) throw new TypeError("alphas must be a non-empty array");
    const draws = alphas.map((alpha) => this.gamma(alpha));
    const total = draws.reduce((a, b) => a + b, 0);
    return draws.map((value) => value / total);
  }
  poisson(lambda) {
    if (!(lambda > 0)) throw new RangeError("lambda must be positive");
    if (lambda > 50) return Math.max(0, Math.round(this.gaussian(lambda, Math.sqrt(lambda))));
    const limit = Math.exp(-lambda);
    let count = 0;
    let product = 1;
    do {
      count++;
      product *= this.next();
    } while (product > limit);
    return count - 1;
  }
  choice(items, weights = null) {
    if (!Array.isArray(items) || items.length === 0) throw new TypeError("choice requires non-empty items");
    if (weights === null) return items[this.randint(0, items.length)];
    if (weights.length !== items.length) throw new RangeError("weights length must match items");
    let total = 0;
    for (const weight of weights) {
      if (!(weight >= 0)) throw new RangeError("weights must be non-negative");
      total += weight;
    }
    if (!(total > 0)) throw new RangeError("at least one weight must be positive");
    let target = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      target -= weights[i];
      if (target <= 0) return items[i];
    }
    return items[items.length - 1];
  }
  weightedIndex(weights) {
    return this.choice(weights.map((_, index) => index), weights);
  }
  shuffle(items) {
    const copy = Array.from(items);
    for (let i = copy.length - 1; i > 0; i--) {
      const j = this.randint(0, i + 1);
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }
  shuffleInPlace(items) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = this.randint(0, i + 1);
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }
  sample(items, count, replace = false) {
    if (count < 0) throw new RangeError("count must be non-negative");
    if (!replace && count > items.length) throw new RangeError("cannot sample more than population without replacement");
    if (replace) return Array.from({ length: count }, () => this.choice(items));
    return this.shuffle(items).slice(0, count);
  }
  permutation(n) {
    return this.shuffle(Array.from({ length: n }, (_, index) => index));
  }
  normalVector(dimension, mean = 0, std = 1) {
    return Array.from({ length: dimension }, () => this.gaussian(mean, std));
  }
  uniformVector(dimension, low = 0, high = 1) {
    return Array.from({ length: dimension }, () => this.uniform(low, high));
  }
  fork(label = "") {
    return new SeededRNG(`${String(this.seed)}:${label}:${this.nextUint32()}`);
  }
  snapshot() {
    return {
      seed: this.seed,
      state: Array.from(this.state),
      gaussianSpare: this.gaussianSpare,
      draws: this.draws,
    };
  }
  restore(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.state) || snapshot.state.length !== 4) {
      throw new TypeError("invalid RNG snapshot");
    }
    this.seed = snapshot.seed;
    this.state = Uint32Array.from(snapshot.state);
    this.gaussianSpare = snapshot.gaussianSpare ?? null;
    this.draws = snapshot.draws ?? 0;
    return this;
  }
  static fromSnapshot(snapshot) {
    return new SeededRNG(snapshot?.seed ?? 42).restore(snapshot);
  }
}
function rotl(value, shift) {
  return ((value << shift) | (value >>> (32 - shift))) >>> 0;
}
export function createRNG(seed = 42) {
  return seed instanceof SeededRNG ? seed : new SeededRNG(seed);
}
export function mulberry32(seed = 42) {
  let state = hashSeed(seed) >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function splitmix32(seed = 42) {
  let state = hashSeed(seed) >>> 0;
  return function next() {
    state = (state + 0x9e3779b9) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
    return ((z ^ (z >>> 15)) >>> 0) / 4294967296;
  };
}
export function reservoirSample(items, count, rng = new SeededRNG(42)) {
  if (count <= 0) return [];
  const reservoir = [];
  let seen = 0;
  for (const item of items) {
    seen++;
    if (reservoir.length < count) reservoir.push(item);
    else {
      const index = rng.randint(0, seen);
      if (index < count) reservoir[index] = item;
    }
  }
  return reservoir;
}
export function stratifiedIndices(labels, fraction, rng = new SeededRNG(42)) {
  if (fraction <= 0 || fraction >= 1) throw new RangeError("fraction must be in (0,1)");
  const groups = new Map();
  labels.forEach((label, index) => {
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(index);
  });
  const selected = [];
  const remaining = [];
  for (const indices of groups.values()) {
    const shuffled = rng.shuffle(indices);
    const take = Math.min(indices.length, Math.max(1, Math.round(indices.length * fraction)));
    selected.push(...shuffled.slice(0, take));
    remaining.push(...shuffled.slice(take));
  }
  return { selected: rng.shuffle(selected), remaining: rng.shuffle(remaining) };
}
