import { serr, assertInteger, assertFiniteNumber, normalizeClock } from "./errors.mjs";
export class TokenBucketLimiter {
  constructor(options = {}) {
    this.now = normalizeClock(options.now);
    this.capacity = options.capacity ?? 20;
    this.refillPerMs = (options.refillPerSecond ?? 1) / 1000;
    this.cost = options.cost ?? 1;
    assertFiniteNumber(this.capacity, "bucket capacity", { min: 1 });
    assertFiniteNumber(this.refillPerMs, "bucket refill rate", { min: 0 });
    this.buckets = new Map();
    this.audit = options.audit ?? null;
    this.name = options.name ?? "token-bucket";
  }
  _bucket(key) {
    const now = this.now();
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { tokens: this.capacity, updatedAt: now, allowed: 0, denied: 0 };
      this.buckets.set(key, bucket);
      return bucket;
    }
    const elapsed = Math.max(0, now - bucket.updatedAt);
    bucket.tokens = Math.min(this.capacity, bucket.tokens + elapsed * this.refillPerMs);
    bucket.updatedAt = now;
    return bucket;
  }
  peek(key, cost = this.cost) {
    const bucket = this._bucket(String(key));
    const allowed = bucket.tokens >= cost;
    const missing = Math.max(0, cost - bucket.tokens);
    const retryAfterMs = allowed || this.refillPerMs === 0
      ? (allowed ? 0 : Infinity)
      : Math.ceil(missing / this.refillPerMs);
    return {
      allowed,
      remaining: Math.floor(bucket.tokens),
      capacity: this.capacity,
      retryAfterMs,
      resetAt: retryAfterMs === Infinity ? null : this.now() + retryAfterMs,
    };
  }
  tryAcquire(key, cost = this.cost) {
    const bucket = this._bucket(String(key));
    const verdict = this.peek(key, cost);
    if (!verdict.allowed) {
      bucket.denied++;
      if (this.audit) {
        this.audit.record("ratelimit", "ratelimit.denied", {
          actor: String(key),
          outcome: "failure",
          severity: "notice",
          detail: { limiter: this.name, retryAfterMs: verdict.retryAfterMs },
        });
      }
      return { ...verdict, allowed: false };
    }
    bucket.tokens -= cost;
    bucket.allowed++;
    return { ...verdict, allowed: true, remaining: Math.floor(bucket.tokens) };
  }
  require(key, cost = this.cost) {
    const verdict = this.tryAcquire(key, cost);
    if (!verdict.allowed) {
      throw serr("ERATELIMIT", `rate limit exceeded for ${key}; retry in ${verdict.retryAfterMs}ms`, verdict);
    }
    return verdict;
  }
  penalize(key, tokens = 1) {
    const bucket = this._bucket(String(key));
    bucket.tokens = Math.max(0, bucket.tokens - tokens);
    return this.peek(key);
  }
  reset(key) {
    return this.buckets.delete(String(key));
  }
  resetAll() {
    const count = this.buckets.size;
    this.buckets.clear();
    return count;
  }
  prune(maxIdleMs = 3_600_000) {
    const cutoff = this.now() - maxIdleMs;
    let removed = 0;
    for (const [key, bucket] of this.buckets) {
      if (bucket.updatedAt < cutoff && bucket.tokens >= this.capacity) {
        this.buckets.delete(key);
        removed++;
      }
    }
    return removed;
  }
  stats() {
    let allowed = 0;
    let denied = 0;
    for (const bucket of this.buckets.values()) {
      allowed += bucket.allowed;
      denied += bucket.denied;
    }
    return { name: this.name, keys: this.buckets.size, allowed, denied, capacity: this.capacity };
  }
  serialize() {
    return {
      name: this.name,
      capacity: this.capacity,
      refillPerSecond: this.refillPerMs * 1000,
      buckets: [...this.buckets.entries()].map(([key, bucket]) => ({ key, ...bucket })),
    };
  }
  static deserialize(data, options = {}) {
    const limiter = new TokenBucketLimiter({
      ...options,
      name: data.name,
      capacity: data.capacity,
      refillPerSecond: data.refillPerSecond,
    });
    for (const bucket of data.buckets ?? []) {
      limiter.buckets.set(bucket.key, {
        tokens: bucket.tokens,
        updatedAt: bucket.updatedAt,
        allowed: bucket.allowed ?? 0,
        denied: bucket.denied ?? 0,
      });
    }
    return limiter;
  }
}
export class SlidingWindowLimiter {
  constructor(options = {}) {
    this.now = normalizeClock(options.now);
    this.limit = options.limit ?? 10;
    this.windowMs = options.windowMs ?? 60_000;
    assertInteger(this.limit, "window limit", { min: 1 });
    assertInteger(this.windowMs, "windowMs", { min: 1 });
    this.hits = new Map();
    this.audit = options.audit ?? null;
    this.name = options.name ?? "sliding-window";
  }
  _fresh(key) {
    const now = this.now();
    const cutoff = now - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((at) => at > cutoff);
    if (list.length === 0) this.hits.delete(key);
    else this.hits.set(key, list);
    return list;
  }
  peek(key) {
    const list = this._fresh(String(key));
    const allowed = list.length < this.limit;
    const retryAfterMs = allowed ? 0 : Math.max(0, list[0] + this.windowMs - this.now());
    return {
      allowed,
      count: list.length,
      limit: this.limit,
      remaining: Math.max(0, this.limit - list.length),
      retryAfterMs,
      windowMs: this.windowMs,
    };
  }
  tryAcquire(key) {
    const verdict = this.peek(key);
    if (!verdict.allowed) {
      if (this.audit) {
        this.audit.record("ratelimit", "ratelimit.denied", {
          actor: String(key),
          outcome: "failure",
          severity: "notice",
          detail: { limiter: this.name, retryAfterMs: verdict.retryAfterMs },
        });
      }
      return verdict;
    }
    const list = this._fresh(String(key));
    list.push(this.now());
    this.hits.set(String(key), list);
    return { ...verdict, count: list.length, remaining: Math.max(0, this.limit - list.length) };
  }
  require(key) {
    const verdict = this.tryAcquire(key);
    if (!verdict.allowed) {
      throw serr("ERATELIMIT", `rate limit exceeded for ${key}; retry in ${verdict.retryAfterMs}ms`, verdict);
    }
    return verdict;
  }
  recordFailure(key) {
    return this.tryAcquire(key);
  }
  clear(key) {
    return this.hits.delete(String(key));
  }
  prune() {
    let removed = 0;
    for (const key of [...this.hits.keys()]) {
      const before = this.hits.has(key);
      this._fresh(key);
      if (before && !this.hits.has(key)) removed++;
    }
    return removed;
  }
  stats() {
    let totalHits = 0;
    for (const list of this.hits.values()) totalHits += list.length;
    return { name: this.name, keys: this.hits.size, hitsInWindow: totalHits, limit: this.limit, windowMs: this.windowMs };
  }
}
export class RateLimitPolicy {
  constructor(options = {}) {
    this.now = normalizeClock(options.now);
    this.audit = options.audit ?? null;
    this.loginByAccount = new SlidingWindowLimiter({
      now: this.now,
      audit: this.audit,
      name: "login-account",
      limit: options.loginAccountLimit ?? 10,
      windowMs: options.loginWindowMs ?? 15 * 60_000,
    });
    this.loginBySource = new SlidingWindowLimiter({
      now: this.now,
      audit: this.audit,
      name: "login-source",
      limit: options.loginSourceLimit ?? 30,
      windowMs: options.loginWindowMs ?? 15 * 60_000,
    });
    this.api = new TokenBucketLimiter({
      now: this.now,
      audit: this.audit,
      name: "api",
      capacity: options.apiCapacity ?? 60,
      refillPerSecond: options.apiRefillPerSecond ?? 2,
    });
    this.sandboxRuns = new TokenBucketLimiter({
      now: this.now,
      audit: this.audit,
      name: "sandbox-runs",
      capacity: options.sandboxCapacity ?? 20,
      refillPerSecond: options.sandboxRefillPerSecond ?? 0.5,
    });
  }
  checkLogin(username, source = "unknown") {
    const account = this.loginByAccount.peek(`user:${username}`);
    const origin = this.loginBySource.peek(`src:${source}`);
    const allowed = account.allowed && origin.allowed;
    return {
      allowed,
      retryAfterMs: Math.max(account.retryAfterMs, origin.retryAfterMs),
      account,
      source: origin,
    };
  }
  recordLoginFailure(username, source = "unknown") {
    const account = this.loginByAccount.tryAcquire(`user:${username}`);
    const origin = this.loginBySource.tryAcquire(`src:${source}`);
    return { account, source: origin };
  }
  recordLoginSuccess(username, source = "unknown") {
    this.loginByAccount.clear(`user:${username}`);
    return { cleared: true, source };
  }
  requireLoginAllowed(username, source = "unknown") {
    const verdict = this.checkLogin(username, source);
    if (!verdict.allowed) {
      throw serr("ERATELIMIT", `too many login attempts; retry in ${verdict.retryAfterMs}ms`, verdict);
    }
    return verdict;
  }
  requireApi(username, cost = 1) {
    return this.api.require(`user:${username}`, cost);
  }
  requireSandboxRun(username) {
    return this.sandboxRuns.require(`user:${username}`);
  }
  prune() {
    return {
      loginByAccount: this.loginByAccount.prune(),
      loginBySource: this.loginBySource.prune(),
      api: this.api.prune(),
      sandboxRuns: this.sandboxRuns.prune(),
    };
  }
  stats() {
    return {
      loginByAccount: this.loginByAccount.stats(),
      loginBySource: this.loginBySource.stats(),
      api: this.api.stats(),
      sandboxRuns: this.sandboxRuns.stats(),
    };
  }
}
export function exponentialBackoffMs(attempt, { baseMs = 1000, maxMs = 300_000, jitterRatio = 0.2, rng = Math.random } = {}) {
  assertInteger(attempt, "attempt", { min: 0 });
  const raw = Math.min(maxMs, baseMs * 2 ** attempt);
  const jitter = raw * jitterRatio * (rng() * 2 - 1);
  return Math.max(0, Math.round(raw + jitter));
}
