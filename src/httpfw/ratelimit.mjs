import { TooManyRequestsError } from "./errors.mjs";
import { clientIp } from "./request.mjs";
export class FixedWindowStore {
  constructor(options = {}) {
    this.windowMs = options.windowMs || 60000;
    this.now = options.now || (() => Date.now());
    this.entries = new Map();
  }
  hit(key, limit) {
    const now = this.now();
    let entry = this.entries.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + this.windowMs, firstAt: now };
      this.entries.set(key, entry);
    }
    entry.count++;
    const remaining = Math.max(0, limit - entry.count);
    return {
      allowed: entry.count <= limit,
      count: entry.count,
      limit,
      remaining,
      resetAt: entry.resetAt,
      retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }
  peek(key, limit) {
    const now = this.now();
    const entry = this.entries.get(key);
    if (!entry || entry.resetAt <= now) {
      return { allowed: true, count: 0, limit, remaining: limit, resetAt: now + this.windowMs, retryAfter: 0 };
    }
    return {
      allowed: entry.count < limit,
      count: entry.count,
      limit,
      remaining: Math.max(0, limit - entry.count),
      resetAt: entry.resetAt,
      retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }
  reset(key) {
    if (key === undefined) this.entries.clear();
    else this.entries.delete(key);
  }
  prune() {
    const now = this.now();
    let removed = 0;
    for (const [key, entry] of this.entries.entries()) {
      if (entry.resetAt <= now) {
        this.entries.delete(key);
        removed++;
      }
    }
    return removed;
  }
}
export class SlidingWindowStore {
  constructor(options = {}) {
    this.windowMs = options.windowMs || 60000;
    this.now = options.now || (() => Date.now());
    this.entries = new Map();
  }
  hit(key, limit) {
    const now = this.now();
    const cutoff = now - this.windowMs;
    let hits = this.entries.get(key) || [];
    hits = hits.filter((time) => time > cutoff);
    hits.push(now);
    this.entries.set(key, hits);
    const resetAt = hits.length ? hits[0] + this.windowMs : now + this.windowMs;
    return {
      allowed: hits.length <= limit,
      count: hits.length,
      limit,
      remaining: Math.max(0, limit - hits.length),
      resetAt,
      retryAfter: Math.max(1, Math.ceil((resetAt - now) / 1000)),
    };
  }
  reset(key) {
    if (key === undefined) this.entries.clear();
    else this.entries.delete(key);
  }
  prune() {
    const cutoff = this.now() - this.windowMs;
    let removed = 0;
    for (const [key, hits] of this.entries.entries()) {
      const kept = hits.filter((time) => time > cutoff);
      if (!kept.length) {
        this.entries.delete(key);
        removed++;
      } else {
        this.entries.set(key, kept);
      }
    }
    return removed;
  }
}
export class TokenBucket {
  constructor(options = {}) {
    this.capacity = options.capacity || 10;
    this.refillPerSecond = options.refillPerSecond || 1;
    this.now = options.now || (() => Date.now());
    this.buckets = new Map();
  }
  consume(key, tokens = 1) {
    const now = this.now();
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { tokens: this.capacity, updatedAt: now };
      this.buckets.set(key, bucket);
    }
    const elapsedSeconds = Math.max(0, (now - bucket.updatedAt) / 1000);
    bucket.tokens = Math.min(this.capacity, bucket.tokens + elapsedSeconds * this.refillPerSecond);
    bucket.updatedAt = now;
    if (bucket.tokens >= tokens) {
      bucket.tokens -= tokens;
      return {
        allowed: true,
        remaining: Math.floor(bucket.tokens),
        limit: this.capacity,
        retryAfter: 0,
        resetAt: now + Math.ceil(((this.capacity - bucket.tokens) / this.refillPerSecond) * 1000),
      };
    }
    const missing = tokens - bucket.tokens;
    return {
      allowed: false,
      remaining: Math.floor(bucket.tokens),
      limit: this.capacity,
      retryAfter: Math.max(1, Math.ceil(missing / this.refillPerSecond)),
      resetAt: now + Math.ceil((missing / this.refillPerSecond) * 1000),
    };
  }
  reset(key) {
    if (key === undefined) this.buckets.clear();
    else this.buckets.delete(key);
  }
}
export function rateLimit(options = {}) {
  const windowMs = options.windowMs || 60000;
  const limit = options.limit || options.max || 100;
  const store = options.store || (options.sliding ? new SlidingWindowStore({ windowMs, now: options.now }) : new FixedWindowStore({ windowMs, now: options.now }));
  const keyGenerator = options.keyGenerator || ((ctx) => clientIp(ctx.req, options.trustProxy));
  const skip = options.skip || null;
  const standardHeaders = options.standardHeaders ?? true;
  const message = options.message || "Too Many Requests";
  const middleware = async function rateLimitMiddleware(ctx, next) {
    if (skip && await skip(ctx)) return next();
    if (options.skipSuccessfulRequests || options.skipFailedRequests) {
      const key = await keyGenerator(ctx);
      const before = store.peek ? store.peek(key, limit) : null;
      await next();
      const shouldSkip = options.skipSuccessfulRequests ? ctx.res.statusCode < 400 : ctx.res.statusCode >= 400;
      if (!shouldSkip) {
        const result = store.hit(key, limit);
        if (standardHeaders) applyRateHeaders(ctx, result);
      } else if (before && standardHeaders) {
        applyRateHeaders(ctx, before);
      }
      return undefined;
    }
    const key = await keyGenerator(ctx);
    const result = store.hit(key, limit);
    ctx.state.rateLimit = result;
    if (standardHeaders) applyRateHeaders(ctx, result);
    if (!result.allowed) {
      if (options.handler) return options.handler(ctx, result);
      throw new TooManyRequestsError(message, { retryAfter: result.retryAfter });
    }
    return next();
  };
  middleware.store = store;
  return middleware;
}
export function applyRateHeaders(ctx, result) {
  ctx.res.set("x-ratelimit-limit", String(result.limit));
  ctx.res.set("x-ratelimit-remaining", String(result.remaining));
  ctx.res.set("x-ratelimit-reset", String(Math.ceil(result.resetAt / 1000)));
  ctx.res.set("ratelimit-limit", String(result.limit));
  ctx.res.set("ratelimit-remaining", String(result.remaining));
  if (!result.allowed) ctx.res.set("retry-after", String(result.retryAfter));
}
export function slowDown(options = {}) {
  const delayAfter = options.delayAfter || 50;
  const delayMs = options.delayMs || 100;
  const store = options.store || new FixedWindowStore({ windowMs: options.windowMs || 60000, now: options.now });
  const sleep = options.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  return async function slowDownMiddleware(ctx, next) {
    const key = options.keyGenerator ? await options.keyGenerator(ctx) : clientIp(ctx.req, options.trustProxy);
    const result = store.hit(key, Number.MAX_SAFE_INTEGER);
    if (result.count > delayAfter) {
      const delay = Math.min(options.maxDelayMs || 5000, (result.count - delayAfter) * delayMs);
      ctx.state.slowDownDelay = delay;
      if (delay > 0 && options.actuallyDelay) await sleep(delay);
    }
    return next();
  };
}
