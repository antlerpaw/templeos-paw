export function hashSeed(value) {
  const text = String(value ?? "sata-andagi");
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0x5bd1e995);
  hash ^= hash >>> 15;
  return hash >>> 0;
}
export class Rng {
  constructor(seed = 1) {
    this.state = (typeof seed === "number" ? seed >>> 0 : hashSeed(seed)) || 0x9e3779b9;
    this.calls = 0;
  }
  nextUint() {
    this.calls++;
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
  next() {
    return this.nextUint() / 4294967296;
  }
  range(min, max) {
    if (!(max > min)) return min;
    return min + this.next() * (max - min);
  }
  int(min, maxInclusive) {
    const lo = Math.ceil(min);
    const hi = Math.floor(maxInclusive);
    if (hi <= lo) return lo;
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }
  chance(probability) {
    if (probability <= 0) return false;
    if (probability >= 1) return true;
    return this.next() < probability;
  }
  pick(items) {
    if (!items || items.length === 0) return undefined;
    return items[Math.floor(this.next() * items.length)];
  }
  weighted(entries) {
    let total = 0;
    for (const entry of entries) total += Math.max(0, entry.weight);
    if (total <= 0) return entries.length ? entries[0].value : undefined;
    let roll = this.next() * total;
    for (const entry of entries) {
      roll -= Math.max(0, entry.weight);
      if (roll <= 0) return entry.value;
    }
    return entries[entries.length - 1].value;
  }
  shuffle(items) {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }
  gaussian(mean = 0, deviation = 1) {
    let u = 0;
    let v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    return mean + z * deviation;
  }
  fork(label) {
    return new Rng((this.nextUint() ^ hashSeed(label)) >>> 0);
  }
  snapshot() {
    return { state: this.state >>> 0, calls: this.calls };
  }
  restore(snapshot) {
    if (!snapshot || typeof snapshot.state !== "number") throw new TypeError("invalid rng snapshot");
    this.state = snapshot.state >>> 0 || 0x9e3779b9;
    this.calls = Number.isInteger(snapshot.calls) ? snapshot.calls : 0;
    return this;
  }
  static fromSnapshot(snapshot, fallbackSeed = 1) {
    const rng = new Rng(fallbackSeed);
    if (snapshot) rng.restore(snapshot);
    return rng;
  }
}
export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
export function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}
export function smoothstep(edge0, edge1, value) {
  if (edge0 === edge1) return value < edge0 ? 0 : 1;
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
export function round2(value) {
  return Math.round(value * 100) / 100;
}
export function fnv1a(text) {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
