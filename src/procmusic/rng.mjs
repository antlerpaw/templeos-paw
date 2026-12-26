export function hashSeed(seed) {
  const text = String(seed ?? "templeos-paw");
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
export function seedToUint32(seed) {
  if (typeof seed === "number" && Number.isFinite(seed)) return seed >>> 0;
  const hashed = hashSeed(seed);
  return (hashed % 4294967296) >>> 0;
}
export class SeededRng {
  constructor(seed = 1) {
    this.seed = seed;
    this.state = seedToUint32(seed) || 0x9e3779b9;
    this.calls = 0;
  }
  nextUint32() {
    let x = this.state >>> 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    this.calls++;
    return this.state;
  }
  next() {
    return this.nextUint32() / 4294967296;
  }
  float(min = 0, max = 1) {
    if (!(max > min)) throw new RangeError("float max must exceed min");
    return min + this.next() * (max - min);
  }
  int(min, max) {
    if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) {
      throw new RangeError("int bounds must be ordered integers");
    }
    return min + Math.floor(this.next() * (max - min + 1));
  }
  bool(probability = 0.5) {
    if (probability < 0 || probability > 1) throw new RangeError("probability out of range");
    return this.next() < probability;
  }
  sign() {
    return this.bool() ? 1 : -1;
  }
  pick(items) {
    if (!Array.isArray(items) || items.length === 0) throw new RangeError("pick needs items");
    return items[Math.floor(this.next() * items.length)];
  }
  pickIndex(length) {
    if (!Number.isInteger(length) || length <= 0) throw new RangeError("length must be positive");
    return Math.floor(this.next() * length);
  }
  weighted(items, weights) {
    if (!items?.length || items.length !== weights?.length) throw new RangeError("weighted length mismatch");
    let total = 0;
    for (const weight of weights) {
      if (!Number.isFinite(weight) || weight < 0) throw new RangeError("bad weight");
      total += weight;
    }
    if (total <= 0) throw new RangeError("weights must sum positive");
    let roll = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      roll -= weights[i];
      if (roll < 0) return items[i];
    }
    return items[items.length - 1];
  }
  weightedIndex(weights) {
    return this.weighted(weights.map((_, i) => i), weights);
  }
  shuffle(items) {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.pickIndex(i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
  sample(items, count) {
    if (count < 0 || count > items.length) throw new RangeError("sample count out of range");
    return this.shuffle(items).slice(0, count);
  }
  gaussian(mean = 0, deviation = 1) {
    let u = 0;
    let v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    return mean + z * deviation;
  }
  clampGaussian(mean, deviation, min, max) {
    return Math.max(min, Math.min(max, this.gaussian(mean, deviation)));
  }
  fork(label = "") {
    return new SeededRng(`${String(this.seed)}:${label}:${this.nextUint32()}`);
  }
  clone() {
    const copy = new SeededRng(this.seed);
    copy.state = this.state;
    copy.calls = this.calls;
    return copy;
  }
  snapshot() {
    return { seed: this.seed, state: this.state, calls: this.calls };
  }
  static restore(snapshot) {
    const rng = new SeededRng(snapshot.seed);
    rng.state = snapshot.state >>> 0;
    rng.calls = snapshot.calls | 0;
    return rng;
  }
}
export function createRng(seed) {
  return new SeededRng(seed);
}
export function deterministicShuffle(items, seed) {
  return createRng(seed).shuffle(items);
}
export function weightedChoice(rng, entries) {
  return rng.weighted(entries.map((e) => e.value), entries.map((e) => e.weight));
}
export function normalizeWeights(weights) {
  const total = weights.reduce((a, b) => a + Math.max(0, b), 0);
  if (total <= 0) return weights.map(() => 1 / weights.length);
  return weights.map((w) => Math.max(0, w) / total);
}
export function smoothWeights(weights, temperature = 1) {
  if (temperature <= 0) throw new RangeError("temperature must be positive");
  const powered = weights.map((w) => Math.pow(Math.max(0, w), 1 / temperature));
  return normalizeWeights(powered);
}
export function cumulative(weights) {
  const out = [];
  let sum = 0;
  for (const weight of normalizeWeights(weights)) {
    sum += weight;
    out.push(sum);
  }
  if (out.length) out[out.length - 1] = 1;
  return out;
}
export function rngSequence(seed, count) {
  const rng = createRng(seed);
  return Array.from({ length: count }, () => rng.next());
}
export function rngIntSequence(seed, count, min, max) {
  const rng = createRng(seed);
  return Array.from({ length: count }, () => rng.int(min, max));
}
export function jitter(rng, value, amount) {
  return value + rng.float(-amount, amount);
}
export function probabilityGate(rng, density, position = 0) {
  const wave = 0.85 + 0.15 * Math.sin(position * Math.PI * 2);
  return rng.next() < Math.max(0, Math.min(1, density * wave));
}
export function deriveSeed(base, ...parts) {
  return `${String(base)}|${parts.map(String).join("|")}`;
}
export function seedFingerprint(seed) {
  return seedToUint32(seed).toString(16).padStart(8, "0");
}
