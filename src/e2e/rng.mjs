export function hashSeed(input) {
  const text = String(input ?? "templeos-paw");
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
export class SeededRng {
  constructor(seed = 1) {
    const hashed = typeof seed === "number" && Number.isFinite(seed) ? Math.floor(Math.abs(seed)) : hashSeed(seed);
    this.state = (hashed % 4294967296) >>> 0;
    if (this.state === 0) this.state = 0x9e3779b9;
    this.seedLabel = String(seed);
    this.draws = 0;
  }
  nextUint32() {
    let x = this.state >>> 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    this.draws += 1;
    return this.state;
  }
  nextFloat() {
    return this.nextUint32() / 4294967296;
  }
  nextRange(min, max) {
    if (!(max > min)) throw new RangeError(`nextRange requires max>min, got ${min}..${max}`);
    return min + this.nextFloat() * (max - min);
  }
  nextInt(min, maxInclusive) {
    const lo = Math.ceil(min);
    const hi = Math.floor(maxInclusive);
    if (hi < lo) throw new RangeError(`nextInt empty range ${min}..${maxInclusive}`);
    const span = hi - lo + 1;
    if (span > 4294967296) throw new RangeError("nextInt span exceeds 2^32");
    const limit = Math.floor(4294967296 / span) * span;
    let draw = this.nextUint32();
    while (draw >= limit) draw = this.nextUint32();
    return lo + (draw % span);
  }
  nextBool(probability = 0.5) {
    if (probability < 0 || probability > 1) throw new RangeError("probability outside [0,1]");
    return this.nextFloat() < probability;
  }
  pick(items) {
    if (!Array.isArray(items) || items.length === 0) throw new TypeError("pick needs a non-empty array");
    return items[this.nextInt(0, items.length - 1)];
  }
  weightedPick(entries) {
    if (!Array.isArray(entries) || entries.length === 0) throw new TypeError("weightedPick needs entries");
    let total = 0;
    for (const entry of entries) {
      const weight = Array.isArray(entry) ? entry[1] : entry.weight;
      if (!(weight > 0)) throw new RangeError("weights must be positive");
      total += weight;
    }
    let cursor = this.nextFloat() * total;
    for (const entry of entries) {
      const value = Array.isArray(entry) ? entry[0] : entry.value;
      const weight = Array.isArray(entry) ? entry[1] : entry.weight;
      cursor -= weight;
      if (cursor < 0) return value;
    }
    const last = entries[entries.length - 1];
    return Array.isArray(last) ? last[0] : last.value;
  }
  shuffle(items) {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = this.nextInt(0, i);
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }
  sample(items, count) {
    if (count < 0) throw new RangeError("sample count negative");
    return this.shuffle(items).slice(0, Math.min(count, items.length));
  }
  bytes(length) {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) out[i] = this.nextInt(0, 255);
    return out;
  }
  fork(label = "") {
    const childSeed = (this.nextUint32() ^ hashSeed(label)) >>> 0;
    return new SeededRng(childSeed === 0 ? 1 : childSeed);
  }
  snapshot() {
    return { seedLabel: this.seedLabel, state: this.state, draws: this.draws };
  }
  restore(snapshot) {
    if (!snapshot || typeof snapshot.state !== "number") throw new TypeError("invalid rng snapshot");
    this.state = snapshot.state >>> 0;
    this.draws = snapshot.draws ?? 0;
    return this;
  }
  static fromSnapshot(snapshot) {
    const rng = new SeededRng(snapshot?.seedLabel ?? 1);
    return rng.restore(snapshot);
  }
}
export function rngSequence(seed, count, mapper = (rng) => rng.nextFloat()) {
  const rng = new SeededRng(seed);
  const values = [];
  for (let i = 0; i < count; i++) values.push(mapper(rng, i));
  return values;
}
export class VirtualClock {
  constructor(startMs = 0) {
    this.nowMs = startMs;
    this.timers = [];
    this.nextTimerId = 1;
    this.tickCount = 0;
  }
  now() {
    return this.nowMs;
  }
  setTimeout(callback, delayMs = 0) {
    if (typeof callback !== "function") throw new TypeError("timer callback must be a function");
    const timer = { id: this.nextTimerId++, at: this.nowMs + Math.max(0, delayMs), callback, interval: 0, cancelled: false };
    this.timers.push(timer);
    return timer.id;
  }
  setInterval(callback, intervalMs) {
    if (!(intervalMs > 0)) throw new RangeError("interval must be positive");
    const timer = { id: this.nextTimerId++, at: this.nowMs + intervalMs, callback, interval: intervalMs, cancelled: false };
    this.timers.push(timer);
    return timer.id;
  }
  clearTimeout(id) {
    const timer = this.timers.find((candidate) => candidate.id === id);
    if (timer) timer.cancelled = true;
    return Boolean(timer);
  }
  clearInterval(id) {
    return this.clearTimeout(id);
  }
  pendingCount() {
    return this.timers.filter((timer) => !timer.cancelled).length;
  }
  advance(deltaMs) {
    if (deltaMs < 0) throw new RangeError("virtual clock cannot go backwards");
    const target = this.nowMs + deltaMs;
    let fired = 0;
    for (;;) {
      const due = this.timers
        .filter((timer) => !timer.cancelled && timer.at <= target)
        .sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;
      this.nowMs = due.at;
      if (due.interval > 0) due.at += due.interval;
      else due.cancelled = true;
      fired += 1;
      due.callback(this.nowMs);
      if (fired > 100000) throw new Error("virtual clock runaway: >100000 timers in one advance");
    }
    this.nowMs = target;
    this.tickCount += 1;
    this.timers = this.timers.filter((timer) => !timer.cancelled);
    return fired;
  }
  advanceToNext() {
    const upcoming = this.timers.filter((timer) => !timer.cancelled).sort((a, b) => a.at - b.at);
    if (upcoming.length === 0) return false;
    this.advance(Math.max(0, upcoming[0].at - this.nowMs));
    return true;
  }
  runAll(maxAdvanceMs = 86400000) {
    const start = this.nowMs;
    let rounds = 0;
    while (this.pendingCount() > 0 && this.nowMs - start <= maxAdvanceMs) {
      this.advanceToNext();
      rounds += 1;
      if (rounds > 10000) throw new Error("virtual clock runAll exceeded round budget");
    }
    return rounds;
  }
  iso() {
    return new Date(this.nowMs).toISOString();
  }
}
export function stableStringify(value, seen = new WeakSet()) {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "number") {
    if (Number.isNaN(value)) return "NaN";
    if (value === Infinity) return "Infinity";
    if (value === -Infinity) return "-Infinity";
    if (Object.is(value, -0)) return "-0";
    return String(value);
  }
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return String(value);
  if (typeof value === "function") return `[Function ${value.name || "anonymous"}]`;
  if (typeof value === "symbol") return value.toString();
  if (value instanceof Date) return `Date(${value.toISOString()})`;
  if (value instanceof RegExp) return String(value);
  if (value instanceof Uint8Array) return `Uint8Array[${[...value].join(",")}]`;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  try {
    if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item, seen)).join(",")}]`;
    if (value instanceof Map) {
      const entries = [...value.entries()].map(([k, v]) => `${stableStringify(k, seen)}=>${stableStringify(v, seen)}`);
      entries.sort();
      return `Map{${entries.join(",")}}`;
    }
    if (value instanceof Set) {
      const items = [...value.values()].map((item) => stableStringify(item, seen));
      items.sort();
      return `Set{${items.join(",")}}`;
    }
    if (value instanceof Error) return `${value.name}(${JSON.stringify(value.message)})`;
    const keys = Object.keys(value).sort();
    const parts = keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key], seen)}`);
    return `{${parts.join(",")}}`;
  } finally {
    seen.delete(value);
  }
}
export function deepEqual(a, b, seen = new Map()) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return false;
  if (typeof a !== "object") return false;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (a instanceof RegExp && b instanceof RegExp) return String(a) === String(b);
  if (a instanceof Uint8Array && b instanceof Uint8Array) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (seen.get(a) === b) return true;
  seen.set(a, b);
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i], seen)) return false;
    return true;
  }
  if (a instanceof Map && b instanceof Map) {
    if (a.size !== b.size) return false;
    for (const [key, value] of a) {
      if (!b.has(key) || !deepEqual(value, b.get(key), seen)) return false;
    }
    return true;
  }
  if (a instanceof Set && b instanceof Set) {
    if (a.size !== b.size) return false;
    for (const value of a) if (!b.has(value)) return false;
    return true;
  }
  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  if (!deepEqual(keysA, keysB, new Map())) return false;
  for (const key of keysA) if (!deepEqual(a[key], b[key], seen)) return false;
  return true;
}
export function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
