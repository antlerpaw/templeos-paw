export function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}
export function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}
export function round2(value) {
  return Math.round(value * 100) / 100;
}
export function createRng(seed = 1) {
  let state = (seed >>> 0) || 2654435769;
  const rng = {
    get state() {
      return state >>> 0;
    },
    set state(next) {
      state = (next >>> 0) || 2654435769;
    },
    next() {
      state = (state + 1831565813) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    range(min, max) {
      return min + rng.next() * (max - min);
    },
    int(min, max) {
      return Math.floor(rng.range(min, max + 1));
    },
    chance(probability) {
      return rng.next() < probability;
    },
    pick(items) {
      if (!items.length) return undefined;
      return items[Math.floor(rng.next() * items.length)];
    },
    weighted(entries) {
      let total = 0;
      for (const entry of entries) total += Math.max(0, entry.weight);
      if (total <= 0) return entries[0]?.value;
      let roll = rng.next() * total;
      for (const entry of entries) {
        roll -= Math.max(0, entry.weight);
        if (roll <= 0) return entry.value;
      }
      return entries[entries.length - 1].value;
    },
    shuffle(items) {
      const copy = [...items];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(rng.next() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    },
  };
  return rng;
}
export function hashString(text) {
  let h1 = 2166136261;
  let h2 = 42424242;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 16777619);
    h2 = Math.imul(h2 ^ code, 1597334677);
    h2 ^= h2 >>> 13;
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  const parts = [];
  for (const key of keys) {
    if (value[key] === undefined) continue;
    parts.push(`${JSON.stringify(key)}:${stableStringify(value[key])}`);
  }
  return `{${parts.join(',')}}`;
}
export function checksum(value) {
  return hashString(stableStringify(value));
}
export function gaussianScore(value, ideal, tolerance) {
  const sigma = Math.max(0.0001, tolerance);
  const distance = (value - ideal) / sigma;
  return Math.exp(-0.5 * distance * distance);
}
export function formatCoins(amount) {
  return `${Math.round(amount)} monet`;
}
export function formatClock(tickInDay) {
  const minutes = 9 * 60 + Math.floor(tickInDay);
  const hh = Math.floor(minutes / 60) % 24;
  const mm = minutes % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
export function seasonForDay(day) {
  const seasons = ['spring', 'summer', 'autumn', 'winter'];
  return seasons[Math.floor(((day - 1) % 28) / 7)];
}
export function dayOfSeason(day) {
  return ((day - 1) % 7) + 1;
}
export function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}
export function sumBy(items, fn) {
  let total = 0;
  for (const item of items) total += fn(item);
  return total;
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
export function movingAverage(values, windowSize) {
  if (!values.length) return 0;
  const slice = values.slice(-windowSize);
  return sumBy(slice, (v) => v) / slice.length;
}
export class CookingError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CookingError';
    this.code = code;
  }
}
export function requireCondition(condition, code, message) {
  if (!condition) throw new CookingError(code, message);
}
