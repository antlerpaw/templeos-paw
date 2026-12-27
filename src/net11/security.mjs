import { CLOSE_CODE, ERROR_KIND, WsError, policyError, toBuffer } from "./constants.mjs";
import { encodeUtf8, stripControlCharacters, truncateUtf8 } from "./utf8.mjs";
const TOKEN_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
export function isValidToken(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && TOKEN_PATTERN.test(value);
}
export function isValidSubprotocol(value) {
  return isValidToken(value);
}
export function validateSubprotocolList(list) {
  const seen = new Set();
  const valid = [];
  const invalid = [];
  for (const item of list ?? []) {
    const name = String(item).trim();
    if (!isValidSubprotocol(name)) {
      invalid.push(name);
      continue;
    }
    if (seen.has(name)) continue;
    seen.add(name);
    valid.push(name);
  }
  return { valid, invalid, ok: invalid.length === 0 };
}
export function assertSubprotocolList(list) {
  const result = validateSubprotocolList(list);
  if (!result.ok) throw policyError(`invalid subprotocol token(s): ${result.invalid.join(", ")}`);
  return result.valid;
}
export function parseOrigin(origin) {
  if (origin === null || origin === undefined || origin === "") {
    return { present: false, valid: false, scheme: null, host: null, port: null, serialized: null };
  }
  const text = String(origin).trim();
  if (text === "null") {
    return { present: true, valid: false, scheme: null, host: null, port: null, serialized: "null", opaque: true };
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    return { present: true, valid: false, scheme: null, host: null, port: null, serialized: text };
  }
  const hasPath = url.pathname !== "" && url.pathname !== "/";
  const valid = (url.protocol === "http:" || url.protocol === "https:") && !hasPath && !url.search && !url.hash && !url.username;
  return {
    present: true,
    valid,
    scheme: url.protocol.replace(/:$/, ""),
    host: url.hostname.toLowerCase(),
    port: url.port ? Number(url.port) : null,
    serialized: `${url.protocol}//${url.host.toLowerCase()}`,
  };
}
export function normalizeOrigin(origin) {
  const parsed = parseOrigin(origin);
  return parsed.valid ? parsed.serialized : null;
}
export function originMatchesHost(origin, host) {
  const parsed = parseOrigin(origin);
  if (!parsed.valid || !host) return false;
  return parsed.host === String(host).split(":")[0].toLowerCase();
}
export class OriginPolicy {
  constructor(options = {}) {
    this.allowed = new Set((options.allowedOrigins ?? []).map((o) => normalizeOrigin(o) ?? String(o).toLowerCase()));
    this.allowMissing = Boolean(options.allowMissingOrigin);
    this.allowAny = Boolean(options.allowAnyOrigin);
    this.allowedHosts = new Set((options.allowedHosts ?? []).map((h) => String(h).toLowerCase()));
    this.requireSameHost = Boolean(options.requireSameHost);
    this.denied = new Set((options.deniedOrigins ?? []).map((o) => normalizeOrigin(o) ?? String(o).toLowerCase()));
  }
  addAllowed(origin) {
    const normalized = normalizeOrigin(origin);
    if (!normalized) throw policyError(`cannot allow invalid origin: ${origin}`);
    this.allowed.add(normalized);
    return this;
  }
  addDenied(origin) {
    const normalized = normalizeOrigin(origin);
    if (!normalized) throw policyError(`cannot deny invalid origin: ${origin}`);
    this.denied.add(normalized);
    return this;
  }
  removeAllowed(origin) {
    this.allowed.delete(normalizeOrigin(origin) ?? String(origin).toLowerCase());
    return this;
  }
  check(origin, host = null) {
    const parsed = parseOrigin(origin);
    if (!parsed.present) {
      return this.allowMissing
        ? { allowed: true, reason: "missing-origin-allowed", parsed }
        : { allowed: false, reason: "missing-origin", parsed };
    }
    if (!parsed.valid) return { allowed: false, reason: "malformed-origin", parsed };
    if (this.denied.has(parsed.serialized)) return { allowed: false, reason: "denied-origin", parsed };
    if (this.requireSameHost && host && !originMatchesHost(origin, host)) {
      return { allowed: false, reason: "cross-host-origin", parsed };
    }
    if (this.allowedHosts.size > 0 && !this.allowedHosts.has(parsed.host)) {
      return { allowed: false, reason: "host-not-allowed", parsed };
    }
    if (this.allowAny) return { allowed: true, reason: "any-origin-allowed", parsed };
    if (this.allowed.size === 0) return { allowed: true, reason: "no-allowlist-configured", parsed };
    if (this.allowed.has(parsed.serialized)) return { allowed: true, reason: "allowlisted", parsed };
    return { allowed: false, reason: "origin-not-allowlisted", parsed };
  }
  assert(origin, host = null) {
    const result = this.check(origin, host);
    if (!result.allowed) {
      throw new WsError(`origin rejected: ${result.reason}`, {
        kind: ERROR_KIND.ORIGIN,
        closeCode: CLOSE_CODE.POLICY_VIOLATION,
        detail: result,
      });
    }
    return result;
  }
  snapshot() {
    return {
      allowedOrigins: [...this.allowed],
      deniedOrigins: [...this.denied],
      allowedHosts: [...this.allowedHosts],
      allowMissing: this.allowMissing,
      allowAny: this.allowAny,
      requireSameHost: this.requireSameHost,
    };
  }
}
export function checkOrigin(origin, options = {}) {
  return new OriginPolicy(options).check(origin, options.host ?? null);
}
export class TokenBucketLimiter {
  constructor(options = {}) {
    this.capacity = options.capacity ?? 100;
    this.refillPerSecond = options.refillPerSecond ?? 50;
    this.now = options.now ?? (() => Date.now());
    this.tokens = this.capacity;
    this.lastRefill = this.now();
    this.allowedCount = 0;
    this.rejectedCount = 0;
    if (this.capacity <= 0) throw new RangeError("capacity must be positive");
    if (this.refillPerSecond < 0) throw new RangeError("refillPerSecond must not be negative");
  }
  refill() {
    const current = this.now();
    const elapsedMs = Math.max(0, current - this.lastRefill);
    if (elapsedMs > 0 && this.refillPerSecond > 0) {
      const gained = (elapsedMs / 1000) * this.refillPerSecond;
      this.tokens = Math.min(this.capacity, this.tokens + gained);
    }
    this.lastRefill = current;
    return this.tokens;
  }
  available() {
    return this.refill();
  }
  tryAcquire(cost = 1) {
    if (cost <= 0) return true;
    this.refill();
    if (this.tokens >= cost) {
      this.tokens -= cost;
      this.allowedCount += 1;
      return true;
    }
    this.rejectedCount += 1;
    return false;
  }
  acquireOrThrow(cost = 1, label = "message") {
    if (!this.tryAcquire(cost)) {
      throw new WsError(`rate limit exceeded for ${label}`, {
        kind: ERROR_KIND.RATE_LIMIT,
        closeCode: CLOSE_CODE.POLICY_VIOLATION,
        detail: this.snapshot(),
      });
    }
    return true;
  }
  retryAfterMs(cost = 1) {
    this.refill();
    if (this.tokens >= cost) return 0;
    if (this.refillPerSecond === 0) return Infinity;
    return Math.ceil(((cost - this.tokens) / this.refillPerSecond) * 1000);
  }
  reset() {
    this.tokens = this.capacity;
    this.lastRefill = this.now();
    this.allowedCount = 0;
    this.rejectedCount = 0;
    return this;
  }
  snapshot() {
    return {
      capacity: this.capacity,
      refillPerSecond: this.refillPerSecond,
      tokens: Math.round(this.available() * 1000) / 1000,
      allowedCount: this.allowedCount,
      rejectedCount: this.rejectedCount,
    };
  }
}
export class SlidingWindowLimiter {
  constructor(options = {}) {
    this.limit = options.limit ?? 100;
    this.windowMs = options.windowMs ?? 60000;
    this.now = options.now ?? (() => Date.now());
    this.events = [];
    this.rejectedCount = 0;
    if (this.limit <= 0) throw new RangeError("limit must be positive");
    if (this.windowMs <= 0) throw new RangeError("windowMs must be positive");
  }
  prune() {
    const cutoff = this.now() - this.windowMs;
    while (this.events.length > 0 && this.events[0] <= cutoff) this.events.shift();
    return this.events.length;
  }
  count() {
    return this.prune();
  }
  tryAcquire(cost = 1) {
    this.prune();
    if (this.events.length + cost <= this.limit) {
      const stamp = this.now();
      for (let i = 0; i < cost; i += 1) this.events.push(stamp);
      return true;
    }
    this.rejectedCount += 1;
    return false;
  }
  retryAfterMs() {
    this.prune();
    if (this.events.length < this.limit) return 0;
    return Math.max(0, this.events[0] + this.windowMs - this.now());
  }
  reset() {
    this.events = [];
    this.rejectedCount = 0;
    return this;
  }
  snapshot() {
    return {
      limit: this.limit,
      windowMs: this.windowMs,
      count: this.count(),
      rejectedCount: this.rejectedCount,
      retryAfterMs: this.retryAfterMs(),
    };
  }
}
export class ByteRateLimiter {
  constructor(options = {}) {
    this.bucket = new TokenBucketLimiter({
      capacity: options.burstBytes ?? 1048576,
      refillPerSecond: options.bytesPerSecond ?? 524288,
      now: options.now,
    });
  }
  tryAcquireBytes(bytes) {
    return this.bucket.tryAcquire(Math.max(1, Math.ceil(bytes)));
  }
  snapshot() {
    return this.bucket.snapshot();
  }
  reset() {
    this.bucket.reset();
    return this;
  }
}
export class KeyedRateLimiter {
  constructor(factory) {
    this.factory = factory;
    this.limiters = new Map();
  }
  limiterFor(key) {
    const id = String(key);
    if (!this.limiters.has(id)) this.limiters.set(id, this.factory(id));
    return this.limiters.get(id);
  }
  tryAcquire(key, cost = 1) {
    return this.limiterFor(key).tryAcquire(cost);
  }
  remove(key) {
    return this.limiters.delete(String(key));
  }
  clear() {
    this.limiters.clear();
    return this;
  }
  get size() {
    return this.limiters.size;
  }
  snapshot() {
    const out = {};
    for (const [key, limiter] of this.limiters) out[key] = limiter.snapshot();
    return out;
  }
}
export class ConnectionLimiter {
  constructor(options = {}) {
    this.maxTotal = options.maxTotal ?? 10000;
    this.maxPerKey = options.maxPerKey ?? 100;
    this.counts = new Map();
    this.total = 0;
  }
  tryAcquire(key = "default") {
    const id = String(key);
    const current = this.counts.get(id) ?? 0;
    if (this.total >= this.maxTotal) return { allowed: false, reason: "server-full" };
    if (current >= this.maxPerKey) return { allowed: false, reason: "per-key-limit" };
    this.counts.set(id, current + 1);
    this.total += 1;
    let released = false;
    return {
      allowed: true,
      reason: "ok",
      release: () => {
        if (released) return false;
        released = true;
        this.release(id);
        return true;
      },
    };
  }
  release(key = "default") {
    const id = String(key);
    const current = this.counts.get(id) ?? 0;
    if (current <= 0) return false;
    if (current === 1) this.counts.delete(id);
    else this.counts.set(id, current - 1);
    this.total = Math.max(0, this.total - 1);
    return true;
  }
  countFor(key = "default") {
    return this.counts.get(String(key)) ?? 0;
  }
  snapshot() {
    return { total: this.total, maxTotal: this.maxTotal, maxPerKey: this.maxPerKey, keys: Object.fromEntries(this.counts) };
  }
}
export function sanitizeCloseReason(reason, maxBytes = 123) {
  const cleaned = stripControlCharacters(String(reason ?? ""), false);
  return truncateUtf8(encodeUtf8(cleaned), maxBytes).toString("utf8");
}
export function sanitizeHeaderValue(value) {
  return String(value ?? "").replace(/[\r\n]+/g, " ").trim();
}
export function hasHeaderInjection(value) {
  return /[\r\n]/.test(String(value ?? ""));
}
export function assertNoHeaderInjection(value, label = "header") {
  if (hasHeaderInjection(value)) throw policyError(`CRLF injection attempt in ${label}`);
  return String(value);
}
export function isPrivateHost(host) {
  const name = String(host ?? "").toLowerCase();
  if (name === "localhost" || name.endsWith(".local")) return true;
  if (/^127\./.test(name)) return true;
  if (/^10\./.test(name)) return true;
  if (/^192\.168\./.test(name)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(name)) return true;
  if (name === "::1" || name === "[::1]") return true;
  return false;
}
export function constantTimeEqual(a, b) {
  const left = toBuffer(a);
  const right = toBuffer(b);
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    diff |= (left[i % Math.max(1, left.length)] ?? 0) ^ (right[i % Math.max(1, right.length)] ?? 0);
  }
  return diff === 0 && left.length === right.length;
}
export class AbuseTracker {
  constructor(options = {}) {
    this.threshold = options.threshold ?? 5;
    this.windowMs = options.windowMs ?? 60000;
    this.now = options.now ?? (() => Date.now());
    this.violations = new Map();
  }
  record(key, kind = "violation") {
    const id = String(key);
    const stamp = this.now();
    const list = (this.violations.get(id) ?? []).filter((v) => stamp - v.at <= this.windowMs);
    list.push({ at: stamp, kind });
    this.violations.set(id, list);
    return { count: list.length, banned: list.length >= this.threshold, kind };
  }
  isBanned(key) {
    const id = String(key);
    const stamp = this.now();
    const list = (this.violations.get(id) ?? []).filter((v) => stamp - v.at <= this.windowMs);
    this.violations.set(id, list);
    return list.length >= this.threshold;
  }
  clear(key) {
    return this.violations.delete(String(key));
  }
  snapshot() {
    const out = {};
    for (const [key, list] of this.violations) out[key] = list.length;
    return out;
  }
}
export function validateMessageSize(size, limits = {}) {
  const max = limits.maxMessageSize ?? 4194304;
  if (size > max) {
    return { ok: false, reason: "message-too-big", size, max };
  }
  return { ok: true, reason: "ok", size, max };
}
export function createSecurityProfile(name = "default") {
  const profiles = {
    default: { maxMessageSize: 4194304, messagesPerSecond: 100, burst: 200, bytesPerSecond: 1048576 },
    strict: { maxMessageSize: 65536, messagesPerSecond: 20, burst: 40, bytesPerSecond: 262144 },
    chat: { maxMessageSize: 16384, messagesPerSecond: 10, burst: 30, bytesPerSecond: 65536 },
    game: { maxMessageSize: 32768, messagesPerSecond: 120, burst: 240, bytesPerSecond: 2097152 },
    bulk: { maxMessageSize: 16777216, messagesPerSecond: 1000, burst: 2000, bytesPerSecond: 16777216 },
  };
  const profile = profiles[name];
  if (!profile) throw policyError(`unknown security profile: ${name}`);
  return { name, ...profile };
}
