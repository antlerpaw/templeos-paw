import { assert, clamp, mean, median, seqDiff16 } from "./util.mjs";
export class JitterBuffer {
  constructor({ clockRate = 90000, minDelayMs = 20, maxDelayMs = 400, initialDelayMs = 60, maxPackets = 512 } = {}) {
    this.clockRate = clockRate;
    this.minDelayMs = minDelayMs;
    this.maxDelayMs = maxDelayMs;
    this.targetDelayMs = initialDelayMs;
    this.maxPackets = maxPackets;
    this.packets = new Map();
    this.nextSequence = null;
    this.lastPlayedTimestamp = null;
    this.lastArrivalMs = null;
    this.jitterMs = 0;
    this.lastTransitMs = null;
    this.stats = { inserted: 0, duplicates: 0, late: 0, played: 0, droppedOverflow: 0, concealed: 0, reordered: 0 };
    this.highestSequence = null;
  }
  rtpTimestampToMs(timestamp, baseTimestamp, baseMs) {
    let diff = (timestamp - baseTimestamp) >>> 0;
    if (diff >= 0x80000000) diff -= 0x100000000;
    return baseMs + (diff / this.clockRate) * 1000;
  }
  insert(packet, arrivalMs) {
    const seq = packet.sequenceNumber & 0xffff;
    if (this.nextSequence !== null && seqDiff16(seq, this.nextSequence) < 0) {
      if (this.stats.played === 0 && this.stats.concealed === 0) {
        this.nextSequence = seq;
      } else {
        this.stats.late++;
        return { accepted: false, reason: "late" };
      }
    }
    if (this.packets.has(seq)) {
      this.stats.duplicates++;
      return { accepted: false, reason: "duplicate" };
    }
    if (this.highestSequence !== null && seqDiff16(seq, this.highestSequence) < 0) this.stats.reordered++;
    if (this.highestSequence === null || seqDiff16(seq, this.highestSequence) > 0) this.highestSequence = seq;
    if (this.nextSequence === null) this.nextSequence = seq;
    const transitMs = arrivalMs - (packet.timestamp / this.clockRate) * 1000;
    if (this.lastTransitMs !== null) {
      const deviation = Math.abs(transitMs - this.lastTransitMs);
      this.jitterMs += (deviation - this.jitterMs) / 16;
      this.adaptTargetDelay();
    }
    this.lastTransitMs = transitMs;
    this.lastArrivalMs = arrivalMs;
    if (this.packets.size >= this.maxPackets) {
      const oldest = [...this.packets.keys()].sort((a, b) => seqDiff16(a, b))[0];
      this.packets.delete(oldest);
      this.stats.droppedOverflow++;
      if (oldest === this.nextSequence) this.nextSequence = (this.nextSequence + 1) & 0xffff;
    }
    this.packets.set(seq, { packet, arrivalMs, playoutMs: arrivalMs + this.targetDelayMs });
    this.stats.inserted++;
    return { accepted: true, targetDelayMs: this.targetDelayMs, jitterMs: this.jitterMs };
  }
  adaptTargetDelay() {
    const desired = clamp(this.minDelayMs + this.jitterMs * 4, this.minDelayMs, this.maxDelayMs);
    this.targetDelayMs += (desired - this.targetDelayMs) * 0.1;
    return this.targetDelayMs;
  }
  hasNext() {
    return this.nextSequence !== null && this.packets.has(this.nextSequence);
  }
  peekNext() {
    if (!this.hasNext()) return null;
    return this.packets.get(this.nextSequence);
  }
  popReady(nowMs, { forceAfterMs = null } = {}) {
    const ready = [];
    while (this.nextSequence !== null) {
      const entry = this.packets.get(this.nextSequence);
      if (!entry) {
        const later = [...this.packets.values()].sort((a, b) => seqDiff16(a.packet.sequenceNumber, b.packet.sequenceNumber))[0];
        if (later && forceAfterMs !== null && nowMs - later.arrivalMs > forceAfterMs) {
          this.stats.concealed++;
          ready.push({ concealed: true, sequenceNumber: this.nextSequence });
          this.nextSequence = (this.nextSequence + 1) & 0xffff;
          continue;
        }
        break;
      }
      if (entry.playoutMs > nowMs) break;
      this.packets.delete(this.nextSequence);
      this.lastPlayedTimestamp = entry.packet.timestamp;
      this.stats.played++;
      ready.push({ concealed: false, packet: entry.packet, arrivalMs: entry.arrivalMs, playoutMs: entry.playoutMs });
      this.nextSequence = (this.nextSequence + 1) & 0xffff;
    }
    return ready;
  }
  flush() {
    const entries = [...this.packets.values()].sort((a, b) => seqDiff16(a.packet.sequenceNumber, b.packet.sequenceNumber));
    this.packets.clear();
    if (entries.length) this.nextSequence = (entries[entries.length - 1].packet.sequenceNumber + 1) & 0xffff;
    this.stats.played += entries.length;
    return entries.map((entry) => ({ concealed: false, packet: entry.packet }));
  }
  missing() {
    if (this.nextSequence === null || this.highestSequence === null) return [];
    const missing = [];
    let seq = this.nextSequence;
    for (let steps = 0; steps < 4096; steps++) {
      if (!this.packets.has(seq)) missing.push(seq);
      if (seq === this.highestSequence) break;
      seq = (seq + 1) & 0xffff;
    }
    return missing;
  }
  depthMs() {
    if (!this.packets.size) return 0;
    const entries = [...this.packets.values()];
    const first = entries.reduce((a, b) => (seqDiff16(a.packet.sequenceNumber, b.packet.sequenceNumber) <= 0 ? a : b));
    const last = entries.reduce((a, b) => (seqDiff16(a.packet.sequenceNumber, b.packet.sequenceNumber) >= 0 ? a : b));
    let diff = (last.packet.timestamp - first.packet.timestamp) >>> 0;
    if (diff >= 0x80000000) diff -= 0x100000000;
    return Math.max(0, (diff / this.clockRate) * 1000);
  }
  snapshot() {
    return {
      bufferedPackets: this.packets.size,
      targetDelayMs: Math.round(this.targetDelayMs * 10) / 10,
      jitterMs: Math.round(this.jitterMs * 100) / 100,
      depthMs: Math.round(this.depthMs() * 10) / 10,
      nextSequence: this.nextSequence,
      missing: this.missing().slice(0, 32),
      stats: { ...this.stats },
    };
  }
  reset() {
    this.packets.clear();
    this.nextSequence = null;
    this.highestSequence = null;
    this.lastTransitMs = null;
  }
}
export class DelayBasedEstimator {
  constructor({ windowMs = 100, thresholdMs = 12.5, overuseTimeMs = 100 } = {}) {
    this.windowMs = windowMs;
    this.thresholdMs = thresholdMs;
    this.overuseTimeMs = overuseTimeMs;
    this.groups = [];
    this.currentGroup = null;
    this.lastEstimateMs = 0;
    this.overuseSinceMs = null;
    this.state = "normal";
    this.trend = 0;
  }
  addPacket({ sendTimeMs, arrivalTimeMs, sizeBytes = 0 }) {
    if (!this.currentGroup || sendTimeMs - this.currentGroup.sendTimeMs > 5) {
      if (this.currentGroup) this.groups.push(this.currentGroup);
      this.currentGroup = { sendTimeMs, arrivalTimeMs, sizeBytes, count: 1 };
    } else {
      this.currentGroup.arrivalTimeMs = Math.max(this.currentGroup.arrivalTimeMs, arrivalTimeMs);
      this.currentGroup.sizeBytes += sizeBytes;
      this.currentGroup.count++;
    }
    while (this.groups.length && arrivalTimeMs - this.groups[0].arrivalTimeMs > this.windowMs * 4) this.groups.shift();
    return this.estimate(arrivalTimeMs);
  }
  estimate(nowMs) {
    const all = this.currentGroup ? [...this.groups, this.currentGroup] : this.groups;
    if (all.length < 2) return { state: "normal", delayGradientMs: 0, trend: 0 };
    const first = all[0];
    const last = all[all.length - 1];
    const sendDelta = last.sendTimeMs - first.sendTimeMs;
    const arrivalDelta = last.arrivalTimeMs - first.arrivalTimeMs;
    const delayGradient = arrivalDelta - sendDelta;
    this.trend = this.trend * 0.9 + delayGradient * 0.1;
    let state = "normal";
    if (this.trend > this.thresholdMs) {
      if (this.overuseSinceMs === null) this.overuseSinceMs = nowMs;
      state = nowMs - this.overuseSinceMs >= this.overuseTimeMs ? "overuse" : "normal";
    } else if (this.trend < -this.thresholdMs) {
      state = "underuse";
      this.overuseSinceMs = null;
    } else {
      this.overuseSinceMs = null;
    }
    this.state = state;
    this.lastEstimateMs = nowMs;
    return { state, delayGradientMs: delayGradient, trend: this.trend };
  }
}
export class LossBasedEstimator {
  constructor({ windowPackets = 100 } = {}) {
    this.windowPackets = windowPackets;
    this.outcomes = [];
  }
  add(received) {
    this.outcomes.push(received ? 1 : 0);
    if (this.outcomes.length > this.windowPackets) this.outcomes.shift();
  }
  addBatch(receivedCount, lostCount) {
    for (let i = 0; i < receivedCount; i++) this.add(true);
    for (let i = 0; i < lostCount; i++) this.add(false);
  }
  lossRatio() {
    if (!this.outcomes.length) return 0;
    return this.outcomes.filter((x) => x === 0).length / this.outcomes.length;
  }
  suggestedBitrate(currentBps) {
    const loss = this.lossRatio();
    if (loss > 0.10) return Math.floor(currentBps * (1 - 0.5 * loss));
    if (loss > 0.02) return currentBps;
    return Math.floor(currentBps * 1.05);
  }
}
export class GccController {
  constructor({ initialBitrateBps = 300000, minBitrateBps = 30000, maxBitrateBps = 8000000 } = {}) {
    this.bitrateBps = initialBitrateBps;
    this.minBitrateBps = minBitrateBps;
    this.maxBitrateBps = maxBitrateBps;
    this.delay = new DelayBasedEstimator({});
    this.loss = new LossBasedEstimator({});
    this.state = "increase";
    this.lastUpdateMs = null;
    this.ackedBitrateBps = null;
    this.rttMs = null;
    this.history = [];
  }
  onPacketFeedback({ sendTimeMs, arrivalTimeMs, sizeBytes, received = true, nowMs = arrivalTimeMs }) {
    this.loss.add(received);
    if (!received) return this.snapshot();
    const estimate = this.delay.addPacket({ sendTimeMs, arrivalTimeMs, sizeBytes });
    this.maybeUpdate(estimate.state, nowMs);
    return this.snapshot();
  }
  onRtcpReport({ fractionLost = 0, rttMs = null, nowMs = 0 }) {
    if (rttMs !== null) this.rttMs = this.rttMs === null ? rttMs : this.rttMs * 0.9 + rttMs * 0.1;
    const lossRatio = fractionLost / 256;
    if (lossRatio > 0.10) {
      this.bitrateBps = clamp(Math.floor(this.bitrateBps * (1 - 0.5 * lossRatio)), this.minBitrateBps, this.maxBitrateBps);
      this.state = "decrease";
    } else if (lossRatio <= 0.02 && this.state !== "decrease") {
      this.bitrateBps = clamp(Math.floor(this.bitrateBps * 1.05), this.minBitrateBps, this.maxBitrateBps);
      this.state = "increase";
    }
    this.history.push({ at: nowMs, bitrateBps: this.bitrateBps, reason: "rtcp", lossRatio });
    return this.snapshot();
  }
  onRemb(bitrateBps, nowMs = 0) {
    this.bitrateBps = clamp(Math.min(this.bitrateBps, bitrateBps), this.minBitrateBps, this.maxBitrateBps);
    this.history.push({ at: nowMs, bitrateBps: this.bitrateBps, reason: "remb" });
    return this.snapshot();
  }
  maybeUpdate(delayState, nowMs) {
    if (this.lastUpdateMs !== null && nowMs - this.lastUpdateMs < 100) return;
    this.lastUpdateMs = nowMs;
    if (delayState === "overuse") {
      this.state = "decrease";
      this.bitrateBps = clamp(Math.floor(this.bitrateBps * 0.85), this.minBitrateBps, this.maxBitrateBps);
    } else if (delayState === "underuse") {
      this.state = "hold";
    } else {
      const lossSuggestion = this.loss.suggestedBitrate(this.bitrateBps);
      const increase = Math.max(1000, Math.floor(this.bitrateBps * 0.08));
      const target = Math.min(lossSuggestion, this.bitrateBps + increase);
      this.bitrateBps = clamp(target, this.minBitrateBps, this.maxBitrateBps);
      this.state = "increase";
    }
    this.history.push({ at: nowMs, bitrateBps: this.bitrateBps, reason: delayState });
    if (this.history.length > 256) this.history.shift();
  }
  pacingRateBps() {
    return Math.floor(this.bitrateBps * 1.5);
  }
  snapshot() {
    return {
      bitrateBps: this.bitrateBps,
      pacingRateBps: this.pacingRateBps(),
      state: this.state,
      delayState: this.delay.state,
      trendMs: Math.round(this.delay.trend * 100) / 100,
      lossRatio: Math.round(this.loss.lossRatio() * 10000) / 10000,
      rttMs: this.rttMs,
    };
  }
}
export class Pacer {
  constructor({ rateBps = 1000000, burstMs = 10 } = {}) {
    this.rateBps = rateBps;
    this.burstBytes = Math.floor((rateBps / 8) * (burstMs / 1000));
    this.tokens = this.burstBytes;
    this.lastRefillMs = null;
    this.queue = [];
    this.sentBytes = 0;
    this.sentPackets = 0;
  }
  setRate(rateBps) {
    this.rateBps = rateBps;
    this.burstBytes = Math.max(1200, Math.floor((rateBps / 8) * 0.01));
  }
  refill(nowMs) {
    if (this.lastRefillMs === null) {
      this.lastRefillMs = nowMs;
      return;
    }
    const elapsed = Math.max(0, nowMs - this.lastRefillMs);
    this.tokens = Math.min(this.burstBytes, this.tokens + (this.rateBps / 8) * (elapsed / 1000));
    this.lastRefillMs = nowMs;
  }
  enqueue(packet, sizeBytes, priority = 0) {
    this.queue.push({ packet, sizeBytes, priority, enqueuedAt: this.lastRefillMs || 0 });
    this.queue.sort((a, b) => b.priority - a.priority);
    return this.queue.length;
  }
  drain(nowMs) {
    this.refill(nowMs);
    const out = [];
    while (this.queue.length) {
      const next = this.queue[0];
      if (next.sizeBytes > this.tokens && out.length > 0) break;
      if (next.sizeBytes > this.tokens && this.tokens < this.burstBytes) break;
      this.queue.shift();
      this.tokens -= next.sizeBytes;
      this.sentBytes += next.sizeBytes;
      this.sentPackets++;
      out.push(next.packet);
    }
    return out;
  }
  queueDelayMs() {
    const queuedBytes = this.queue.reduce((a, item) => a + item.sizeBytes, 0);
    return (queuedBytes / (this.rateBps / 8)) * 1000;
  }
}
export class NackGenerator {
  constructor({ rttMs = 50, maxNackPerPacket = 4 } = {}) {
    this.rttMs = rttMs;
    this.maxNackPerPacket = maxNackPerPacket;
    this.nackedAt = new Map();
    this.nackCounts = new Map();
  }
  dueNacks(missingSequences, nowMs) {
    const due = [];
    for (const seq of missingSequences) {
      const count = this.nackCounts.get(seq) || 0;
      if (count >= this.maxNackPerPacket) continue;
      const last = this.nackedAt.get(seq);
      if (last === undefined || nowMs - last >= this.rttMs) {
        due.push(seq);
        this.nackedAt.set(seq, nowMs);
        this.nackCounts.set(seq, count + 1);
      }
    }
    return due;
  }
  noteReceived(sequenceNumber) {
    this.nackedAt.delete(sequenceNumber);
    this.nackCounts.delete(sequenceNumber);
  }
}
export class KeyframeRequester {
  constructor({ minIntervalMs = 1000 } = {}) {
    this.minIntervalMs = minIntervalMs;
    this.lastPliMs = null;
    this.lastFirMs = null;
    this.firSequence = 0;
    this.pliCount = 0;
    this.firCount = 0;
  }
  shouldSendPli(nowMs, reason = "loss") {
    if (this.lastPliMs !== null && nowMs - this.lastPliMs < this.minIntervalMs) return false;
    this.lastPliMs = nowMs;
    this.pliCount++;
    void reason;
    return true;
  }
  shouldSendFir(nowMs) {
    if (this.lastFirMs !== null && nowMs - this.lastFirMs < this.minIntervalMs * 5) return null;
    this.lastFirMs = nowMs;
    this.firCount++;
    return this.firSequence++ & 255;
  }
}
export function estimateBandwidthFromReports(reports) {
  assert(Array.isArray(reports) && reports.length > 0, "BAD_MEDIA", "reports required");
  const bitrates = reports.map((r) => r.bitrateBps).filter((x) => x > 0);
  return {
    medianBps: Math.round(median(bitrates)),
    meanBps: Math.round(mean(bitrates)),
    minBps: Math.min(...bitrates),
    maxBps: Math.max(...bitrates),
  };
}
export function simulcastLayerForBitrate(bitrateBps, layers) {
  const sorted = [...layers].sort((a, b) => a.bitrateBps - b.bitrateBps);
  let chosen = sorted[0];
  for (const layer of sorted) if (bitrateBps >= layer.bitrateBps) chosen = layer;
  return chosen;
}
export const DEFAULT_SIMULCAST_LAYERS = [
  { rid: "q", scaleResolutionDownBy: 4, bitrateBps: 150000, width: 320, height: 180 },
  { rid: "h", scaleResolutionDownBy: 2, bitrateBps: 500000, width: 640, height: 360 },
  { rid: "f", scaleResolutionDownBy: 1, bitrateBps: 1500000, width: 1280, height: 720 },
];
