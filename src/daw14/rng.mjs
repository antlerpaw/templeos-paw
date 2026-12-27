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

export function seedFrom(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.floor(Math.abs(value)) >>> 0;
  }
  if (typeof value === 'string') {
    return Math.floor(hashString(value) % 4294967296) >>> 0;
  }
  if (value === undefined || value === null) {
    return 0x9e3779b9;
  }
  return seedFrom(String(value));
}

export class Rng {
  constructor(seed = 1) {
    this.state = seedFrom(seed) || 0x9e3779b9;
    this.spareGaussian = null;
    this.draws = 0;
  }

  nextUint32() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    this.draws++;
    return (t ^ (t >>> 14)) >>> 0;
  }

  next() {
    return this.nextUint32() / 4294967296;
  }

  range(min, max) {
    return min + this.next() * (max - min);
  }

  int(min, maxInclusive) {
    const lo = Math.ceil(min);
    const hi = Math.floor(maxInclusive);
    if (hi < lo) {
      throw new RangeError(`empty integer range ${min}..${maxInclusive}`);
    }
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }

  sign() {
    return this.next() < 0.5 ? -1 : 1;
  }

  bool(probability = 0.5) {
    return this.next() < probability;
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
      u = this.next() * 2 - 1;
      v = this.next() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const mul = Math.sqrt((-2 * Math.log(s)) / s);
    this.spareGaussian = v * mul;
    return mean + u * mul * stdDev;
  }

  gaussianClamped(mean, stdDev, limitSigma = 3) {
    const raw = this.gaussian(0, 1);
    const clamped = Math.max(-limitSigma, Math.min(limitSigma, raw));
    return mean + clamped * stdDev;
  }

  exponential(mean) {
    if (!(mean > 0)) {
      throw new RangeError('exponential mean must be positive');
    }
    return -mean * Math.log(1 - this.next());
  }

  pick(array) {
    if (!array || array.length === 0) {
      throw new RangeError('cannot pick from an empty array');
    }
    return array[Math.floor(this.next() * array.length)];
  }

  weightedPick(entries) {
    let total = 0;
    for (const entry of entries) {
      if (!(entry.weight >= 0)) {
        throw new RangeError('weights must be non-negative');
      }
      total += entry.weight;
    }
    if (!(total > 0)) {
      throw new RangeError('weights must sum to a positive value');
    }
    let r = this.next() * total;
    for (const entry of entries) {
      r -= entry.weight;
      if (r <= 0) {
        return entry.value;
      }
    }
    return entries[entries.length - 1].value;
  }

  shuffle(array) {
    const out = array.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  fork(label) {
    const childSeed = seedFrom(`${this.state}:${label}:${this.draws}`);
    return new Rng(childSeed);
  }

  clone() {
    const copy = new Rng(this.state);
    copy.spareGaussian = this.spareGaussian;
    copy.draws = this.draws;
    return copy;
  }
}

export class PinkNoise {
  constructor(seed = 1) {
    this.rng = new Rng(seed);
    this.b0 = 0;
    this.b1 = 0;
    this.b2 = 0;
    this.b3 = 0;
    this.b4 = 0;
    this.b5 = 0;
    this.b6 = 0;
  }

  next() {
    const white = this.rng.next() * 2 - 1;
    this.b0 = 0.99886 * this.b0 + white * 0.0555179;
    this.b1 = 0.99332 * this.b1 + white * 0.0750759;
    this.b2 = 0.969 * this.b2 + white * 0.153852;
    this.b3 = 0.8665 * this.b3 + white * 0.3104856;
    this.b4 = 0.55 * this.b4 + white * 0.5329522;
    this.b5 = -0.7616 * this.b5 - white * 0.016898;
    const pink = this.b0 + this.b1 + this.b2 + this.b3 + this.b4 + this.b5 + this.b6 + white * 0.5362;
    this.b6 = white * 0.115926;
    return pink * 0.11;
  }

  fill(buffer, gain = 1) {
    for (let i = 0; i < buffer.length; i++) {
      buffer[i] = this.next() * gain;
    }
    return buffer;
  }
}

export class BrownNoise {
  constructor(seed = 1, leak = 0.02) {
    this.rng = new Rng(seed);
    this.leak = leak;
    this.value = 0;
  }

  next() {
    const white = this.rng.next() * 2 - 1;
    this.value = (this.value + this.leak * white) / (1 + this.leak);
    return this.value * 3.5;
  }
}

export class SmoothedRandom {
  constructor(seed = 1, coefficient = 0.98) {
    this.rng = new Rng(seed);
    this.coefficient = coefficient;
    this.value = 0;
  }

  next() {
    const target = this.rng.next() * 2 - 1;
    this.value = this.coefficient * this.value + (1 - this.coefficient) * target;
    const norm = Math.sqrt(1 - this.coefficient * this.coefficient);
    return this.value / Math.max(norm, 1e-6);
  }

  setCoefficient(coefficient) {
    this.coefficient = Math.max(0, Math.min(0.99999, coefficient));
  }
}
