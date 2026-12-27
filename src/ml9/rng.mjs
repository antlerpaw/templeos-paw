export function hashSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) return seed >>> 0;
  const s = String(seed ?? 'ml9');
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
export class Rng {
  constructor(seed = 42) {
    this.state = hashSeed(seed) || 2654435769;
    this._gaussSpare = null;
    this.seed = seed;
  }
  nextUint32() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
  next() { return this.nextUint32() / 4294967296; }
  float(min = 0, max = 1) { return min + this.next() * (max - min); }
  int(min, max) {
    if (max === undefined) { max = min; min = 0; }
    if (max <= min) throw new RangeError('int: max must exceed min');
    return min + Math.floor(this.next() * (max - min));
  }
  bool(p = 0.5) { return this.next() < p; }
  gaussian(mean = 0, sd = 1) {
    if (this._gaussSpare !== null) {
      const v = this._gaussSpare;
      this._gaussSpare = null;
      return mean + sd * v;
    }
    let u = 0, v = 0, s = 0;
    do {
      u = this.next() * 2 - 1;
      v = this.next() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const mul = Math.sqrt((-2 * Math.log(s)) / s);
    this._gaussSpare = v * mul;
    return mean + sd * u * mul;
  }
  exponential(rate = 1) { return -Math.log(1 - this.next()) / rate; }
  poisson(lambda) {
    if (lambda < 30) {
      const L = Math.exp(-lambda);
      let k = 0, p = 1;
      do { k++; p *= this.next(); } while (p > L);
      return k - 1;
    }
    return Math.max(0, Math.round(this.gaussian(lambda, Math.sqrt(lambda))));
  }
  choice(arr) {
    if (!arr.length) throw new RangeError('choice: empty array');
    return arr[this.int(arr.length)];
  }
  weightedChoice(items, weights) {
    let total = 0;
    for (const w of weights) total += Math.max(0, w);
    if (total <= 0) return this.choice(items);
    let r = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      r -= Math.max(0, weights[i]);
      if (r <= 0) return items[i];
    }
    return items[items.length - 1];
  }
  shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  shuffleInPlace(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
  sample(arr, k, replace = false) {
    if (replace) return Array.from({ length: k }, () => this.choice(arr));
    if (k > arr.length) throw new RangeError('sample: k exceeds population');
    return this.shuffle(arr).slice(0, k);
  }
  sampleIndices(n, k) { return this.sample(Array.from({ length: n }, (_, i) => i), k); }
  dirichlet(alphas) {
    const xs = alphas.map((a) => this.gamma(a, 1));
    const sum = xs.reduce((s, x) => s + x, 0) || 1;
    return xs.map((x) => x / sum);
  }
  gamma(shape, scale = 1) {
    if (shape < 1) {
      const u = Math.max(this.next(), 1e-12);
      return this.gamma(shape + 1, scale) * Math.pow(u, 1 / shape);
    }
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
      let x = this.gaussian();
      let v = 1 + c * x;
      if (v <= 0) continue;
      v = v * v * v;
      const u = this.next();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v * scale;
      if (Math.log(Math.max(u, 1e-12)) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v * scale;
    }
  }
  beta(a, b) {
    const x = this.gamma(a, 1);
    const y = this.gamma(b, 1);
    return x / (x + y || 1);
  }
  zipf(n, s = 1) {
    const weights = Array.from({ length: n }, (_, i) => 1 / Math.pow(i + 1, s));
    return this.weightedChoice(Array.from({ length: n }, (_, i) => i), weights);
  }
  fork(label = '') { return new Rng(hashSeed(`${this.state}:${label}:${this.nextUint32()}`)); }
  clone() {
    const r = new Rng(this.seed);
    r.state = this.state;
    r._gaussSpare = this._gaussSpare;
    return r;
  }
}
export function mulberry32(seed) {
  const rng = new Rng(seed);
  return () => rng.next();
}
export function splitmix32(seed) {
  let state = hashSeed(seed);
  return () => {
    state = (state + 0x9e3779b9) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
    return ((z ^ (z >>> 15)) >>> 0) / 4294967296;
  };
}
export function xoshiro128(seed) {
  const sm = splitmix32(seed);
  const s = [0, 0, 0, 0].map(() => Math.floor(sm() * 4294967296) >>> 0);
  const rotl = (x, k) => ((x << k) | (x >>> (32 - k))) >>> 0;
  return () => {
    const result = rotl(Math.imul(s[1], 5) >>> 0, 7);
    const out = Math.imul(result, 9) >>> 0;
    const t = (s[1] << 9) >>> 0;
    s[2] ^= s[0]; s[3] ^= s[1]; s[1] ^= s[2]; s[0] ^= s[3];
    s[2] ^= t;
    s[3] = rotl(s[3], 11);
    return out / 4294967296;
  };
}
export function normalCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const poly = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const p = 1 - Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI) * poly;
  return x >= 0 ? p : 1 - p;
}
export function normalQuantile(p) {
  if (p <= 0 || p >= 1) throw new RangeError('normalQuantile: p in (0,1)');
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285984469534e2, 1.383577518672690e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const plow = 0.02425, phigh = 1 - plow;
  let q, r;
  if (p < plow) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > phigh) {
    q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  q = p - 0.5;
  r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const sigmoid = (x) => (x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x)));
export const softplus = (x) => (x > 30 ? x : Math.log1p(Math.exp(x)));
export function softmax(xs, temperature = 1) {
  const t = Math.max(temperature, 1e-9);
  const max = Math.max(...xs);
  const exps = xs.map((x) => Math.exp((x - max) / t));
  const sum = exps.reduce((s, x) => s + x, 0) || 1;
  return exps.map((x) => x / sum);
}
export function logSumExp(xs) {
  const max = Math.max(...xs);
  if (!Number.isFinite(max)) return max;
  return max + Math.log(xs.reduce((s, x) => s + Math.exp(x - max), 0));
}
