// Deterministic RNG (mulberry32 + xorshift128 state) for lockstep sim.
export function hashSeed(str) {
  let h = 2166136261 >>> 0;
  const s = String(str);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export class Rng {
  constructor(seed = 1) {
    this.state = (typeof seed === 'string' ? hashSeed(seed) : seed >>> 0) || 0x9e3779b9;
    this.calls = 0;
  }
  nextUint() {
    this.calls++;
    let t = (this.state += 0x6d2b79f5) >>> 0;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
  next() { return this.nextUint() / 4294967296; }
  range(min, max) { return min + this.next() * (max - min); }
  int(min, max) { return min + Math.floor(this.next() * (max - min + 1)); }
  chance(p) { return this.next() < p; }
  pick(arr) { return arr.length ? arr[Math.floor(this.next() * arr.length)] : undefined; }
  shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(this.next() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  weighted(items, weightFn) {
    let total = 0; for (const it of items) total += Math.max(0, weightFn(it));
    if (total <= 0) return this.pick(items);
    let r = this.next() * total;
    for (const it of items) { r -= Math.max(0, weightFn(it)); if (r <= 0) return it; }
    return items[items.length - 1];
  }
  gaussian(mean = 0, sd = 1) {
    let u = 0, v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  fork(label = '') { return new Rng((this.nextUint() ^ hashSeed(label)) >>> 0); }
  serialize() { return { state: this.state >>> 0, calls: this.calls }; }
  static deserialize(o) { const r = new Rng(o.state); r.calls = o.calls || 0; return r; }
  clone() { return Rng.deserialize(this.serialize()); }
}
export function fnv1a(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
export function hashNumbers(nums) {
  let h = 2166136261 >>> 0;
  for (const n of nums) {
    let x = Math.round(n * 1000) | 0;
    for (let i = 0; i < 4; i++) { h ^= (x >> (i * 8)) & 255; h = Math.imul(h, 16777619); }
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
export const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const dist2 = (a, b) => { const dx = a.x - b.x, dy = a.y - b.y; return dx * dx + dy * dy; };
export function normalize(x, y) { const l = Math.hypot(x, y); return l < 1e-9 ? { x: 0, y: 0 } : { x: x / l, y: y / l }; }
export function angleLerp(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * clamp(t, 0, 1);
}
export function segmentCircle(ax, ay, bx, by, cx, cy, r) {
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
  let t = len2 ? ((cx - ax) * dx + (cy - ay) * dy) / len2 : 0;
  t = clamp(t, 0, 1);
  return Math.hypot(ax + dx * t - cx, ay + dy * t - cy) <= r;
}
