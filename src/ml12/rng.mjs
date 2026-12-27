// Deterministic seeded random number generation for ml12.
// Every generator and stochastic detector in this module draws from an
// explicit RNG instance so that experiments are exactly reproducible.

export function hashSeed(seed) {
  if (typeof seed === "number" && Number.isFinite(seed)) {
    return (Math.floor(Math.abs(seed)) >>> 0) || 0x9e3779b9;
  }
  const text = String(seed ?? "ml12");
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 = Math.imul(h2 ^ code, 0x85ebca6b);
    h2 ^= h2 >>> 13;
  }
  const mixed = (h1 ^ h2) >>> 0;
  return mixed || 0x9e3779b9;
}

export class RNG {
  constructor(seed = 42) {
    this.seed = seed;
    this.state = hashSeed(seed);
    this.spareGaussian = null;
    this.draws = 0;
  }

  nextUint32() {
    // mulberry32 core: fast, good avalanche for a 32-bit state.
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    this.draws += 1;
    return (t ^ (t >>> 14)) >>> 0;
  }

  next() {
    return this.nextUint32() / 4294967296;
  }

  range(low, high) {
    if (!(high > low)) throw new RangeError("range requires high > low");
    return low + this.next() * (high - low);
  }

  int(low, highExclusive) {
    if (!Number.isInteger(low) || !Number.isInteger(highExclusive)) {
      throw new TypeError("int bounds must be integers");
    }
    if (highExclusive <= low) throw new RangeError("empty integer range");
    return low + Math.floor(this.next() * (highExclusive - low));
  }

  boolean(probability = 0.5) {
    if (probability < 0 || probability > 1) {
      throw new RangeError("probability must lie in [0, 1]");
    }
    return this.next() < probability;
  }

  sign() {
    return this.next() < 0.5 ? -1 : 1;
  }

  gaussian(mean = 0, sd = 1) {
    if (sd < 0) throw new RangeError("sd must be non-negative");
    if (this.spareGaussian !== null) {
      const value = this.spareGaussian;
      this.spareGaussian = null;
      return mean + sd * value;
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
    this.spareGaussian = v * factor;
    return mean + sd * u * factor;
  }

  gaussianVector(dim, mean = 0, sd = 1) {
    const out = new Array(dim);
    for (let i = 0; i < dim; i++) {
      const m = Array.isArray(mean) ? mean[i] : mean;
      const s = Array.isArray(sd) ? sd[i] : sd;
      out[i] = this.gaussian(m, s);
    }
    return out;
  }

  uniformVector(dim, low = -1, high = 1) {
    const out = new Array(dim);
    for (let i = 0; i < dim; i++) out[i] = this.range(low, high);
    return out;
  }

  exponential(rate = 1) {
    if (rate <= 0) throw new RangeError("rate must be positive");
    return -Math.log(1 - this.next()) / rate;
  }

  laplace(location = 0, scale = 1) {
    if (scale <= 0) throw new RangeError("scale must be positive");
    const u = this.next() - 0.5;
    const sign = u < 0 ? -1 : 1;
    return location - scale * sign * Math.log(1 - 2 * Math.abs(u));
  }

  cauchy(location = 0, scale = 1) {
    if (scale <= 0) throw new RangeError("scale must be positive");
    return location + scale * Math.tan(Math.PI * (this.next() - 0.5));
  }

  studentT(df) {
    if (df <= 0) throw new RangeError("df must be positive");
    const z = this.gaussian();
    const chi2 = 2 * this.gamma(df / 2, 1);
    return z / Math.sqrt(chi2 / df);
  }

  gamma(shape, scale = 1) {
    if (shape <= 0 || scale <= 0) {
      throw new RangeError("gamma parameters must be positive");
    }
    if (shape < 1) {
      const boost = this.gamma(shape + 1, scale);
      return boost * Math.pow(this.next(), 1 / shape);
    }
    // Marsaglia-Tsang method.
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
      let x = this.gaussian();
      let v = 1 + c * x;
      if (v <= 0) continue;
      v = v * v * v;
      const u = this.next();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v * scale;
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) {
        return d * v * scale;
      }
    }
  }

  beta(alpha, beta) {
    const x = this.gamma(alpha, 1);
    const y = this.gamma(beta, 1);
    return x / (x + y);
  }

  lognormal(mean = 0, sd = 1) {
    return Math.exp(this.gaussian(mean, sd));
  }

  poisson(lambda) {
    if (lambda < 0) throw new RangeError("lambda must be non-negative");
    if (lambda > 60) {
      return Math.max(0, Math.round(this.gaussian(lambda, Math.sqrt(lambda))));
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

  binomial(trials, probability) {
    if (!Number.isInteger(trials) || trials < 0) {
      throw new RangeError("trials must be a non-negative integer");
    }
    let successes = 0;
    for (let i = 0; i < trials; i++) {
      if (this.next() < probability) successes += 1;
    }
    return successes;
  }

  choice(items, weights = null) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new RangeError("choice requires a non-empty array");
    }
    if (weights === null) return items[this.int(0, items.length)];
    if (weights.length !== items.length) {
      throw new RangeError("weights length must match items length");
    }
    let total = 0;
    for (const w of weights) {
      if (w < 0) throw new RangeError("weights must be non-negative");
      total += w;
    }
    if (total <= 0) throw new RangeError("weights must sum to a positive value");
    let target = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      target -= weights[i];
      if (target <= 0) return items[i];
    }
    return items[items.length - 1];
  }

  shuffle(items) {
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(0, i + 1);
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  sampleIndices(populationSize, sampleSize, replace = false) {
    if (sampleSize < 0) throw new RangeError("sampleSize must be >= 0");
    if (!replace && sampleSize > populationSize) {
      throw new RangeError("cannot sample more than the population");
    }
    if (replace) {
      const out = new Array(sampleSize);
      for (let i = 0; i < sampleSize; i++) out[i] = this.int(0, populationSize);
      return out;
    }
    const indices = new Array(populationSize);
    for (let i = 0; i < populationSize; i++) indices[i] = i;
    for (let i = 0; i < sampleSize; i++) {
      const j = i + this.int(0, populationSize - i);
      const tmp = indices[i];
      indices[i] = indices[j];
      indices[j] = tmp;
    }
    return indices.slice(0, sampleSize);
  }

  sample(items, sampleSize, replace = false) {
    return this.sampleIndices(items.length, sampleSize, replace).map(
      (i) => items[i],
    );
  }

  dirichlet(alphas) {
    const draws = alphas.map((a) => this.gamma(a, 1));
    const total = draws.reduce((acc, v) => acc + v, 0);
    return draws.map((v) => v / total);
  }

  randomDirection(dim) {
    const vector = this.gaussianVector(dim);
    let norm = 0;
    for (const v of vector) norm += v * v;
    norm = Math.sqrt(norm) || 1;
    return vector.map((v) => v / norm);
  }

  fork(label = "") {
    const childSeed = (this.nextUint32() ^ hashSeed(label)) >>> 0;
    return new RNG(childSeed);
  }

  snapshot() {
    return {
      seed: this.seed,
      state: this.state,
      spareGaussian: this.spareGaussian,
      draws: this.draws,
    };
  }

  static restore(snapshot) {
    const rng = new RNG(snapshot.seed ?? 42);
    rng.state = snapshot.state >>> 0;
    rng.spareGaussian = snapshot.spareGaussian ?? null;
    rng.draws = snapshot.draws ?? 0;
    return rng;
  }
}

export function makeRng(seed = 42) {
  return seed instanceof RNG ? seed : new RNG(seed);
}
