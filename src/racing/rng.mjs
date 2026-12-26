export function hashString(str) {
  let h = 2166136261 >>> 0;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return h >>> 0;
}
export function hashCombine(a, b) {
  let h = (a >>> 0) ^ Math.imul((b >>> 0) + 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
export function seedFrom(value, fallback = 1) {
  if (typeof value === "number" && Number.isFinite(value)) return value >>> 0 || fallback;
  if (typeof value === "string" && value.length > 0) return hashString(value) || fallback;
  if (value == null) return fallback >>> 0;
  return hashString(JSON.stringify(value)) || fallback;
}
export class Rng {
  constructor(seed = 1) {
    this.state = seedFrom(seed, 0x1234567);
    if (this.state === 0) this.state = 0x1234567;
    this.initialSeed = this.state;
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
    if (max === undefined) { max = min; min = 0; }
    return min + this.next() * (max - min);
  }
  int(min, max) {
    if (max === undefined) { max = min; min = 0; }
    return min + Math.floor(this.next() * (max - min + 1));
  }
  chance(p) {
    return this.next() < p;
  }
  sign() {
    return this.next() < 0.5 ? -1 : 1;
  }
  pick(arr) {
    if (!arr || arr.length === 0) return undefined;
    return arr[Math.floor(this.next() * arr.length)];
  }
  weightedPick(entries) {
    let total = 0;
    for (const e of entries) total += Math.max(0, e.weight);
    if (total <= 0) return entries.length ? entries[0].value : undefined;
    let roll = this.next() * total;
    for (const e of entries) {
      roll -= Math.max(0, e.weight);
      if (roll <= 0) return e.value;
    }
    return entries[entries.length - 1].value;
  }
  shuffle(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
    }
    return out;
  }
  gaussian(mean = 0, sd = 1) {
    let u = 0;
    let v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    const mag = Math.sqrt(-2 * Math.log(u));
    return mean + sd * mag * Math.cos(2 * Math.PI * v);
  }
  fork(label = "") {
    return new Rng(hashCombine(this.nextUint(), hashString(label)));
  }
  forkAt(label, index) {
    return new Rng(hashCombine(hashCombine(this.initialSeed, hashString(label)), index >>> 0));
  }
  snapshot() {
    return { state: this.state >>> 0, initialSeed: this.initialSeed, calls: this.calls };
  }
  restore(snap) {
    if (!snap || typeof snap.state !== "number") throw new TypeError("invalid rng snapshot");
    this.state = snap.state >>> 0 || 0x1234567;
    this.initialSeed = snap.initialSeed >>> 0 || this.state;
    this.calls = snap.calls | 0;
    return this;
  }
  static fromSnapshot(snap) {
    const r = new Rng(1);
    return r.restore(snap);
  }
}
export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
export function clamp01(v) {
  return clamp(v, 0, 1);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function inverseLerp(a, b, v) {
  if (a === b) return 0;
  return clamp01((v - a) / (b - a));
}
export function smoothstep(a, b, v) {
  const t = inverseLerp(a, b, v);
  return t * t * (3 - 2 * t);
}
export function smootherstep(a, b, v) {
  const t = inverseLerp(a, b, v);
  return t * t * t * (t * (t * 6 - 15) + 10);
}
export function moveTowards(current, target, maxDelta) {
  const d = target - current;
  if (Math.abs(d) <= maxDelta) return target;
  return current + Math.sign(d) * maxDelta;
}
export function wrapAngle(a) {
  let x = a % (Math.PI * 2);
  if (x > Math.PI) x -= Math.PI * 2;
  if (x < -Math.PI) x += Math.PI * 2;
  return x;
}
export function angleLerp(a, b, t) {
  return a + wrapAngle(b - a) * t;
}
export function angleTowards(current, target, maxDelta) {
  const d = wrapAngle(target - current);
  if (Math.abs(d) <= maxDelta) return target;
  return current + Math.sign(d) * maxDelta;
}
export function mod(n, m) {
  return ((n % m) + m) % m;
}
export function roundTo(v, places = 3) {
  const f = 10 ** places;
  return Math.round(v * f) / f;
}
export function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds == null) return "--:--.---";
  const neg = seconds < 0;
  let s = Math.abs(seconds);
  const m = Math.floor(s / 60);
  s -= m * 60;
  const whole = Math.floor(s);
  const ms = Math.floor((s - whole) * 1000);
  const core = `${m}:${String(whole).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
  return neg ? `-${core}` : core;
}
export function formatGap(seconds) {
  if (!Number.isFinite(seconds)) return "--";
  const sign = seconds >= 0 ? "+" : "-";
  return `${sign}${Math.abs(seconds).toFixed(3)}`;
}
export function checksumOf(text) {
  return hashString(text).toString(16).padStart(8, "0");
}
