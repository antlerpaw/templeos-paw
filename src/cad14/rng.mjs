// Deterministic randomness and small statistics helpers for cad14.
// Everything in this module is seedable so simulations are reproducible
// byte-for-byte across runs, machines and Node versions.

export function hashSeed(seed) {
  let h = 2166136261 >>> 0;
  const text = String(seed ?? "cad14");
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  return h >>> 0;
}

export class Rng {
  constructor(seed = 1) {
    this.state = hashSeed(seed) || 0x9e3779b9;
    this.spareNormal = null;
    this.draws = 0;
  }
  nextUint32() {
    // mulberry32: small, fast, good enough for traffic Monte Carlo.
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
  range(min, max) {
    if (!(max >= min)) throw new RangeError("range: max < min");
    return min + this.next() * (max - min);
  }
  int(min, maxInclusive) {
    if (!Number.isInteger(min) || !Number.isInteger(maxInclusive)) {
      throw new TypeError("int: bounds must be integers");
    }
    if (maxInclusive < min) throw new RangeError("int: empty range");
    return min + Math.floor(this.next() * (maxInclusive - min + 1));
  }
  bernoulli(p) {
    if (p < 0 || p > 1) throw new RangeError("bernoulli: p outside [0,1]");
    return this.next() < p;
  }
  choice(items) {
    if (!items.length) throw new RangeError("choice: empty list");
    return items[Math.floor(this.next() * items.length)];
  }
  weightedChoice(items, weights) {
    if (items.length !== weights.length || !items.length) {
      throw new RangeError("weightedChoice: length mismatch");
    }
    let total = 0;
    for (const w of weights) {
      if (!(w >= 0)) throw new RangeError("weightedChoice: negative weight");
      total += w;
    }
    if (total <= 0) throw new RangeError("weightedChoice: zero total weight");
    let r = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      r -= weights[i];
      if (r <= 0) return items[i];
    }
    return items[items.length - 1];
  }
  shuffle(items) {
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
  exponential(mean) {
    if (!(mean > 0)) throw new RangeError("exponential: mean must be > 0");
    return -mean * Math.log(1 - this.next());
  }
  poisson(lambda) {
    if (!(lambda >= 0)) throw new RangeError("poisson: lambda < 0");
    if (lambda === 0) return 0;
    if (lambda > 60) {
      // Normal approximation keeps large-demand generation O(1).
      const v = Math.round(this.normal(lambda, Math.sqrt(lambda)));
      return Math.max(0, v);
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
  normal(mean = 0, sd = 1) {
    if (!(sd >= 0)) throw new RangeError("normal: sd < 0");
    if (this.spareNormal !== null) {
      const v = this.spareNormal;
      this.spareNormal = null;
      return mean + sd * v;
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
    return mean + sd * u * mul;
  }
  lognormal(mu, sigma) {
    return Math.exp(this.normal(mu, sigma));
  }
  triangular(min, mode, max) {
    if (!(min <= mode && mode <= max && max > min)) {
      throw new RangeError("triangular: need min <= mode <= max");
    }
    const u = this.next();
    const fc = (mode - min) / (max - min);
    if (u < fc) return min + Math.sqrt(u * (max - min) * (mode - min));
    return max - Math.sqrt((1 - u) * (max - min) * (max - mode));
  }
  weibull(shape, scale) {
    if (!(shape > 0 && scale > 0)) throw new RangeError("weibull: bad params");
    return scale * Math.pow(-Math.log(1 - this.next()), 1 / shape);
  }
  fork(label) {
    return new Rng(`${this.state}:${label}:${this.draws}`);
  }
}

export function clamp(x, lo, hi) {
  return Math.min(hi, Math.max(lo, x));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function sum(values) {
  let s = 0;
  for (const v of values) s += v;
  return s;
}

export function mean(values) {
  if (!values.length) return 0;
  return sum(values) / values.length;
}

export function variance(values, sample = false) {
  if (!values.length) return 0;
  const m = mean(values);
  let acc = 0;
  for (const v of values) acc += (v - m) * (v - m);
  const denom = sample ? Math.max(1, values.length - 1) : values.length;
  return acc / denom;
}

export function stddev(values, sample = false) {
  return Math.sqrt(variance(values, sample));
}

export function quantile(values, q) {
  if (!values.length) return 0;
  if (q < 0 || q > 1) throw new RangeError("quantile: q outside [0,1]");
  const sorted = values.slice().sort((a, b) => a - b);
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return lerp(sorted[lo], sorted[hi], pos - lo);
}

export function percentile(values, p) {
  return quantile(values, p / 100);
}

export function median(values) {
  return quantile(values, 0.5);
}

export function summarize(values) {
  const clean = values.filter((v) => Number.isFinite(v));
  if (!clean.length) {
    return { n: 0, mean: 0, sd: 0, min: 0, max: 0, p50: 0, p85: 0, p95: 0 };
  }
  return {
    n: clean.length,
    mean: mean(clean),
    sd: stddev(clean),
    min: Math.min(...clean),
    max: Math.max(...clean),
    p50: quantile(clean, 0.5),
    p85: quantile(clean, 0.85),
    p95: quantile(clean, 0.95),
  };
}

export function movingAverage(values, window) {
  if (!Number.isInteger(window) || window < 1) {
    throw new RangeError("movingAverage: window must be a positive integer");
  }
  const out = [];
  let acc = 0;
  for (let i = 0; i < values.length; i++) {
    acc += values[i];
    if (i >= window) acc -= values[i - window];
    out.push(acc / Math.min(window, i + 1));
  }
  return out;
}

export function exponentialSmoothing(values, alpha) {
  if (!(alpha > 0 && alpha <= 1)) throw new RangeError("alpha outside (0,1]");
  const out = [];
  let level = null;
  for (const v of values) {
    level = level === null ? v : alpha * v + (1 - alpha) * level;
    out.push(level);
  }
  return out;
}

export function correlation(xs, ys) {
  if (xs.length !== ys.length || xs.length < 2) return 0;
  const mx = mean(xs);
  const my = mean(ys);
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    dx += (xs[i] - mx) ** 2;
    dy += (ys[i] - my) ** 2;
  }
  if (dx === 0 || dy === 0) return 0;
  return num / Math.sqrt(dx * dy);
}

export function linearRegression(xs, ys) {
  if (xs.length !== ys.length || xs.length < 2) {
    throw new RangeError("linearRegression: need >= 2 paired points");
  }
  const mx = mean(xs);
  const my = mean(ys);
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  const intercept = my - slope * mx;
  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < xs.length; i++) {
    ssRes += (ys[i] - (intercept + slope * xs[i])) ** 2;
    ssTot += (ys[i] - my) ** 2;
  }
  return { slope, intercept, r2: ssTot === 0 ? 1 : 1 - ssRes / ssTot };
}

export function kmhToMs(kmh) {
  return kmh / 3.6;
}

export function msToKmh(ms) {
  return ms * 3.6;
}

export function assertFinite(name, value) {
  if (!Number.isFinite(value)) throw new TypeError(`${name} must be finite`);
  return value;
}

export function assertPositive(name, value) {
  assertFinite(name, value);
  if (!(value > 0)) throw new RangeError(`${name} must be > 0`);
  return value;
}

export function assertNonNegative(name, value) {
  assertFinite(name, value);
  if (value < 0) throw new RangeError(`${name} must be >= 0`);
  return value;
}
