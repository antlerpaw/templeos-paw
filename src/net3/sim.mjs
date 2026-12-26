import { SeededRandom } from "./bytes.mjs";
export class SimError extends Error {
  constructor(message) {
    super(message);
    this.name = "SimError";
  }
}
export class LinkProfile {
  constructor(options = {}) {
    this.latencyMs = options.latencyMs === undefined ? 10 : options.latencyMs;
    this.jitterMs = options.jitterMs || 0;
    this.lossRate = options.lossRate || 0;
    this.duplicateRate = options.duplicateRate || 0;
    this.reorderRate = options.reorderRate || 0;
    this.reorderDelayMs = options.reorderDelayMs || 20;
    this.corruptRate = options.corruptRate || 0;
    this.bandwidthBytesPerSec = options.bandwidthBytesPerSec || Infinity;
    this.mtu = options.mtu || 1500;
    this.validate();
  }
  validate() {
    for (const key of ["lossRate", "duplicateRate", "reorderRate", "corruptRate"]) {
      if (this[key] < 0 || this[key] > 1) throw new SimError(key + " must be 0..1");
    }
    if (this.latencyMs < 0) throw new SimError("latency cannot be negative");
    return true;
  }
  static lossless(latencyMs = 5) { return new LinkProfile({ latencyMs }); }
  static lossy(lossRate = 0.1, latencyMs = 20) { return new LinkProfile({ lossRate, latencyMs, jitterMs: 5 }); }
  static reordering() { return new LinkProfile({ latencyMs: 10, reorderRate: 0.5, reorderDelayMs: 30 }); }
  static satellite() { return new LinkProfile({ latencyMs: 270, jitterMs: 10, lossRate: 0.01 }); }
  static congested() { return new LinkProfile({ latencyMs: 50, jitterMs: 30, lossRate: 0.05, bandwidthBytesPerSec: 125000 }); }
  snapshot() {
    return { latencyMs: this.latencyMs, jitterMs: this.jitterMs, lossRate: this.lossRate, duplicateRate: this.duplicateRate, reorderRate: this.reorderRate, mtu: this.mtu };
  }
}
export class DeterministicNetwork {
  constructor(options = {}) {
    this.seed = options.seed === undefined ? 1 : options.seed;
    this.rng = new SeededRandom(this.seed);
    this.now = options.now || 0;
    this.queue = [];
    this.sequence = 0;
    this.endpoints = new Map();
    this.defaultProfile = options.profile || new LinkProfile();
    this.linkProfiles = new Map();
    this.stats = { sent: 0, delivered: 0, dropped: 0, duplicated: 0, reordered: 0, corrupted: 0, bytesSent: 0, bytesDelivered: 0 };
    this.trace = [];
    this.recordTrace = options.recordTrace !== false;
  }
  registerEndpoint(address, handler) {
    this.endpoints.set(String(address), handler);
    return this;
  }
  unregisterEndpoint(address) {
    return this.endpoints.delete(String(address));
  }
  setLinkProfile(from, to, profile) {
    this.linkProfiles.set(from + "->" + to, profile);
  }
  profileFor(from, to) {
    return this.linkProfiles.get(from + "->" + to) || this.defaultProfile;
  }
  send(from, to, packet, options = {}) {
    const profile = options.profile || this.profileFor(from, to);
    this.stats.sent++;
    this.stats.bytesSent += packet.length;
    if (packet.length > profile.mtu && !options.allowFragment) {
      this.stats.dropped++;
      this.logTrace("drop-mtu", from, to, packet.length);
      return { queued: false, reason: "mtu" };
    }
    if (this.rng.chance(profile.lossRate)) {
      this.stats.dropped++;
      this.logTrace("drop-loss", from, to, packet.length);
      return { queued: false, reason: "loss" };
    }
    let delay = profile.latencyMs;
    if (profile.jitterMs > 0) delay += this.rng.nextRange(-profile.jitterMs, profile.jitterMs);
    if (profile.bandwidthBytesPerSec !== Infinity) {
      delay += packet.length / profile.bandwidthBytesPerSec * 1000;
    }
    let reordered = false;
    if (this.rng.chance(profile.reorderRate)) {
      delay += profile.reorderDelayMs * (0.5 + this.rng.nextFloat());
      reordered = true;
      this.stats.reordered++;
    }
    delay = Math.max(0, delay);
    const copies = this.rng.chance(profile.duplicateRate) ? 2 : 1;
    if (copies > 1) this.stats.duplicated++;
    for (let i = 0; i < copies; i++) {
      let payload = packet.slice();
      if (this.rng.chance(profile.corruptRate) && payload.length > 0) {
        payload = payload.slice();
        const index = this.rng.nextInt(payload.length);
        payload[index] ^= 1 << this.rng.nextInt(8);
        this.stats.corrupted++;
      }
      this.queue.push({
        deliverAt: this.now + delay + i,
        sequence: this.sequence++,
        from: String(from), to: String(to), packet: payload, reordered,
      });
    }
    this.queue.sort((a, b) => a.deliverAt - b.deliverAt || a.sequence - b.sequence);
    this.logTrace("queue", from, to, packet.length, delay);
    return { queued: true, deliverAt: this.now + delay, copies };
  }
  logTrace(kind, from, to, size, delay = 0) {
    if (!this.recordTrace) return;
    this.trace.push({ time: this.now, kind, from: String(from), to: String(to), size, delay });
    if (this.trace.length > 10000) this.trace.splice(0, 1000);
  }
  advanceTime(ms) {
    if (ms < 0) throw new SimError("cannot advance backwards");
    const target = this.now + ms;
    const delivered = [];
    while (this.queue.length > 0 && this.queue[0].deliverAt <= target) {
      const item = this.queue.shift();
      this.now = Math.max(this.now, item.deliverAt);
      delivered.push(item);
      this.deliver(item);
    }
    this.now = target;
    return delivered;
  }
  deliver(item) {
    this.stats.delivered++;
    this.stats.bytesDelivered += item.packet.length;
    this.logTrace("deliver", item.from, item.to, item.packet.length);
    const handler = this.endpoints.get(item.to);
    if (handler) handler(item.packet, { from: item.from, to: item.to, now: this.now, network: this });
    return item;
  }
  runUntilIdle(maxMs = 100000, stepMs = 1) {
    let elapsed = 0;
    while (this.queue.length > 0 && elapsed < maxMs) {
      const nextAt = this.queue[0].deliverAt;
      const step = Math.max(stepMs, nextAt - this.now);
      this.advanceTime(step);
      elapsed += step;
    }
    return { elapsed, remaining: this.queue.length, now: this.now };
  }
  tick(ms = 1) {
    return this.advanceTime(ms);
  }
  pendingCount() { return this.queue.length; }
  pendingFor(address) {
    return this.queue.filter((item) => item.to === String(address)).length;
  }
  clear() {
    const count = this.queue.length;
    this.queue = [];
    return count;
  }
  reset(seed = this.seed) {
    this.rng = new SeededRandom(seed);
    this.now = 0;
    this.queue = [];
    this.sequence = 0;
    this.stats = { sent: 0, delivered: 0, dropped: 0, duplicated: 0, reordered: 0, corrupted: 0, bytesSent: 0, bytesDelivered: 0 };
    this.trace = [];
  }
  snapshot() {
    return { now: this.now, pending: this.queue.length, stats: { ...this.stats }, endpoints: [...this.endpoints.keys()] };
  }
}
export class SimulatedEndpoint {
  constructor(address, network) {
    this.address = String(address);
    this.network = network;
    this.received = [];
    this.handler = null;
    network.registerEndpoint(this.address, (packet, meta) => {
      this.received.push({ packet: packet.slice(), from: meta.from, now: meta.now });
      if (this.handler) this.handler(packet, meta);
    });
  }
  send(to, packet) {
    return this.network.send(this.address, to, packet);
  }
  onPacket(handler) {
    this.handler = handler;
    return this;
  }
  drainReceived() {
    const out = this.received;
    this.received = [];
    return out;
  }
}
export function createEndpointPair(options = {}) {
  const network = new DeterministicNetwork(options);
  const client = new SimulatedEndpoint(options.clientAddress || "client:1234", network);
  const server = new SimulatedEndpoint(options.serverAddress || "server:443", network);
  return { network, client, server };
}
export function simulateTransfer(options = {}) {
  const { network, client, server } = createEndpointPair(options);
  const packets = options.packets || 10;
  const size = options.size || 100;
  for (let i = 0; i < packets; i++) {
    const packet = new Uint8Array(size);
    packet[0] = i & 255;
    client.send(server.address, packet);
  }
  network.runUntilIdle();
  return {
    sent: packets,
    received: server.received.length,
    stats: { ...network.stats },
    order: server.received.map((entry) => entry.packet[0]),
    now: network.now,
  };
}
export class TokenBucketLink {
  constructor(rateBytesPerSec, burstBytes) {
    this.rate = rateBytesPerSec;
    this.burst = burstBytes;
    this.tokens = burstBytes;
    this.lastAt = 0;
  }
  available(now) {
    const elapsed = Math.max(0, now - this.lastAt) / 1000;
    return Math.min(this.burst, this.tokens + elapsed * this.rate);
  }
  consume(bytes, now) {
    this.tokens = this.available(now);
    this.lastAt = now;
    if (this.tokens < bytes) return false;
    this.tokens -= bytes;
    return true;
  }
  delayFor(bytes, now) {
    const available = this.available(now);
    if (available >= bytes) return 0;
    return Math.ceil((bytes - available) / this.rate * 1000);
  }
}
