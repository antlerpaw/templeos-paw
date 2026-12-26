export function hashString(str) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0) * 4294967296 + (h1 >>> 0);
}
export function hashCoords(seed, x, y, salt = 0) {
  let h = seed >>> 0;
  h = Math.imul(h ^ (x | 0), 0x9e3779b1);
  h ^= h >>> 15;
  h = Math.imul(h ^ (y | 0), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h ^ (salt | 0), 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
export function hashToUnit(seed, x, y, salt = 0) {
  return hashCoords(seed, x, y, salt) / 4294967296;
}
export class Rng {
  constructor(seed = 1) {
    if (typeof seed === "string") {
      this.state = Math.floor(hashString(seed)) >>> 0;
    } else if (Number.isFinite(seed)) {
      this.state = Math.floor(seed) >>> 0;
    } else {
      throw new TypeError("seed must be a finite number or string");
    }
    if (this.state === 0) {
      this.state = 0x9e3779b9;
    }
    this.initialSeed = this.state;
    this.calls = 0;
    this.gaussianCache = null;
  }
  nextUint32() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    this.calls++;
    return (t ^ (t >>> 14)) >>> 0;
  }
  next() {
    return this.nextUint32() / 4294967296;
  }
  range(min, max) {
    if (!(max > min)) {
      throw new RangeError("range requires max > min");
    }
    return min + this.next() * (max - min);
  }
  int(min, maxInclusive) {
    if (!Number.isInteger(min) || !Number.isInteger(maxInclusive)) {
      throw new TypeError("int bounds must be integers");
    }
    if (maxInclusive < min) {
      throw new RangeError("int requires max >= min");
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
  pick(array) {
    if (!Array.isArray(array) || array.length === 0) {
      throw new RangeError("pick requires a non-empty array");
    }
    return array[this.int(0, array.length - 1)];
  }
  pickWeighted(entries) {
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new RangeError("pickWeighted requires entries");
    }
    let total = 0;
    for (const entry of entries) {
      if (!(entry.weight > 0)) {
        throw new RangeError("weights must be positive");
      }
      total += entry.weight;
    }
    let roll = this.next() * total;
    for (const entry of entries) {
      roll -= entry.weight;
      if (roll < 0) {
        return entry.value;
      }
    }
    return entries[entries.length - 1].value;
  }
  shuffle(array) {
    const out = [...array];
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(0, i);
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
  sample(array, count) {
    if (count < 0) {
      throw new RangeError("sample count cannot be negative");
    }
    if (count >= array.length) {
      return this.shuffle(array);
    }
    const pool = [...array];
    const out = [];
    for (let i = 0; i < count; i++) {
      const idx = this.int(0, pool.length - 1);
      out.push(pool[idx]);
      pool.splice(idx, 1);
    }
    return out;
  }
  gaussian(mean = 0, stdDev = 1) {
    if (this.gaussianCache !== null) {
      const cached = this.gaussianCache;
      this.gaussianCache = null;
      return mean + cached * stdDev;
    }
    let u = 0;
    let v = 0;
    do {
      u = this.next() * 2 - 1;
      v = this.next() * 2 - 1;
    } while (u * u + v * v >= 1 || (u === 0 && v === 0));
    const radius = u * u + v * v;
    const factor = Math.sqrt((-2 * Math.log(radius)) / radius);
    this.gaussianCache = v * factor;
    return mean + u * factor * stdDev;
  }
  fork(label) {
    const childSeed = hashCoords(this.state, this.calls, hashString(String(label)) % 100000, 77);
    return new Rng(childSeed);
  }
  snapshot() {
    return {
      state: this.state,
      calls: this.calls,
      gaussianCache: this.gaussianCache,
      initialSeed: this.initialSeed,
    };
  }
  restore(snapshot) {
    if (!snapshot || !Number.isFinite(snapshot.state)) {
      throw new TypeError("invalid rng snapshot");
    }
    this.state = snapshot.state >>> 0;
    this.calls = snapshot.calls | 0;
    this.gaussianCache = snapshot.gaussianCache ?? null;
    this.initialSeed = snapshot.initialSeed >>> 0;
    return this;
  }
  static fromSnapshot(snapshot) {
    const rng = new Rng(1);
    rng.restore(snapshot);
    return rng;
  }
}
function smoothstep(t) {
  return t * t * (3 - 2 * t);
}
function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function valueNoise2D(seed, x, y, salt = 0) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = smoothstep(xf);
  const v = smoothstep(yf);
  const a = hashToUnit(seed, xi, yi, salt);
  const b = hashToUnit(seed, xi + 1, yi, salt);
  const c = hashToUnit(seed, xi, yi + 1, salt);
  const d = hashToUnit(seed, xi + 1, yi + 1, salt);
  const top = lerp(a, b, u);
  const bottom = lerp(c, d, u);
  return lerp(top, bottom, v);
}
export function fbm2D(seed, x, y, options = {}) {
  const octaves = options.octaves ?? 4;
  const lacunarity = options.lacunarity ?? 2;
  const gain = options.gain ?? 0.5;
  const salt = options.salt ?? 0;
  let amplitude = 1;
  let frequency = 1;
  let sum = 0;
  let normalization = 0;
  for (let octave = 0; octave < octaves; octave++) {
    sum += amplitude * valueNoise2D(seed, x * frequency, y * frequency, salt + octave * 101);
    normalization += amplitude;
    amplitude *= gain;
    frequency *= lacunarity;
  }
  return sum / normalization;
}
export function ridgedNoise2D(seed, x, y, options = {}) {
  const base = fbm2D(seed, x, y, options);
  return 1 - Math.abs(base * 2 - 1);
}
export function voronoi2D(seed, x, y, salt = 0) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let bestDistance = Infinity;
  let secondDistance = Infinity;
  let bestCellX = xi;
  let bestCellY = yi;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = xi + dx;
      const cy = yi + dy;
      const px = cx + hashToUnit(seed, cx, cy, salt + 11);
      const py = cy + hashToUnit(seed, cx, cy, salt + 23);
      const dist = Math.hypot(x - px, y - py);
      if (dist < bestDistance) {
        secondDistance = bestDistance;
        bestDistance = dist;
        bestCellX = cx;
        bestCellY = cy;
      } else if (dist < secondDistance) {
        secondDistance = dist;
      }
    }
  }
  return {
    distance: bestDistance,
    edgeDistance: secondDistance - bestDistance,
    cellX: bestCellX,
    cellY: bestCellY,
    cellHash: hashCoords(seed, bestCellX, bestCellY, salt),
  };
}
export function clamp(value, min, max) {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}
export function clamp01(value) {
  return clamp(value, 0, 1);
}
export { lerp, smoothstep };
