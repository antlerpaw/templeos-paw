import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
export class Net16Error extends Error {
  constructor(code, message, status = 400, extra = {}) {
    super(message);
    this.name = 'Net16Error';
    this.code = code;
    this.errcode = code;
    this.status = status;
    Object.assign(this, extra);
  }
}
export const ERR = {
  BAD_JSON: 'M_BAD_JSON', NOT_JSON: 'M_NOT_JSON', MISSING_PARAM: 'M_MISSING_PARAM',
  INVALID_PARAM: 'M_INVALID_PARAM', UNKNOWN: 'M_UNKNOWN', FORBIDDEN: 'M_FORBIDDEN',
  NOT_FOUND: 'M_NOT_FOUND', UNAUTHORIZED: 'M_UNAUTHORIZED', LIMIT_EXCEEDED: 'M_LIMIT_EXCEEDED',
  USER_IN_USE: 'M_USER_IN_USE', ROOM_IN_USE: 'M_ROOM_IN_USE', BAD_STATE: 'M_BAD_STATE',
  TOO_LARGE: 'M_TOO_LARGE', UNSUPPORTED: 'M_UNSUPPORTED', CONFLICT: 'M_CONFLICT',
};
export function fail(code, message, status = 400, extra = {}) {
  throw new Net16Error(code, message, status, extra);
}
export function assertOk(cond, code, message, status = 400) {
  if (!cond) fail(code, message, status);
  return true;
}
export function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && !Buffer.isBuffer(v);
}
export function requireObject(v, name) {
  assertOk(isPlainObject(v), ERR.INVALID_PARAM, `${name} must be an object`);
  return v;
}
export function requireString(v, name, { min = 1, max = 100000 } = {}) {
  assertOk(typeof v === 'string' && v.length >= min && v.length <= max,
    ERR.INVALID_PARAM, `${name} must be a string of ${min}..${max} chars`);
  return v;
}
export function optionalString(v, name, fallback = undefined) {
  if (v === undefined || v === null) return fallback;
  return requireString(v, name, { min: 0 });
}
export function requireInt(v, name, { min = -Infinity, max = Infinity } = {}) {
  assertOk(Number.isInteger(v) && v >= min && v <= max,
    ERR.INVALID_PARAM, `${name} must be an integer in [${min},${max}]`);
  return v;
}
export function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
export function deepClone(v) {
  if (v === undefined) return undefined;
  return JSON.parse(JSON.stringify(v));
}
export function deepFreeze(v) {
  if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) deepFreeze(v[k]);
    Object.freeze(v);
  }
  return v;
}
export function canonicalStringify(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') {
    assertOk(Number.isFinite(value), ERR.BAD_JSON, 'non-finite number is not canonical JSON');
    return JSON.stringify(value);
  }
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalStringify).join(',') + ']';
  if (isPlainObject(value)) {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalStringify(value[k])).join(',') + '}';
  }
  return fail(ERR.BAD_JSON, `cannot canonicalise ${typeof value}`);
}
export function sha256Hex(data) {
  return createHash('sha256').update(typeof data === 'string' ? data : Buffer.from(data)).digest('hex');
}
export function sha256Base64(data) {
  return createHash('sha256').update(typeof data === 'string' ? data : Buffer.from(data)).digest('base64');
}
export function hmacHex(key, data) {
  return createHmac('sha256', String(key)).update(String(data)).digest('hex');
}
export function hashObject(obj) { return sha256Hex(canonicalStringify(obj)); }
export function shortHash(obj, len = 16) { return hashObject(obj).slice(0, len); }
export function base64UrlEncode(data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function base64UrlDecode(text) {
  requireString(text, 'base64url', { min: 0 });
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}
export function hexToBase64Url(hex) { return base64UrlEncode(Buffer.from(hex, 'hex')); }
export function constantTimeEqual(a, b) {
  const ba = Buffer.from(String(a)); const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}
export class VirtualClock {
  constructor(startMs = 1700000000000) {
    this.t = startMs;
    this.timers = [];
    this.nextTimerId = 1;
  }
  now() { return this.t; }
  iso() { return new Date(this.t).toISOString(); }
  set(ms) { requireInt(ms, 'clock.set'); this.t = ms; return this.t; }
  advance(ms) {
    requireInt(ms, 'clock.advance', { min: 0 });
    this.t += ms;
    this.runDue();
    return this.t;
  }
  schedule(delayMs, fn, label = '') {
    requireInt(delayMs, 'delayMs', { min: 0 });
    assertOk(typeof fn === 'function', ERR.INVALID_PARAM, 'timer fn must be a function');
    const timer = { id: this.nextTimerId++, at: this.t + delayMs, fn, label, cancelled: false };
    this.timers.push(timer);
    this.timers.sort((a, b) => a.at - b.at || a.id - b.id);
    return timer.id;
  }
  cancel(id) {
    const timer = this.timers.find((x) => x.id === id);
    if (timer) timer.cancelled = true;
    return Boolean(timer);
  }
  runDue() {
    let ran = 0;
    for (;;) {
      const idx = this.timers.findIndex((x) => !x.cancelled && x.at <= this.t);
      if (idx < 0) break;
      const [timer] = this.timers.splice(idx, 1);
      timer.fn(this.t);
      ran++;
    }
    this.timers = this.timers.filter((x) => !x.cancelled);
    return ran;
  }
  pending() { return this.timers.filter((x) => !x.cancelled).length; }
  nextDueIn() {
    const live = this.timers.filter((x) => !x.cancelled);
    return live.length ? Math.max(0, Math.min(...live.map((x) => x.at)) - this.t) : null;
  }
}
export class SeededRng {
  constructor(seed = 1) {
    this.state = (typeof seed === 'string' ? parseInt(sha256Hex(seed).slice(0, 8), 16) : seed) >>> 0;
    if (this.state === 0) this.state = 0x9e3779b9;
  }
  nextU32() {
    let x = this.state;
    x ^= x << 13; x >>>= 0;
    x ^= x >> 17;
    x ^= x << 5; x >>>= 0;
    this.state = x;
    return x;
  }
  nextFloat() { return this.nextU32() / 4294967296; }
  nextInt(min, max) {
    requireInt(min, 'min'); requireInt(max, 'max');
    assertOk(max >= min, ERR.INVALID_PARAM, 'max < min');
    return min + Math.floor(this.nextFloat() * (max - min + 1));
  }
  bytes(n) {
    requireInt(n, 'n', { min: 0, max: 100000 });
    const out = Buffer.alloc(Math.ceil(n / 4) * 4);
    for (let i = 0; i < out.length; i += 4) out.writeUInt32LE(this.nextU32(), i);
    return Buffer.from(out.subarray(0, n));
  }
  hex(nBytes = 16) { return this.bytes(nBytes).toString('hex'); }
  token(prefix = '', nBytes = 12) { return prefix + base64UrlEncode(this.bytes(nBytes)); }
  pick(arr) {
    assertOk(Array.isArray(arr) && arr.length > 0, ERR.INVALID_PARAM, 'pick from empty array');
    return arr[this.nextInt(0, arr.length - 1)];
  }
  shuffle(arr) {
    const out = [...arr];
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.nextInt(0, i);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
  chance(p) { return this.nextFloat() < p; }
}
const USER_RE = /^@([a-z0-9._=\-/+]+):([a-z0-9.\-]+(?::[0-9]+)?)$/;
const ROOM_RE = /^!([A-Za-z0-9._=\-/+]+):([a-z0-9.\-]+(?::[0-9]+)?)$/;
const ALIAS_RE = /^#([a-z0-9._=\-/+]+):([a-z0-9.\-]+(?::[0-9]+)?)$/;
export function parseUserId(userId) {
  const m = typeof userId === 'string' && userId.match(USER_RE);
  if (!m) return null;
  return { localpart: m[1], server: m[2], userId };
}
export function parseRoomId(roomId) {
  const m = typeof roomId === 'string' && roomId.match(ROOM_RE);
  if (!m) return null;
  return { localpart: m[1], server: m[2], roomId };
}
export function parseAlias(alias) {
  const m = typeof alias === 'string' && alias.match(ALIAS_RE);
  if (!m) return null;
  return { localpart: m[1], server: m[2], alias };
}
export function isValidUserId(v) { return parseUserId(v) !== null; }
export function isValidRoomId(v) { return parseRoomId(v) !== null; }
export function isValidAlias(v) { return parseAlias(v) !== null; }
export function serverOfId(id) {
  return parseUserId(id)?.server || parseRoomId(id)?.server || parseAlias(id)?.server || null;
}
export function makeUserId(localpart, server) {
  requireString(localpart, 'localpart');
  assertOk(/^[a-z0-9._=\-/+]+$/.test(localpart), ERR.INVALID_PARAM, `bad localpart ${localpart}`);
  requireString(server, 'server');
  return `@${localpart}:${server}`;
}
export function normaliseLocalpart(input) {
  requireString(input, 'username');
  const local = input.startsWith('@') ? (parseUserId(input)?.localpart || '') : input.toLowerCase();
  assertOk(/^[a-z0-9._=\-/+]+$/.test(local), ERR.INVALID_PARAM, `bad username ${input}`);
  return local;
}
export function isValidEventType(type) {
  return typeof type === 'string' && /^[a-z0-9]+(\.[a-z0-9_]+)+$/.test(type) && type.length <= 255;
}
export function encodeSinceToken(seq) { return 's' + requireInt(seq, 'seq', { min: 0 }); }
export function decodeSinceToken(token) {
  if (token === undefined || token === null || token === '') return null;
  if (typeof token === 'number') return token;
  const m = String(token).match(/^s(\d+)$/);
  assertOk(m, ERR.INVALID_PARAM, `bad since token ${token}`);
  return parseInt(m[1], 10);
}
export function encodePageToken(seq, roomId = '') {
  return base64UrlEncode(JSON.stringify({ s: seq, r: roomId }));
}
export function decodePageToken(token) {
  if (!token) return null;
  try {
    const obj = JSON.parse(base64UrlDecode(token).toString('utf8'));
    assertOk(Number.isInteger(obj.s), ERR.INVALID_PARAM, 'bad page token');
    return obj;
  } catch (e) {
    if (e instanceof Net16Error) throw e;
    return fail(ERR.INVALID_PARAM, 'bad page token');
  }
}
export class RateLimiter {
  constructor({ clock, capacity = 100, refillPerSecond = 10, costDefault = 1 } = {}) {
    this.clock = clock || new VirtualClock();
    this.capacity = capacity;
    this.refillPerSecond = refillPerSecond;
    this.costDefault = costDefault;
    this.buckets = new Map();
    this.rejected = 0;
    this.accepted = 0;
  }
  bucket(key) {
    if (!this.buckets.has(key)) this.buckets.set(key, { tokens: this.capacity, last: this.clock.now() });
    const b = this.buckets.get(key);
    const elapsed = Math.max(0, this.clock.now() - b.last) / 1000;
    b.tokens = Math.min(this.capacity, b.tokens + elapsed * this.refillPerSecond);
    b.last = this.clock.now();
    return b;
  }
  tryAcquire(key, cost = this.costDefault) {
    const b = this.bucket(key);
    if (b.tokens >= cost) { b.tokens -= cost; this.accepted++; return { allowed: true, remaining: Math.floor(b.tokens) }; }
    this.rejected++;
    const retryAfterMs = Math.ceil(((cost - b.tokens) / this.refillPerSecond) * 1000);
    return { allowed: false, remaining: Math.floor(b.tokens), retryAfterMs };
  }
  acquireOrThrow(key, cost = this.costDefault) {
    const r = this.tryAcquire(key, cost);
    if (!r.allowed) {
      fail(ERR.LIMIT_EXCEEDED, `rate limited: ${key}`, 429, { retry_after_ms: r.retryAfterMs });
    }
    return r;
  }
  peek(key) { return Math.floor(this.bucket(key).tokens); }
  reset(key) {
    if (key === undefined) this.buckets.clear(); else this.buckets.delete(key);
  }
  stats() { return { accepted: this.accepted, rejected: this.rejected, buckets: this.buckets.size }; }
}
export class LruCache {
  constructor(max = 256) { this.max = max; this.map = new Map(); this.hits = 0; this.misses = 0; }
  get(key) {
    if (!this.map.has(key)) { this.misses++; return undefined; }
    this.hits++;
    const v = this.map.get(key);
    this.map.delete(key); this.map.set(key, v);
    return v;
  }
  set(key, value) {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
    return value;
  }
  has(key) { return this.map.has(key); }
  delete(key) { return this.map.delete(key); }
  clear() { this.map.clear(); }
  get size() { return this.map.size; }
  keys() { return [...this.map.keys()]; }
}
export class RingBuffer {
  constructor(capacity = 128) { this.capacity = capacity; this.items = []; }
  push(item) {
    this.items.push(item);
    while (this.items.length > this.capacity) this.items.shift();
    return item;
  }
  toArray() { return [...this.items]; }
  last(n = 1) { return this.items.slice(-n); }
  clear() { this.items = []; }
  get size() { return this.items.length; }
}
export class Emitter {
  constructor() { this.handlers = new Map(); }
  on(name, fn) {
    if (!this.handlers.has(name)) this.handlers.set(name, new Set());
    this.handlers.get(name).add(fn);
    return () => this.off(name, fn);
  }
  once(name, fn) {
    const off = this.on(name, (payload) => { off(); fn(payload); });
    return off;
  }
  off(name, fn) { this.handlers.get(name)?.delete(fn); }
  emit(name, payload) {
    let count = 0;
    for (const fn of [...(this.handlers.get(name) || [])]) { fn(payload); count++; }
    for (const fn of [...(this.handlers.get('*') || [])]) { fn({ name, payload }); count++; }
    return count;
  }
  listenerCount(name) { return this.handlers.get(name)?.size || 0; }
  clear() { this.handlers.clear(); }
}
export function sortBy(arr, keyFn) {
  return [...arr].sort((a, b) => {
    const ka = keyFn(a); const kb = keyFn(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}
export function groupBy(arr, keyFn) {
  const out = new Map();
  for (const item of arr) {
    const k = keyFn(item);
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(item);
  }
  return out;
}
export function unique(arr) { return [...new Set(arr)]; }
export function diffSets(a, b) {
  const sa = new Set(a); const sb = new Set(b);
  return { added: [...sb].filter((x) => !sa.has(x)), removed: [...sa].filter((x) => !sb.has(x)),
    common: [...sa].filter((x) => sb.has(x)) };
}
export function paginate(arr, { from = 0, limit = 50 } = {}) {
  requireInt(from, 'from', { min: 0 });
  requireInt(limit, 'limit', { min: 1, max: 10000 });
  const chunk = arr.slice(from, from + limit);
  const next = from + chunk.length;
  return { chunk, total: arr.length, nextFrom: next < arr.length ? next : null, truncated: next < arr.length };
}
export function truncateText(text, max = 200) {
  const s = String(text ?? '');
  return s.length <= max ? s : s.slice(0, Math.max(0, max - 1)) + '…';
}
export function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
export function mentionRegex(userId) {
  const escaped = String(userId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(escaped);
}
export function extractMentions(body) {
  const found = String(body || '').match(/@[a-z0-9._=\-/+]+:[a-z0-9.\-]+/g) || [];
  return unique(found);
}
export function formatBytes(n) {
  requireInt(n, 'bytes', { min: 0 });
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MiB`;
}
export function mimeFromName(name) {
  const ext = String(name || '').split('.').pop()?.toLowerCase();
  const table = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', txt: 'text/plain', md: 'text/markdown', json: 'application/json',
    pdf: 'application/pdf', mp3: 'audio/mpeg', ogg: 'audio/ogg', mp4: 'video/mp4',
    webm: 'video/webm', svg: 'image/svg+xml' };
  return table[ext] || 'application/octet-stream';
}
export function summariseCounts(map) {
  const out = {};
  for (const [k, v] of map instanceof Map ? map : Object.entries(map)) out[k] = v;
  return out;
}
