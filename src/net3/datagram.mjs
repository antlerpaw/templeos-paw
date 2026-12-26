import { FrameType, makeDatagramFrame } from "./frames.mjs";
export class DatagramError extends Error {
  constructor(message, code = "DATAGRAM_ERROR") {
    super(message);
    this.name = "DatagramError";
    this.code = code;
  }
}
export const DatagramPriority = Object.freeze({ LOW: 0, NORMAL: 1, HIGH: 2, REALTIME: 3 });
export class DatagramQueue {
  constructor(options = {}) {
    this.maxDatagramSize = options.maxDatagramSize === undefined ? 65535 : options.maxDatagramSize;
    this.maxQueueLength = options.maxQueueLength || 256;
    this.maxQueueBytes = options.maxQueueBytes || 1048576;
    this.queue = [];
    this.queuedBytes = 0;
    this.sequence = 0;
    this.sentCount = 0;
    this.receivedCount = 0;
    this.droppedCount = 0;
    this.expiredCount = 0;
    this.defaultTtlMs = options.defaultTtlMs || 5000;
    this.enabled = this.maxDatagramSize > 0;
  }
  get length() { return this.queue.length; }
  enqueue(data, options = {}) {
    if (!this.enabled) throw new DatagramError("datagrams not enabled", "DATAGRAM_DISABLED");
    if (!(data instanceof Uint8Array)) throw new DatagramError("datagram must be bytes");
    if (data.length > this.maxDatagramSize) {
      throw new DatagramError("datagram exceeds max size " + this.maxDatagramSize, "DATAGRAM_TOO_LARGE");
    }
    const now = options.now || 0;
    this.pruneExpired(now);
    while (this.queue.length >= this.maxQueueLength || this.queuedBytes + data.length > this.maxQueueBytes) {
      const dropped = this.dropLowestPriority();
      if (!dropped) {
        this.droppedCount++;
        return null;
      }
    }
    const entry = {
      id: this.sequence++,
      data: data.slice(),
      priority: options.priority === undefined ? DatagramPriority.NORMAL : options.priority,
      enqueuedAt: now,
      expiresAt: now + (options.ttlMs === undefined ? this.defaultTtlMs : options.ttlMs),
      context: options.context || null,
    };
    this.queue.push(entry);
    this.queuedBytes += data.length;
    return entry;
  }
  dropLowestPriority() {
    if (this.queue.length === 0) return null;
    let index = 0;
    for (let i = 1; i < this.queue.length; i++) {
      if (this.queue[i].priority < this.queue[index].priority) index = i;
    }
    const dropped = this.queue.splice(index, 1)[0];
    this.queuedBytes -= dropped.data.length;
    this.droppedCount++;
    return dropped;
  }
  pruneExpired(now) {
    let removed = 0;
    this.queue = this.queue.filter((entry) => {
      if (now > entry.expiresAt) {
        this.queuedBytes -= entry.data.length;
        this.expiredCount++;
        removed++;
        return false;
      }
      return true;
    });
    return removed;
  }
  peek() {
    if (this.queue.length === 0) return null;
    return this.sorted()[0];
  }
  sorted() {
    return this.queue.slice().sort((a, b) => b.priority - a.priority || a.enqueuedAt - b.enqueuedAt || a.id - b.id);
  }
  dequeue(maxBytes = Infinity, now = 0) {
    this.pruneExpired(now);
    const candidates = this.sorted().filter((entry) => entry.data.length + 8 <= maxBytes);
    if (candidates.length === 0) return null;
    const entry = candidates[0];
    this.queue = this.queue.filter((item) => item.id !== entry.id);
    this.queuedBytes -= entry.data.length;
    this.sentCount++;
    return entry;
  }
  dequeueFrames(maxBytes = 1200, now = 0) {
    const frames = [];
    let remaining = maxBytes;
    while (remaining > 0) {
      const entry = this.dequeue(remaining, now);
      if (!entry) break;
      const frame = makeDatagramFrame(entry.data, true);
      frame.datagramId = entry.id;
      frames.push(frame);
      remaining -= entry.data.length + 8;
    }
    return frames;
  }
  clear() {
    const count = this.queue.length;
    this.queue = [];
    this.queuedBytes = 0;
    return count;
  }
  snapshot() {
    return {
      enabled: this.enabled, maxDatagramSize: this.maxDatagramSize,
      queued: this.queue.length, queuedBytes: this.queuedBytes,
      sentCount: this.sentCount, receivedCount: this.receivedCount,
      droppedCount: this.droppedCount, expiredCount: this.expiredCount,
    };
  }
}
export class DatagramReceiver {
  constructor(options = {}) {
    this.maxDatagramSize = options.maxDatagramSize === undefined ? 65535 : options.maxDatagramSize;
    this.buffer = [];
    this.maxBuffer = options.maxBuffer || 256;
    this.receivedCount = 0;
    this.droppedCount = 0;
    this.bytesReceived = 0;
    this.handler = options.handler || null;
  }
  onFrame(frame, now = 0) {
    if (frame.type !== FrameType.DATAGRAM && frame.type !== FrameType.DATAGRAM_LEN && frame.kind !== "DATAGRAM") {
      throw new DatagramError("not a datagram frame");
    }
    if (this.maxDatagramSize === 0) throw new DatagramError("datagrams not enabled");
    if (frame.data.length > this.maxDatagramSize) throw new DatagramError("datagram too large");
    this.receivedCount++;
    this.bytesReceived += frame.data.length;
    const entry = { data: frame.data.slice(), receivedAt: now };
    if (this.handler) {
      this.handler(entry.data, entry);
      return entry;
    }
    if (this.buffer.length >= this.maxBuffer) {
      this.buffer.shift();
      this.droppedCount++;
    }
    this.buffer.push(entry);
    return entry;
  }
  read() {
    const entry = this.buffer.shift();
    return entry ? entry.data : null;
  }
  readAll() {
    const out = this.buffer.map((entry) => entry.data);
    this.buffer = [];
    return out;
  }
  get pending() { return this.buffer.length; }
  snapshot() {
    return { pending: this.buffer.length, receivedCount: this.receivedCount, droppedCount: this.droppedCount, bytesReceived: this.bytesReceived };
  }
}
export class DatagramFragmenter {
  constructor(maxFragmentSize = 1000) {
    this.maxFragmentSize = maxFragmentSize;
    this.nextMessageId = 1;
    this.reassembly = new Map();
  }
  fragment(data) {
    if (data.length <= this.maxFragmentSize) {
      return [{ messageId: 0, index: 0, count: 1, data: data.slice(), final: true }];
    }
    const messageId = this.nextMessageId++;
    const count = Math.ceil(data.length / this.maxFragmentSize);
    const fragments = [];
    for (let i = 0; i < count; i++) {
      fragments.push({
        messageId, index: i, count,
        data: data.slice(i * this.maxFragmentSize, (i + 1) * this.maxFragmentSize),
        final: i === count - 1,
      });
    }
    return fragments;
  }
  encodeFragment(fragment) {
    const header = new Uint8Array(6);
    header[0] = (fragment.messageId >> 8) & 255;
    header[1] = fragment.messageId & 255;
    header[2] = (fragment.index >> 8) & 255;
    header[3] = fragment.index & 255;
    header[4] = (fragment.count >> 8) & 255;
    header[5] = fragment.count & 255;
    const out = new Uint8Array(header.length + fragment.data.length);
    out.set(header, 0);
    out.set(fragment.data, header.length);
    return out;
  }
  decodeFragment(bytes) {
    if (bytes.length < 6) throw new DatagramError("fragment too short");
    return {
      messageId: (bytes[0] << 8) | bytes[1],
      index: (bytes[2] << 8) | bytes[3],
      count: (bytes[4] << 8) | bytes[5],
      data: bytes.slice(6),
    };
  }
  accept(bytes, now = 0) {
    const fragment = this.decodeFragment(bytes);
    if (fragment.count === 1) return fragment.data;
    let entry = this.reassembly.get(fragment.messageId);
    if (!entry) {
      entry = { count: fragment.count, parts: new Map(), firstSeenAt: now };
      this.reassembly.set(fragment.messageId, entry);
    }
    entry.parts.set(fragment.index, fragment.data);
    if (entry.parts.size < entry.count) return null;
    const parts = [];
    for (let i = 0; i < entry.count; i++) {
      const part = entry.parts.get(i);
      if (!part) return null;
      parts.push(part);
    }
    this.reassembly.delete(fragment.messageId);
    let total = 0;
    for (const part of parts) total += part.length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }
  pruneIncomplete(now, timeoutMs = 5000) {
    let removed = 0;
    for (const [id, entry] of [...this.reassembly]) {
      if (now - entry.firstSeenAt > timeoutMs) {
        this.reassembly.delete(id);
        removed++;
      }
    }
    return removed;
  }
}
export function datagramFrameOverhead(dataLength) {
  return 1 + (dataLength < 64 ? 1 : dataLength < 16384 ? 2 : 4);
}
export function maxDatagramPayload(mtu, headerSize = 21) {
  return Math.max(0, mtu - headerSize - 2);
}
