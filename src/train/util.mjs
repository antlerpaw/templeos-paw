export function clamp(value, min, max) {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}
export function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}
export function invLerp(a, b, value) {
  if (a === b) {
    return 0;
  }
  return clamp((value - a) / (b - a), 0, 1);
}
export function remap(value, inMin, inMax, outMin, outMax) {
  return lerp(outMin, outMax, invLerp(inMin, inMax, value));
}
export function roundTo(value, step) {
  if (step <= 0) {
    return value;
  }
  return Math.round(value / step) * step;
}
export function sum(items, fn = (x) => x) {
  let total = 0;
  for (const item of items) {
    total += fn(item) || 0;
  }
  return total;
}
export function average(items, fn = (x) => x) {
  if (!items.length) {
    return 0;
  }
  return sum(items, fn) / items.length;
}
export function median(items) {
  if (!items.length) {
    return 0;
  }
  const sorted = [...items].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}
export function percentile(items, p) {
  if (!items.length) {
    return 0;
  }
  const sorted = [...items].sort((a, b) => a - b);
  const idx = clamp(Math.ceil((p / 100) * sorted.length) - 1, 0, sorted.length - 1);
  return sorted[idx];
}
export function groupBy(items, keyFn) {
  const groups = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(item);
  }
  return groups;
}
export function sortBy(items, keyFn, descending = false) {
  const dir = descending ? -1 : 1;
  return [...items].sort((a, b) => {
    const ka = keyFn(a);
    const kb = keyFn(b);
    if (ka < kb) {
      return -dir;
    }
    if (ka > kb) {
      return dir;
    }
    return 0;
  });
}
export function unique(items) {
  return [...new Set(items)];
}
export function formatClock(minutes) {
  const total = ((Math.floor(minutes) % 1440) + 1440) % 1440;
  const hh = Math.floor(total / 60);
  const mm = total % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}
export function parseClock(text) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(text).trim());
  if (!match) {
    throw new Error(`bad clock: ${text}`);
  }
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh > 23 || mm > 59) {
    throw new Error(`bad clock: ${text}`);
  }
  return hh * 60 + mm;
}
export function formatMoney(amount) {
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);
  return `${sign}${abs.toFixed(2)} paw`;
}
export function formatDuration(minutes) {
  const total = Math.max(0, Math.round(minutes));
  if (total < 60) {
    return `${total} min`;
  }
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (m === 0) {
    return `${h} h`;
  }
  return `${h} h ${m} min`;
}
export function distance2d(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}
export function deepClone(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  return JSON.parse(JSON.stringify(value));
}
export function assertFinite(value, label) {
  if (!Number.isFinite(value)) {
    throw new Error(`${label} must be finite`);
  }
  return value;
}
export class MovingAverage {
  constructor(windowSize = 20) {
    this.windowSize = Math.max(1, windowSize);
    this.values = [];
  }
  push(value) {
    this.values.push(value);
    if (this.values.length > this.windowSize) {
      this.values.shift();
    }
    return this.value();
  }
  value() {
    return average(this.values);
  }
  reset() {
    this.values = [];
  }
}
export class RingBuffer {
  constructor(capacity = 100) {
    this.capacity = Math.max(1, capacity);
    this.items = [];
  }
  push(item) {
    this.items.push(item);
    if (this.items.length > this.capacity) {
      this.items.shift();
    }
  }
  last() {
    return this.items[this.items.length - 1] ?? null;
  }
  toArray() {
    return [...this.items];
  }
  clear() {
    this.items = [];
  }
}
export class PriorityQueue {
  constructor() {
    this.heap = [];
  }
  get size() {
    return this.heap.length;
  }
  push(value, priority) {
    this.heap.push({ value, priority });
    this.bubbleUp(this.heap.length - 1);
  }
  bubbleUp(index) {
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.heap[parent].priority <= this.heap[index].priority) {
        break;
      }
      const tmp = this.heap[parent];
      this.heap[parent] = this.heap[index];
      this.heap[index] = tmp;
      index = parent;
    }
  }
  pop() {
    if (!this.heap.length) {
      return null;
    }
    const top = this.heap[0];
    const last = this.heap.pop();
    if (this.heap.length) {
      this.heap[0] = last;
      this.sinkDown(0);
    }
    return top.value;
  }
  sinkDown(index) {
    for (;;) {
      const left = index * 2 + 1;
      const right = left + 1;
      let smallest = index;
      if (left < this.heap.length && this.heap[left].priority < this.heap[smallest].priority) {
        smallest = left;
      }
      if (right < this.heap.length && this.heap[right].priority < this.heap[smallest].priority) {
        smallest = right;
      }
      if (smallest === index) {
        break;
      }
      const tmp = this.heap[smallest];
      this.heap[smallest] = this.heap[index];
      this.heap[index] = tmp;
      index = smallest;
    }
  }
}
export class Emitter {
  constructor() {
    this.handlers = new Map();
  }
  on(event, handler) {
    if (!this.handlers.has(event)) {
      this.handlers.set(event, []);
    }
    this.handlers.get(event).push(handler);
    return () => this.off(event, handler);
  }
  off(event, handler) {
    const list = this.handlers.get(event) || [];
    this.handlers.set(event, list.filter((h) => h !== handler));
  }
  emit(event, payload) {
    const list = [...(this.handlers.get(event) || [])];
    for (const handler of list) {
      handler(payload);
    }
    return list.length;
  }
}
export function histogram(items, bucketSize) {
  const buckets = new Map();
  for (const item of items) {
    const bucket = Math.floor(item / bucketSize) * bucketSize;
    buckets.set(bucket, (buckets.get(bucket) || 0) + 1);
  }
  return [...buckets.entries()].sort((a, b) => a[0] - b[0]).map(([bucket, count]) => ({ bucket, count }));
}
export function sparkline(values) {
  if (!values.length) {
    return "";
  }
  const glyphs = " .:-=+*#%@";
  const min = Math.min(...values);
  const max = Math.max(...values);
  let out = "";
  for (const value of values) {
    const t = max === min ? 0.5 : (value - min) / (max - min);
    out += glyphs[Math.round(t * (glyphs.length - 1))];
  }
  return out;
}
