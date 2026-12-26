import { toBytes, fail } from "./topic.mjs";
export class VirtualClock {
  constructor(start = 0) {
    this.current = start;
    this.timers = new Map();
    this.nextId = 1;
    this.sequence = 0;
  }
  now() { return this.current; }
  setTimeout(callback, delay = 0) {
    const id = this.nextId++;
    const due = this.current + Math.max(0, delay);
    this.timers.set(id, { id, due, callback, sequence: this.sequence++, interval: 0 });
    return id;
  }
  setInterval(callback, delay) {
    const id = this.nextId++;
    const period = Math.max(1, delay);
    this.timers.set(id, { id, due: this.current + period, callback, sequence: this.sequence++, interval: period });
    return id;
  }
  clearTimeout(id) { this.timers.delete(id); }
  clearInterval(id) { this.timers.delete(id); }
  pending() { return this.timers.size; }
  nextDue() {
    let best = null;
    for (const timer of this.timers.values()) if (best === null || timer.due < best) best = timer.due;
    return best;
  }
  #earliest(limit) {
    let best = null;
    for (const timer of this.timers.values()) {
      if (timer.due > limit) continue;
      if (!best || timer.due < best.due || (timer.due === best.due && timer.sequence < best.sequence)) best = timer;
    }
    return best;
  }
  advance(delta) {
    if (delta < 0) fail("cannot advance clock backwards", "clock");
    return this.advanceTo(this.current + delta);
  }
  advanceTo(target) {
    if (target < this.current) fail("cannot advance clock backwards", "clock");
    let fired = 0;
    for (;;) {
      const timer = this.#earliest(target);
      if (!timer) break;
      this.current = timer.due;
      if (timer.interval > 0) {
        timer.due += timer.interval;
        timer.sequence = this.sequence++;
      } else {
        this.timers.delete(timer.id);
      }
      timer.callback();
      fired++;
      if (fired > 100000) fail("too many timers fired in one advance", "clock");
    }
    this.current = target;
    return fired;
  }
  runAll(maxRounds = 10000) {
    let fired = 0;
    while (this.timers.size > 0 && fired < maxRounds) {
      const due = this.nextDue();
      fired += this.advanceTo(due);
    }
    return fired;
  }
  tick() { return this.advance(0); }
}
export class SystemClock {
  now() { return Date.now(); }
  setTimeout(callback, delay) { return setTimeout(callback, delay); }
  clearTimeout(id) { clearTimeout(id); }
  setInterval(callback, delay) { return setInterval(callback, delay); }
  clearInterval(id) { clearInterval(id); }
}
export function seededRandom(seed = 1) {
  let state = (seed >>> 0) || 1;
  return function random() {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}
export class LoopbackEndpoint {
  constructor(name, options = {}) {
    this.name = name;
    this.peer = null;
    this.onData = null;
    this.onClose = null;
    this.closed = false;
    this.clock = options.clock ?? null;
    this.latency = options.latency ?? 0;
    this.faults = options.faults ?? null;
    this.sentBytes = 0;
    this.sentChunks = 0;
    this.receivedBytes = 0;
    this.droppedChunks = 0;
    this.duplicatedChunks = 0;
  }
  send(data) {
    if (this.closed) fail(`transport ${this.name} is closed`, "transport-closed");
    const bytes = toBytes(data);
    this.sentBytes += bytes.length;
    this.sentChunks++;
    const deliver = (chunk) => {
      if (this.peer.closed) return;
      this.peer.receivedBytes += chunk.length;
      if (this.peer.onData) this.peer.onData(chunk.slice());
    };
    const schedule = (chunk) => {
      if (this.latency > 0 && this.clock) this.clock.setTimeout(() => deliver(chunk), this.latency);
      else deliver(chunk);
    };
    let chunks = [bytes];
    if (this.faults?.fragmentSize > 0) {
      chunks = [];
      for (let i = 0; i < bytes.length; i += this.faults.fragmentSize) chunks.push(bytes.slice(i, i + this.faults.fragmentSize));
    }
    for (const chunk of chunks) {
      if (this.faults?.dropNext > 0) {
        this.faults.dropNext--;
        this.droppedChunks++;
        continue;
      }
      if (this.faults?.dropRate > 0 && (this.faults.random ?? Math.random)() < this.faults.dropRate) {
        this.droppedChunks++;
        continue;
      }
      let out = chunk;
      if (this.faults?.corruptNext > 0 && out.length > 0) {
        this.faults.corruptNext--;
        out = out.slice();
        out[out.length - 1] ^= 0xff;
      }
      schedule(out);
      if (this.faults?.duplicateNext > 0) {
        this.faults.duplicateNext--;
        this.duplicatedChunks++;
        schedule(out);
      }
    }
  }
  close(reason = "closed") {
    if (this.closed) return;
    this.closed = true;
    this.closeReason = reason;
    const peer = this.peer;
    if (peer && !peer.closed) {
      peer.closed = true;
      peer.closeReason = reason;
      if (peer.onClose) peer.onClose(reason);
    }
    if (this.onClose) this.onClose(reason);
  }
  stats() {
    return { name: this.name, closed: this.closed, sentBytes: this.sentBytes, sentChunks: this.sentChunks, receivedBytes: this.receivedBytes, droppedChunks: this.droppedChunks, duplicatedChunks: this.duplicatedChunks };
  }
}
export function createLoopbackPair(options = {}) {
  const a = new LoopbackEndpoint(options.aName ?? "a", options);
  const b = new LoopbackEndpoint(options.bName ?? "b", options);
  a.peer = b;
  b.peer = a;
  return [a, b];
}
export class MemoryTransportHub {
  constructor(options = {}) {
    this.clock = options.clock ?? null;
    this.latency = options.latency ?? 0;
    this.connections = [];
    this.onConnection = null;
  }
  connect() {
    const [clientEnd, serverEnd] = createLoopbackPair({ clock: this.clock, latency: this.latency });
    this.connections.push({ clientEnd, serverEnd });
    if (this.onConnection) this.onConnection(serverEnd);
    return clientEnd;
  }
  closeAll(reason = "hub-closed") {
    for (const { clientEnd } of this.connections) clientEnd.close(reason);
  }
}
export class Backoff {
  constructor(options = {}) {
    this.base = options.base ?? 100;
    this.factor = options.factor ?? 2;
    this.max = options.max ?? 30000;
    this.jitter = options.jitter ?? 0.2;
    this.random = options.random ?? Math.random;
    this.attempt = 0;
  }
  next() {
    const exponential = Math.min(this.max, this.base * Math.pow(this.factor, this.attempt));
    this.attempt++;
    if (this.jitter <= 0) return Math.round(exponential);
    const spread = exponential * this.jitter;
    return Math.max(0, Math.round(exponential - spread + this.random() * spread * 2));
  }
  peek() {
    return Math.min(this.max, this.base * Math.pow(this.factor, this.attempt));
  }
  reset() { this.attempt = 0; }
}
export class PacketIdAllocator {
  constructor(start = 1) {
    this.next = start;
    this.inUse = new Set();
  }
  allocate() {
    for (let tries = 0; tries < 65535; tries++) {
      const id = this.next;
      this.next = this.next >= 65535 ? 1 : this.next + 1;
      if (!this.inUse.has(id)) {
        this.inUse.add(id);
        return id;
      }
    }
    fail("no packet identifiers available", "packet-id-exhausted", 0x91);
  }
  reserve(id) {
    if (this.inUse.has(id)) fail(`packet identifier ${id} in use`, "packet-id-in-use", 0x91);
    this.inUse.add(id);
    return id;
  }
  release(id) { return this.inUse.delete(id); }
  has(id) { return this.inUse.has(id); }
  clear() { this.inUse.clear(); }
  get size() { return this.inUse.size; }
}
export class BoundedQueue {
  constructor(capacity = 1000, options = {}) {
    this.capacity = capacity;
    this.dropOldest = options.dropOldest ?? false;
    this.items = [];
    this.dropped = 0;
    this.bytes = 0;
    this.maxBytes = options.maxBytes ?? Infinity;
  }
  push(item) {
    const size = item?.payload?.length ?? item?.length ?? 0;
    if (this.items.length >= this.capacity || this.bytes + size > this.maxBytes) {
      if (!this.dropOldest || this.items.length === 0) {
        this.dropped++;
        return false;
      }
      const removed = this.items.shift();
      this.bytes -= removed?.payload?.length ?? removed?.length ?? 0;
      this.dropped++;
    }
    this.items.push(item);
    this.bytes += size;
    return true;
  }
  shift() {
    const item = this.items.shift();
    if (item) this.bytes -= item?.payload?.length ?? item?.length ?? 0;
    return item;
  }
  peek() { return this.items[0]; }
  clear() { this.items = []; this.bytes = 0; }
  get length() { return this.items.length; }
  toArray() { return [...this.items]; }
}
export class RateLimiter {
  constructor(options = {}) {
    this.clock = options.clock ?? new SystemClock();
    this.capacity = options.capacity ?? 100;
    this.refillPerSecond = options.refillPerSecond ?? 100;
    this.tokens = this.capacity;
    this.last = this.clock.now();
  }
  #refill() {
    const now = this.clock.now();
    const elapsed = Math.max(0, now - this.last);
    this.tokens = Math.min(this.capacity, this.tokens + (elapsed / 1000) * this.refillPerSecond);
    this.last = now;
  }
  tryAcquire(count = 1) {
    this.#refill();
    if (this.tokens < count) return false;
    this.tokens -= count;
    return true;
  }
  available() {
    this.#refill();
    return Math.floor(this.tokens);
  }
}
export class Metrics {
  constructor() { this.counters = new Map(); this.gauges = new Map(); }
  inc(name, amount = 1) { this.counters.set(name, (this.counters.get(name) ?? 0) + amount); return this; }
  get(name) { return this.counters.get(name) ?? 0; }
  setGauge(name, value) { this.gauges.set(name, value); return this; }
  snapshot() { return { counters: Object.fromEntries(this.counters), gauges: Object.fromEntries(this.gauges) }; }
  reset() { this.counters.clear(); this.gauges.clear(); }
}
