const CRC16_TABLE = (() => {
  const table = new Uint16Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = i << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) : (crc << 1);
      crc &= 0xffff;
    }
    table[i] = crc;
  }
  return table;
})();
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = i;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
    }
    table[i] = crc >>> 0;
  }
  return table;
})();
const encoder = new TextEncoder();
export function utf8Bytes(text) {
  return encoder.encode(String(text));
}
export function byteLength(text) {
  return utf8Bytes(text).length;
}
export function crc16(data) {
  const bytes = typeof data === 'string' ? utf8Bytes(data) : data;
  let crc = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = (((crc << 8) ^ CRC16_TABLE[((crc >> 8) ^ bytes[i]) & 0xff]) & 0xffff);
  }
  return crc;
}
export function crc32(data, initial = 0) {
  const bytes = typeof data === 'string' ? utf8Bytes(data) : data;
  let crc = (initial ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = (CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function hashTag(key) {
  const text = String(key);
  const open = text.indexOf('{');
  if (open === -1) return text;
  const close = text.indexOf('}', open + 1);
  if (close === -1 || close === open + 1) return text;
  return text.slice(open + 1, close);
}
export function keySlot(key, slotCount = 16384) {
  return crc16(hashTag(key)) % slotCount;
}
export function fnv1a(text, seed = 0x811c9dc5) {
  let hash = seed >>> 0;
  const bytes = utf8Bytes(text);
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}
export function murmur64(text, seed = 0) {
  const bytes = utf8Bytes(text);
  const m = 0xc6a4a7935bd1e995n;
  const r = 47n;
  let h = BigInt(seed >>> 0) ^ (BigInt(bytes.length) * m);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const blocks = Math.floor(bytes.length / 8);
  for (let i = 0; i < blocks; i += 1) {
    let k = view.getBigUint64(i * 8, true);
    k = (k * m) & 0xffffffffffffffffn;
    k ^= k >> r;
    k = (k * m) & 0xffffffffffffffffn;
    h ^= k;
    h = (h * m) & 0xffffffffffffffffn;
  }
  const tail = bytes.length % 8;
  const base = blocks * 8;
  let tailValue = 0n;
  for (let i = tail - 1; i >= 0; i -= 1) {
    tailValue = (tailValue << 8n) | BigInt(bytes[base + i]);
  }
  if (tail > 0) {
    h ^= tailValue;
    h = (h * m) & 0xffffffffffffffffn;
  }
  h ^= h >> r;
  h = (h * m) & 0xffffffffffffffffn;
  h ^= h >> r;
  return h & 0xffffffffffffffffn;
}
export function splitmix32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x9e3779b9) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
    return ((z ^ (z >>> 15)) >>> 0) / 4294967296;
  };
}
export class SeededRandom {
  constructor(seed = 123456789) {
    this.nextFloat = splitmix32(seed);
    this.seed = seed;
  }
  float() { return this.nextFloat(); }
  int(maxExclusive) {
    if (maxExclusive <= 0) return 0;
    return Math.floor(this.nextFloat() * maxExclusive);
  }
  intRange(min, maxInclusive) {
    return min + this.int(maxInclusive - min + 1);
  }
  pick(array) {
    if (array.length === 0) return undefined;
    return array[this.int(array.length)];
  }
  shuffle(array) {
    const out = [...array];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = this.int(i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
  sample(array, count) {
    if (count >= array.length) return this.shuffle(array);
    const copy = [...array];
    const out = [];
    for (let i = 0; i < count; i += 1) {
      const j = i + this.int(copy.length - i);
      [copy[i], copy[j]] = [copy[j], copy[i]];
      out.push(copy[i]);
    }
    return out;
  }
}
export function globToRegExp(pattern) {
  const text = String(pattern);
  let source = '^';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '*') {
      source += '.*';
      i += 1;
    } else if (ch === '?') {
      source += '.';
      i += 1;
    } else if (ch === '\\' && i + 1 < text.length) {
      source += escapeRegExpChar(text[i + 1]);
      i += 2;
    } else if (ch === '[') {
      let j = i + 1;
      let negated = false;
      if (text[j] === '^') { negated = true; j += 1; }
      let cls = '';
      let closed = false;
      while (j < text.length) {
        if (text[j] === ']' && cls.length > 0) { closed = true; break; }
        if (text[j] === '\\' && j + 1 < text.length) {
          cls += escapeClassChar(text[j + 1]);
          j += 2;
        } else {
          cls += escapeClassChar(text[j]);
          j += 1;
        }
      }
      if (!closed) {
        source += '\\[';
        i += 1;
      } else {
        source += `[${negated ? '^' : ''}${cls}]`;
        i = j + 1;
      }
    } else {
      source += escapeRegExpChar(ch);
      i += 1;
    }
  }
  source += '$';
  return new RegExp(source, 's');
}
function escapeRegExpChar(ch) {
  return /[.+^${}()|[\]\\]/.test(ch) ? `\\${ch}` : ch;
}
function escapeClassChar(ch) {
  if (ch === '-') return '-';
  return /[\]\\^]/.test(ch) ? `\\${ch}` : ch;
}
const globCache = new Map();
export function globMatch(pattern, value) {
  const key = String(pattern);
  let regex = globCache.get(key);
  if (!regex) {
    if (globCache.size > 512) globCache.clear();
    regex = globToRegExp(key);
    globCache.set(key, regex);
  }
  return regex.test(String(value));
}
export function compareStrings(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
export function compareLexBound(member, bound) {
  if (bound.kind === 'minus') return 1;
  if (bound.kind === 'plus') return -1;
  const cmp = compareStrings(member, bound.value);
  if (cmp !== 0) return cmp;
  return bound.exclusive ? -1 : 0;
}
export function parseLexBound(value) {
  const text = String(value);
  if (text === '-') return { kind: 'minus', value: '', exclusive: false };
  if (text === '+') return { kind: 'plus', value: '', exclusive: false };
  if (text.startsWith('[')) return { kind: 'value', value: text.slice(1), exclusive: false };
  if (text.startsWith('(')) return { kind: 'value', value: text.slice(1), exclusive: true };
  throw new Error(`min or max not valid string range item: ${text}`);
}
export class MinHeap {
  constructor(compare = (a, b) => a - b) {
    this.items = [];
    this.compare = compare;
  }
  get size() { return this.items.length; }
  peek() { return this.items.length > 0 ? this.items[0] : undefined; }
  push(item) {
    const items = this.items;
    items.push(item);
    let idx = items.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.compare(items[idx], items[parent]) >= 0) break;
      [items[idx], items[parent]] = [items[parent], items[idx]];
      idx = parent;
    }
    return this;
  }
  pop() {
    const items = this.items;
    if (items.length === 0) return undefined;
    const top = items[0];
    const last = items.pop();
    if (items.length > 0) {
      items[0] = last;
      let idx = 0;
      for (;;) {
        const left = idx * 2 + 1;
        const right = left + 1;
        let smallest = idx;
        if (left < items.length && this.compare(items[left], items[smallest]) < 0) smallest = left;
        if (right < items.length && this.compare(items[right], items[smallest]) < 0) smallest = right;
        if (smallest === idx) break;
        [items[idx], items[smallest]] = [items[smallest], items[idx]];
        idx = smallest;
      }
    }
    return top;
  }
  clear() { this.items.length = 0; }
  rebuild(items) {
    this.items = [...items];
    for (let i = (this.items.length >> 1) - 1; i >= 0; i -= 1) {
      let idx = i;
      for (;;) {
        const left = idx * 2 + 1;
        const right = left + 1;
        let smallest = idx;
        if (left < this.items.length && this.compare(this.items[left], this.items[smallest]) < 0) smallest = left;
        if (right < this.items.length && this.compare(this.items[right], this.items[smallest]) < 0) smallest = right;
        if (smallest === idx) break;
        [this.items[idx], this.items[smallest]] = [this.items[smallest], this.items[idx]];
        idx = smallest;
      }
    }
  }
  toArray() { return [...this.items]; }
}
export function estimateStringBytes(text) {
  return 24 + byteLength(text);
}
export function estimateMapBytes(map) {
  let total = 56;
  for (const [k, v] of map) total += estimateStringBytes(k) + estimateStringBytes(String(v)) + 16;
  return total;
}
export function estimateSetBytes(set) {
  let total = 56;
  for (const member of set) total += estimateStringBytes(member) + 16;
  return total;
}
export function base64Encode(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
export function base64Decode(text) {
  const binary = atob(String(text));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
export function hexEncode(bytes) {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}
export function nowMs(clock) {
  return clock ? clock() : Date.now();
}
export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)}K`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)}M`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)}G`;
}
export function parseMemorySize(value) {
  if (typeof value === 'number') return Math.floor(value);
  const match = /^([0-9]+(?:\.[0-9]+)?)\s*([kmgt]?b?)?$/i.exec(String(value).trim());
  if (!match) throw new Error(`invalid memory size: ${value}`);
  const amount = Number(match[1]);
  const unit = (match[2] || '').toLowerCase();
  const multipliers = { '': 1, b: 1, k: 1000, kb: 1024, m: 1000 ** 2, mb: 1024 ** 2, g: 1000 ** 3, gb: 1024 ** 3, t: 1000 ** 4, tb: 1024 ** 4 };
  return Math.floor(amount * (multipliers[unit] ?? 1));
}
export function deepFreezeCopy(value) {
  if (Array.isArray(value)) return value.map(deepFreezeCopy);
  if (value instanceof Map) return new Map([...value].map(([k, v]) => [k, deepFreezeCopy(v)]));
  if (value instanceof Set) return new Set([...value].map(deepFreezeCopy));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = deepFreezeCopy(v);
    return out;
  }
  return value;
}
