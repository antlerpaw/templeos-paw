export function hashSeed(value) {
  const text = String(value);
  let h1 = 0xdeadbeef ^ text.length;
  let h2 = 0x41c6ce57 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0) * 4294967296 + (h1 >>> 0);
}
export function seedToUint32(seed) {
  if (typeof seed === "number" && Number.isFinite(seed)) return Math.floor(Math.abs(seed)) >>> 0 || 1;
  return Math.floor(hashSeed(seed ?? "ml16")) >>> 0 || 1;
}
export class Rng {
  constructor(seed = 1) {
    this.state = seedToUint32(seed);
    this.seed = seed;
    this.spareGaussian = null;
    this.draws = 0;
  }
  nextUint32() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    this.draws++;
    return (t ^ (t >>> 14)) >>> 0;
  }
  next() { return this.nextUint32() / 4294967296; }
  float(min = 0, max = 1) { return min + this.next() * (max - min); }
  int(min, max) {
    if (max === undefined) { max = min; min = 0; }
    if (!(max > min)) throw new RangeError("int range empty");
    return min + Math.floor(this.next() * (max - min));
  }
  intInclusive(min, max) { return this.int(min, max + 1); }
  bool(p = 0.5) { return this.next() < p; }
  sign(pPositive = 0.5) { return this.bool(pPositive) ? 1 : -1; }
  choice(items) {
    if (!items.length) throw new RangeError("choice of empty");
    return items[this.int(items.length)];
  }
  weightedChoice(items, weights) {
    if (items.length !== weights.length || !items.length) throw new RangeError("weights mismatch");
    let total = 0;
    for (const w of weights) { if (!(w >= 0)) throw new RangeError("negative weight"); total += w; }
    if (!(total > 0)) throw new RangeError("weights sum zero");
    let r = this.next() * total;
    for (let i = 0; i < items.length; i++) { r -= weights[i]; if (r <= 0) return items[i]; }
    return items[items.length - 1];
  }
  weightedIndex(weights) {
    let total = 0;
    for (const w of weights) total += Math.max(0, w);
    if (!(total > 0)) return this.int(weights.length);
    let r = this.next() * total;
    for (let i = 0; i < weights.length; i++) { r -= Math.max(0, weights[i]); if (r <= 0) return i; }
    return weights.length - 1;
  }
  shuffle(items) {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      const tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  }
  shuffleInPlace(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      const tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  }
  sample(items, k, replace = false) {
    if (replace) return Array.from({ length: k }, () => this.choice(items));
    if (k > items.length) throw new RangeError("sample larger than population");
    return this.shuffle(items).slice(0, k);
  }
  gaussian(mean = 0, std = 1) {
    if (this.spareGaussian !== null) {
      const v = this.spareGaussian;
      this.spareGaussian = null;
      return mean + std * v;
    }
    let u = 0; let v = 0; let s = 0;
    do { u = this.float(-1, 1); v = this.float(-1, 1); s = u * u + v * v; } while (s >= 1 || s === 0);
    const mul = Math.sqrt(-2 * Math.log(s) / s);
    this.spareGaussian = v * mul;
    return mean + std * u * mul;
  }
  normal(mean = 0, std = 1) { return this.gaussian(mean, std); }
  exponential(rate = 1) { return -Math.log(1 - this.next()) / rate; }
  poisson(lambda) {
    if (lambda < 30) {
      const limit = Math.exp(-lambda);
      let k = 0; let p = 1;
      do { k++; p *= this.next(); } while (p > limit);
      return k - 1;
    }
    return Math.max(0, Math.round(this.gaussian(lambda, Math.sqrt(lambda))));
  }
  bernoulli(p) { return this.bool(p) ? 1 : 0; }
  binomial(n, p) {
    let s = 0;
    for (let i = 0; i < n; i++) s += this.bernoulli(p);
    return s;
  }
  geometric(p) { return Math.floor(Math.log(1 - this.next()) / Math.log(1 - p)) + 1; }
  beta(alpha, beta) {
    const x = this.gamma(alpha, 1);
    const y = this.gamma(beta, 1);
    return x / (x + y);
  }
  gamma(shape, scale = 1) {
    if (shape < 1) {
      const u = this.next();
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
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v * scale;
    }
  }
  dirichlet(alphas) {
    const xs = alphas.map((a) => this.gamma(a, 1));
    const total = xs.reduce((s, x) => s + x, 0);
    return xs.map((x) => x / total);
  }
  categorical(probs) { return this.weightedIndex(probs); }
  uniformVector(n, min = -1, max = 1) { return Array.from({ length: n }, () => this.float(min, max)); }
  gaussianVector(n, mean = 0, std = 1) { return Array.from({ length: n }, () => this.gaussian(mean, std)); }
  fork(label = "") { return new Rng(`${this.seed}:${label}:${this.nextUint32()}`); }
  clone() {
    const r = new Rng(this.seed);
    r.state = this.state;
    r.spareGaussian = this.spareGaussian;
    r.draws = this.draws;
    return r;
  }
  snapshot() { return { seed: this.seed, state: this.state, draws: this.draws, spareGaussian: this.spareGaussian }; }
  restore(snap) {
    this.seed = snap.seed;
    this.state = snap.state >>> 0;
    this.draws = snap.draws || 0;
    this.spareGaussian = snap.spareGaussian ?? null;
    return this;
  }
}
export function makeRng(seed = 1) { return new Rng(seed); }
export function splitSeeds(seed, count, prefix = "stream") {
  const root = new Rng(seed);
  return Array.from({ length: count }, (_, i) => root.fork(`${prefix}-${i}`).nextUint32());
}
export function epsilonAt(step, { start = 1, end = 0.05, decaySteps = 10000, kind = "linear" } = {}) {
  const t = Math.min(1, Math.max(0, step / Math.max(1, decaySteps)));
  if (kind === "linear") return start + (end - start) * t;
  if (kind === "exponential") return end + (start - end) * Math.exp(-3 * t);
  if (kind === "cosine") return end + 0.5 * (start - end) * (1 + Math.cos(Math.PI * t));
  if (kind === "inverse") return Math.max(end, start / (1 + step / Math.max(1, decaySteps / 10)));
  throw new RangeError(`unknown schedule ${kind}`);
}
export class Schedule {
  constructor({ start = 1, end = 0.05, decaySteps = 10000, kind = "linear" } = {}) {
    this.start = start; this.end = end; this.decaySteps = decaySteps; this.kind = kind; this.stepCount = 0;
  }
  value(step = this.stepCount) { return epsilonAt(step, this); }
  next() { const v = this.value(this.stepCount); this.stepCount++; return v; }
  reset() { this.stepCount = 0; return this; }
  toJSON() { return { start: this.start, end: this.end, decaySteps: this.decaySteps, kind: this.kind, stepCount: this.stepCount }; }
  static fromJSON(j) { const s = new Schedule(j); s.stepCount = j.stepCount || 0; return s; }
}
export function softmax(logits, temperature = 1) {
  const scaled = logits.map((x) => x / Math.max(1e-9, temperature));
  const max = Math.max(...scaled);
  const exps = scaled.map((x) => Math.exp(x - max));
  const total = exps.reduce((s, x) => s + x, 0);
  return exps.map((x) => x / total);
}
export function logSoftmax(logits) {
  const max = Math.max(...logits);
  const sum = logits.reduce((s, x) => s + Math.exp(x - max), 0);
  const logZ = max + Math.log(sum);
  return logits.map((x) => x - logZ);
}
export function entropy(probs) {
  let h = 0;
  for (const p of probs) if (p > 0) h -= p * Math.log(p);
  return h;
}
export function klDivergence(p, q) {
  let kl = 0;
  for (let i = 0; i < p.length; i++) if (p[i] > 0) kl += p[i] * Math.log(p[i] / Math.max(1e-12, q[i]));
  return kl;
}
export function argmax(values) {
  let best = 0;
  for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
  return best;
}
export function argmin(values) {
  let best = 0;
  for (let i = 1; i < values.length; i++) if (values[i] < values[best]) best = i;
  return best;
}
export function epsilonGreedyAction(rng, values, epsilon) {
  if (rng.bool(epsilon)) return rng.int(values.length);
  const max = Math.max(...values);
  const ties = [];
  for (let i = 0; i < values.length; i++) if (values[i] === max) ties.push(i);
  return rng.choice(ties);
}
export function boltzmannAction(rng, values, temperature = 1) {
  return rng.categorical(softmax(values, temperature));
}
export function ucbScores(means, counts, total, c = Math.sqrt(2)) {
  return means.map((m, i) => counts[i] === 0 ? Infinity : m + c * Math.sqrt(Math.log(Math.max(2, total)) / counts[i]));
}
export function discountedReturns(rewards, gamma = 0.99, bootstrap = 0) {
  const out = new Array(rewards.length);
  let g = bootstrap;
  for (let i = rewards.length - 1; i >= 0; i--) { g = rewards[i] + gamma * g; out[i] = g; }
  return out;
}
export function gaeAdvantages(rewards, values, dones, gamma = 0.99, lambda = 0.95, nextValue = 0) {
  const adv = new Array(rewards.length);
  let last = 0;
  for (let i = rewards.length - 1; i >= 0; i--) {
    const nv = i === rewards.length - 1 ? nextValue : values[i + 1];
    const nonTerminal = dones[i] ? 0 : 1;
    const delta = rewards[i] + gamma * nv * nonTerminal - values[i];
    last = delta + gamma * lambda * nonTerminal * last;
    adv[i] = last;
  }
  return adv;
}
export function normalize(values, eps = 1e-8) {
  const mean = values.reduce((s, x) => s + x, 0) / Math.max(1, values.length);
  const variance = values.reduce((s, x) => s + (x - mean) * (x - mean), 0) / Math.max(1, values.length);
  const std = Math.sqrt(variance);
  return values.map((x) => (x - mean) / (std + eps));
}
export function clip(value, min, max) { return Math.min(max, Math.max(min, value)); }
export function lerp(a, b, t) { return a + (b - a) * t; }
export function clampVector(values, min, max) { return values.map((x) => clip(x, min, max)); }
