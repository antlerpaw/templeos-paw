export function hashString(text) {
  let hash = 0x811c9dc5;
  const value = String(text);
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
    hash ^= hash >>> 13;
    hash = Math.imul(hash, 0x5bd1e995);
    hash ^= hash >>> 15;
  }
  return hash >>> 0;
}
export function hashSeed(seed) {
  if (typeof seed === "number" && Number.isFinite(seed)) {
    return (Math.floor(Math.abs(seed)) >>> 0) || 0x9e3779b9;
  }
  if (typeof seed === "string" && seed.length > 0) {
    return hashString(seed) || 0x9e3779b9;
  }
  return 0x9e3779b9;
}
export class SeededRng {
  constructor(seed = 1) {
    this.state = hashSeed(seed);
    this.seedLabel = String(seed);
    this.calls = 0;
  }
  nextUint() {
    let value = this.state >>> 0;
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    this.state = value >>> 0;
    this.calls += 1;
    return this.state;
  }
  next() {
    return this.nextUint() / 4294967296;
  }
  range(min, max) {
    if (!(max > min)) {
      throw new RangeError("range requires max greater than min");
    }
    return min + this.next() * (max - min);
  }
  int(min, maxInclusive) {
    if (maxInclusive < min) {
      throw new RangeError("int requires maxInclusive at least min");
    }
    const span = maxInclusive - min + 1;
    return min + Math.floor(this.next() * span);
  }
  chance(probability) {
    if (probability <= 0) {
      return false;
    }
    if (probability >= 1) {
      return true;
    }
    return this.next() < probability;
  }
  sign() {
    return this.next() < 0.5 ? -1 : 1;
  }
  pick(items) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new RangeError("pick requires a non-empty array");
    }
    return items[Math.floor(this.next() * items.length)];
  }
  pickIndex(weights) {
    let total = 0;
    for (const weight of weights) {
      if (!(weight >= 0)) {
        throw new RangeError("weights must be non-negative numbers");
      }
      total += weight;
    }
    if (total <= 0) {
      throw new RangeError("weights must sum to a positive value");
    }
    let roll = this.next() * total;
    for (let index = 0; index < weights.length; index += 1) {
      roll -= weights[index];
      if (roll < 0) {
        return index;
      }
    }
    return weights.length - 1;
  }
  weighted(entries) {
    const weights = entries.map((entry) => entry.weight);
    return entries[this.pickIndex(weights)].value;
  }
  shuffle(items) {
    const copy = items.slice();
    for (let index = copy.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(this.next() * (index + 1));
      const held = copy[index];
      copy[index] = copy[swap];
      copy[swap] = held;
    }
    return copy;
  }
  sample(items, count) {
    if (count < 0 || count > items.length) {
      throw new RangeError("sample count is outside the array bounds");
    }
    return this.shuffle(items).slice(0, count);
  }
  fork(label) {
    const childSeed = hashString(`${this.seedLabel}:${label}:${this.nextUint()}`);
    return new SeededRng(childSeed);
  }
  gaussian(mean = 0, deviation = 1) {
    let first = this.next();
    if (first <= Number.EPSILON) {
      first = Number.EPSILON;
    }
    const second = this.next();
    const magnitude = Math.sqrt(-2 * Math.log(first));
    const angle = Math.PI * 2 * second;
    return mean + magnitude * Math.cos(angle) * deviation;
  }
  snapshot() {
    return { state: this.state, calls: this.calls, seedLabel: this.seedLabel };
  }
  restore(snapshot) {
    if (!snapshot || typeof snapshot.state !== "number") {
      throw new TypeError("rng snapshot requires a numeric state");
    }
    this.state = snapshot.state >>> 0;
    this.calls = snapshot.calls ?? 0;
    this.seedLabel = snapshot.seedLabel ?? this.seedLabel;
    return this;
  }
  static fromSnapshot(snapshot) {
    return new SeededRng(1).restore(snapshot);
  }
}
export function latticeHash(x, y, seed = 0) {
  let hash = hashSeed(seed);
  hash ^= Math.imul(x | 0, 0x27d4eb2d);
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
  hash ^= Math.imul(y | 0, 0xc2b2ae35);
  hash = Math.imul(hash ^ (hash >>> 13), 0x27d4eb2f);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 4294967295;
}
function smoothStep(t) {
  return t * t * (3 - 2 * t);
}
export function valueNoise2D(x, y, seed = 0) {
  const cellX = Math.floor(x);
  const cellY = Math.floor(y);
  const fracX = x - cellX;
  const fracY = y - cellY;
  const topLeft = latticeHash(cellX, cellY, seed);
  const topRight = latticeHash(cellX + 1, cellY, seed);
  const bottomLeft = latticeHash(cellX, cellY + 1, seed);
  const bottomRight = latticeHash(cellX + 1, cellY + 1, seed);
  const blendX = smoothStep(fracX);
  const blendY = smoothStep(fracY);
  const top = topLeft + (topRight - topLeft) * blendX;
  const bottom = bottomLeft + (bottomRight - bottomLeft) * blendX;
  return top + (bottom - top) * blendY;
}
export function valueNoise1D(x, seed = 0) {
  return valueNoise2D(x, 17.31, seed);
}
export function fbm2D(x, y, options = {}) {
  const octaves = options.octaves ?? 4;
  const lacunarity = options.lacunarity ?? 2;
  const gain = options.gain ?? 0.5;
  const seed = options.seed ?? 0;
  let amplitude = 1;
  let frequency = 1;
  let total = 0;
  let normalizer = 0;
  for (let octave = 0; octave < octaves; octave += 1) {
    total += amplitude * valueNoise2D(x * frequency, y * frequency, seed + octave * 101);
    normalizer += amplitude;
    amplitude *= gain;
    frequency *= lacunarity;
  }
  return normalizer === 0 ? 0 : total / normalizer;
}
export function cloudDensityAt(x, y, seed = 0) {
  const base = fbm2D(x * 0.012, y * 0.03, { seed, octaves: 4 });
  const puff = valueNoise2D(x * 0.05 + 40, y * 0.08, seed + 7);
  const combined = base * 0.72 + puff * 0.28;
  return Math.max(0, Math.min(1, (combined - 0.42) * 2.4));
}
export function makeSeedLabel(prefix, seed) {
  const clean = String(prefix || "cloud").replace(/[^a-z0-9-]/gi, "-").toLowerCase();
  return `${clean}-${(hashSeed(seed) % 100000).toString().padStart(5, "0")}`;
}
