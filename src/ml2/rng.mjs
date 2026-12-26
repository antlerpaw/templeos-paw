export function hashSeed(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.floor(Math.abs(value)) >>> 0;
  }
  const text = String(value ?? 'ml2');
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 2246822507);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 3266489909);
  hash ^= hash >>> 16;
  return hash >>> 0;
}
export function mulberry32(seed) {
  let state = hashSeed(seed) || 2654435769;
  return function next() {
    state = (state + 1831565813) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export class Rng {
  constructor(seed = 1337) {
    this.seed = seed;
    this.state = hashSeed(seed) || 2654435769;
    this.spareNormal = null;
    this.draws = 0;
  }
  nextUint32() {
    this.draws += 1;
    this.state = (this.state + 1831565813) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
  next() {
    return this.nextUint32() / 4294967296;
  }
  nextOpen() {
    let value = this.next();
    while (value === 0) {
      value = this.next();
    }
    return value;
  }
  uniform(low = 0, high = 1) {
    if (!(high > low)) {
      throw new RangeError('uniform requires high > low');
    }
    return low + (high - low) * this.next();
  }
  int(maxExclusive) {
    if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
      throw new RangeError('int requires a positive integer bound');
    }
    return Math.floor(this.next() * maxExclusive);
  }
  intRange(low, highExclusive) {
    if (!Number.isInteger(low) || !Number.isInteger(highExclusive)) {
      throw new RangeError('intRange bounds must be integers');
    }
    if (highExclusive <= low) {
      throw new RangeError('intRange requires highExclusive > low');
    }
    return low + this.int(highExclusive - low);
  }
  normal(mean = 0, std = 1) {
    if (std < 0) {
      throw new RangeError('normal std must be non-negative');
    }
    if (this.spareNormal !== null) {
      const value = this.spareNormal;
      this.spareNormal = null;
      return mean + std * value;
    }
    const radius = Math.sqrt(-2 * Math.log(this.nextOpen()));
    const angle = 2 * Math.PI * this.next();
    this.spareNormal = radius * Math.sin(angle);
    return mean + std * radius * Math.cos(angle);
  }
  bernoulli(probability) {
    if (probability < 0 || probability > 1) {
      throw new RangeError('bernoulli probability must be in [0, 1]');
    }
    return this.next() < probability;
  }
  sign() {
    return this.next() < 0.5 ? -1 : 1;
  }
  choice(items) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new RangeError('choice requires a non-empty array');
    }
    return items[this.int(items.length)];
  }
  weightedChoice(items, weights) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new RangeError('weightedChoice requires items');
    }
    if (!Array.isArray(weights) || weights.length !== items.length) {
      throw new RangeError('weightedChoice weights must match items');
    }
    let total = 0;
    for (const weight of weights) {
      if (!(weight >= 0) || !Number.isFinite(weight)) {
        throw new RangeError('weights must be finite and non-negative');
      }
      total += weight;
    }
    if (total <= 0) {
      throw new RangeError('weights must sum to a positive value');
    }
    let needle = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      needle -= weights[i];
      if (needle <= 0) {
        return items[i];
      }
    }
    return items[items.length - 1];
  }
  shuffle(items) {
    const out = Array.from(items);
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
  shuffleInPlace(items) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      const tmp = items[i];
      items[i] = items[j];
      items[j] = tmp;
    }
    return items;
  }
  sampleIndices(population, count, replace = false) {
    if (!Number.isInteger(population) || population <= 0) {
      throw new RangeError('population must be a positive integer');
    }
    if (!Number.isInteger(count) || count < 0) {
      throw new RangeError('count must be a non-negative integer');
    }
    if (!replace && count > population) {
      throw new RangeError('cannot sample more than population without replacement');
    }
    if (replace) {
      const out = [];
      for (let i = 0; i < count; i++) {
        out.push(this.int(population));
      }
      return out;
    }
    const pool = [];
    for (let i = 0; i < population; i++) {
      pool.push(i);
    }
    this.shuffleInPlace(pool);
    return pool.slice(0, count);
  }
  fillUniform(target, low = -1, high = 1) {
    for (let i = 0; i < target.length; i++) {
      target[i] = this.uniform(low, high);
    }
    return target;
  }
  fillNormal(target, mean = 0, std = 1) {
    for (let i = 0; i < target.length; i++) {
      target[i] = this.normal(mean, std);
    }
    return target;
  }
  normalArray(length, mean = 0, std = 1) {
    const out = new Float64Array(length);
    return this.fillNormal(out, mean, std);
  }
  uniformArray(length, low = -1, high = 1) {
    const out = new Float64Array(length);
    return this.fillUniform(out, low, high);
  }
  fork(label = '') {
    const childSeed = (this.nextUint32() ^ hashSeed(label)) >>> 0;
    return new Rng(childSeed);
  }
  getState() {
    return {
      seed: this.seed,
      state: this.state,
      spareNormal: this.spareNormal,
      draws: this.draws,
    };
  }
  setState(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') {
      throw new TypeError('rng state must be an object');
    }
    this.seed = snapshot.seed;
    this.state = snapshot.state >>> 0;
    this.spareNormal = snapshot.spareNormal ?? null;
    this.draws = snapshot.draws ?? 0;
    return this;
  }
  clone() {
    const copy = new Rng(this.seed);
    copy.setState(this.getState());
    return copy;
  }
}
export function createRng(seed = 1337) {
  return new Rng(seed);
}
export function truncatedNormal(rng, mean = 0, std = 1, limit = 2) {
  if (!(limit > 0)) {
    throw new RangeError('truncation limit must be positive');
  }
  let value = rng.normal(mean, std);
  let guard = 0;
  while (Math.abs(value - mean) > limit * std && guard < 100) {
    value = rng.normal(mean, std);
    guard += 1;
  }
  const low = mean - limit * std;
  const high = mean + limit * std;
  if (value < low) {
    return low;
  }
  if (value > high) {
    return high;
  }
  return value;
}
export function gumbel(rng) {
  return -Math.log(-Math.log(rng.nextOpen()));
}
export function exponential(rng, rate = 1) {
  if (!(rate > 0)) {
    throw new RangeError('exponential rate must be positive');
  }
  return -Math.log(rng.nextOpen()) / rate;
}
