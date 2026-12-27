export function hashString(text) {
  let h1 = 0xdeadbeef ^ text.length;
  let h2 = 0x41c6ce57 ^ text.length;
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
export function seedFrom(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return (Math.floor(Math.abs(value)) >>> 0) || 0x9e3779b9;
  }
  const text = String(value ?? 'sata-andagi-cloud');
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) || 0x9e3779b9;
}
export class Rng {
  constructor(seed = 'cloudie') {
    this.state = seedFrom(seed);
    this.calls = 0;
  }
  static fromState(state, calls = 0) {
    const rng = new Rng(1);
    rng.state = (state >>> 0) || 0x9e3779b9;
    rng.calls = calls | 0;
    return rng;
  }
  snapshot() {
    return { state: this.state >>> 0, calls: this.calls };
  }
  restore(snapshot) {
    this.state = (snapshot.state >>> 0) || 0x9e3779b9;
    this.calls = snapshot.calls | 0;
    return this;
  }
  nextUint32() {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    this.calls += 1;
    return (t ^ (t >>> 14)) >>> 0;
  }
  next() {
    return this.nextUint32() / 4294967296;
  }
  range(min, max) {
    if (!(max >= min)) throw new RangeError('range max must be >= min');
    return min + this.next() * (max - min);
  }
  int(min, maxInclusive) {
    if (!(maxInclusive >= min)) throw new RangeError('int max must be >= min');
    return min + Math.floor(this.next() * (maxInclusive - min + 1));
  }
  chance(probability) {
    const p = Math.min(1, Math.max(0, probability));
    return this.next() < p;
  }
  pick(items) {
    if (!items.length) return undefined;
    return items[Math.floor(this.next() * items.length)];
  }
  shuffle(items) {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
  weighted(entries) {
    let total = 0;
    for (const entry of entries) {
      const w = Math.max(0, entry.weight ?? entry[1] ?? 0);
      total += w;
    }
    if (!(total > 0)) return undefined;
    let roll = this.next() * total;
    for (const entry of entries) {
      roll -= Math.max(0, entry.weight ?? entry[1] ?? 0);
      if (roll <= 0) return entry.value ?? entry[0] ?? entry;
    }
    const last = entries[entries.length - 1];
    return last.value ?? last[0] ?? last;
  }
  normal(mean = 0, deviation = 1) {
    let u = 0;
    let v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    return mean + z * deviation;
  }
  triangular(min, mode, max) {
    const u = this.next();
    const c = (mode - min) / (max - min);
    if (u < c) return min + Math.sqrt(u * (max - min) * (mode - min));
    return max - Math.sqrt((1 - u) * (max - min) * (max - mode));
  }
  fork(label) {
    const childSeed = seedFrom(`${this.state}:${label}:${this.calls}`);
    this.nextUint32();
    return new Rng(childSeed);
  }
}
export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
export function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}
export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'undefined';
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  const parts = keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
  return `{${parts.join(',')}}`;
}
export function checksum(value) {
  const text = typeof value === 'string' ? value : stableStringify(value);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
    h ^= h >>> 13;
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
export function roundTo(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
