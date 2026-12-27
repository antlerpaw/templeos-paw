export function hashString(str) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0) * 4294967296 + (h1 >>> 0);
}
export function hashHex(str, len = 16) {
  let out = "";
  let seed = String(str);
  while (out.length < len) {
    const h = hashString(seed);
    out += Math.floor(h).toString(16).padStart(13, "0");
    seed = seed + ":" + out.length + ":" + h;
  }
  return out.slice(0, len);
}
export function fnv1a(str) {
  let h = 0x811c9dc5;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193);
    h ^= (s.charCodeAt(i) >> 8) & 0xff;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
export function seedFrom(value) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.floor(Math.abs(value)) >>> 0 || 1;
  return fnv1a(String(value ?? "sata-andagi")) || 1;
}
export class Rng {
  constructor(seed = 1) {
    this.state = seedFrom(seed);
    this.calls = 0;
    this.spareGaussian = null;
  }
  nextUint() {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0 || 0x9e3779b9;
    this.calls++;
    return this.state;
  }
  next() {
    return this.nextUint() / 4294967296;
  }
  float(min = 0, max = 1) {
    return min + this.next() * (max - min);
  }
  int(min, max) {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (hi < lo) throw new RangeError("empty int range");
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }
  bool(p = 0.5) {
    return this.next() < p;
  }
  sign(pPositive = 0.5) {
    return this.bool(pPositive) ? 1 : -1;
  }
  pick(arr) {
    if (!arr || arr.length === 0) return undefined;
    return arr[Math.floor(this.next() * arr.length)];
  }
  pickIndex(arr) {
    if (!arr || arr.length === 0) return -1;
    return Math.floor(this.next() * arr.length);
  }
  shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
    return a;
  }
  sample(arr, n) {
    return this.shuffle(arr).slice(0, Math.max(0, Math.min(n, arr.length)));
  }
  weighted(items, weightFn = (x) => x.weight ?? 1) {
    let total = 0;
    const weights = items.map((it) => {
      const w = Math.max(0, Number(weightFn(it)) || 0);
      total += w;
      return w;
    });
    if (total <= 0) return this.pick(items);
    let r = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      r -= weights[i];
      if (r <= 0) return items[i];
    }
    return items[items.length - 1];
  }
  gaussian(mean = 0, sd = 1) {
    if (this.spareGaussian !== null) {
      const v = this.spareGaussian;
      this.spareGaussian = null;
      return mean + v * sd;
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
    this.spareGaussian = v * mul;
    return mean + u * mul * sd;
  }
  clampGaussian(mean, sd, lo, hi) {
    return clamp(this.gaussian(mean, sd), lo, hi);
  }
  fork(label) {
    return new Rng(fnv1a(this.state + ":" + String(label) + ":" + this.calls));
  }
  snapshot() {
    return { state: this.state, calls: this.calls, spareGaussian: this.spareGaussian };
  }
  restore(snap) {
    this.state = seedFrom(snap.state);
    this.calls = snap.calls | 0;
    this.spareGaussian = snap.spareGaussian ?? null;
    return this;
  }
  static fromSnapshot(snap) {
    return new Rng(1).restore(snap);
  }
}
export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
export function round2(v) {
  return Math.round(v * 100) / 100;
}
export function sum(arr, fn = (x) => x) {
  let s = 0;
  for (const x of arr) s += fn(x);
  return s;
}
export function mean(arr, fn = (x) => x) {
  if (arr.length === 0) return 0;
  return sum(arr, fn) / arr.length;
}
export function median(arr) {
  if (arr.length === 0) return 0;
  const a = [...arr].sort((x, y) => x - y);
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}
export function variance(arr, fn = (x) => x) {
  if (arr.length === 0) return 0;
  const m = mean(arr, fn);
  return mean(arr, (x) => (fn(x) - m) ** 2);
}
export function stddev(arr, fn = (x) => x) {
  return Math.sqrt(variance(arr, fn));
}
export function percentile(arr, p) {
  if (arr.length === 0) return 0;
  const a = [...arr].sort((x, y) => x - y);
  const idx = clamp(p, 0, 1) * (a.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return a[lo];
  return lerp(a[lo], a[hi], idx - lo);
}
export function quantileRank(arr, value) {
  if (arr.length === 0) return 0;
  let below = 0;
  let equal = 0;
  for (const x of arr) {
    if (x < value) below++;
    else if (x === value) equal++;
  }
  return (below + equal / 2) / arr.length;
}
export function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(stableStringify).join(",") + "]";
  const keys = Object.keys(value).sort();
  const parts = [];
  for (const k of keys) {
    if (value[k] === undefined) continue;
    parts.push(JSON.stringify(k) + ":" + stableStringify(value[k]));
  }
  return "{" + parts.join(",") + "}";
}
export function deepClone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}
export function slugify(str) {
  return String(str).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "item";
}
export function titleCase(str) {
  return String(str).replace(/\b\w/g, (c) => c.toUpperCase());
}
export function formatCoins(n) {
  const v = Math.round(n);
  return v.toLocaleString("en-US") + "c";
}
export function sigmoid(x) {
  return 1 / (1 + Math.exp(-x));
}
export function decay(value, rate, dt = 1) {
  return value * Math.exp(-rate * dt);
}
export function approach(current, target, rate, dt = 1) {
  return target + (current - target) * Math.exp(-rate * dt);
}
export function weightedMean(pairs) {
  let num = 0;
  let den = 0;
  for (const [v, w] of pairs) {
    num += v * w;
    den += w;
  }
  return den === 0 ? 0 : num / den;
}
export function movingAverage(values, window) {
  const out = [];
  let acc = 0;
  for (let i = 0; i < values.length; i++) {
    acc += values[i];
    if (i >= window) acc -= values[i - window];
    out.push(acc / Math.min(i + 1, window));
  }
  return out;
}
export function histogram(values, buckets = 10, lo = null, hi = null) {
  const min = lo ?? Math.min(...values, 0);
  const max = hi ?? Math.max(...values, 1);
  const counts = new Array(buckets).fill(0);
  const width = (max - min) / buckets || 1;
  for (const v of values) {
    const idx = clamp(Math.floor((v - min) / width), 0, buckets - 1);
    counts[idx]++;
  }
  return counts.map((count, i) => ({ lo: min + i * width, hi: min + (i + 1) * width, count }));
}
export function correlation(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return 0;
  const mx = mean(xs.slice(0, n));
  const my = mean(ys.slice(0, n));
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    dx += (xs[i] - mx) ** 2;
    dy += (ys[i] - my) ** 2;
  }
  return dx === 0 || dy === 0 ? 0 : num / Math.sqrt(dx * dy);
}
export function linearRegression(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return { slope: 0, intercept: ys[0] ?? 0, r: 0 };
  const mx = mean(xs.slice(0, n));
  const my = mean(ys.slice(0, n));
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  return { slope, intercept: my - slope * mx, r: correlation(xs, ys) };
}
