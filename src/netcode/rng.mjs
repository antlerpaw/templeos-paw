// Deterministic integer PRNG + hashing. No Math.random anywhere in netcode:
// every peer with the same seed must produce bit-identical streams.

export function hashString(str) {
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0) * 4294967296 + (h1 >>> 0);
}

export function seedFromString(str) {
  const h = hashString(String(str));
  return (h % 4294967296) >>> 0 || 0x9e3779b9;
}

export function splitmix32(state) {
  let z = (state + 0x9e3779b9) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
  return { state: z >>> 0, value: (z ^ (z >>> 16)) >>> 0 };
}

// xoshiro128** over four uint32 words; state is a plain [a,b,c,d] array so it
// can live inside the sim state, be serialized, snapshotted and rolled back.
export function createRngState(seed) {
  let s = (seed >>> 0) || 0x9e3779b9;
  const out = [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) {
    const r = splitmix32(s);
    s = r.state;
    out[i] = r.value || (0x2545f491 + i) >>> 0;
  }
  return out;
}

function rotl(x, k) {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

export function rngNextUint32(state) {
  const result = Math.imul(rotl(Math.imul(state[1], 5) >>> 0, 7), 9) >>> 0;
  const t = (state[1] << 9) >>> 0;
  state[2] = (state[2] ^ state[0]) >>> 0;
  state[3] = (state[3] ^ state[1]) >>> 0;
  state[1] = (state[1] ^ state[2]) >>> 0;
  state[0] = (state[0] ^ state[3]) >>> 0;
  state[2] = (state[2] ^ t) >>> 0;
  state[3] = rotl(state[3], 11);
  return result;
}

// Uniform integer in [0, bound) via rejection sampling (no modulo bias,
// and rejection count is itself deterministic across peers).
export function rngNextInt(state, bound) {
  if (!Number.isInteger(bound) || bound <= 0) throw new RangeError(`rng bound must be positive int, got ${bound}`);
  if (bound === 1) return 0;
  const limit = Math.floor(4294967296 / bound) * bound;
  let x = rngNextUint32(state);
  while (x >= limit) x = rngNextUint32(state);
  return x % bound;
}

export function rngRange(state, min, maxInclusive) {
  if (maxInclusive < min) throw new RangeError('rngRange: max < min');
  return min + rngNextInt(state, maxInclusive - min + 1);
}

export function rngChance(state, numerator, denominator) {
  return rngNextInt(state, denominator) < numerator;
}

export function rngPick(state, array) {
  if (!array.length) throw new RangeError('rngPick: empty array');
  return array[rngNextInt(state, array.length)];
}

// Fisher-Yates in place, driven only by the supplied state.
export function rngShuffle(state, array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = rngNextInt(state, i + 1);
    const tmp = array[i];
    array[i] = array[j];
    array[j] = tmp;
  }
  return array;
}

export function cloneRngState(state) {
  return [state[0] >>> 0, state[1] >>> 0, state[2] >>> 0, state[3] >>> 0];
}

export function rngStateEquals(a, b) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

// FNV-1a 32-bit, incremental so checksum code can feed fields one by one.
export class FnvaHasher {
  constructor(seed = 0x811c9dc5) {
    this.h = seed >>> 0;
  }
  byte(b) {
    this.h = Math.imul(this.h ^ (b & 0xff), 0x01000193) >>> 0;
    return this;
  }
  bytes(buf) {
    for (let i = 0; i < buf.length; i++) this.byte(buf[i]);
    return this;
  }
  uint32(v) {
    const x = v >>> 0;
    this.byte(x);
    this.byte(x >>> 8);
    this.byte(x >>> 16);
    this.byte(x >>> 24);
    return this;
  }
  int32(v) {
    return this.uint32(v | 0);
  }
  bool(v) {
    return this.byte(v ? 1 : 0);
  }
  string(str) {
    this.uint32(str.length);
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      this.byte(c);
      this.byte(c >>> 8);
    }
    return this;
  }
  digest() {
    // Final avalanche so single-field differences spread across all bits.
    let h = this.h >>> 0;
    h ^= h >>> 16;
    h = Math.imul(h, 0x7feb352d);
    h ^= h >>> 15;
    h = Math.imul(h, 0x846ca68b);
    h ^= h >>> 16;
    return h >>> 0;
  }
}

export function fnv1a(buf, seed = 0x811c9dc5) {
  return new FnvaHasher(seed).bytes(buf).digest();
}

// Mix two checksums into one (order-sensitive), for frame-chain checksums.
export function mixChecksum(a, b) {
  let h = (a >>> 0) ^ Math.imul(b >>> 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export function checksumToHex(v) {
  return (v >>> 0).toString(16).padStart(8, '0');
}
