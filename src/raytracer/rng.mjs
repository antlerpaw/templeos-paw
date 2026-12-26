import { Vec3 } from './vec.mjs';
export function hashString(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0) * 4294967296 + (h1 >>> 0);
}
export function hashCombine(a, b) {
  let h = (a >>> 0) ^ Math.imul((b >>> 0) + 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
export function splitmix32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x9e3779b9) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
    return (z ^ (z >>> 15)) >>> 0;
  };
}
export class RNG {
  constructor(seed = 1337) {
    if (typeof seed === 'string') seed = hashString(seed) % 4294967296;
    this.seed = seed >>> 0;
    const sm = splitmix32(this.seed);
    this.s = [sm(), sm(), sm(), sm()];
    if (this.s.every((x) => x === 0)) this.s[0] = 1;
    this.gaussianCache = null;
    this.counter = 0;
  }
  clone() { const r = new RNG(this.seed); r.s = [...this.s]; r.counter = this.counter; r.gaussianCache = this.gaussianCache; return r; }
  fork(label = 0) {
    const mixed = hashCombine(this.seed, typeof label === 'string' ? hashString(label) % 4294967296 : label);
    const r = new RNG(mixed ^ this.nextUint32());
    return r;
  }
  nextUint32() {
    this.counter++;
    let [a, b, c, d] = this.s;
    const result = Math.imul(((a + d) >>> 0), 0x9e3779bb);
    const t = (b << 9) >>> 0;
    c ^= a; d ^= b; b ^= c; a ^= d;
    c ^= t; d = ((d << 11) | (d >>> 21)) >>> 0;
    this.s = [a >>> 0, b >>> 0, c >>> 0, d >>> 0];
    return result >>> 0;
  }
  nextFloat() { return this.nextUint32() / 4294967296; }
  nextFloatOpen() { return (this.nextUint32() + 0.5) / 4294967296; }
  range(lo, hi) { return lo + (hi - lo) * this.nextFloat(); }
  int(lo, hiExclusive) {
    if (hiExclusive <= lo) throw new RangeError('empty int range');
    return lo + Math.floor(this.nextFloat() * (hiExclusive - lo));
  }
  intInclusive(lo, hi) { return this.int(lo, hi + 1); }
  bool(p = 0.5) { return this.nextFloat() < p; }
  sign() { return this.bool() ? 1 : -1; }
  choice(arr) { if (!arr.length) throw new RangeError('choice from empty'); return arr[this.int(0, arr.length)]; }
  weightedChoice(items, weights) {
    let total = 0; for (const w of weights) total += Math.max(0, w);
    if (total <= 0) return this.choice(items);
    let r = this.nextFloat() * total;
    for (let i = 0; i < items.length; i++) { r -= Math.max(0, weights[i]); if (r <= 0) return items[i]; }
    return items[items.length - 1];
  }
  shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) { const j = this.int(0, i + 1); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  sample(arr, k) { return this.shuffle(arr).slice(0, Math.min(k, arr.length)); }
  gaussian(mean = 0, sigma = 1) {
    if (this.gaussianCache !== null) { const v = this.gaussianCache; this.gaussianCache = null; return mean + sigma * v; }
    let u = 0, v = 0, s = 0;
    do { u = this.range(-1, 1); v = this.range(-1, 1); s = u * u + v * v; } while (s >= 1 || s === 0);
    const mul = Math.sqrt(-2 * Math.log(s) / s);
    this.gaussianCache = v * mul;
    return mean + sigma * u * mul;
  }
  exponential(lambda = 1) { return -Math.log(1 - this.nextFloat()) / lambda; }
  poisson(lambda) {
    if (lambda > 30) return Math.max(0, Math.round(this.gaussian(lambda, Math.sqrt(lambda))));
    const L = Math.exp(-lambda); let k = 0, p = 1;
    do { k++; p *= this.nextFloat(); } while (p > L);
    return k - 1;
  }
  vec3(lo = 0, hi = 1) { return new Vec3(this.range(lo, hi), this.range(lo, hi), this.range(lo, hi)); }
  color(lo = 0, hi = 1) { return this.vec3(lo, hi); }
  pointInUnitSphere() {
    while (true) { const p = this.vec3(-1, 1); if (p.lengthSquared() < 1) return p; }
  }
  unitVector() {
    const a = this.range(0, Math.PI * 2), z = this.range(-1, 1), r = Math.sqrt(Math.max(0, 1 - z * z));
    return new Vec3(r * Math.cos(a), r * Math.sin(a), z);
  }
  pointInUnitDisk() {
    while (true) { const x = this.range(-1, 1), y = this.range(-1, 1); if (x * x + y * y < 1) return { x, y }; }
  }
  jitter(amount = 1) { return (this.nextFloat() - 0.5) * amount; }
  state() { return { seed: this.seed, s: [...this.s], counter: this.counter }; }
  static fromState(st) { const r = new RNG(st.seed); r.s = [...st.s]; r.counter = st.counter; return r; }
}
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function pixelRNG(x, y, sample, seed = 0) {
  return new RNG(hashCombine(hashCombine(seed, x * 73856093), hashCombine(y * 19349663, sample * 83492791)));
}
export function seedFromCoords(x, y, seed = 0) { return hashCombine(hashCombine(seed, x), y); }
export function stratified1D(n, rng) {
  const out = [];
  for (let i = 0; i < n; i++) out.push((i + rng.nextFloat()) / n);
  return rng.shuffle(out);
}
export function latinHypercube(n, dims, rng) {
  const cols = [];
  for (let d = 0; d < dims; d++) cols.push(stratified1D(n, rng));
  const rows = [];
  for (let i = 0; i < n; i++) rows.push(cols.map((c) => c[i]));
  return rows;
}
export function radicalInverse(i, base) {
  let f = 1, r = 0, n = i;
  while (n > 0) { f /= base; r += f * (n % base); n = Math.floor(n / base); }
  return r;
}
export function halton(i, base) { return radicalInverse(i + 1, base); }
export function halton2D(i) { return { x: halton(i, 2), y: halton(i, 3) }; }
export function hammersley(i, n) { return { x: i / n, y: radicalInverse(i, 2) }; }
export function sobol2D(i) {
  let x = 0, y = 0;
  const vx = [0x80000000, 0x40000000, 0x20000000, 0x10000000, 0x08000000, 0x04000000, 0x02000000, 0x01000000];
  const vy = [0x80000000, 0xc0000000, 0xa0000000, 0xf0000000, 0x88000000, 0xcc000000, 0xaa000000, 0xff000000];
  let n = i;
  for (let k = 0; k < 8; k++) { if (n & 1) { x ^= vx[k]; y ^= vy[k]; } n >>= 1; }
  return { x: (x >>> 0) / 4294967296, y: (y >>> 0) / 4294967296 };
}
export function blueNoiseJitter(x, y, rng) {
  const h = hashCombine(x * 374761393, y * 668265263);
  const r = new RNG(h ^ rng.seed);
  return { x: r.nextFloat(), y: r.nextFloat() };
}
