import { createHash, randomBytes } from "node:crypto";
export function nowMs() { return Date.now(); }
export function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
export function isIntString(s) { return /^-?(0|[1-9]\d*)$/.test(String(s).trim()); }
export function parseIntStrict(s) {
  const str = String(s).trim();
  if (!/^-?\d+$/.test(str)) return null;
  const n = Number(str);
  if (!Number.isSafeInteger(n)) return null;
  return n;
}
export function parseFloatStrict(s) {
  const str = String(s).trim().toLowerCase();
  if (str === "inf" || str === "+inf" || str === "infinity") return Infinity;
  if (str === "-inf" || str === "-infinity") return -Infinity;
  if (str === "nan") return NaN;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(str)) return null;
  const n = Number(str);
  return Number.isNaN(n) ? null : n;
}
export function formatFloat(n) {
  if (Number.isNaN(n)) return "nan";
  if (n === Infinity) return "inf";
  if (n === -Infinity) return "-inf";
  if (Number.isInteger(n) && Math.abs(n) < 1e17) return String(n);
  return String(parseFloat(n.toPrecision(17)));
}
export function compareStrings(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
export function compareBytes(a, b) {
  const ba = Buffer.from(String(a), "utf8");
  const bb = Buffer.from(String(b), "utf8");
  return Buffer.compare(ba, bb);
}
export class Rng {
  constructor(seed = 0x9e3779b9) { this.state = (seed >>> 0) || 0x2545f491; }
  nextUint() {
    let x = this.state;
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    this.state = x >>> 0;
    return this.state;
  }
  nextFloat() { return this.nextUint() / 4294967296; }
  nextInt(maxExclusive) {
    if (maxExclusive <= 0) return 0;
    return this.nextUint() % maxExclusive;
  }
  range(lo, hiInclusive) { return lo + this.nextInt(hiInclusive - lo + 1); }
  pick(arr) { return arr.length ? arr[this.nextInt(arr.length)] : undefined; }
  shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = this.nextInt(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  sample(arr, k) {
    if (k >= arr.length) return this.shuffle(arr);
    const idx = new Set();
    while (idx.size < k) idx.add(this.nextInt(arr.length));
    return [...idx].map((i) => arr[i]);
  }
}
export const defaultRng = new Rng((Date.now() ^ process.pid) >>> 0);
export function randomId(bytes = 20) { return randomBytes(bytes).toString("hex"); }
export function sha1Hex(data) { return createHash("sha1").update(String(data)).digest("hex"); }
export function sha256Hex(data) { return createHash("sha256").update(String(data)).digest("hex"); }
const CRC16_TABLE = buildCrc16Table();
function buildCrc16Table() {
  const table = new Uint16Array(256);
  for (let i = 0; i < 256; i++) {
    let crc = i << 8;
    for (let j = 0; j < 8; j++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    table[i] = crc;
  }
  return table;
}
export function crc16(data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), "utf8");
  let crc = 0;
  for (let i = 0; i < buf.length; i++) {
    crc = (((crc << 8) & 0xffff) ^ CRC16_TABLE[((crc >> 8) ^ buf[i]) & 0xff]) & 0xffff;
  }
  return crc;
}
const CRC32_TABLE = buildCrc32Table();
function buildCrc32Table() {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
}
export function crc32(data, init = 0) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), "utf8");
  let crc = (init ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buf.length; i++) crc = (CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  return (crc ^ 0xffffffff) >>> 0;
}
export function fnv1a(data, seed = 0x811c9dc5) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), "utf8");
  let h = seed >>> 0;
  for (let i = 0; i < buf.length; i++) {
    h ^= buf[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
export function murmur3(data, seed = 0) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), "utf8");
  let h = seed >>> 0;
  const c1 = 0xcc9e2d51;
  const c2 = 0x1b873593;
  const blocks = Math.floor(buf.length / 4);
  for (let i = 0; i < blocks; i++) {
    let k = buf.readUInt32LE(i * 4);
    k = Math.imul(k, c1);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, c2);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) >>> 0;
  }
  let k = 0;
  const tail = buf.length & 3;
  const base = blocks * 4;
  if (tail === 3) k ^= buf[base + 2] << 16;
  if (tail >= 2) k ^= buf[base + 1] << 8;
  if (tail >= 1) {
    k ^= buf[base];
    k = Math.imul(k, c1);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, c2);
    h ^= k;
  }
  h ^= buf.length;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
export function extractHashTag(key) {
  const s = String(key);
  const open = s.indexOf("{");
  if (open === -1) return s;
  const close = s.indexOf("}", open + 1);
  if (close === -1 || close === open + 1) return s;
  return s.slice(open + 1, close);
}
export function keySlot(key) { return crc16(extractHashTag(key)) % 16384; }
export function globMatch(pattern, str) {
  const p = String(pattern);
  const s = String(str);
  let pi = 0;
  let si = 0;
  let starP = -1;
  let starS = 0;
  while (si < s.length) {
    if (pi < p.length) {
      const pc = p[pi];
      if (pc === "*") { starP = pi++; starS = si; continue; }
      if (pc === "?") { pi++; si++; continue; }
      if (pc === "\\" && pi + 1 < p.length) {
        if (p[pi + 1] === s[si]) { pi += 2; si++; continue; }
      } else if (pc === "[") {
        const cls = parseCharClass(p, pi);
        if (cls) {
          if (cls.test(s[si])) { pi = cls.next; si++; continue; }
        } else if (pc === s[si]) { pi++; si++; continue; }
      } else if (pc === s[si]) { pi++; si++; continue; }
    }
    if (starP !== -1) { pi = starP + 1; si = ++starS; continue; }
    return false;
  }
  while (pi < p.length && p[pi] === "*") pi++;
  return pi === p.length;
}
function parseCharClass(p, start) {
  let i = start + 1;
  let negate = false;
  if (p[i] === "^") { negate = true; i++; }
  const ranges = [];
  let first = true;
  while (i < p.length && (p[i] !== "]" || first)) {
    first = false;
    if (p[i] === "\\" && i + 1 < p.length) i++;
    const lo = p[i];
    if (p[i + 1] === "-" && i + 2 < p.length && p[i + 2] !== "]") {
      ranges.push([lo, p[i + 2]]);
      i += 3;
    } else {
      ranges.push([lo, lo]);
      i++;
    }
  }
  if (i >= p.length) return null;
  return {
    next: i + 1,
    test(ch) {
      let inside = false;
      for (const [lo, hi] of ranges) if (ch >= lo && ch <= hi) inside = true;
      return negate ? !inside : inside;
    },
  };
}
export function lowerBound(arr, target, cmp = compareStrings) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cmp(arr[mid], target) < 0) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
export function upperBound(arr, target, cmp = compareStrings) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cmp(arr[mid], target) <= 0) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
export function binarySearch(arr, target, cmp = compareStrings) {
  const i = lowerBound(arr, target, cmp);
  return i < arr.length && cmp(arr[i], target) === 0 ? i : -1;
}
export function normalizeRange(len, start, stop) {
  let s = start < 0 ? len + start : start;
  let e = stop < 0 ? len + stop : stop;
  if (s < 0) s = 0;
  if (e >= len) e = len - 1;
  if (len === 0 || s > e || s >= len) return null;
  return [s, e];
}
export function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}
export function closestMatch(word, candidates, maxDist = 3) {
  let best = null;
  let bestDist = Infinity;
  for (const c of candidates) {
    const d = levenshtein(String(word).toLowerCase(), String(c).toLowerCase());
    if (d < bestDist) { bestDist = d; best = c; }
  }
  return bestDist <= maxDist ? best : null;
}
export function estimateStringBytes(s) { return 24 + Buffer.byteLength(String(s), "utf8"); }
export function humanBytes(n) {
  if (n < 1024) return `${n}B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n;
  let u = -1;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u++; }
  return `${v.toFixed(2)}${units[u]}`;
}
export function parseMemorySize(s) {
  const m = /^(\d+(?:\.\d+)?)\s*([kmgt]?b?)?$/i.exec(String(s).trim());
  if (!m) return null;
  const mult = { "": 1, b: 1, k: 1000, kb: 1024, m: 1000 ** 2, mb: 1024 ** 2, g: 1000 ** 3, gb: 1024 ** 3, t: 1000 ** 4, tb: 1024 ** 4 };
  const suffix = (m[2] || "").toLowerCase();
  if (!(suffix in mult)) return null;
  return Math.floor(parseFloat(m[1]) * mult[suffix]);
}
export class Histogram {
  constructor(buckets = [10, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 50000, 100000]) {
    this.bounds = buckets;
    this.counts = new Array(buckets.length + 1).fill(0);
    this.total = 0;
    this.sum = 0;
    this.min = Infinity;
    this.max = 0;
  }
  record(v) {
    this.total++;
    this.sum += v;
    if (v < this.min) this.min = v;
    if (v > this.max) this.max = v;
    let i = 0;
    while (i < this.bounds.length && v > this.bounds[i]) i++;
    this.counts[i]++;
  }
  percentile(p) {
    if (this.total === 0) return 0;
    const target = Math.ceil((p / 100) * this.total);
    let acc = 0;
    for (let i = 0; i < this.counts.length; i++) {
      acc += this.counts[i];
      if (acc >= target) return i < this.bounds.length ? this.bounds[i] : this.max;
    }
    return this.max;
  }
  summary() {
    return {
      count: this.total,
      sum: this.sum,
      avg: this.total ? this.sum / this.total : 0,
      min: this.total ? this.min : 0,
      max: this.max,
      p50: this.percentile(50),
      p95: this.percentile(95),
      p99: this.percentile(99),
    };
  }
  reset() {
    this.counts.fill(0);
    this.total = 0;
    this.sum = 0;
    this.min = Infinity;
    this.max = 0;
  }
}
export class RingBuffer {
  constructor(capacity) {
    this.capacity = Math.max(1, capacity);
    this.items = new Array(this.capacity);
    this.head = 0;
    this.size = 0;
  }
  push(item) {
    const idx = (this.head + this.size) % this.capacity;
    const evicted = this.size === this.capacity ? this.items[this.head] : undefined;
    this.items[idx] = item;
    if (this.size === this.capacity) this.head = (this.head + 1) % this.capacity;
    else this.size++;
    return evicted;
  }
  toArray() {
    const out = [];
    for (let i = 0; i < this.size; i++) out.push(this.items[(this.head + i) % this.capacity]);
    return out;
  }
  clear() { this.head = 0; this.size = 0; this.items.fill(undefined); }
  get length() { return this.size; }
}
export function weightedSample(items, weightFn, rng = defaultRng) {
  let total = 0;
  for (const it of items) total += Math.max(0, weightFn(it));
  if (total <= 0) return items.length ? rng.pick(items) : undefined;
  let r = rng.nextFloat() * total;
  for (const it of items) {
    r -= Math.max(0, weightFn(it));
    if (r <= 0) return it;
  }
  return items[items.length - 1];
}
export function chunkArray(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
export function parseRangeSpec(spec, isScore = true) {
  const s = String(spec).trim();
  let exclusive = false;
  let body = s;
  if (body.startsWith("(")) { exclusive = true; body = body.slice(1); }
  if (isScore) {
    const v = parseFloatStrict(body);
    if (v === null || Number.isNaN(v)) return null;
    return { value: v, exclusive };
  }
  if (body === "-") return { value: null, exclusive: false, minusInf: true };
  if (body === "+") return { value: null, exclusive: false, plusInf: true };
  if (body.startsWith("[")) return { value: body.slice(1), exclusive: false };
  if (exclusive) return { value: body, exclusive: true };
  return null;
}
export function inScoreRange(score, min, max) {
  if (min.exclusive ? score <= min.value : score < min.value) return false;
  if (max.exclusive ? score >= max.value : score > max.value) return false;
  return true;
}
export function inLexRange(member, min, max) {
  if (!min.minusInf) {
    const c = compareStrings(member, min.value);
    if (min.exclusive ? c <= 0 : c < 0) return false;
  }
  if (!max.plusInf) {
    const c = compareStrings(member, max.value);
    if (max.exclusive ? c >= 0 : c > 0) return false;
  }
  return true;
}
export function encodeVarint(n) {
  const bytes = [];
  let v = BigInt(n);
  if (v < 0n) throw new RangeError("varint negative");
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) b |= 0x80;
    bytes.push(b);
  } while (v > 0n);
  return Buffer.from(bytes);
}
export function decodeVarint(buf, offset) {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  for (;;) {
    if (pos >= buf.length) throw new Error("truncated varint");
    const b = buf[pos++];
    result |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) break;
    shift += 7n;
    if (shift > 63n) throw new Error("varint too long");
  }
  return { value: result, next: pos };
}
export function escapeGlob(s) { return String(s).replace(/([*?[\]\\])/g, "\\$1"); }
export function uptimeSeconds(startMs, atMs = Date.now()) {
  return Math.max(0, Math.floor((atMs - startMs) / 1000));
}
