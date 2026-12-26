// rng.mjs - deterministic seeded RNG (mulberry32 + helpers)
export class Rng {
  constructor(seed = 123456789) {
    this.state = seed >>> 0;
    if (this.state === 0) this.state = 0x9e3779b9;
    this.seed = seed >>> 0;
    this.calls = 0;
  }
  nextUint() {
    this.calls++;
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
  next() { return this.nextUint() / 4294967296; }
  range(min, max) { return min + (max - min) * this.next(); }
  int(min, maxInclusive) {
    return min + Math.floor(this.next() * (maxInclusive - min + 1));
  }
  sign() { return this.next() < 0.5 ? -1 : 1; }
  bool(probability = 0.5) { return this.next() < probability; }
  pick(array) {
    if (!array.length) return undefined;
    return array[Math.floor(this.next() * array.length)];
  }
  shuffle(array) {
    for (let i = array.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = array[i]; array[i] = array[j]; array[j] = tmp;
    }
    return array;
  }
  gaussian(mean = 0, stdDev = 1) {
    let u = 0; let v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    return mean + z * stdDev;
  }
  vec3(scale = 1) {
    return [this.range(-scale, scale), this.range(-scale, scale), this.range(-scale, scale)];
  }
  unitVec3() {
    const z = this.range(-1, 1);
    const theta = this.range(0, Math.PI * 2);
    const r = Math.sqrt(Math.max(0, 1 - z * z));
    return [r * Math.cos(theta), r * Math.sin(theta), z];
  }
  inSphere(radius = 1) {
    const dir = this.unitVec3();
    const r = radius * Math.cbrt(this.next());
    return [dir[0] * r, dir[1] * r, dir[2] * r];
  }
  fork(label = 0) {
    const mixed = (this.state ^ Math.imul(label + 1, 0x85ebca6b)) >>> 0;
    return new Rng(mixed);
  }
  reset(seed = this.seed) {
    this.seed = seed >>> 0;
    this.state = this.seed === 0 ? 0x9e3779b9 : this.seed;
    this.calls = 0;
    return this;
  }
  snapshot() { return { seed: this.seed, state: this.state, calls: this.calls }; }
  restore(snapshot) {
    this.seed = snapshot.seed >>> 0;
    this.state = snapshot.state >>> 0;
    this.calls = snapshot.calls | 0;
    return this;
  }
}
export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
export function hashInts(ints) {
  let h = 2166136261 >>> 0;
  for (const value of ints) {
    let x = value | 0;
    for (let byte = 0; byte < 4; byte++) {
      h ^= x & 0xff;
      h = Math.imul(h, 16777619);
      x >>= 8;
    }
  }
  return h >>> 0;
}
export function checksumPositions(particles, scale = 1e6) {
  const ints = [];
  for (const p of particles) {
    ints.push(Math.round(p.p[0] * scale));
    ints.push(Math.round(p.p[1] * scale));
    ints.push(Math.round(p.p[2] * scale));
  }
  return hashInts(ints).toString(16).padStart(8, '0');
}
export function lowDiscrepancy(index, base = 2) {
  let result = 0; let fraction = 1 / base; let i = index;
  while (i > 0) {
    result += fraction * (i % base);
    i = Math.floor(i / base);
    fraction /= base;
  }
  return result;
}
export function haltonPoint(index) {
  return [lowDiscrepancy(index + 1, 2), lowDiscrepancy(index + 1, 3), lowDiscrepancy(index + 1, 5)];
}
