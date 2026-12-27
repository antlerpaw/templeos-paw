import { BackpressureError, ValidationError } from "./errors.mjs";
import { RingBuffer, estimateBytes } from "./util.mjs";

export const OverflowStrategy = Object.freeze({
  BLOCK: "block",
  DROP_NEWEST: "drop-newest",
  DROP_OLDEST: "drop-oldest",
  FAIL: "fail",
  SAMPLE: "sample",
});
export class BoundedQueue {
  constructor(capacity = 1024, options = {}) {
    if (!Number.isInteger(capacity) || capacity <= 0) throw new ValidationError("queue capacity must be positive");
    this.capacity = capacity;
    this.strategy = options.strategy ?? OverflowStrategy.FAIL;
    this._items = [];
    this._waiters = [];
    this._producers = [];
    this.stats = { enqueued: 0, dequeued: 0, dropped: 0, blocked: 0, highWaterMark: 0 };
    this.closed = false;
    this.sampleEvery = options.sampleEvery ?? 10;
    this._seen = 0;
  }
  get size() { return this._items.length; }
  get isFull() { return this._items.length >= this.capacity; }
  get isEmpty() { return this._items.length === 0; }
  get utilization() { return this._items.length / this.capacity; }
  tryEnqueue(item) {
    if (this.closed) throw new BackpressureError("queue is closed");
    this._seen++;
    if (this.strategy === OverflowStrategy.SAMPLE && this.isFull) {
      if (this._seen % this.sampleEvery !== 0) {
        this.stats.dropped++;
        return false;
      }
      this._items.shift();
      this.stats.dropped++;
    }
    if (this.isFull) {
      if (this.strategy === OverflowStrategy.DROP_NEWEST || this.strategy === OverflowStrategy.SAMPLE) {
        this.stats.dropped++;
        return false;
      }
      if (this.strategy === OverflowStrategy.DROP_OLDEST) {
        this._items.shift();
        this.stats.dropped++;
      } else if (this.strategy === OverflowStrategy.FAIL || this.strategy === OverflowStrategy.BLOCK) {
        if (this.strategy === OverflowStrategy.FAIL) {
          throw new BackpressureError("queue is full", { capacity: this.capacity, size: this.size });
        }
        return false;
      }
    }
    this._items.push(item);
    this.stats.enqueued++;
    if (this._items.length > this.stats.highWaterMark) this.stats.highWaterMark = this._items.length;
    this._wakeConsumer();
    return true;
  }
  async enqueue(item) {
    if (this.strategy !== OverflowStrategy.BLOCK) return this.tryEnqueue(item);
    while (this.isFull && !this.closed) {
      this.stats.blocked++;
      await new Promise((resolve) => this._producers.push(resolve));
    }
    if (this.closed) throw new BackpressureError("queue is closed");
    return this.tryEnqueue(item);
  }
  tryDequeue() {
    if (this._items.length === 0) return undefined;
    const item = this._items.shift();
    this.stats.dequeued++;
    this._wakeProducer();
    return item;
  }
  async dequeue() {
    while (this._items.length === 0 && !this.closed) {
      await new Promise((resolve) => this._waiters.push(resolve));
    }
    if (this._items.length === 0) return undefined;
    return this.tryDequeue();
  }
  drain(limit = Infinity) {
    const out = [];
    while (this._items.length > 0 && out.length < limit) out.push(this.tryDequeue());
    return out;
  }
  peek() { return this._items[0]; }
  _wakeConsumer() {
    const waiter = this._waiters.shift();
    if (waiter) waiter();
  }
  _wakeProducer() {
    const producer = this._producers.shift();
    if (producer) producer();
  }
  close() {
    this.closed = true;
    for (const waiter of this._waiters.splice(0)) waiter();
    for (const producer of this._producers.splice(0)) producer();
  }
  clear() {
    const n = this._items.length;
    this._items.length = 0;
    this._wakeProducer();
    return n;
  }
  snapshotStats() {
    return { ...this.stats, size: this.size, capacity: this.capacity, utilization: this.utilization };
  }
}
export class CreditBasedFlowControl {
  constructor(initialCredits = 100, options = {}) {
    if (!Number.isInteger(initialCredits) || initialCredits <= 0) throw new ValidationError("initialCredits must be positive");
    this.maxCredits = options.maxCredits ?? initialCredits * 4;
    this.credits = initialCredits;
    this.inFlight = 0;
    this.stats = { granted: initialCredits, consumed: 0, returned: 0, starved: 0 };
    this._waiters = [];
  }
  tryAcquire(n = 1) {
    if (this.credits < n) {
      this.stats.starved++;
      return false;
    }
    this.credits -= n;
    this.inFlight += n;
    this.stats.consumed += n;
    return true;
  }
  async acquire(n = 1) {
    while (!this.tryAcquire(n)) {
      await new Promise((resolve) => this._waiters.push(resolve));
    }
    return true;
  }
  release(n = 1) {
    this.inFlight = Math.max(0, this.inFlight - n);
    this.credits = Math.min(this.maxCredits, this.credits + n);
    this.stats.returned += n;
    const waiters = this._waiters.splice(0);
    for (const waiter of waiters) waiter();
  }
  grant(n) {
    this.credits = Math.min(this.maxCredits, this.credits + n);
    this.stats.granted += n;
    const waiters = this._waiters.splice(0);
    for (const waiter of waiters) waiter();
  }
  available() { return this.credits; }
  snapshot() { return { credits: this.credits, inFlight: this.inFlight, maxCredits: this.maxCredits, ...this.stats }; }
}
export class TokenBucketRateLimiter {
  constructor(ratePerSecond, burst = ratePerSecond, options = {}) {
    if (ratePerSecond <= 0) throw new ValidationError("ratePerSecond must be > 0");
    this.rate = ratePerSecond;
    this.burst = burst;
    this.tokens = burst;
    this.clock = options.clock ?? (() => Date.now());
    this.lastRefill = this.clock();
    this.stats = { allowed: 0, rejected: 0 };
  }
  _refill() {
    const now = this.clock();
    const elapsed = Math.max(0, now - this.lastRefill);
    this.tokens = Math.min(this.burst, this.tokens + (elapsed / 1000) * this.rate);
    this.lastRefill = now;
  }
  tryAcquire(n = 1) {
    this._refill();
    if (this.tokens >= n) {
      this.tokens -= n;
      this.stats.allowed += n;
      return true;
    }
    this.stats.rejected += n;
    return false;
  }
  timeUntilAvailable(n = 1) {
    this._refill();
    if (this.tokens >= n) return 0;
    return ((n - this.tokens) / this.rate) * 1000;
  }
  async acquire(n = 1) {
    while (!this.tryAcquire(n)) {
      const wait = Math.max(1, Math.ceil(this.timeUntilAvailable(n)));
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    return true;
  }
  availableTokens() {
    this._refill();
    return this.tokens;
  }
}
export class AdaptiveBatcher {
  constructor(options = {}) {
    this.minBatch = options.minBatch ?? 1;
    this.maxBatch = options.maxBatch ?? 1000;
    this.targetLatencyMs = options.targetLatencyMs ?? 50;
    this.currentBatch = options.initialBatch ?? 32;
    this._buffer = [];
    this._latencies = new RingBuffer(100);
  }
  offer(item) {
    this._buffer.push(item);
    if (this._buffer.length >= this.currentBatch) return this.flush();
    return null;
  }
  flush() {
    if (this._buffer.length === 0) return [];
    const batch = this._buffer.splice(0, this._buffer.length);
    return batch;
  }
  get pending() { return this._buffer.length; }
  recordLatency(ms) {
    this._latencies.push(ms);
    const samples = this._latencies.toArray();
    const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
    if (avg > this.targetLatencyMs * 1.5 && this.currentBatch > this.minBatch) {
      this.currentBatch = Math.max(this.minBatch, Math.floor(this.currentBatch / 2));
    } else if (avg < this.targetLatencyMs * 0.5 && this.currentBatch < this.maxBatch) {
      this.currentBatch = Math.min(this.maxBatch, this.currentBatch * 2);
    }
    return this.currentBatch;
  }
  stats() {
    const samples = this._latencies.toArray();
    return {
      currentBatch: this.currentBatch,
      pending: this.pending,
      avgLatencyMs: samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : null,
    };
  }
}
export class MemoryBudget {
  constructor(maxBytes) {
    if (maxBytes <= 0) throw new ValidationError("maxBytes must be > 0");
    this.maxBytes = maxBytes;
    this.usedBytes = 0;
    this.allocations = new Map();
    this.nextId = 1;
    this.stats = { allocated: 0, freed: 0, rejected: 0 };
  }
  tryAllocate(value) {
    const bytes = estimateBytes(value);
    if (this.usedBytes + bytes > this.maxBytes) {
      this.stats.rejected++;
      return null;
    }
    const id = this.nextId++;
    this.allocations.set(id, bytes);
    this.usedBytes += bytes;
    this.stats.allocated++;
    return id;
  }
  allocate(value) {
    const id = this.tryAllocate(value);
    if (id === null) throw new BackpressureError("memory budget exceeded", { usedBytes: this.usedBytes, maxBytes: this.maxBytes });
    return id;
  }
  free(id) {
    const bytes = this.allocations.get(id);
    if (bytes === undefined) return false;
    this.allocations.delete(id);
    this.usedBytes -= bytes;
    this.stats.freed++;
    return true;
  }
  get utilization() { return this.usedBytes / this.maxBytes; }
  get remaining() { return this.maxBytes - this.usedBytes; }
  snapshot() {
    return { usedBytes: this.usedBytes, maxBytes: this.maxBytes, utilization: this.utilization, live: this.allocations.size, ...this.stats };
  }
}
export class BackpressureMonitor {
  constructor(options = {}) {
    this.highWatermarkRatio = options.highWatermarkRatio ?? 0.8;
    this.lowWatermarkRatio = options.lowWatermarkRatio ?? 0.4;
    this.queues = new Map();
    this.pressured = false;
    this.transitions = 0;
    this.listeners = new Set();
  }
  register(name, queue) {
    this.queues.set(name, queue);
    return this;
  }
  sample() {
    let maxUtilization = 0;
    const perQueue = {};
    for (const [name, queue] of this.queues) {
      const utilization = typeof queue.utilization === "number" ? queue.utilization : queue.size / queue.capacity;
      perQueue[name] = utilization;
      if (utilization > maxUtilization) maxUtilization = utilization;
    }
    const wasPressured = this.pressured;
    if (!this.pressured && maxUtilization >= this.highWatermarkRatio) this.pressured = true;
    else if (this.pressured && maxUtilization <= this.lowWatermarkRatio) this.pressured = false;
    if (this.pressured !== wasPressured) {
      this.transitions++;
      for (const listener of this.listeners) listener(this.pressured, maxUtilization);
    }
    return { pressured: this.pressured, maxUtilization, perQueue };
  }
  onTransition(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  isPressured() { return this.sample().pressured; }
}
export async function processWithBackpressure(source, handler, options = {}) {
  const queue = new BoundedQueue(options.capacity ?? 1024, { strategy: OverflowStrategy.BLOCK });
  const concurrency = options.concurrency ?? 1;
  let processed = 0;
  let failed = 0;
  const errors = [];
  let producerDone = false;
  const producer = (async () => {
    for await (const item of source) await queue.enqueue(item);
    producerDone = true;
    queue.close();
  })();
  const workers = [];
  for (let i = 0; i < concurrency; i++) {
    workers.push((async () => {
      for (;;) {
        const item = await queue.dequeue();
        if (item === undefined && producerDone && queue.isEmpty) break;
        if (item === undefined) continue;
        try {
          await handler(item);
          processed++;
        } catch (error) {
          failed++;
          errors.push(error);
          if (options.failFast) throw error;
        }
      }
    })());
  }
  await producer;
  await Promise.all(workers);
  return { processed, failed, errors, queueStats: queue.snapshotStats() };
}
