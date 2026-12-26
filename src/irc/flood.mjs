export class TokenBucket {
  constructor(options = {}) {
    this.capacity = options.capacity ?? 10;
    this.refillPerSecond = options.refillPerSecond ?? 1;
    this.tokens = options.initialTokens ?? this.capacity;
    this.lastRefill = options.now ?? 0;
  }
  refill(now) {
    const elapsed = Math.max(0, now - this.lastRefill);
    if (elapsed > 0) {
      this.tokens = Math.min(
        this.capacity,
        this.tokens + (elapsed / 1000) * this.refillPerSecond,
      );
      this.lastRefill = now;
    }
    return this.tokens;
  }
  available(now) {
    return this.refill(now);
  }
  tryConsume(cost = 1, now = 0) {
    this.refill(now);
    if (this.tokens >= cost) {
      this.tokens -= cost;
      return { allowed: true, remaining: this.tokens, retryAfterMs: 0 };
    }
    const deficit = cost - this.tokens;
    const retryAfterMs = Math.ceil((deficit / this.refillPerSecond) * 1000);
    return { allowed: false, remaining: this.tokens, retryAfterMs };
  }
  peek(cost = 1, now = 0) {
    const available = this.available(now);
    return {
      allowed: available >= cost,
      remaining: available,
      retryAfterMs: available >= cost
        ? 0
        : Math.ceil(((cost - available) / this.refillPerSecond) * 1000),
    };
  }
  reset(now = 0) {
    this.tokens = this.capacity;
    this.lastRefill = now;
  }
  penalise(amount) {
    this.tokens = Math.max(-this.capacity, this.tokens - amount);
    return this.tokens;
  }
}
export const COMMAND_COSTS = {
  PRIVMSG: 2,
  NOTICE: 2,
  JOIN: 3,
  PART: 1,
  NICK: 5,
  MODE: 2,
  KICK: 3,
  INVITE: 3,
  TOPIC: 3,
  WHOIS: 4,
  WHO: 4,
  LIST: 6,
  NAMES: 3,
  PING: 1,
  AWAY: 2,
  ISON: 2,
  USERHOST: 2,
  MOTD: 4,
  LUSERS: 3,
  TIME: 2,
  VERSION: 2,
  QUIT: 0,
  PONG: 0,
  CAP: 1,
};
export function commandCost(command, textLength = 0) {
  const base = COMMAND_COSTS[String(command ?? "").toUpperCase()] ?? 1;
  if (base === 0) {
    return 0;
  }
  return base + Math.floor(textLength / 200);
}
export class FloodProtector {
  constructor(options = {}) {
    this.capacity = options.capacity ?? 20;
    this.refillPerSecond = options.refillPerSecond ?? 2;
    this.maxPenalty = options.maxPenalty ?? 60;
    this.disconnectThreshold = options.disconnectThreshold ?? 100;
    this.buckets = new Map();
    this.penalties = new Map();
    this.violations = new Map();
    this.enabled = options.enabled ?? true;
  }
  bucketFor(key, now = 0) {
    if (!this.buckets.has(key)) {
      this.buckets.set(key, new TokenBucket({
        capacity: this.capacity,
        refillPerSecond: this.refillPerSecond,
        now,
      }));
    }
    return this.buckets.get(key);
  }
  check(key, command, now = 0, textLength = 0) {
    if (!this.enabled) {
      return { allowed: true, remaining: Infinity, retryAfterMs: 0, penalty: 0, disconnect: false };
    }
    const cost = commandCost(command, textLength);
    if (cost === 0) {
      return { allowed: true, remaining: this.bucketFor(key, now).available(now), retryAfterMs: 0, penalty: this.penaltyFor(key, now), disconnect: false };
    }
    const bucket = this.bucketFor(key, now);
    const result = bucket.tryConsume(cost, now);
    if (result.allowed) {
      return { ...result, penalty: this.penaltyFor(key, now), disconnect: false };
    }
    const penalty = this.addPenalty(key, cost, now);
    const violations = (this.violations.get(key) ?? 0) + 1;
    this.violations.set(key, violations);
    return {
      ...result,
      penalty,
      violations,
      disconnect: penalty >= this.disconnectThreshold,
    };
  }
  addPenalty(key, amount, now = 0) {
    const current = this.penaltyFor(key, now);
    const next = Math.min(this.maxPenalty * 2, current + amount * 2);
    this.penalties.set(key, { value: next, at: now });
    return next;
  }
  penaltyFor(key, now = 0) {
    const entry = this.penalties.get(key);
    if (!entry) {
      return 0;
    }
    const decayed = entry.value - Math.floor((now - entry.at) / 1000);
    if (decayed <= 0) {
      this.penalties.delete(key);
      return 0;
    }
    return decayed;
  }
  forget(key) {
    this.buckets.delete(key);
    this.penalties.delete(key);
    this.violations.delete(key);
  }
  reset(key, now = 0) {
    this.bucketFor(key, now).reset(now);
    this.penalties.delete(key);
    this.violations.delete(key);
  }
  snapshot(now = 0) {
    const out = {};
    for (const [key, bucket] of this.buckets) {
      out[key] = {
        tokens: Number(bucket.available(now).toFixed(3)),
        penalty: this.penaltyFor(key, now),
        violations: this.violations.get(key) ?? 0,
      };
    }
    return out;
  }
}
export class SendQueue {
  constructor(options = {}) {
    this.maxSize = options.maxSize ?? 100;
    this.intervalMs = options.intervalMs ?? 250;
    this.burst = options.burst ?? 4;
    this.queue = [];
    this.lastSentAt = null;
    this.sentInWindow = 0;
    this.dropped = 0;
  }
  enqueue(line, priority = 0) {
    if (this.queue.length >= this.maxSize) {
      this.dropped += 1;
      return false;
    }
    this.queue.push({ line, priority, seq: this.queue.length });
    this.queue.sort((a, b) => b.priority - a.priority || a.seq - b.seq);
    return true;
  }
  drain(now = 0) {
    const out = [];
    if (this.lastSentAt === null || now - this.lastSentAt >= this.intervalMs) {
      this.sentInWindow = 0;
      this.lastSentAt = now;
    }
    while (this.queue.length > 0 && this.sentInWindow < this.burst) {
      out.push(this.queue.shift().line);
      this.sentInWindow += 1;
    }
    if (out.length > 0) {
      this.lastSentAt = now;
    }
    return out;
  }
  peek() {
    return this.queue.map((entry) => entry.line);
  }
  clear() {
    const count = this.queue.length;
    this.queue.length = 0;
    return count;
  }
  get size() {
    return this.queue.length;
  }
}
export class RepeatDetector {
  constructor(options = {}) {
    this.windowMs = options.windowMs ?? 10000;
    this.maxRepeats = options.maxRepeats ?? 3;
    this.history = new Map();
  }
  observe(key, text, now = 0) {
    const normalized = String(text ?? "").trim().toLowerCase();
    const entries = (this.history.get(key) ?? []).filter(
      (entry) => now - entry.at <= this.windowMs,
    );
    entries.push({ text: normalized, at: now });
    this.history.set(key, entries);
    const repeats = entries.filter((entry) => entry.text === normalized).length;
    return {
      repeats,
      isRepeat: repeats > 1,
      shouldBlock: repeats > this.maxRepeats,
    };
  }
  forget(key) {
    this.history.delete(key);
  }
  clear() {
    this.history.clear();
  }
}
export function throttleDecision(protector, key, command, now, textLength = 0) {
  const result = protector.check(key, command, now, textLength);
  if (result.allowed) {
    return { action: "allow", ...result };
  }
  if (result.disconnect) {
    return { action: "disconnect", reason: "Excess Flood", ...result };
  }
  return { action: "drop", reason: "Excess Flood", ...result };
}
