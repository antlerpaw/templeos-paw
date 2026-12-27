export function hashString(text) {
  let hash = 0x811c9dc5;
  const input = String(text);
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
    hash ^= hash >>> 13;
    hash = Math.imul(hash, 0x5bd1e995);
    hash ^= hash >>> 15;
  }
  return hash >>> 0;
}
export function hashHex(text) {
  const a = hashString(text);
  const b = hashString(`${text}::cloud`);
  const c = hashString(`sata::${text}`);
  const d = hashString(`${text}::${a}`);
  return [a, b, c, d].map((n) => n.toString(16).padStart(8, "0")).join("");
}
export function seedFrom(text) {
  if (typeof text === "number" && Number.isFinite(text)) return text >>> 0;
  return hashString(text ?? "osaka-cafe");
}
export class Rng {
  constructor(seed = "sata-andagi") {
    this.state = seedFrom(seed) || 0x9e3779b9;
    this.calls = 0;
    this.seedLabel = String(seed);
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
    if (!(max > min)) throw new RangeError("range requires max > min");
    return min + this.next() * (max - min);
  }
  int(min, maxInclusive) {
    if (maxInclusive < min) throw new RangeError("int requires max >= min");
    return min + Math.floor(this.next() * (maxInclusive - min + 1));
  }
  chance(probability) {
    if (probability <= 0) return false;
    if (probability >= 1) return true;
    return this.next() < probability;
  }
  pick(items) {
    if (!Array.isArray(items) || items.length === 0) throw new RangeError("pick needs items");
    return items[this.int(0, items.length - 1)];
  }
  pickMany(items, count, allowRepeat = false) {
    if (!Array.isArray(items)) throw new TypeError("items must be array");
    const result = [];
    const pool = [...items];
    const wanted = Math.max(0, Math.min(count, allowRepeat ? count : pool.length));
    for (let i = 0; i < wanted; i += 1) {
      if (allowRepeat) {
        result.push(this.pick(items));
      } else {
        const index = this.int(0, pool.length - 1);
        result.push(pool.splice(index, 1)[0]);
      }
    }
    return result;
  }
  shuffle(items) {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i -= 1) {
      const j = this.int(0, i);
      const tmp = result[i];
      result[i] = result[j];
      result[j] = tmp;
    }
    return result;
  }
  weighted(entries) {
    if (!Array.isArray(entries) || entries.length === 0) throw new RangeError("weighted needs entries");
    let total = 0;
    for (const entry of entries) {
      const weight = Number(entry.weight ?? entry[1] ?? 0);
      if (weight > 0) total += weight;
    }
    if (total <= 0) throw new RangeError("weighted total must be positive");
    let roll = this.next() * total;
    for (const entry of entries) {
      const weight = Number(entry.weight ?? entry[1] ?? 0);
      if (weight <= 0) continue;
      roll -= weight;
      if (roll <= 0) return entry.value ?? entry[0] ?? entry;
    }
    const last = entries[entries.length - 1];
    return last.value ?? last[0] ?? last;
  }
  gaussian(mean = 0, deviation = 1) {
    let u = 0;
    let v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    return mean + z * deviation;
  }
  fork(label) {
    return new Rng(`${this.seedLabel}:${label}:${this.calls}:${this.state}`);
  }
  snapshot() {
    return { state: this.state, calls: this.calls, seedLabel: this.seedLabel };
  }
  static restore(snapshot) {
    const rng = new Rng(snapshot?.seedLabel ?? "restored");
    rng.state = (snapshot?.state >>> 0) || 0x9e3779b9;
    rng.calls = Number(snapshot?.calls ?? 0);
    return rng;
  }
}
export function clamp(value, min, max) {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}
export function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}
export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
export function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}
export function stableStringify(value) {
  if (value === null || value === undefined) return String(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return `"${value}"`;
    return String(Math.round(value * 1e9) / 1e9);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    const parts = [];
    for (const key of keys) {
      if (value[key] === undefined) continue;
      if (typeof value[key] === "function") continue;
      parts.push(`${JSON.stringify(key)}:${stableStringify(value[key])}`);
    }
    return `{${parts.join(",")}}`;
  }
  return JSON.stringify(String(value));
}
export function checksum(value) {
  return hashHex(stableStringify(value));
}
export function noise1d(seed, x) {
  const xi = Math.floor(x);
  const xf = x - xi;
  const a = hashString(`${seed}:${xi}`) / 4294967296;
  const b = hashString(`${seed}:${xi + 1}`) / 4294967296;
  const t = xf * xf * (3 - 2 * xf);
  return lerp(a, b, t);
}
export function fbm(seed, x, octaves = 4) {
  let total = 0;
  let amplitude = 0.5;
  let frequency = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    total += amplitude * noise1d(`${seed}:${i}`, x * frequency);
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2.03;
  }
  return total / norm;
}
export function cloudDrift(seed, tick) {
  const base = fbm(seed, tick / 37, 4);
  const puff = noise1d(`${seed}:puff`, tick / 9);
  const drift = Math.sin(tick / 23) * 0.12;
  return clamp(base * 0.72 + puff * 0.28 + drift, 0, 1);
}
export function makeId(prefix, rng, counter) {
  const suffix = rng ? rng.nextUint().toString(36) : hashString(`${prefix}:${counter}`).toString(36);
  return `${prefix}-${counter}-${suffix}`;
}
export function quantile(sortedValues, q) {
  if (!sortedValues.length) return 0;
  const pos = clamp(q, 0, 1) * (sortedValues.length - 1);
  const low = Math.floor(pos);
  const high = Math.ceil(pos);
  if (low === high) return sortedValues[low];
  return lerp(sortedValues[low], sortedValues[high], pos - low);
}
export function summarize(values) {
  const clean = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!clean.length) return { count: 0, min: 0, max: 0, mean: 0, median: 0, p90: 0, sum: 0 };
  const sum = clean.reduce((acc, v) => acc + v, 0);
  return {
    count: clean.length,
    min: clean[0],
    max: clean[clean.length - 1],
    mean: sum / clean.length,
    median: quantile(clean, 0.5),
    p90: quantile(clean, 0.9),
    sum,
  };
}
export function movingAverage(values, window = 5) {
  const result = [];
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
    if (i >= window) sum -= values[i - window];
    result.push(sum / Math.min(i + 1, window));
  }
  return result;
}
export function exponentialAverage(values, alpha = 0.3) {
  const result = [];
  let current = null;
  for (const value of values) {
    current = current === null ? value : alpha * value + (1 - alpha) * current;
    result.push(current);
  }
  return result;
}
export function deterministicShuffle(items, seed) {
  return new Rng(seed).shuffle(items);
}
export function pickBySeed(items, seed) {
  return new Rng(seed).pick(items);
}
export function chanceBySeed(probability, seed) {
  return new Rng(seed).chance(probability);
}
