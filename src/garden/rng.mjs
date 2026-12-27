// Deterministic randomness, hashing and value-noise for the garden sim.
// Everything here is pure and seedable so replays reproduce exactly.

export function hashString(str) {
  let h = 0x811c9dc5;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function hashCombine(a, b) {
  let h = (a >>> 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (b >>> 0), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export function crc32(str) {
  let crc = 0xffffffff;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    crc ^= s.charCodeAt(i) & 0xff;
    for (let k = 0; k < 8; k++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    const hi = s.charCodeAt(i) >>> 8;
    if (hi) {
      crc ^= hi;
      for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function toHex(n, width = 8) {
  return (n >>> 0).toString(16).padStart(width, "0");
}

export function clamp(v, lo, hi) {
  if (Number.isNaN(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}

export function smoothstep(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

export function round2(v) {
  return Math.round(v * 100) / 100;
}

export class Rng {
  constructor(seed = 1) {
    this.state = (typeof seed === "string" ? hashString(seed) : seed >>> 0) || 0x6d2b79f5;
    this.seed = this.state;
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
  range(lo, hi) {
    return lo + this.next() * (hi - lo);
  }
  int(lo, hi) {
    if (hi < lo) [lo, hi] = [hi, lo];
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }
  chance(p) {
    return this.next() < clamp(p, 0, 1);
  }
  pick(arr) {
    if (!arr.length) return undefined;
    return arr[Math.floor(this.next() * arr.length)];
  }
  pickWeighted(items, weightOf = (x) => x.weight ?? 1) {
    let total = 0;
    for (const it of items) total += Math.max(0, weightOf(it));
    if (total <= 0) return this.pick(items);
    let roll = this.next() * total;
    for (const it of items) {
      roll -= Math.max(0, weightOf(it));
      if (roll <= 0) return it;
    }
    return items[items.length - 1];
  }
  shuffle(arr) {
    const out = [...arr];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
  sample(arr, n) {
    return this.shuffle(arr).slice(0, Math.min(n, arr.length));
  }
  gaussian(mean = 0, sd = 1) {
    let u = 0;
    let v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    return mean + z * sd;
  }
  fork(label) {
    return new Rng(hashCombine(this.nextUint(), hashString(label)));
  }
  snapshot() {
    return { state: this.state, seed: this.seed, calls: this.calls };
  }
  static restore(snap) {
    const r = new Rng(snap.seed);
    r.state = snap.state >>> 0;
    r.calls = snap.calls | 0;
    return r;
  }
}

export function createRng(seed) {
  return new Rng(seed);
}

// Value noise: hashed lattice points, smooth interpolation. Deterministic
// per seed, used for soil fertility patches and drifting cloud shadows.
function lattice(seed, x, y) {
  return hashCombine(seed, hashCombine(x * 374761393, y * 668265263)) / 4294967296;
}

export function noise2d(seed, x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = smoothstep(xf);
  const v = smoothstep(yf);
  const a = lattice(seed, xi, yi);
  const b = lattice(seed, xi + 1, yi);
  const c = lattice(seed, xi, yi + 1);
  const d = lattice(seed, xi + 1, yi + 1);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

export function fbm2d(seed, x, y, octaves = 3) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2d(seed + i * 101, x * freq, y * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

export function noise1d(seed, x) {
  return noise2d(seed, x, 0.5);
}

// A tiny weighted-table helper with pity timer (rare deer visits, mutations).
export class PityTable {
  constructor(entries, pityAfter = 20) {
    this.entries = entries;
    this.pityAfter = pityAfter;
    this.sinceRare = 0;
  }
  roll(rng) {
    this.sinceRare++;
    const rare = this.entries.filter((e) => e.rare);
    if (this.sinceRare >= this.pityAfter && rare.length) {
      this.sinceRare = 0;
      return rng.pickWeighted(rare);
    }
    const got = rng.pickWeighted(this.entries);
    if (got.rare) this.sinceRare = 0;
    return got;
  }
}

// Rolling hash chain: each link binds previous hash + payload.
export class HashChain {
  constructor(genesis = "sata-andagi-cloud") {
    this.head = hashString(genesis);
    this.length = 0;
    this.links = [];
  }
  append(payload) {
    const body = typeof payload === "string" ? payload : JSON.stringify(payload);
    const link = hashCombine(this.head, hashString(body));
    this.links.push({ index: this.length, prev: toHex(this.head), hash: toHex(link), body });
    this.head = link;
    this.length++;
    return toHex(link);
  }
  verify(links = this.links) {
    let prev = null;
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      if (l.index !== i) return { ok: false, at: i, reason: "index-gap" };
      if (prev !== null && l.prev !== prev) return { ok: false, at: i, reason: "prev-mismatch" };
      const expect = toHex(hashCombine(parseInt(l.prev, 16), hashString(l.body)));
      if (expect !== l.hash) return { ok: false, at: i, reason: "hash-mismatch" };
      prev = l.hash;
    }
    return { ok: true, length: links.length, head: prev };
  }
  static fromLinks(links, genesis) {
    const chain = new HashChain(genesis);
    chain.links = links.map((l) => ({ ...l }));
    chain.length = links.length;
    if (links.length) chain.head = parseInt(links[links.length - 1].hash, 16) >>> 0;
    return chain;
  }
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

export function checksumOf(value) {
  return toHex(crc32(stableStringify(value)));
}
