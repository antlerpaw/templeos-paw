export function hashSeed(seed) {
  let h = 2166136261 >>> 0;
  const s = String(seed);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  return h >>> 0;
}

export class RNG {
  constructor(seed = 42) {
    this.state = (typeof seed === "number" ? seed >>> 0 : hashSeed(seed)) || 0x9e3779b9;
    this._gaussSpare = null;
    this.seed = seed;
  }
  nextUint32() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
  random() {
    return this.nextUint32() / 4294967296;
  }
  uniform(lo = 0, hi = 1) {
    if (!(hi > lo)) throw new RangeError("uniform requires hi > lo");
    return lo + (hi - lo) * this.random();
  }
  randint(lo, hi) {
    if (!Number.isInteger(lo) || !Number.isInteger(hi) || hi <= lo) {
      throw new RangeError("randint requires integer hi > lo");
    }
    return lo + Math.floor(this.random() * (hi - lo));
  }
  bernoulli(p = 0.5) {
    if (p < 0 || p > 1) throw new RangeError("p must be in [0,1]");
    return this.random() < p ? 1 : 0;
  }
  choice(arr) {
    if (!arr.length) throw new RangeError("choice of empty array");
    return arr[this.randint(0, arr.length)];
  }
  weightedChoice(arr, weights) {
    if (arr.length !== weights.length || !arr.length) throw new RangeError("weights length mismatch");
    let total = 0;
    for (const w of weights) {
      if (w < 0 || !Number.isFinite(w)) throw new RangeError("bad weight");
      total += w;
    }
    if (total <= 0) throw new RangeError("weights sum to zero");
    let r = this.random() * total;
    for (let i = 0; i < arr.length; i++) {
      r -= weights[i];
      if (r <= 0) return arr[i];
    }
    return arr[arr.length - 1];
  }
  shuffle(arr) {
    const a = Array.from(arr);
    for (let i = a.length - 1; i > 0; i--) {
      const j = this.randint(0, i + 1);
      const t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
    return a;
  }
  shuffleInPlace(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = this.randint(0, i + 1);
      const t = arr[i];
      arr[i] = arr[j];
      arr[j] = t;
    }
    return arr;
  }
  permutation(n) {
    const a = Array.from({ length: n }, (_, i) => i);
    return this.shuffleInPlace(a);
  }
  sample(arr, k) {
    if (k < 0 || k > arr.length) throw new RangeError("sample size out of range");
    return this.shuffle(arr).slice(0, k);
  }
  gauss(mean = 0, std = 1) {
    if (this._gaussSpare !== null) {
      const v = this._gaussSpare;
      this._gaussSpare = null;
      return mean + std * v;
    }
    let u = 0;
    let v = 0;
    let s = 0;
    do {
      u = this.random() * 2 - 1;
      v = this.random() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const mul = Math.sqrt((-2 * Math.log(s)) / s);
    this._gaussSpare = v * mul;
    return mean + std * u * mul;
  }
  truncatedNormal(mean = 0, std = 1, lo = -2, hi = 2) {
    for (let i = 0; i < 100; i++) {
      const v = this.gauss(mean, std);
      if (v >= mean + lo * std && v <= mean + hi * std) return v;
    }
    return Math.min(mean + hi * std, Math.max(mean + lo * std, mean));
  }
  exponential(rate = 1) {
    if (rate <= 0) throw new RangeError("rate must be positive");
    return -Math.log(1 - this.random()) / rate;
  }
  gamma(shape) {
    if (shape <= 0) throw new RangeError("shape must be positive");
    if (shape < 1) {
      const u = Math.max(this.random(), 1e-12);
      return this.gamma(shape + 1) * Math.pow(u, 1 / shape);
    }
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
      let x = this.gauss();
      let v = 1 + c * x;
      if (v <= 0) continue;
      v = v * v * v;
      const u = this.random();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v;
      if (Math.log(Math.max(u, 1e-12)) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  }
  beta(alpha, betaParam) {
    if (alpha <= 0 || betaParam <= 0) throw new RangeError("beta params must be positive");
    const x = this.gamma(alpha);
    const y = this.gamma(betaParam);
    return x / (x + y);
  }
  dirichlet(alphas) {
    const xs = alphas.map((a) => this.gamma(a));
    const s = xs.reduce((a, b) => a + b, 0);
    return xs.map((x) => x / s);
  }
  fork(label = "") {
    return new RNG((this.nextUint32() ^ hashSeed(label)) >>> 0);
  }
  fillUniform(arr, lo = -1, hi = 1) {
    for (let i = 0; i < arr.length; i++) arr[i] = this.uniform(lo, hi);
    return arr;
  }
  fillNormal(arr, mean = 0, std = 1) {
    for (let i = 0; i < arr.length; i++) arr[i] = this.gauss(mean, std);
    return arr;
  }
  fillTruncatedNormal(arr, std = 0.02) {
    for (let i = 0; i < arr.length; i++) arr[i] = this.truncatedNormal(0, std);
    return arr;
  }
}

export function xavierStd(fanIn, fanOut) {
  return Math.sqrt(2 / (fanIn + fanOut));
}
export function kaimingStd(fanIn) {
  return Math.sqrt(2 / fanIn);
}
export function xavierUniformBound(fanIn, fanOut) {
  return Math.sqrt(6 / (fanIn + fanOut));
}

export function meanOf(arr) {
  if (!arr.length) return 0;
  let s = 0;
  for (const v of arr) s += v;
  return s / arr.length;
}
export function stdOf(arr) {
  if (arr.length < 2) return 0;
  const m = meanOf(arr);
  let s = 0;
  for (const v of arr) s += (v - m) * (v - m);
  return Math.sqrt(s / arr.length);
}
export function varianceOf(arr) {
  const s = stdOf(arr);
  return s * s;
}
export function minOf(arr) {
  let m = Infinity;
  for (const v of arr) if (v < m) m = v;
  return m;
}
export function maxOf(arr) {
  let m = -Infinity;
  for (const v of arr) if (v > m) m = v;
  return m;
}
export function argmax(arr) {
  let best = 0;
  for (let i = 1; i < arr.length; i++) if (arr[i] > arr[best]) best = i;
  return best;
}
export function argmin(arr) {
  let best = 0;
  for (let i = 1; i < arr.length; i++) if (arr[i] < arr[best]) best = i;
  return best;
}
export function topK(arr, k) {
  const idx = Array.from(arr.keys());
  idx.sort((a, b) => arr[b] - arr[a]);
  return idx.slice(0, Math.min(k, arr.length)).map((i) => ({ index: i, value: arr[i] }));
}
export function softmaxArray(logits, temperature = 1) {
  if (temperature <= 0) throw new RangeError("temperature must be positive");
  const scaled = Array.from(logits, (v) => v / temperature);
  const m = maxOf(scaled);
  const exps = scaled.map((v) => Math.exp(v - m));
  const s = exps.reduce((a, b) => a + b, 0);
  return exps.map((v) => v / s);
}
export function logSoftmaxArray(logits) {
  const m = maxOf(logits);
  let s = 0;
  for (const v of logits) s += Math.exp(v - m);
  const lse = m + Math.log(s);
  return Array.from(logits, (v) => v - lse);
}
export function sigmoid(x) {
  if (x >= 0) return 1 / (1 + Math.exp(-x));
  const e = Math.exp(x);
  return e / (1 + e);
}
export function gelu(x) {
  return 0.5 * x * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (x + 0.044715 * x * x * x)));
}
export function geluDerivative(x) {
  const c = Math.sqrt(2 / Math.PI);
  const inner = c * (x + 0.044715 * x * x * x);
  const t = Math.tanh(inner);
  const dInner = c * (1 + 3 * 0.044715 * x * x);
  return 0.5 * (1 + t) + 0.5 * x * (1 - t * t) * dInner;
}
export function silu(x) {
  return x * sigmoid(x);
}
export function clamp(x, lo, hi) {
  return Math.min(hi, Math.max(lo, x));
}
