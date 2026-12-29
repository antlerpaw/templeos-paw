// util.mjs - deterministyczne narzedzia piekarni: rng, hashe, matematyka, walidacja.
// Zero zaleznosci. Wszystko czyste i testowalne headless.

export const GRADES = ["S", "A", "B", "C", "D", "F"];

export function clamp(value, lo, hi) {
  if (!Number.isFinite(value)) return lo;
  if (value < lo) return lo;
  if (value > hi) return hi;
  return value;
}

export function clamp01(value) {
  return clamp(value, 0, 1);
}

export function lerp(a, b, t) {
  return a + (b - a) * clamp01(t);
}

export function round2(value) {
  return Math.round(value * 100) / 100;
}

export function roundTo(value, step) {
  if (!step || step <= 0) return value;
  return Math.round(value / step) * step;
}

export function sum(values) {
  let total = 0;
  for (const v of values) total += Number(v) || 0;
  return total;
}

export function average(values) {
  if (!values.length) return 0;
  return sum(values) / values.length;
}

export function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function weightedAverage(pairs) {
  let total = 0;
  let weight = 0;
  for (const [value, w] of pairs) {
    total += value * w;
    weight += w;
  }
  if (weight === 0) return 0;
  return total / weight;
}

export function gaussian(x, center, width) {
  if (width <= 0) return x === center ? 1 : 0;
  const d = (x - center) / width;
  return Math.exp(-0.5 * d * d);
}

export function sigmoid(x) {
  if (x < -40) return 0;
  if (x > 40) return 1;
  return 1 / (1 + Math.exp(-x));
}

export function easeOutCubic(t) {
  const u = clamp01(t);
  return 1 - Math.pow(1 - u, 3);
}

export function easeInOut(t) {
  const u = clamp01(t);
  if (u < 0.5) return 2 * u * u;
  return 1 - Math.pow(-2 * u + 2, 2) / 2;
}

// --- seeded RNG (mulberry32) z jawnym stanem, zeby save/replay byly deterministyczne ---
export class Rng {
  constructor(seed = 1) {
    this.state = (seed >>> 0) || 0x9e3779b9;
  }
  nextUint() {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
  next() {
    return this.nextUint() / 4294967296;
  }
  range(lo, hi) {
    return lo + this.next() * (hi - lo);
  }
  int(lo, hi) {
    if (hi < lo) [lo, hi] = [hi, lo];
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }
  chance(p) {
    return this.next() < clamp01(p);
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
  weightedPick(entries) {
    // entries: [{value, weight}]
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
  fork(label = "") {
    const mixed = hashString(`${this.state}:${label}`);
    return new Rng(mixed);
  }
  snapshot() {
    return this.state >>> 0;
  }
  restore(state) {
    this.state = (state >>> 0) || 0x9e3779b9;
    return this;
  }
}

export function makeRng(seed) {
  if (typeof seed === "string") return new Rng(hashString(seed));
  return new Rng(seed ?? 1);
}

// --- hashe: fnv1a + cyrb53, stabilne miedzy uruchomieniami ---
export function hashString(str) {
  let h = 0x811c9dc5;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function hashHex(str) {
  let h1 = 0xdeadbeef ^ 0;
  let h2 = 0x41c6ce57 ^ 0;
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
  const a = (h2 >>> 0).toString(16).padStart(8, "0");
  const b = (h1 >>> 0).toString(16).padStart(8, "0");
  return a + b;
}

export function stableStringify(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "null";
    return String(round2(value * 1000) / 1000);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (Array.isArray(value)) {
    return "[" + value.map((v) => stableStringify(v)).join(",") + "]";
  }
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    const parts = [];
    for (const k of keys) {
      if (value[k] === undefined) continue;
      if (typeof value[k] === "function") continue;
      parts.push(JSON.stringify(k) + ":" + stableStringify(value[k]));
    }
    return "{" + parts.join(",") + "}";
  }
  return JSON.stringify(String(value));
}

export function checksumOf(value) {
  return hashHex(stableStringify(value));
}

// --- jakosc / oceny S-F ---
export function gradeForScore(score) {
  const s = clamp(score, 0, 100);
  if (s >= 95) return "S";
  if (s >= 85) return "A";
  if (s >= 72) return "B";
  if (s >= 58) return "C";
  if (s >= 42) return "D";
  return "F";
}

export function gradeRank(grade) {
  const idx = GRADES.indexOf(grade);
  return idx === -1 ? GRADES.length : idx;
}

export function gradeAtLeast(grade, minimum) {
  return gradeRank(grade) <= gradeRank(minimum);
}

export function gradeMultiplier(grade) {
  switch (grade) {
    case "S": return 1.35;
    case "A": return 1.2;
    case "B": return 1.15;
    case "C": return 1.0;
    case "D": return 0.7;
    default: return 0.25;
  }
}

export function gradeEmoji(grade) {
  switch (grade) {
    case "S": return "🌟";
    case "A": return "🌸";
    case "B": return "🍩";
    case "C": return "☁️";
    case "D": return "🥲";
    default: return "💨";
  }
}

// --- walidacja wejsc gracza ---
export function requireId(value, field = "id") {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`${field} musi byc niepustym stringiem`);
  }
  return value.trim();
}

export function requireQty(value, field = "qty", max = 999) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1 || n > max) {
    throw new RangeError(`${field} musi byc liczba 1..${max}`);
  }
  return n;
}

export function optionalQty(value, fallback = 1, max = 999) {
  if (value === undefined || value === null) return fallback;
  return requireQty(value, "qty", max);
}

export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function deepClone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

export function unique(items) {
  return [...new Set(items)];
}

export function groupBy(items, keyFn) {
  const out = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(item);
  }
  return out;
}

export function countBy(items, keyFn) {
  const out = {};
  for (const item of items) {
    const key = keyFn(item);
    out[key] = (out[key] || 0) + 1;
  }
  return out;
}

export function sortBy(items, keyFn, descending = false) {
  const dir = descending ? -1 : 1;
  return [...items].sort((a, b) => {
    const ka = keyFn(a);
    const kb = keyFn(b);
    if (ka < kb) return -1 * dir;
    if (ka > kb) return 1 * dir;
    return 0;
  });
}

export function formatCoins(amount) {
  const rounded = round2(amount);
  const sign = rounded < 0 ? "-" : "";
  const abs = Math.abs(rounded);
  if (Number.isInteger(abs)) return `${sign}${abs} 🪙`;
  return `${sign}${abs.toFixed(2)} 🪙`;
}

export function formatClock(minuteOfDay) {
  const m = ((Math.floor(minuteOfDay) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(m / 60)).padStart(2, "0");
  const mm = String(m % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function dayPart(minuteOfDay) {
  const h = Math.floor((((minuteOfDay % 1440) + 1440) % 1440) / 60);
  if (h < 5) return "noc";
  if (h < 9) return "rano";
  if (h < 12) return "przedpoludnie";
  if (h < 15) return "poludnie";
  if (h < 18) return "popoludnie";
  if (h < 22) return "wieczor";
  return "noc";
}

export function progressBar(ratio, width = 12, full = "█", empty = "░") {
  const filled = Math.round(clamp01(ratio) * width);
  return full.repeat(filled) + empty.repeat(Math.max(0, width - filled));
}

export function hearts(ratio, total = 5) {
  const filled = Math.round(clamp01(ratio) * total);
  return "💗".repeat(filled) + "🤍".repeat(Math.max(0, total - filled));
}
