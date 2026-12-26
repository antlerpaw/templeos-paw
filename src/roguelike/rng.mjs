export function hashSeed(seed) {
  if (typeof seed === "number" && Number.isFinite(seed)) {
    return (Math.floor(seed) >>> 0) || 0x9e3779b9;
  }
  const text = String(seed ?? "templeos-paw");
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i * 31;
    h2 = Math.imul(h2, 0x85ebca6b);
    h2 ^= h2 >>> 13;
  }
  const mixed = (h1 ^ Math.imul(h2, 0xc2b2ae35)) >>> 0;
  return mixed || 0x9e3779b9;
}
export function splitmix32(state) {
  let z = (state + 0x9e3779b9) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
  return (z ^ (z >>> 16)) >>> 0;
}
export class Rng {
  constructor(seed = 1) {
    this.seed = seed;
    this.state = hashSeed(seed);
    this.calls = 0;
    this.spareGaussian = null;
  }
  nextUint32() {
    this.calls++;
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
  next() {
    return this.nextUint32() / 4294967296;
  }
  float(min = 0, max = 1) {
    if (max < min) throw new RangeError("float max below min");
    return min + this.next() * (max - min);
  }
  int(min, max) {
    if (!Number.isInteger(min) || !Number.isInteger(max)) {
      throw new TypeError("int bounds must be integers");
    }
    if (max < min) throw new RangeError("int max below min");
    const span = max - min + 1;
    if (span === 1) return min;
    const limit = Math.floor(4294967296 / span) * span;
    let value = this.nextUint32();
    while (value >= limit) value = this.nextUint32();
    return min + (value % span);
  }
  bool(probability = 0.5) {
    return this.next() < probability;
  }
  chance(percent) {
    return this.next() * 100 < percent;
  }
  pick(array) {
    if (!array || array.length === 0) return undefined;
    return array[this.int(0, array.length - 1)];
  }
  pickIndex(array) {
    if (!array || array.length === 0) return -1;
    return this.int(0, array.length - 1);
  }
  sample(array, count) {
    const copy = [...array];
    this.shuffle(copy);
    return copy.slice(0, Math.max(0, Math.min(count, copy.length)));
  }
  shuffle(array) {
    for (let i = array.length - 1; i > 0; i--) {
      const j = this.int(0, i);
      const tmp = array[i];
      array[i] = array[j];
      array[j] = tmp;
    }
    return array;
  }
  weighted(entries) {
    let total = 0;
    for (const entry of entries) {
      const weight = Array.isArray(entry) ? entry[1] : entry.weight;
      if (weight > 0) total += weight;
    }
    if (total <= 0) return undefined;
    let roll = this.next() * total;
    for (const entry of entries) {
      const weight = typeof entry === "object" && !Array.isArray(entry) ? entry.weight : entry[1];
      if (weight <= 0) continue;
      roll -= weight;
      if (roll < 0) return Array.isArray(entry) ? entry[0] : entry;
    }
    const last = entries[entries.length - 1];
    return Array.isArray(last) ? last[0] : last;
  }
  weightedKey(table) {
    const keys = Object.keys(table);
    if (keys.length === 0) return undefined;
    return this.weighted(keys.map((key) => [key, table[key]]));
  }
  dice(count, sides, modifier = 0) {
    if (count < 0 || sides < 1) throw new RangeError("invalid dice");
    let total = modifier;
    for (let i = 0; i < count; i++) total += this.int(1, sides);
    return total;
  }
  rollNotation(notation) {
    const match = /^(\d*)d(\d+)([+-]\d+)?$/i.exec(String(notation).trim());
    if (!match) throw new TypeError(`invalid dice notation: ${notation}`);
    const count = match[1] === "" ? 1 : Number(match[1]);
    const sides = Number(match[2]);
    const modifier = match[3] ? Number(match[3]) : 0;
    const rolls = [];
    for (let i = 0; i < count; i++) rolls.push(this.int(1, sides));
    const total = rolls.reduce((sum, value) => sum + value, modifier);
    return { notation, rolls, modifier, total };
  }
  rollKeepHighest(count, sides, keep) {
    const rolls = [];
    for (let i = 0; i < count; i++) rolls.push(this.int(1, sides));
    rolls.sort((a, b) => b - a);
    const kept = rolls.slice(0, Math.min(keep, count));
    return { rolls, kept, total: kept.reduce((a, b) => a + b, 0) };
  }
  gaussian(mean = 0, deviation = 1) {
    if (this.spareGaussian !== null) {
      const value = this.spareGaussian;
      this.spareGaussian = null;
      return mean + value * deviation;
    }
    let u = 0;
    let v = 0;
    let s = 0;
    do {
      u = this.next() * 2 - 1;
      v = this.next() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const multiplier = Math.sqrt((-2 * Math.log(s)) / s);
    this.spareGaussian = v * multiplier;
    return mean + u * multiplier * deviation;
  }
  rangeAround(center, spread) {
    return Math.round(this.gaussian(center, spread));
  }
  fork(label = "") {
    const childSeed = splitmix32(this.nextUint32() ^ hashSeed(label));
    return new Rng(childSeed);
  }
  forkAt(label, index) {
    return new Rng(splitmix32(hashSeed(`${this.seed}:${label}:${index}`)));
  }
  pointInRect(rect) {
    return {
      x: this.int(rect.x, rect.x + rect.w - 1),
      y: this.int(rect.y, rect.y + rect.h - 1),
    };
  }
  pointInCircle(cx, cy, radius) {
    const angle = this.next() * Math.PI * 2;
    const distance = radius * Math.sqrt(this.next());
    return {
      x: Math.round(cx + Math.cos(angle) * distance),
      y: Math.round(cy + Math.sin(angle) * distance),
    };
  }
  direction8() {
    const dirs = [
      { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }, { x: -1, y: 1 },
      { x: -1, y: 0 }, { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 1, y: -1 },
    ];
    return dirs[this.int(0, 7)];
  }
  direction4() {
    const dirs = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }];
    return dirs[this.int(0, 3)];
  }
  uuidLike(prefix = "id") {
    const a = this.nextUint32().toString(16).padStart(8, "0");
    const b = this.nextUint32().toString(16).padStart(8, "0");
    return `${prefix}-${a}${b}`;
  }
  snapshot() {
    return { seed: this.seed, state: this.state, calls: this.calls };
  }
  restore(snapshot) {
    this.seed = snapshot.seed;
    this.state = snapshot.state >>> 0;
    this.calls = snapshot.calls ?? 0;
    this.spareGaussian = null;
    return this;
  }
  static fromSnapshot(snapshot) {
    return new Rng(snapshot.seed).restore(snapshot);
  }
  toJSON() {
    return this.snapshot();
  }
}
export function createRng(seed) {
  return new Rng(seed);
}
export function deterministicSequence(seed, count) {
  const rng = new Rng(seed);
  const values = [];
  for (let i = 0; i < count; i++) values.push(rng.next());
  return values;
}
