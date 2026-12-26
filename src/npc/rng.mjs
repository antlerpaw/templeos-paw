// Deterministic seeded randomness for the whole NPC engine.
// Nothing in this module may call Math.random or Date: a village built
// from the same seed must replay bit-for-bit.

export function hashSeed(value) {
  const text = String(value);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0) * 4294967296 + (h1 >>> 0);
}

export function mix32(a, b) {
  let x = (a >>> 0) ^ Math.imul(b >>> 0, 0x9e3779b1);
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
}

export class Rng {
  constructor(seed = 1) {
    const hashed = typeof seed === 'number' && Number.isFinite(seed)
      ? Math.floor(Math.abs(seed)) % 4294967296
      : hashSeed(seed) % 4294967296;
    this.state = (hashed >>> 0) || 0x9e3779b9;
    this.seedLabel = String(seed);
    this.draws = 0;
  }

  nextUint32() {
    // splitmix32: full period, good avalanche for nearby seeds.
    this.state = (this.state + 0x9e3779b9) >>> 0;
    let z = this.state;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    this.draws += 1;
    return (z ^ (z >>> 16)) >>> 0;
  }

  next() {
    return this.nextUint32() / 4294967296;
  }

  range(min, max) {
    if (!(max > min)) return min;
    return min + this.next() * (max - min);
  }

  int(min, maxInclusive) {
    if (maxInclusive <= min) return min;
    const span = maxInclusive - min + 1;
    return min + Math.floor(this.next() * span);
  }

  chance(probability) {
    if (probability <= 0) return false;
    if (probability >= 1) return true;
    return this.next() < probability;
  }

  sign() {
    return this.next() < 0.5 ? -1 : 1;
  }

  pick(items) {
    if (!items || items.length === 0) return undefined;
    return items[Math.floor(this.next() * items.length)];
  }

  pickWeighted(entries) {
    let total = 0;
    for (const entry of entries) total += Math.max(0, entry.weight ?? 1);
    if (total <= 0) return entries.length ? entries[0].value : undefined;
    let roll = this.next() * total;
    for (const entry of entries) {
      roll -= Math.max(0, entry.weight ?? 1);
      if (roll < 0) return entry.value;
    }
    return entries[entries.length - 1].value;
  }

  shuffle(items) {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  sample(items, count) {
    return this.shuffle(items).slice(0, Math.max(0, count));
  }

  gaussian(mean = 0, deviation = 1) {
    // Box-Muller; the spare value is recomputed rather than cached so
    // that fork()/clone() never depend on hidden cached state.
    let u = 0;
    while (u === 0) u = this.next();
    const v = this.next();
    const magnitude = Math.sqrt(-2 * Math.log(u));
    return mean + deviation * magnitude * Math.cos(2 * Math.PI * v);
  }

  fork(label) {
    const child = new Rng(mix32(this.state, hashSeed(label) % 4294967296));
    child.seedLabel = `${this.seedLabel}:${label}`;
    return child;
  }

  clone() {
    const copy = new Rng(1);
    copy.state = this.state;
    copy.seedLabel = this.seedLabel;
    copy.draws = this.draws;
    return copy;
  }

  serialize() {
    return { state: this.state, seedLabel: this.seedLabel, draws: this.draws };
  }

  static deserialize(data) {
    const rng = new Rng(1);
    rng.state = data.state >>> 0;
    rng.seedLabel = data.seedLabel ?? 'restored';
    rng.draws = data.draws ?? 0;
    return rng;
  }
}

export function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}

export function approach(value, target, step) {
  if (value < target) return Math.min(target, value + Math.abs(step));
  if (value > target) return Math.max(target, value - Math.abs(step));
  return value;
}

export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function distance(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

export function manhattan(ax, ay, bx, by) {
  return Math.abs(bx - ax) + Math.abs(by - ay);
}

export function chebyshev(ax, ay, bx, by) {
  return Math.max(Math.abs(bx - ax), Math.abs(by - ay));
}

export function keyOf(x, y) {
  return `${x},${y}`;
}

export function parseKey(key) {
  const comma = key.indexOf(',');
  return { x: Number(key.slice(0, comma)), y: Number(key.slice(comma + 1)) };
}

export class IdAllocator {
  constructor(prefix = 'id') {
    this.prefix = prefix;
    this.nextId = 1;
  }

  allocate() {
    const id = `${this.prefix}-${this.nextId}`;
    this.nextId += 1;
    return id;
  }

  peek() {
    return `${this.prefix}-${this.nextId}`;
  }

  serialize() {
    return { prefix: this.prefix, nextId: this.nextId };
  }

  static deserialize(data) {
    const alloc = new IdAllocator(data.prefix);
    alloc.nextId = data.nextId;
    return alloc;
  }
}

export class EventLog {
  constructor(capacity = 512) {
    this.capacity = capacity;
    this.events = [];
    this.totalEmitted = 0;
  }

  emit(tick, type, data = {}) {
    const event = { tick, type, ...data };
    this.events.push(event);
    this.totalEmitted += 1;
    if (this.events.length > this.capacity) {
      this.events.splice(0, this.events.length - this.capacity);
    }
    return event;
  }

  since(tick) {
    return this.events.filter((event) => event.tick >= tick);
  }

  ofType(type) {
    return this.events.filter((event) => event.type === type);
  }

  last(type) {
    for (let i = this.events.length - 1; i >= 0; i -= 1) {
      if (!type || this.events[i].type === type) return this.events[i];
    }
    return null;
  }

  countByType() {
    const counts = {};
    for (const event of this.events) {
      counts[event.type] = (counts[event.type] ?? 0) + 1;
    }
    return counts;
  }
}
