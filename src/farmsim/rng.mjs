export function hashSeed(seed) {
  const text = String(seed ?? "chmurka");
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0x5bd1e995);
  hash ^= hash >>> 15;
  return hash >>> 0;
}
export class Rng {
  constructor(seed = "chmurka") {
    this.seedLabel = String(seed);
    this.state = hashSeed(seed) || 0x9e3779b9;
    this.calls = 0;
  }
  nextUint() {
    let x = this.state >>> 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    this.calls += 1;
    return this.state;
  }
  next() {
    return this.nextUint() / 4294967296;
  }
  range(min, max) {
    if (max < min) throw new RangeError("range: max < min");
    return min + this.next() * (max - min);
  }
  int(min, max) {
    if (max < min) throw new RangeError("int: max < min");
    return min + Math.floor(this.next() * (max - min + 1));
  }
  chance(probability) {
    if (probability <= 0) return false;
    if (probability >= 1) return true;
    return this.next() < probability;
  }
  pick(items) {
    if (!items.length) return undefined;
    return items[this.int(0, items.length - 1)];
  }
  weighted(entries) {
    let total = 0;
    for (const entry of entries) total += Math.max(0, entry.weight);
    if (total <= 0) return entries[0]?.value;
    let roll = this.next() * total;
    for (const entry of entries) {
      roll -= Math.max(0, entry.weight);
      if (roll <= 0) return entry.value;
    }
    return entries[entries.length - 1].value;
  }
  shuffle(items) {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = this.int(0, i);
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }
  fork(label) {
    return new Rng(`${this.seedLabel}:${label}:${this.state}:${this.calls}`);
  }
  snapshot() {
    return { seedLabel: this.seedLabel, state: this.state, calls: this.calls };
  }
  static restore(snapshot) {
    const rng = new Rng(snapshot?.seedLabel ?? "chmurka");
    if (snapshot && Number.isFinite(snapshot.state)) rng.state = snapshot.state >>> 0;
    if (snapshot && Number.isFinite(snapshot.calls)) rng.calls = snapshot.calls;
    return rng;
  }
}
export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
export function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}
export function round2(value) {
  return Math.round(value * 100) / 100;
}
