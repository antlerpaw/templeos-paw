import { clamp, Ewma } from './rng.mjs';

export class TrendlineEstimator {
  constructor(options = {}) {
    this.windowSize = options.windowSize ?? 20;
    this.smoothing = options.smoothing ?? 0.8;
    this.thresholdGain = options.thresholdGain ?? 4;
    this.points = [];
    this.smoothedDelayMs = 0;
    this.firstArrivalMs = null;
    this.accumulatedDelayMs = 0;
    this.lastSendMs = null;
    this.lastArrivalMs = null;
  }
  addPacket(sendMs, arrivalMs, packetSizeBytes = 1200) {
    if (this.lastSendMs !== null && this.lastArrivalMs !== null) {
      const sendDelta = sendMs - this.lastSendMs;
      const arrivalDelta = arrivalMs - this.lastArrivalMs;
      const delayDelta = arrivalDelta - sendDelta;
      this.accumulatedDelayMs += delayDelta;
      this.smoothedDelayMs = this.smoothing * this.smoothedDelayMs + (1 - this.smoothing) * this.accumulatedDelayMs;
      if (this.firstArrivalMs === null) this.firstArrivalMs = arrivalMs;
      this.points.push({ x: arrivalMs - this.firstArrivalMs, y: this.smoothedDelayMs, size: packetSizeBytes });
      if (this.points.length > this.windowSize) this.points.shift();
    }
    this.lastSendMs = sendMs;
    this.lastArrivalMs = arrivalMs;
    return this.slope();
  }
  slope() {
    const n = this.points.length;
    if (n < 2) return 0;
    let sumX = 0;
    let sumY = 0;
    for (const point of this.points) {
      sumX += point.x;
      sumY += point.y;
    }
    const meanX = sumX / n;
    const meanY = sumY / n;
    let numerator = 0;
    let denominator = 0;
    for (const point of this.points) {
      numerator += (point.x - meanX) * (point.y - meanY);
      denominator += (point.x - meanX) ** 2;
    }
    if (denominator === 0) return 0;
    return numerator / denominator;
  }
  trend() {
    return this.slope() * Math.min(this.points.length, this.windowSize);
  }
  reset() {
    this.points = [];
    this.smoothedDelayMs = 0;
    this.firstArrivalMs = null;
    this.accumulatedDelayMs = 0;
    this.lastSendMs = null;
    this.lastArrivalMs = null;
  }
}

export class DelayBasedController {
  constructor(options = {}) {
    this.trendline = new TrendlineEstimator(options);
    this.thresholdMs = options.thresholdMs ?? 6;
    this.state = 'normal';
    this.overuseCounter = 0;
    this.lastUpdateMs = null;
  }
  onPacket(sendMs, arrivalMs, sizeBytes) {
    this.trendline.addPacket(sendMs, arrivalMs, sizeBytes);
    const modifiedTrend = Math.min(this.trendline.points.length, 20) * this.trendline.slope();
    if (modifiedTrend > this.thresholdMs) {
      this.overuseCounter++;
      if (this.overuseCounter >= 3) this.state = 'overuse';
    } else if (modifiedTrend < -this.thresholdMs) {
      this.state = 'underuse';
      this.overuseCounter = 0;
    } else {
      this.state = 'normal';
      this.overuseCounter = 0;
    }
    if (this.lastUpdateMs !== null) {
      const elapsed = Math.max(0, arrivalMs - this.lastUpdateMs);
      const k = Math.abs(modifiedTrend) < this.thresholdMs ? 0.008 : 0.00018;
      this.thresholdMs += k * (Math.abs(modifiedTrend) - this.thresholdMs) * Math.min(elapsed, 100) * 0.01;
      this.thresholdMs = clamp(this.thresholdMs, 6, 600);
    }
    this.lastUpdateMs = arrivalMs;
    return { state: this.state, trend: modifiedTrend, thresholdMs: this.thresholdMs };
  }
  reset() {
    this.trendline.reset();
    this.state = 'normal';
    this.overuseCounter = 0;
  }
}

export class LossBasedController {
  constructor(options = {}) {
    this.bitrateBps = options.initialBitrateBps ?? 1000000;
    this.minBitrateBps = options.minBitrateBps ?? 30000;
    this.maxBitrateBps = options.maxBitrateBps ?? 8000000;
    this.lossEwma = new Ewma(0.2, 0);
  }
  onLossReport(fractionLost, rttMs = 100) {
    this.lossEwma.update(fractionLost);
    if (fractionLost > 0.1) {
      this.bitrateBps *= 1 - 0.5 * fractionLost;
    } else if (fractionLost > 0.02) {
      this.bitrateBps *= 1 - fractionLost;
    } else if (fractionLost < 0.005) {
      const increase = Math.max(1000, (this.bitrateBps * 0.05 * 100) / Math.max(20, rttMs));
      this.bitrateBps += increase;
    }
    this.bitrateBps = clamp(this.bitrateBps, this.minBitrateBps, this.maxBitrateBps);
    return this.bitrateBps;
  }
}

export class RttEstimator {
  constructor() {
    this.smoothedMs = null;
    this.minMs = Infinity;
    this.variationMs = 0;
    this.samples = 0;
  }
  update(rttMs) {
    if (!(rttMs >= 0)) return this.smoothedMs || 0;
    this.samples++;
    this.minMs = Math.min(this.minMs, rttMs);
    if (this.smoothedMs === null) {
      this.smoothedMs = rttMs;
      this.variationMs = rttMs / 2;
    } else {
      const error = Math.abs(this.smoothedMs - rttMs);
      this.variationMs = 0.75 * this.variationMs + 0.25 * error;
      this.smoothedMs = 0.875 * this.smoothedMs + 0.125 * rttMs;
    }
    return this.smoothedMs;
  }
  rtoMs() {
    if (this.smoothedMs === null) return 1000;
    return clamp(this.smoothedMs + Math.max(10, 4 * this.variationMs), 50, 5000);
  }
  snapshot() {
    return {
      smoothedMs: this.smoothedMs || 0,
      minMs: this.minMs === Infinity ? 0 : this.minMs,
      variationMs: this.variationMs,
      samples: this.samples,
    };
  }
}

export class CongestionController {
  constructor(options = {}) {
    this.minBitrateBps = options.minBitrateBps ?? 30000;
    this.maxBitrateBps = options.maxBitrateBps ?? 8000000;
    this.currentBitrateBps = options.initialBitrateBps ?? 800000;
    this.delayController = new DelayBasedController(options);
    this.lossController = new LossBasedController({
      initialBitrateBps: this.currentBitrateBps,
      minBitrateBps: this.minBitrateBps,
      maxBitrateBps: this.maxBitrateBps,
    });
    this.rtt = new RttEstimator();
    this.sentPackets = new Map();
    this.nextTransportSeq = options.initialTransportSeq ?? 0;
    this.acknowledgedBytes = 0;
    this.lastFeedbackMs = null;
    this.lastDecreaseMs = -Infinity;
    this.rembBitrateBps = null;
    this.state = 'increase';
    this.probing = false;
    this.stats = { feedbackCount: 0, overuseEvents: 0, decreases: 0, increases: 0, packetsAcked: 0, packetsLost: 0 };
  }
  registerSentPacket(sizeBytes, sendMs) {
    const sequenceNumber = this.nextTransportSeq & 0xffff;
    this.nextTransportSeq++;
    this.sentPackets.set(sequenceNumber, { sizeBytes, sendMs });
    if (this.sentPackets.size > 4096) {
      const oldest = this.sentPackets.keys().next().value;
      this.sentPackets.delete(oldest);
    }
    return sequenceNumber;
  }
  onTransportFeedback(feedback, nowMs) {
    this.stats.feedbackCount++;
    let ackedBytes = 0;
    let lostCount = 0;
    let receivedCount = 0;
    let latestState = this.delayController.state;
    for (const packet of feedback.packets) {
      const sent = this.sentPackets.get(packet.sequenceNumber);
      if (!packet.received) {
        lostCount++;
        this.stats.packetsLost++;
        continue;
      }
      receivedCount++;
      this.stats.packetsAcked++;
      if (sent) {
        ackedBytes += sent.sizeBytes;
        const result = this.delayController.onPacket(sent.sendMs, packet.arrivalMs, sent.sizeBytes);
        latestState = result.state;
        this.rtt.update(Math.max(0, nowMs - sent.sendMs));
        this.sentPackets.delete(packet.sequenceNumber);
      }
    }
    this.acknowledgedBytes += ackedBytes;
    const total = receivedCount + lostCount;
    const fractionLost = total ? lostCount / total : 0;
    if (latestState === 'overuse') {
      this.stats.overuseEvents++;
      if (nowMs - this.lastDecreaseMs > 100) {
        this.currentBitrateBps *= 0.85;
        this.lastDecreaseMs = nowMs;
        this.stats.decreases++;
        this.state = 'decrease';
      }
    } else if (fractionLost > 0.1) {
      this.currentBitrateBps *= 1 - 0.5 * fractionLost;
      this.stats.decreases++;
      this.state = 'decrease';
    } else if (latestState === 'underuse') {
      this.state = 'hold';
    } else {
      const rttMs = Math.max(20, this.rtt.smoothedMs || 100);
      const elapsedMs = this.lastFeedbackMs === null ? 100 : clamp(nowMs - this.lastFeedbackMs, 10, 1000);
      const increaseFactor = 1 + 0.02 * clamp(elapsedMs / Math.max(rttMs, 100), 0, 1);
      this.currentBitrateBps *= increaseFactor;
      this.stats.increases++;
      this.state = 'increase';
    }
    if (this.rembBitrateBps !== null) {
      this.currentBitrateBps = Math.min(this.currentBitrateBps, this.rembBitrateBps);
    }
    this.currentBitrateBps = clamp(this.currentBitrateBps, this.minBitrateBps, this.maxBitrateBps);
    this.lossController.bitrateBps = this.currentBitrateBps;
    this.lastFeedbackMs = nowMs;
    return {
      bitrateBps: this.currentBitrateBps,
      state: this.state,
      delayState: latestState,
      fractionLost,
      ackedBytes,
      rttMs: this.rtt.smoothedMs || 0,
    };
  }
  onRemb(bitrateBps) {
    this.rembBitrateBps = bitrateBps;
    if (bitrateBps < this.currentBitrateBps) this.currentBitrateBps = Math.max(this.minBitrateBps, bitrateBps);
    return this.currentBitrateBps;
  }
  onLossReport(fractionLost, nowMs) {
    const before = this.currentBitrateBps;
    this.lossController.bitrateBps = this.currentBitrateBps;
    this.currentBitrateBps = this.lossController.onLossReport(fractionLost, this.rtt.smoothedMs || 100);
    if (this.currentBitrateBps < before) {
      this.stats.decreases++;
      this.lastDecreaseMs = nowMs;
    }
    return this.currentBitrateBps;
  }
  pacingRateBps() {
    return this.currentBitrateBps * 1.5;
  }
  shouldProbe(nowMs) {
    if (this.probing) return false;
    if (this.currentBitrateBps >= this.maxBitrateBps * 0.95) return false;
    if (this.lastFeedbackMs === null) return true;
    return nowMs - this.lastFeedbackMs > 5000;
  }
  snapshot() {
    return {
      currentBitrateBps: Math.round(this.currentBitrateBps),
      pacingRateBps: Math.round(this.pacingRateBps()),
      state: this.state,
      delayState: this.delayController.state,
      rtt: this.rtt.snapshot(),
      rembBitrateBps: this.rembBitrateBps,
      ...this.stats,
    };
  }
}

export class Pacer {
  constructor(options = {}) {
    this.rateBps = options.rateBps ?? 1200000;
    this.burstBytes = options.burstBytes ?? 16000;
    this.tokensBytes = this.burstBytes;
    this.lastRefillMs = null;
    this.queue = [];
    this.maxQueueBytes = options.maxQueueBytes ?? 512000;
    this.queuedBytes = 0;
    this.stats = { enqueued: 0, sent: 0, dropped: 0, bytesSent: 0 };
  }
  setRate(rateBps) {
    this.rateBps = Math.max(1000, rateBps);
  }
  refill(nowMs) {
    if (this.lastRefillMs === null) {
      this.lastRefillMs = nowMs;
      return;
    }
    const elapsedMs = Math.max(0, nowMs - this.lastRefillMs);
    this.tokensBytes = Math.min(this.burstBytes, this.tokensBytes + (this.rateBps / 8 / 1000) * elapsedMs);
    this.lastRefillMs = nowMs;
  }
  enqueue(packet, nowMs) {
    const size = packet.length ?? packet.sizeBytes ?? 0;
    if (this.queuedBytes + size > this.maxQueueBytes) {
      this.stats.dropped++;
      return false;
    }
    this.queue.push({ packet, size, enqueuedAtMs: nowMs, priority: packet.priority ?? 0 });
    this.queue.sort((a, b) => b.priority - a.priority || a.enqueuedAtMs - b.enqueuedAtMs);
    this.queuedBytes += size;
    this.stats.enqueued++;
    return true;
  }
  dequeueDue(nowMs) {
    this.refill(nowMs);
    const due = [];
    while (this.queue.length) {
      const head = this.queue[0];
      if (head.size > this.tokensBytes && due.length > 0) break;
      if (head.size > this.tokensBytes && this.tokensBytes < this.burstBytes * 0.5) break;
      this.queue.shift();
      this.queuedBytes -= head.size;
      this.tokensBytes = Math.max(0, this.tokensBytes - head.size);
      this.stats.sent++;
      this.stats.bytesSent += head.size;
      due.push(head.packet);
      if (this.tokensBytes <= 0) break;
    }
    return due;
  }
  queueDelayMs() {
    if (this.rateBps <= 0) return Infinity;
    return (this.queuedBytes * 8 * 1000) / this.rateBps;
  }
  clear() {
    this.queue = [];
    this.queuedBytes = 0;
  }
  snapshot() {
    return {
      rateBps: this.rateBps,
      queuedPackets: this.queue.length,
      queuedBytes: this.queuedBytes,
      queueDelayMs: this.queueDelayMs(),
      tokensBytes: Math.round(this.tokensBytes),
      ...this.stats,
    };
  }
}

export function allocateBitrate(totalBps, tracks) {
  const allocations = new Map();
  if (!tracks.length) return allocations;
  let remaining = totalBps;
  const sorted = [...tracks].sort((a, b) => (b.priority ?? 1) - (a.priority ?? 1));
  for (const track of sorted) {
    const minimum = Math.min(track.minBitrateBps ?? 0, remaining);
    allocations.set(track.id, minimum);
    remaining -= minimum;
  }
  let active = sorted.filter((t) => (allocations.get(t.id) || 0) < (t.maxBitrateBps ?? Infinity));
  while (remaining > 0 && active.length) {
    const totalWeight = active.reduce((sum, t) => sum + (t.priority ?? 1), 0);
    let distributed = 0;
    for (const track of active) {
      const share = Math.floor((remaining * (track.priority ?? 1)) / totalWeight);
      const room = (track.maxBitrateBps ?? Infinity) - allocations.get(track.id);
      const grant = Math.min(share, room);
      allocations.set(track.id, allocations.get(track.id) + grant);
      distributed += grant;
    }
    if (distributed === 0) {
      const track = active[0];
      allocations.set(track.id, allocations.get(track.id) + 1);
      distributed = 1;
    }
    remaining -= distributed;
    active = sorted.filter((t) => (allocations.get(t.id) || 0) < (t.maxBitrateBps ?? Infinity));
  }
  return allocations;
}

export class ProbeGenerator {
  constructor(options = {}) {
    this.clusterPackets = options.clusterPackets ?? 5;
    this.packetSizeBytes = options.packetSizeBytes ?? 1200;
    this.intervalMs = options.intervalMs ?? 5000;
    this.lastProbeMs = null;
    this.probeId = 0;
  }
  maybeProbe(nowMs, currentBitrateBps, maxBitrateBps) {
    if (currentBitrateBps >= maxBitrateBps * 0.95) return null;
    if (this.lastProbeMs !== null && nowMs - this.lastProbeMs < this.intervalMs) return null;
    this.lastProbeMs = nowMs;
    this.probeId++;
    return {
      probeId: this.probeId,
      packets: this.clusterPackets,
      packetSizeBytes: this.packetSizeBytes,
      targetBitrateBps: Math.min(maxBitrateBps, currentBitrateBps * 1.5),
    };
  }
}

export function estimateCapacityFromAcked(ackedBytes, intervalMs) {
  if (intervalMs <= 0) return 0;
  return (ackedBytes * 8 * 1000) / intervalMs;
}
