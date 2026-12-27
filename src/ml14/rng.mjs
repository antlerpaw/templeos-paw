export function hashSeed(seed) {
  const text = String(seed);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0) * 4294967296 + (h1 >>> 0);
}
export function seedToUint32(seed) {
  if (typeof seed === "number" && Number.isFinite(seed)) {
    return Math.floor(Math.abs(seed)) >>> 0 || 1;
  }
  const hashed = hashSeed(seed ?? "ml14");
  return (hashed % 4294967296) >>> 0 || 1;
}
export class SeededRNG {
  constructor(seed = 42) {
    this.seed = seed;
    this.state = seedToUint32(seed);
    this.spareNormal = null;
    this.draws = 0;
  }
  nextUint32() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    this.draws += 1;
    return (t ^ (t >>> 14)) >>> 0;
  }
  next() {
    return this.nextUint32() / 4294967296;
  }
  float(min = 0, max = 1) {
    if (!(max > min)) {
      throw new RangeError("float requires max > min");
    }
    return min + this.next() * (max - min);
  }
  int(min, maxExclusive) {
    if (!Number.isInteger(min) || !Number.isInteger(maxExclusive)) {
      throw new TypeError("int bounds must be integers");
    }
    if (maxExclusive <= min) {
      throw new RangeError("int requires maxExclusive > min");
    }
    const span = maxExclusive - min;
    return min + Math.floor(this.next() * span);
  }
  intInclusive(min, max) {
    return this.int(min, max + 1);
  }
  bernoulli(p = 0.5) {
    if (p < 0 || p > 1) {
      throw new RangeError("bernoulli p must be in [0,1]");
    }
    return this.next() < p;
  }
  sign(pPositive = 0.5) {
    return this.bernoulli(pPositive) ? 1 : -1;
  }
  normal(mean = 0, stdDev = 1) {
    if (stdDev < 0) {
      throw new RangeError("stdDev must be non-negative");
    }
    if (this.spareNormal !== null) {
      const value = this.spareNormal;
      this.spareNormal = null;
      return mean + value * stdDev;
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
    this.spareNormal = v * mul;
    return mean + u * mul * stdDev;
  }
  normalVector(length, mean = 0, stdDev = 1) {
    const out = new Array(length);
    for (let i = 0; i < length; i++) {
      out[i] = this.normal(mean, stdDev);
    }
    return out;
  }
  uniformVector(length, min = -1, max = 1) {
    const out = new Array(length);
    for (let i = 0; i < length; i++) {
      out[i] = this.float(min, max);
    }
    return out;
  }
  exponential(rate = 1) {
    if (rate <= 0) {
      throw new RangeError("exponential rate must be positive");
    }
    const u = 1 - this.next();
    return -Math.log(u) / rate;
  }
  poisson(lambda) {
    if (lambda <= 0) {
      throw new RangeError("poisson lambda must be positive");
    }
    if (lambda > 60) {
      const approx = Math.round(this.normal(lambda, Math.sqrt(lambda)));
      return Math.max(0, approx);
    }
    const limit = Math.exp(-lambda);
    let k = 0;
    let p = 1;
    do {
      k += 1;
      p *= this.next();
    } while (p > limit);
    return k - 1;
  }
  gamma(shape, scale = 1) {
    if (shape <= 0 || scale <= 0) {
      throw new RangeError("gamma shape and scale must be positive");
    }
    if (shape < 1) {
      const boosted = this.gamma(shape + 1, scale);
      return boosted * Math.pow(this.next(), 1 / shape);
    }
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    while (true) {
      let x = this.normal();
      let v = 1 + c * x;
      if (v <= 0) {
        continue;
      }
      v = v * v * v;
      const u = this.next();
      const check = 1 - 0.0331 * x * x * x * x;
      if (u < check) {
        return d * v * scale;
      }
      const logCheck = 0.5 * x * x + d * (1 - v + Math.log(v));
      if (Math.log(u) < logCheck) {
        return d * v * scale;
      }
    }
  }
  beta(alpha, betaParam) {
    const x = this.gamma(alpha, 1);
    const y = this.gamma(betaParam, 1);
    if (x + y === 0) {
      return 0.5;
    }
    return x / (x + y);
  }
  dirichlet(alphas) {
    const draws = alphas.map((a) => this.gamma(a, 1));
    const total = draws.reduce((sum, value) => sum + value, 0);
    if (total === 0) {
      return alphas.map(() => 1 / alphas.length);
    }
    return draws.map((value) => value / total);
  }
  logNormal(mu = 0, sigma = 1) {
    return Math.exp(this.normal(mu, sigma));
  }
  pareto(xm = 1, alpha = 1.5) {
    if (xm <= 0 || alpha <= 0) {
      throw new RangeError("pareto parameters must be positive");
    }
    return xm / Math.pow(1 - this.next(), 1 / alpha);
  }
  zipf(n, exponent = 1) {
    if (!Number.isInteger(n) || n <= 0) {
      throw new RangeError("zipf n must be a positive integer");
    }
    const weights = new Array(n);
    let total = 0;
    for (let rank = 1; rank <= n; rank++) {
      const weight = 1 / Math.pow(rank, exponent);
      weights[rank - 1] = weight;
      total += weight;
    }
    let target = this.next() * total;
    for (let i = 0; i < n; i++) {
      target -= weights[i];
      if (target <= 0) {
        return i;
      }
    }
    return n - 1;
  }
  choice(array) {
    if (!Array.isArray(array) || array.length === 0) {
      throw new RangeError("choice requires a non-empty array");
    }
    return array[this.int(0, array.length)];
  }
  weightedIndex(weights) {
    if (!weights || weights.length === 0) {
      throw new RangeError("weightedIndex requires weights");
    }
    let total = 0;
    for (const weight of weights) {
      if (weight < 0 || !Number.isFinite(weight)) {
        throw new RangeError("weights must be finite and non-negative");
      }
      total += weight;
    }
    if (total <= 0) {
      return this.int(0, weights.length);
    }
    let target = this.next() * total;
    for (let i = 0; i < weights.length; i++) {
      target -= weights[i];
      if (target <= 0) {
        return i;
      }
    }
    return weights.length - 1;
  }
  weightedChoice(items, weights) {
    if (items.length !== weights.length) {
      throw new RangeError("items and weights length mismatch");
    }
    return items[this.weightedIndex(weights)];
  }
  shuffle(array) {
    const out = [...array];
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
  sample(array, count, replace = false) {
    if (count < 0) {
      throw new RangeError("sample count must be non-negative");
    }
    if (replace) {
      const out = [];
      for (let i = 0; i < count; i++) {
        out.push(this.choice(array));
      }
      return out;
    }
    if (count > array.length) {
      throw new RangeError("cannot sample more than population without replacement");
    }
    return this.shuffle(array).slice(0, count);
  }
  permutation(n) {
    const base = Array.from({ length: n }, (_, i) => i);
    return this.shuffle(base);
  }
  fork(label = "") {
    const childSeed = `${String(this.seed)}:${label}:${this.nextUint32()}`;
    return new SeededRNG(childSeed);
  }
  getState() {
    return {
      seed: this.seed,
      state: this.state,
      draws: this.draws,
      spareNormal: this.spareNormal,
    };
  }
  setState(snapshot) {
    this.seed = snapshot.seed;
    this.state = snapshot.state >>> 0;
    this.draws = snapshot.draws ?? 0;
    this.spareNormal = snapshot.spareNormal ?? null;
    return this;
  }
  static fromState(snapshot) {
    const rng = new SeededRNG(snapshot.seed);
    rng.setState(snapshot);
    return rng;
  }
}
export function createRNG(seed = 42) {
  return new SeededRNG(seed);
}
export function splitmix32(seed) {
  let state = seedToUint32(seed);
  return function nextSplitmix() {
    state = (state + 0x9e3779b9) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
    return ((z ^ (z >>> 15)) >>> 0) / 4294967296;
  };
}
export function hashStringToUnit(text, salt = "") {
  const combined = `${salt}\u0000${String(text)}`;
  const hashed = hashSeed(combined);
  return (hashed % 1000000007) / 1000000007;
}
export function deterministicBucket(id, buckets = 100, salt = "") {
  if (!Number.isInteger(buckets) || buckets <= 0) {
    throw new RangeError("buckets must be a positive integer");
  }
  const unit = hashStringToUnit(id, salt);
  return Math.min(buckets - 1, Math.floor(unit * buckets));
}
export function gumbel(rng) {
  const u = Math.min(0.999999, Math.max(0.000001, rng.next()));
  return -Math.log(-Math.log(u));
}
export function gumbelTopK(scores, k, rng) {
  const perturbed = scores.map((score, index) => {
    return { index, score, perturbed: score + gumbel(rng) };
  });
  perturbed.sort((a, b) => b.perturbed - a.perturbed);
  return perturbed.slice(0, k);
}
export function reservoirSample(iterable, k, rng) {
  const reservoir = [];
  let seen = 0;
  for (const item of iterable) {
    seen += 1;
    if (reservoir.length < k) {
      reservoir.push(item);
    } else {
      const j = rng.int(0, seen);
      if (j < k) {
        reservoir[j] = item;
      }
    }
  }
  return reservoir;
}
export function weightedReservoir(items, weights, k, rng) {
  const keyed = items.map((item, index) => {
    const weight = Math.max(weights[index], 1e-12);
    const key = Math.pow(rng.next(), 1 / weight);
    return { item, key };
  });
  keyed.sort((a, b) => b.key - a.key);
  return keyed.slice(0, k).map((entry) => entry.item);
}
