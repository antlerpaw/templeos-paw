import { createHash } from 'node:crypto';

export function splitmix32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x9e3779b9) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    return (z ^ (z >>> 16)) >>> 0;
  };
}

export function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function xorshift32(seed) {
  let state = (seed >>> 0) || 0x2545f491;
  return function next() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

export function fnv1a32(input) {
  const bytes = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function fnv1a64(input) {
  const bytes = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= BigInt(bytes[i]);
    hash = (hash * prime) & mask;
  }
  return hash;
}

export function hashCombine(a, b) {
  let h = (a >>> 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (b >>> 0), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export function seedFromString(text) {
  const digest = createHash('sha256').update(String(text)).digest();
  return digest.readUInt32BE(0) >>> 0;
}

export class DeterministicRng {
  constructor(seed = 1) {
    if (typeof seed === 'string') seed = seedFromString(seed);
    this.seed = seed >>> 0;
    this.state = this.seed || 0x6d2b79f5;
    this.calls = 0;
    this.spareGaussian = null;
  }
  nextUint32() {
    this.calls++;
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
  nextFloat() {
    return this.nextUint32() / 4294967296;
  }
  nextRange(min, max) {
    if (!(max > min)) throw new RangeError('nextRange requires max > min');
    return min + this.nextFloat() * (max - min);
  }
  nextInt(min, maxInclusive) {
    if (maxInclusive < min) throw new RangeError('nextInt requires max >= min');
    const span = maxInclusive - min + 1;
    if (span > 0x100000000) throw new RangeError('nextInt span too large');
    const limit = Math.floor(0x100000000 / span) * span;
    let value = this.nextUint32();
    while (value >= limit) value = this.nextUint32();
    return min + (value % span);
  }
  nextBytes(length) {
    const out = Buffer.alloc(length);
    for (let i = 0; i < length; i += 4) {
      const word = this.nextUint32();
      const remaining = Math.min(4, length - i);
      for (let j = 0; j < remaining; j++) out[i + j] = (word >>> (j * 8)) & 0xff;
    }
    return out;
  }
  chance(probability) {
    if (probability <= 0) return false;
    if (probability >= 1) return true;
    return this.nextFloat() < probability;
  }
  pick(array) {
    if (!array.length) throw new RangeError('pick from empty array');
    return array[this.nextInt(0, array.length - 1)];
  }
  weightedPick(entries) {
    let total = 0;
    for (const entry of entries) total += entry.weight;
    if (total <= 0) throw new RangeError('weightedPick needs positive weights');
    let roll = this.nextFloat() * total;
    for (const entry of entries) {
      roll -= entry.weight;
      if (roll <= 0) return entry.value;
    }
    return entries[entries.length - 1].value;
  }
  shuffle(array) {
    const out = array.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.nextInt(0, i);
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
  gaussian(mean = 0, stdDev = 1) {
    if (this.spareGaussian !== null) {
      const value = this.spareGaussian;
      this.spareGaussian = null;
      return mean + value * stdDev;
    }
    let u = 0;
    let v = 0;
    let s = 0;
    do {
      u = this.nextFloat() * 2 - 1;
      v = this.nextFloat() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const multiplier = Math.sqrt((-2 * Math.log(s)) / s);
    this.spareGaussian = v * multiplier;
    return mean + u * multiplier * stdDev;
  }
  exponential(mean) {
    if (mean <= 0) throw new RangeError('exponential mean must be positive');
    return -Math.log(1 - this.nextFloat()) * mean;
  }
  fork(label) {
    return new DeterministicRng(hashCombine(this.nextUint32(), fnv1a32(String(label))));
  }
  snapshot() {
    return { seed: this.seed, state: this.state, calls: this.calls };
  }
  restore(snapshot) {
    this.seed = snapshot.seed >>> 0;
    this.state = snapshot.state >>> 0;
    this.calls = snapshot.calls | 0;
    this.spareGaussian = null;
    return this;
  }
}

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const ICE_ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/';

export function randomId(rng, length = 16, alphabet = ID_ALPHABET) {
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[rng.nextInt(0, alphabet.length - 1)];
  return out;
}

export function iceUfrag(rng) {
  return randomId(rng, 4, ICE_ALPHABET);
}

export function icePassword(rng) {
  return randomId(rng, 22, ICE_ALPHABET);
}

export function uuidFromRng(rng) {
  const bytes = rng.nextBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function ssrcFromRng(rng) {
  let value = rng.nextUint32();
  if (value === 0) value = 0x01020304;
  return value >>> 0;
}

export function transactionId(rng) {
  return rng.nextBytes(12);
}

export class VirtualClock {
  constructor(startMs = 0) {
    this.nowMs = startMs;
    this.timers = [];
    this.nextTimerId = 1;
  }
  now() {
    return this.nowMs;
  }
  setTimeout(callback, delayMs) {
    const id = this.nextTimerId++;
    const timer = { id, dueMs: this.nowMs + Math.max(0, delayMs), callback, intervalMs: 0, cancelled: false };
    this.insertTimer(timer);
    return id;
  }
  setInterval(callback, intervalMs) {
    const id = this.nextTimerId++;
    const timer = { id, dueMs: this.nowMs + intervalMs, callback, intervalMs, cancelled: false };
    this.insertTimer(timer);
    return id;
  }
  insertTimer(timer) {
    let index = this.timers.length;
    while (index > 0 && this.timers[index - 1].dueMs > timer.dueMs) index--;
    this.timers.splice(index, 0, timer);
  }
  clearTimer(id) {
    for (const timer of this.timers) if (timer.id === id) timer.cancelled = true;
  }
  pendingCount() {
    return this.timers.filter((t) => !t.cancelled).length;
  }
  advance(deltaMs) {
    const target = this.nowMs + deltaMs;
    let guard = 0;
    while (this.timers.length && this.timers[0].dueMs <= target) {
      if (++guard > 100000) throw new Error('virtual clock timer storm');
      const timer = this.timers.shift();
      if (timer.cancelled) continue;
      this.nowMs = timer.dueMs;
      if (timer.intervalMs > 0) {
        timer.dueMs = this.nowMs + timer.intervalMs;
        this.insertTimer(timer);
      }
      timer.callback(this.nowMs);
    }
    this.nowMs = target;
    return this.nowMs;
  }
  advanceTo(timeMs) {
    if (timeMs < this.nowMs) throw new RangeError('virtual clock cannot go backwards');
    return this.advance(timeMs - this.nowMs);
  }
}

export class Emitter {
  constructor() {
    this.handlers = new Map();
  }
  on(event, handler) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event).add(handler);
    return () => this.off(event, handler);
  }
  once(event, handler) {
    const wrapped = (payload) => {
      this.off(event, wrapped);
      handler(payload);
    };
    return this.on(event, wrapped);
  }
  off(event, handler) {
    const set = this.handlers.get(event);
    if (set) set.delete(handler);
  }
  emit(event, payload) {
    const set = this.handlers.get(event);
    if (!set || set.size === 0) return 0;
    let delivered = 0;
    for (const handler of [...set]) {
      handler(payload);
      delivered++;
    }
    return delivered;
  }
  listenerCount(event) {
    const set = this.handlers.get(event);
    return set ? set.size : 0;
  }
  clear() {
    this.handlers.clear();
  }
}

export function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}

export class Ewma {
  constructor(alpha = 0.125, initial = null) {
    this.alpha = alpha;
    this.value = initial;
    this.samples = 0;
  }
  update(sample) {
    this.samples++;
    if (this.value === null) this.value = sample;
    else this.value += this.alpha * (sample - this.value);
    return this.value;
  }
  get() {
    return this.value === null ? 0 : this.value;
  }
  reset(initial = null) {
    this.value = initial;
    this.samples = 0;
  }
}
