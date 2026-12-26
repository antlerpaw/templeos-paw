export class AckRanges {
  constructor() {
    this.ranges = [];
    this.largest = -1;
    this.count = 0;
  }
  add(pn) {
    if (this.contains(pn)) return false;
    this.count++;
    if (pn > this.largest) this.largest = pn;
    this.ranges.push({ largest: pn, smallest: pn });
    this.normalize();
    return true;
  }
  addRange(smallest, largest) {
    let added = 0;
    for (let pn = smallest; pn <= largest; pn++) {
      if (this.add(pn)) added++;
    }
    return added;
  }
  normalize() {
    this.ranges.sort((a, b) => b.largest - a.largest);
    const merged = [];
    for (const range of this.ranges) {
      const last = merged[merged.length - 1];
      if (last && range.largest >= last.smallest - 1) {
        if (range.smallest < last.smallest) last.smallest = range.smallest;
        if (range.largest > last.largest) last.largest = range.largest;
      } else {
        merged.push({ largest: range.largest, smallest: range.smallest });
      }
    }
    this.ranges = merged;
  }
  contains(pn) {
    for (const range of this.ranges) {
      if (pn >= range.smallest && pn <= range.largest) return true;
    }
    return false;
  }
  toArray() {
    return this.ranges.map((r) => ({ largest: r.largest, smallest: r.smallest }));
  }
  static fromArray(ranges) {
    const ack = new AckRanges();
    for (const range of ranges) {
      ack.ranges.push({ largest: range.largest, smallest: range.smallest });
      ack.count += range.largest - range.smallest + 1;
      if (range.largest > ack.largest) ack.largest = range.largest;
    }
    ack.normalize();
    return ack;
  }
  missingBelow(limit = this.largest) {
    const missing = [];
    for (let pn = 0; pn <= limit; pn++) {
      if (!this.contains(pn)) missing.push(pn);
    }
    return missing;
  }
  pruneBelow(pn) {
    this.ranges = this.ranges.filter((r) => r.largest >= pn).map((r) => ({
      largest: r.largest,
      smallest: Math.max(r.smallest, pn),
    }));
  }
  clear() {
    this.ranges = [];
    this.largest = -1;
    this.count = 0;
  }
  get isEmpty() { return this.ranges.length === 0; }
}
export class RttEstimator {
  constructor(options = {}) {
    this.minRtt = Infinity;
    this.latestRtt = null;
    this.smoothedRtt = options.initialRtt || 333;
    this.rttVar = this.smoothedRtt / 2;
    this.maxAckDelay = options.maxAckDelay || 25;
    this.samples = 0;
    this.firstSampleAt = null;
  }
  update(latestRtt, ackDelay = 0, now = 0) {
    if (latestRtt < 0) throw new Error("negative rtt");
    this.latestRtt = latestRtt;
    if (latestRtt < this.minRtt) this.minRtt = latestRtt;
    let adjusted = latestRtt;
    if (this.samples > 0) {
      const effectiveDelay = Math.min(ackDelay, this.maxAckDelay);
      if (latestRtt >= this.minRtt + effectiveDelay) adjusted = latestRtt - effectiveDelay;
    }
    if (this.samples === 0) {
      this.smoothedRtt = adjusted;
      this.rttVar = adjusted / 2;
      this.firstSampleAt = now;
    } else {
      const diff = Math.abs(this.smoothedRtt - adjusted);
      this.rttVar = 0.75 * this.rttVar + 0.25 * diff;
      this.smoothedRtt = 0.875 * this.smoothedRtt + 0.125 * adjusted;
    }
    this.samples++;
    return this.smoothedRtt;
  }
  pto() {
    return this.smoothedRtt + Math.max(4 * this.rttVar, 1) + this.maxAckDelay;
  }
  lossDelay() {
    const base = Math.max(this.latestRtt || this.smoothedRtt, this.smoothedRtt);
    return Math.max(base * 9 / 8, 1);
  }
  snapshot() {
    return {
      minRtt: this.minRtt === Infinity ? null : this.minRtt,
      latestRtt: this.latestRtt,
      smoothedRtt: this.smoothedRtt,
      rttVar: this.rttVar,
      pto: this.pto(),
      samples: this.samples,
    };
  }
  reset() {
    this.minRtt = Infinity;
    this.latestRtt = null;
    this.smoothedRtt = 333;
    this.rttVar = 166.5;
    this.samples = 0;
  }
}
export class SentPacketTracker {
  constructor() {
    this.sent = new Map();
    this.acked = new Set();
    this.lost = new Set();
    this.bytesInFlight = 0;
    this.largestAcked = -1;
  }
  record(packet) {
    const entry = {
      packetNumber: packet.packetNumber,
      space: packet.space || "application",
      sentAt: packet.sentAt || 0,
      size: packet.size || 0,
      ackEliciting: packet.ackEliciting !== false,
      frames: packet.frames || [],
      inFlight: packet.inFlight !== false,
    };
    this.sent.set(this.key(entry.space, entry.packetNumber), entry);
    if (entry.inFlight && entry.ackEliciting) this.bytesInFlight += entry.size;
    return entry;
  }
  key(space, pn) { return space + ":" + pn; }
  get(space, pn) { return this.sent.get(this.key(space, pn)) || null; }
  onAck(space, ranges, now = 0) {
    const newlyAcked = [];
    for (const range of ranges) {
      for (let pn = range.smallest; pn <= range.largest; pn++) {
        const entry = this.get(space, pn);
        if (entry && !this.acked.has(this.key(space, pn))) {
          this.acked.add(this.key(space, pn));
          newlyAcked.push(entry);
          if (pn > this.largestAcked) this.largestAcked = pn;
          if (entry.inFlight && entry.ackEliciting) this.bytesInFlight -= entry.size;
        }
      }
    }
    if (this.bytesInFlight < 0) this.bytesInFlight = 0;
    return newlyAcked;
  }
  markLost(entry) {
    const key = this.key(entry.space, entry.packetNumber);
    if (this.lost.has(key) || this.acked.has(key)) return false;
    this.lost.add(key);
    if (entry.inFlight && entry.ackEliciting) this.bytesInFlight -= entry.size;
    if (this.bytesInFlight < 0) this.bytesInFlight = 0;
    return true;
  }
  unacked(space = null) {
    const out = [];
    for (const entry of this.sent.values()) {
      if (space && entry.space !== space) continue;
      const key = this.key(entry.space, entry.packetNumber);
      if (!this.acked.has(key) && !this.lost.has(key)) out.push(entry);
    }
    return out.sort((a, b) => a.packetNumber - b.packetNumber);
  }
  oldestUnacked(space = null) {
    const list = this.unacked(space).filter((e) => e.ackEliciting);
    return list.length ? list[0] : null;
  }
  pruneAcked() {
    let removed = 0;
    for (const key of [...this.sent.keys()]) {
      if (this.acked.has(key)) {
        this.sent.delete(key);
        removed++;
      }
    }
    return removed;
  }
}
export class LossDetector {
  constructor(options = {}) {
    this.rtt = options.rtt || new RttEstimator(options);
    this.tracker = options.tracker || new SentPacketTracker();
    this.packetThreshold = options.packetThreshold || 3;
    this.timeThresholdNumerator = 9;
    this.timeThresholdDenominator = 8;
    this.ptoCount = 0;
    this.lossTime = null;
    this.ptoTime = null;
    this.largestAckedBySpace = new Map();
  }
  onPacketSent(packet) {
    const entry = this.tracker.record(packet);
    this.updatePtoTime(packet.sentAt || 0);
    return entry;
  }
  onAckReceived(space, ranges, ackDelay, now) {
    if (ranges.length === 0) return { acked: [], lost: [] };
    const largestAcked = ranges[0].largest;
    const previousLargest = this.largestAckedBySpace.get(space);
    if (previousLargest === undefined || largestAcked > previousLargest) {
      this.largestAckedBySpace.set(space, largestAcked);
    }
    const acked = this.tracker.onAck(space, ranges, now);
    const largestEntry = this.tracker.get(space, largestAcked);
    if (largestEntry && acked.some((e) => e.packetNumber === largestAcked)) {
      this.rtt.update(Math.max(0, now - largestEntry.sentAt), ackDelay, now);
    }
    this.ptoCount = 0;
    const lost = this.detectLost(space, now);
    this.updatePtoTime(now);
    return { acked, lost };
  }
  detectLost(space, now) {
    const largestAcked = this.largestAckedBySpace.get(space);
    if (largestAcked === undefined) return [];
    const lossDelay = this.rtt.lossDelay();
    const lost = [];
    this.lossTime = null;
    for (const entry of this.tracker.unacked(space)) {
      if (!entry.ackEliciting) continue;
      if (entry.packetNumber > largestAcked) continue;
      const packetLost = largestAcked - entry.packetNumber >= this.packetThreshold;
      const timeLost = now - entry.sentAt >= lossDelay;
      if (packetLost || timeLost) {
        if (this.tracker.markLost(entry)) lost.push(entry);
      } else {
        const deadline = entry.sentAt + lossDelay;
        if (this.lossTime === null || deadline < this.lossTime) this.lossTime = deadline;
      }
    }
    return lost;
  }
  updatePtoTime(now) {
    const oldest = this.tracker.oldestUnacked();
    if (!oldest) {
      this.ptoTime = null;
      return null;
    }
    const backoff = Math.pow(2, this.ptoCount);
    this.ptoTime = oldest.sentAt + this.rtt.pto() * backoff;
    return this.ptoTime;
  }
  checkTimeout(now) {
    const events = [];
    for (const space of ["initial", "handshake", "application"]) {
      const lost = this.detectLost(space, now);
      if (lost.length) events.push({ kind: "loss", space, packets: lost });
    }
    if (this.ptoTime !== null && now >= this.ptoTime) {
      const probe = this.tracker.oldestUnacked();
      if (probe) {
        events.push({ kind: "pto", space: probe.space, packet: probe, ptoCount: this.ptoCount });
        this.ptoCount++;
        this.updatePtoTime(now);
      }
    }
    return events;
  }
  framesToRetransmit(lostPackets) {
    const frames = [];
    for (const packet of lostPackets) {
      for (const frame of packet.frames || []) {
        if (frame.kind === "ACK" || frame.kind === "PADDING") continue;
        frames.push(frame);
      }
    }
    return frames;
  }
  snapshot() {
    return {
      rtt: this.rtt.snapshot(),
      bytesInFlight: this.tracker.bytesInFlight,
      unacked: this.tracker.unacked().length,
      lost: this.tracker.lost.size,
      acked: this.tracker.acked.size,
      ptoCount: this.ptoCount,
      ptoTime: this.ptoTime,
      lossTime: this.lossTime,
    };
  }
}
export class AckGenerator {
  constructor(options = {}) {
    this.maxAckDelay = options.maxAckDelay || 25;
    this.ackRangesBySpace = new Map();
    this.largestReceivedAt = new Map();
    this.ackElicitingSinceAck = new Map();
    this.ecn = { ect0: 0, ect1: 0, ecnCe: 0 };
  }
  rangesFor(space) {
    let ranges = this.ackRangesBySpace.get(space);
    if (!ranges) {
      ranges = new AckRanges();
      this.ackRangesBySpace.set(space, ranges);
    }
    return ranges;
  }
  onPacketReceived(space, pn, ackEliciting, now, ecnMark = null) {
    const ranges = this.rangesFor(space);
    const isNew = ranges.add(pn);
    if (!isNew) return false;
    if (pn >= ranges.largest) this.largestReceivedAt.set(space, now);
    if (ackEliciting) {
      this.ackElicitingSinceAck.set(space, (this.ackElicitingSinceAck.get(space) || 0) + 1);
    }
    if (ecnMark === "ect0") this.ecn.ect0++;
    if (ecnMark === "ect1") this.ecn.ect1++;
    if (ecnMark === "ce") this.ecn.ecnCe++;
    return true;
  }
  shouldAck(space, now, immediate = false) {
    const count = this.ackElicitingSinceAck.get(space) || 0;
    if (count === 0) return false;
    if (immediate) return true;
    if (count >= 2) return true;
    const largestAt = this.largestReceivedAt.get(space);
    if (largestAt !== undefined && now - largestAt >= this.maxAckDelay) return true;
    const ranges = this.rangesFor(space);
    if (ranges.ranges.length > 1) return true;
    return false;
  }
  buildAck(space, now, includeEcn = false) {
    const ranges = this.rangesFor(space);
    if (ranges.isEmpty) return null;
    const largestAt = this.largestReceivedAt.get(space) || now;
    const ackDelay = Math.max(0, now - largestAt);
    this.ackElicitingSinceAck.set(space, 0);
    const frame = { kind: "ACK", ranges: ranges.toArray(), ackDelay };
    if (includeEcn) {
      frame.ect0 = this.ecn.ect0;
      frame.ect1 = this.ecn.ect1;
      frame.ecnCe = this.ecn.ecnCe;
    }
    return frame;
  }
  discardSpace(space) {
    this.ackRangesBySpace.delete(space);
    this.largestReceivedAt.delete(space);
    this.ackElicitingSinceAck.delete(space);
  }
}
export function ackDelayToWire(delayMs, exponent = 3) {
  return Math.floor(delayMs * 1000 / Math.pow(2, exponent));
}
export function ackDelayFromWire(value, exponent = 3) {
  return value * Math.pow(2, exponent) / 1000;
}
