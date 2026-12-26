export function clamp(value, min, max) {
  if (Number.isNaN(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}
export function clamp01(value) {
  return clamp(value, 0, 1);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function invLerp(a, b, value) {
  if (a === b) return 0;
  return (value - a) / (b - a);
}
export function remap(value, inMin, inMax, outMin, outMax) {
  const t = invLerp(inMin, inMax, value);
  return lerp(outMin, outMax, t);
}
export function smoothstep(edge0, edge1, value) {
  const t = clamp01(invLerp(edge0, edge1, value));
  return t * t * (3 - 2 * t);
}
export function smootherstep(edge0, edge1, value) {
  const t = clamp01(invLerp(edge0, edge1, value));
  return t * t * t * (t * (t * 6 - 15) + 10);
}
export function roundTo(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
export function approxEqual(a, b, epsilon = 1e-9) {
  return Math.abs(a - b) <= epsilon;
}
export function mod(value, divisor) {
  const result = value % divisor;
  return result < 0 ? result + divisor : result;
}
export function sign(value) {
  if (value > 0) return 1;
  if (value < 0) return -1;
  return 0;
}
export function createRng(seed) {
  let state = (seed >>> 0) || 0x9e3779b9;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.state = () => state;
  next.range = (min, max) => min + next() * (max - min);
  next.int = (min, max) => Math.floor(next.range(min, max + 1));
  next.pick = (items) => items[Math.floor(next() * items.length)];
  next.chance = (probability) => next() < probability;
  next.sign = () => (next() < 0.5 ? -1 : 1);
  return next;
}
export function seedFromString(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
export function shuffle(items, rng) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}
export function gaussian(rng, mean = 0, stddev = 1) {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  const magnitude = Math.sqrt(-2 * Math.log(u));
  const angle = 2 * Math.PI * v;
  return mean + stddev * magnitude * Math.cos(angle);
}
export function sum(values) {
  let total = 0;
  for (const value of values) total += value;
  return total;
}
export function mean(values) {
  if (values.length === 0) return 0;
  return sum(values) / values.length;
}
export function variance(values) {
  if (values.length === 0) return 0;
  const avg = mean(values);
  let total = 0;
  for (const value of values) total += (value - avg) ** 2;
  return total / values.length;
}
export function stddev(values) {
  return Math.sqrt(variance(values));
}
export function sortedCopy(values) {
  return [...values].sort((a, b) => a - b);
}
export function median(values) {
  if (values.length === 0) return 0;
  const sorted = sortedCopy(values);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return (sorted[middle - 1] + sorted[middle]) / 2;
}
export function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = sortedCopy(values);
  const rank = clamp01(p) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  if (low === high) return sorted[low];
  return lerp(sorted[low], sorted[high], rank - low);
}
export function minValue(values) {
  let best = Infinity;
  for (const value of values) if (value < best) best = value;
  return best === Infinity ? 0 : best;
}
export function maxValue(values) {
  let best = -Infinity;
  for (const value of values) if (value > best) best = value;
  return best === -Infinity ? 0 : best;
}
export function histogram(values, bucketCount, min, max) {
  const buckets = new Array(bucketCount).fill(0);
  const span = max - min || 1;
  for (const value of values) {
    const index = clamp(Math.floor(((value - min) / span) * bucketCount), 0, bucketCount - 1);
    buckets[index] += 1;
  }
  return buckets;
}
export function lowerBound(sorted, target, keyFn = (x) => x) {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (keyFn(sorted[mid]) < target) low = mid + 1;
    else high = mid;
  }
  return low;
}
export function upperBound(sorted, target, keyFn = (x) => x) {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (keyFn(sorted[mid]) <= target) low = mid + 1;
    else high = mid;
  }
  return low;
}
export function binarySearch(sorted, target, keyFn = (x) => x) {
  const index = lowerBound(sorted, target, keyFn);
  if (index < sorted.length && keyFn(sorted[index]) === target) return index;
  return -1;
}
export function unique(values) {
  return [...new Set(values)];
}
export function groupBy(items, keyFn) {
  const groups = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}
export function chunk(items, size) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}
export function zip(a, b) {
  const pairs = [];
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i += 1) pairs.push([a[i], b[i]]);
  return pairs;
}
export function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value).sort();
  const parts = keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
  return `{${parts.join(",")}}`;
}
export function fnv1a(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
export function hashValue(value) {
  return fnv1a(stableStringify(value));
}
export function hashChain(previousHash, value) {
  return fnv1a(`${previousHash}:${stableStringify(value)}`);
}
export const Easing = {
  linear: (t) => t,
  easeInQuad: (t) => t * t,
  easeOutQuad: (t) => 1 - (1 - t) * (1 - t),
  easeInOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2),
  easeInCubic: (t) => t * t * t,
  easeOutCubic: (t) => 1 - (1 - t) ** 3,
  easeInOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2),
  easeOutBack: (t) => 1 + 2.70158 * ((t - 1) ** 3) + 1.70158 * ((t - 1) ** 2),
  easeOutElastic: (t) => {
    if (t === 0 || t === 1) return t;
    return (2 ** (-10 * t)) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
  },
  easeOutBounce: (t) => {
    if (t < 1 / 2.75) return 7.5625 * t * t;
    if (t < 2 / 2.75) return 7.5625 * ((t - 1.5 / 2.75) ** 2) + 0.75;
    if (t < 2.5 / 2.75) return 7.5625 * ((t - 2.25 / 2.75) ** 2) + 0.9375;
    return 7.5625 * ((t - 2.625 / 2.75) ** 2) + 0.984375;
  },
};
export function applyEasing(name, t) {
  const fn = Easing[name] || Easing.linear;
  return fn(clamp01(t));
}
export function formatTime(seconds) {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  const whole = Math.floor(rest);
  const tenths = Math.floor((rest - whole) * 10);
  return `${minutes}:${String(whole).padStart(2, "0")}.${tenths}`;
}
export function formatScore(score) {
  return Math.round(score).toString().padStart(7, "0");
}
export function formatPercent(ratio, digits = 2) {
  return `${(ratio * 100).toFixed(digits)}%`;
}
export class RingBuffer {
  constructor(capacity) {
    this.capacity = Math.max(1, capacity);
    this.items = [];
  }
  push(item) {
    this.items.push(item);
    if (this.items.length > this.capacity) this.items.shift();
    return item;
  }
  get size() {
    return this.items.length;
  }
  last() {
    return this.items[this.items.length - 1];
  }
  toArray() {
    return [...this.items];
  }
  clear() {
    this.items.length = 0;
  }
  average() {
    return mean(this.items);
  }
}
export class Emitter {
  constructor() {
    this.handlers = new Map();
  }
  on(event, handler) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event).add(handler);
    return () => this.off(event, handler);
  }
  once(event, handler) {
    const wrapped = (payload) => {
      this.off(event, wrapped);
      handler(payload);
    };
    return this.on(event, wrapped);
  }
  off(event, handler) {
    const set = this.handlers.get(event);
    if (set) set.delete(handler);
  }
  emit(event, payload) {
    const set = this.handlers.get(event);
    if (!set) return 0;
    let delivered = 0;
    for (const handler of [...set]) {
      handler(payload);
      delivered += 1;
    }
    return delivered;
  }
  clear() {
    this.handlers.clear();
  }
}
export class PriorityQueue {
  constructor(compare = (a, b) => a - b) {
    this.compare = compare;
    this.heap = [];
  }
  get size() {
    return this.heap.length;
  }
  peek() {
    return this.heap[0];
  }
  push(item) {
    this.heap.push(item);
    this.#bubbleUp(this.heap.length - 1);
  }
  pop() {
    if (this.heap.length === 0) return undefined;
    const top = this.heap[0];
    const last = this.heap.pop();
    if (this.heap.length > 0) {
      this.heap[0] = last;
      this.#sinkDown(0);
    }
    return top;
  }
  #bubbleUp(index) {
    let current = index;
    while (current > 0) {
      const parent = Math.floor((current - 1) / 2);
      if (this.compare(this.heap[current], this.heap[parent]) >= 0) break;
      [this.heap[current], this.heap[parent]] = [this.heap[parent], this.heap[current]];
      current = parent;
    }
  }
  #sinkDown(index) {
    let current = index;
    for (;;) {
      const left = current * 2 + 1;
      const right = left + 1;
      let smallest = current;
      if (left < this.heap.length && this.compare(this.heap[left], this.heap[smallest]) < 0) smallest = left;
      if (right < this.heap.length && this.compare(this.heap[right], this.heap[smallest]) < 0) smallest = right;
      if (smallest === current) break;
      [this.heap[current], this.heap[smallest]] = [this.heap[smallest], this.heap[current]];
      current = smallest;
    }
  }
}
export function parseHexColor(hex) {
  const clean = hex.replace("#", "");
  const value = Number.parseInt(clean, 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}
export function toHexColor(color) {
  const part = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${part(color.r)}${part(color.g)}${part(color.b)}`;
}
export function lerpColor(aHex, bHex, t) {
  const a = parseHexColor(aHex);
  const b = parseHexColor(bHex);
  return toHexColor({ r: lerp(a.r, b.r, t), g: lerp(a.g, b.g, t), b: lerp(a.b, b.b, t) });
}
export function movingAverage(values, windowSize) {
  const result = [];
  let windowSum = 0;
  for (let i = 0; i < values.length; i += 1) {
    windowSum += values[i];
    if (i >= windowSize) windowSum -= values[i - windowSize];
    const count = Math.min(i + 1, windowSize);
    result.push(windowSum / count);
  }
  return result;
}
export function exponentialSmoothing(values, alpha) {
  const result = [];
  let current = values.length > 0 ? values[0] : 0;
  for (const value of values) {
    current = alpha * value + (1 - alpha) * current;
    result.push(current);
  }
  return result;
}
export function normalize(values) {
  const low = minValue(values);
  const high = maxValue(values);
  const span = high - low || 1;
  return values.map((value) => (value - low) / span);
}
export function weightedMean(pairs) {
  let weighted = 0;
  let weights = 0;
  for (const [value, weight] of pairs) {
    weighted += value * weight;
    weights += weight;
  }
  return weights === 0 ? 0 : weighted / weights;
}
export function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}
export function assertFinite(name, value) {
  if (!Number.isFinite(value)) throw new TypeError(`${name} must be a finite number`);
  return value;
}
export function assertRange(name, value, min, max) {
  assertFinite(name, value);
  if (value < min || value > max) throw new RangeError(`${name} must be between ${min} and ${max}`);
  return value;
}
