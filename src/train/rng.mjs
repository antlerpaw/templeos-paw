export function hashString(text) {
  let hash = 0x811c9dc5;
  const str = String(text);
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
    hash ^= hash >>> 13;
  }
  return hash >>> 0;
}
export function hashCombine(a, b) {
  let hash = (a >>> 0) ^ 0x9e3779b9;
  hash = Math.imul(hash ^ (b >>> 0), 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return hash >>> 0;
}
export function hashHex(text) {
  let h1 = hashString(text);
  let h2 = hashCombine(h1, String(text).length * 2654435761);
  let out = "";
  for (let i = 0; i < 4; i++) {
    h1 = hashCombine(h1, h2 + i);
    h2 = hashCombine(h2, h1 ^ (i * 97));
    out += h1.toString(16).padStart(8, "0");
    out += h2.toString(16).padStart(8, "0");
  }
  return out;
}
export class Rng {
  constructor(seed = 1) {
    if (typeof seed === "string") {
      this.state = hashString(seed) || 1;
    } else {
      this.state = (seed >>> 0) || 1;
    }
    this.seed = this.state;
    this.calls = 0;
  }
  nextUint() {
    this.calls += 1;
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
  next() {
    return this.nextUint() / 4294967296;
  }
  range(min, max) {
    if (max < min) {
      const tmp = min;
      min = max;
      max = tmp;
    }
    return min + this.next() * (max - min);
  }
  int(min, max) {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (hi < lo) {
      return lo;
    }
    return lo + Math.floor(this.next() * (hi - lo + 1));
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
  pick(items) {
    if (!items || items.length === 0) {
      return null;
    }
    return items[Math.floor(this.next() * items.length)];
  }
  pickMany(items, count) {
    const pool = [...items];
    const out = [];
    const n = Math.min(count, pool.length);
    for (let i = 0; i < n; i++) {
      const idx = Math.floor(this.next() * pool.length);
      out.push(pool.splice(idx, 1)[0]);
    }
    return out;
  }
  shuffle(items) {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
  weighted(entries) {
    let total = 0;
    for (const entry of entries) {
      total += Math.max(0, entry.weight);
    }
    if (total <= 0) {
      return entries.length ? entries[0].value : null;
    }
    let roll = this.next() * total;
    for (const entry of entries) {
      roll -= Math.max(0, entry.weight);
      if (roll <= 0) {
        return entry.value;
      }
    }
    return entries[entries.length - 1].value;
  }
  gaussian(mean = 0, deviation = 1) {
    let u = 0;
    let v = 0;
    while (u === 0) {
      u = this.next();
    }
    while (v === 0) {
      v = this.next();
    }
    const mag = Math.sqrt(-2 * Math.log(u));
    const z = mag * Math.cos(2 * Math.PI * v);
    return mean + z * deviation;
  }
  poisson(lambda) {
    if (lambda <= 0) {
      return 0;
    }
    if (lambda > 60) {
      return Math.max(0, Math.round(this.gaussian(lambda, Math.sqrt(lambda))));
    }
    const limit = Math.exp(-lambda);
    let k = 0;
    let p = 1;
    do {
      k += 1;
      p *= this.next();
    } while (p > limit);
    return k - 1;
  }
  exponential(rate) {
    if (rate <= 0) {
      return 0;
    }
    return -Math.log(1 - this.next()) / rate;
  }
  fork(label) {
    const childSeed = hashCombine(this.nextUint(), hashString(label));
    return new Rng(childSeed);
  }
  sign() {
    return this.chance(0.5) ? 1 : -1;
  }
  jitter(value, amount) {
    return value + this.range(-amount, amount);
  }
  serialize() {
    return { seed: this.seed, state: this.state, calls: this.calls };
  }
  static deserialize(data) {
    const rng = new Rng(data?.seed ?? 1);
    if (data && Number.isFinite(data.state)) {
      rng.state = data.state >>> 0;
    }
    rng.calls = data?.calls ?? 0;
    return rng;
  }
}
const SYLLABLES = ["mo", "fu", "sa", "ta", "ku", "mo", "ha", "na", "yu", "ki", "so", "ra", "mi", "chi", "po", "nya", "wa", "ta", "ri", "no"];
export function cuteName(rng, syllables = 3) {
  let name = "";
  for (let i = 0; i < syllables; i++) {
    name += rng.pick(SYLLABLES);
  }
  return name.charAt(0).toUpperCase() + name.slice(1);
}
export function stableId(prefix, seedText, counter) {
  const hash = hashString(`${seedText}:${counter}`).toString(36);
  return `${prefix}-${counter}-${hash}`;
}
