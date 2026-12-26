export function hashSeed(value) {
  const text = String(value);
  let h1 = 0xdeadbeef ^ text.length;
  let h2 = 0x41c6ce57 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0) * 4294967296 + (h1 >>> 0);
}
export function fnv1a(text, seed = 0x811c9dc5) {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i) & 0xff;
    hash = Math.imul(hash, 0x01000193);
    hash ^= text.charCodeAt(i) >>> 8;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
export function hashHex(text, seed = 0) {
  const a = fnv1a(text, 0x811c9dc5 ^ seed);
  const b = fnv1a(text.split("").reverse().join(""), 0x01000193 ^ seed);
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
export function crc32(text) {
  let crc = 0xffffffff;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    crc = CRC_TABLE[(crc ^ code) & 0xff] ^ (crc >>> 8);
    crc = CRC_TABLE[(crc ^ (code >>> 8)) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export class SeededRng {
  constructor(seed = 1) {
    const hashed = hashSeed(seed);
    this.state = (hashed % 4294967296) >>> 0 || 0x9e3779b9;
    this.state2 = Math.floor(hashed / 4294967296) >>> 0 || 0x85ebca6b;
    this.seed = seed;
    this.draws = 0;
  }
  nextUint32() {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    let y = this.state2;
    y = Math.imul(y ^ (y >>> 15), 2246822507);
    y ^= y >>> 13;
    this.state2 = y >>> 0;
    this.draws++;
    return (this.state ^ this.state2) >>> 0;
  }
  nextFloat() {
    return this.nextUint32() / 4294967296;
  }
  nextInt(min, maxExclusive) {
    if (!Number.isInteger(min) || !Number.isInteger(maxExclusive) || maxExclusive <= min) {
      throw new RangeError(`invalid int range ${min}..${maxExclusive}`);
    }
    const span = maxExclusive - min;
    const limit = Math.floor(4294967296 / span) * span;
    let value = this.nextUint32();
    while (value >= limit) value = this.nextUint32();
    return min + (value % span);
  }
  intInclusive(min, max) {
    return this.nextInt(min, max + 1);
  }
  bool(probability = 0.5) {
    if (probability <= 0) return false;
    if (probability >= 1) return true;
    return this.nextFloat() < probability;
  }
  rangeFloat(min, max) {
    return min + this.nextFloat() * (max - min);
  }
  pick(items) {
    if (!items.length) throw new RangeError("pick from empty array");
    return items[this.nextInt(0, items.length)];
  }
  pickWeighted(items, weights) {
    if (items.length !== weights.length || !items.length) throw new RangeError("weighted pick shape");
    let total = 0;
    for (const w of weights) {
      if (!(w >= 0)) throw new RangeError("negative weight");
      total += w;
    }
    if (total <= 0) throw new RangeError("zero total weight");
    let roll = this.nextFloat() * total;
    for (let i = 0; i < items.length; i++) {
      roll -= weights[i];
      if (roll < 0) return items[i];
    }
    return items[items.length - 1];
  }
  shuffle(items) {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = this.nextInt(0, i + 1);
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }
  sample(items, count) {
    if (count < 0 || count > items.length) throw new RangeError("sample count");
    return this.shuffle(items).slice(0, count);
  }
  exponential(mean) {
    if (!(mean > 0)) throw new RangeError("exponential mean");
    return -Math.log(1 - this.nextFloat()) * mean;
  }
  normal(mean = 0, stddev = 1) {
    let u = 0;
    let v = 0;
    while (u === 0) u = this.nextFloat();
    while (v === 0) v = this.nextFloat();
    const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    return mean + z * stddev;
  }
  fork(label) {
    return new SeededRng(`${this.seed}:${label}:${this.nextUint32()}`);
  }
  id(prefix = "id") {
    const a = this.nextUint32().toString(16).padStart(8, "0");
    const b = this.nextUint32().toString(16).padStart(8, "0");
    return `${prefix}-${a}${b}`;
  }
  snapshotState() {
    return { seed: this.seed, state: this.state, state2: this.state2, draws: this.draws };
  }
  restoreState(snapshot) {
    this.seed = snapshot.seed;
    this.state = snapshot.state >>> 0;
    this.state2 = snapshot.state2 >>> 0;
    this.draws = snapshot.draws;
    return this;
  }
}
export function electionTimeout(rng, min, max) {
  if (!(min > 0) || !(max > min)) throw new RangeError("election timeout bounds");
  return rng.intInclusive(min, max);
}
export function quorumSize(memberCount) {
  if (!Number.isInteger(memberCount) || memberCount < 1) throw new RangeError("member count");
  return Math.floor(memberCount / 2) + 1;
}
export function isQuorum(count, memberCount) {
  return count >= quorumSize(memberCount);
}
export function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value).sort();
  const parts = keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
  return `{${parts.join(",")}}`;
}
export function deepClone(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(deepClone);
  const out = {};
  for (const key of Object.keys(value)) out[key] = deepClone(value[key]);
  return out;
}
export function deepEqual(a, b) {
  return stableStringify(a) === stableStringify(b);
}
