export class CongestionError extends Error {
  constructor(message) {
    super(message);
    this.name = "CongestionError";
  }
}
export const CongestionState = Object.freeze({
  SLOW_START: "slow-start", CONGESTION_AVOIDANCE: "congestion-avoidance",
  RECOVERY: "recovery", APPLICATION_LIMITED: "application-limited",
});
export class NewReno {
  constructor(options = {}) {
    this.maxDatagramSize = options.maxDatagramSize || 1200;
    this.congestionWindow = options.initialWindow || this.maxDatagramSize * 10;
    this.ssthresh = Infinity;
    this.bytesInFlight = 0;
    this.recoveryStartTime = null;
    this.state = CongestionState.SLOW_START;
    this.ackedBytesTotal = 0;
    this.lostBytesTotal = 0;
    this.ecnCeTotal = 0;
    this.minWindow = this.maxDatagramSize * 2;
    this.maxWindow = options.maxWindow || 10485760;
  }
  get available() {
    return Math.max(0, this.congestionWindow - this.bytesInFlight);
  }
  canSend(bytes = this.maxDatagramSize) {
    return this.bytesInFlight + bytes <= this.congestionWindow || this.bytesInFlight === 0;
  }
  onPacketSent(bytes) {
    this.bytesInFlight += bytes;
  }
  onPacketsAcked(packets, now = 0) {
    let ackedBytes = 0;
    for (const packet of packets) {
      ackedBytes += packet.size || 0;
      this.bytesInFlight -= packet.size || 0;
    }
    if (this.bytesInFlight < 0) this.bytesInFlight = 0;
    this.ackedBytesTotal += ackedBytes;
    if (this.recoveryStartTime !== null && now <= this.recoveryStartTime) return;
    if (this.congestionWindow < this.ssthresh) {
      this.state = CongestionState.SLOW_START;
      this.congestionWindow = Math.min(this.maxWindow, this.congestionWindow + ackedBytes);
    } else {
      this.state = CongestionState.CONGESTION_AVOIDANCE;
      const increase = Math.floor(this.maxDatagramSize * ackedBytes / Math.max(1, this.congestionWindow));
      this.congestionWindow = Math.min(this.maxWindow, this.congestionWindow + Math.max(1, increase));
    }
  }
  onPacketsLost(packets, now = 0) {
    let lostBytes = 0;
    let largestLostSentAt = null;
    for (const packet of packets) {
      lostBytes += packet.size || 0;
      this.bytesInFlight -= packet.size || 0;
      if (largestLostSentAt === null || packet.sentAt > largestLostSentAt) largestLostSentAt = packet.sentAt;
    }
    if (this.bytesInFlight < 0) this.bytesInFlight = 0;
    this.lostBytesTotal += lostBytes;
    if (largestLostSentAt !== null && this.recoveryStartTime !== null && largestLostSentAt <= this.recoveryStartTime) return;
    this.recoveryStartTime = now;
    this.state = CongestionState.RECOVERY;
    this.ssthresh = Math.max(Math.floor(this.congestionWindow * 0.5), this.minWindow);
    this.congestionWindow = this.ssthresh;
  }
  onEcnCe(now = 0) {
    this.ecnCeTotal++;
    if (this.recoveryStartTime !== null && now <= this.recoveryStartTime) return;
    this.recoveryStartTime = now;
    this.ssthresh = Math.max(Math.floor(this.congestionWindow * 0.5), this.minWindow);
    this.congestionWindow = this.ssthresh;
  }
  onPersistentCongestion() {
    this.congestionWindow = this.minWindow;
    this.ssthresh = this.minWindow;
    this.state = CongestionState.SLOW_START;
    this.recoveryStartTime = null;
  }
  snapshot() {
    return {
      algorithm: "newreno", state: this.state, congestionWindow: this.congestionWindow,
      ssthresh: this.ssthresh === Infinity ? null : this.ssthresh,
      bytesInFlight: this.bytesInFlight, available: this.available,
      ackedBytesTotal: this.ackedBytesTotal, lostBytesTotal: this.lostBytesTotal,
    };
  }
}
export class CubicLite {
  constructor(options = {}) {
    this.maxDatagramSize = options.maxDatagramSize || 1200;
    this.congestionWindow = options.initialWindow || this.maxDatagramSize * 10;
    this.ssthresh = Infinity;
    this.bytesInFlight = 0;
    this.beta = 0.7;
    this.c = 0.4;
    this.wMax = this.congestionWindow;
    this.epochStart = null;
    this.recoveryStartTime = null;
    this.state = CongestionState.SLOW_START;
    this.minWindow = this.maxDatagramSize * 2;
    this.maxWindow = options.maxWindow || 10485760;
    this.ackedBytesTotal = 0;
    this.lostBytesTotal = 0;
  }
  get available() { return Math.max(0, this.congestionWindow - this.bytesInFlight); }
  canSend(bytes = this.maxDatagramSize) {
    return this.bytesInFlight + bytes <= this.congestionWindow || this.bytesInFlight === 0;
  }
  onPacketSent(bytes) { this.bytesInFlight += bytes; }
  cubicWindow(tSeconds) {
    const k = Math.cbrt(this.wMax * (1 - this.beta) / this.c);
    const delta = tSeconds - k;
    return this.c * delta * delta * delta + this.wMax;
  }
  onPacketsAcked(packets, now = 0, rttMs = 50) {
    let ackedBytes = 0;
    for (const packet of packets) {
      ackedBytes += packet.size || 0;
      this.bytesInFlight -= packet.size || 0;
    }
    if (this.bytesInFlight < 0) this.bytesInFlight = 0;
    this.ackedBytesTotal += ackedBytes;
    if (this.congestionWindow < this.ssthresh) {
      this.state = CongestionState.SLOW_START;
      this.congestionWindow = Math.min(this.maxWindow, this.congestionWindow + ackedBytes);
      return;
    }
    this.state = CongestionState.CONGESTION_AVOIDANCE;
    if (this.epochStart === null) this.epochStart = now;
    const t = (now - this.epochStart) / 1000 + rttMs / 1000;
    const target = this.cubicWindow(t);
    if (target > this.congestionWindow) {
      const increase = Math.max(1, Math.floor((target - this.congestionWindow) * ackedBytes / Math.max(1, this.congestionWindow)));
      this.congestionWindow = Math.min(this.maxWindow, this.congestionWindow + increase);
    } else {
      const increase = Math.max(1, Math.floor(this.maxDatagramSize * ackedBytes / Math.max(1, this.congestionWindow)));
      this.congestionWindow = Math.min(this.maxWindow, this.congestionWindow + increase);
    }
  }
  onPacketsLost(packets, now = 0) {
    let lostBytes = 0;
    for (const packet of packets) {
      lostBytes += packet.size || 0;
      this.bytesInFlight -= packet.size || 0;
    }
    if (this.bytesInFlight < 0) this.bytesInFlight = 0;
    this.lostBytesTotal += lostBytes;
    if (this.recoveryStartTime !== null && now <= this.recoveryStartTime) return;
    this.recoveryStartTime = now;
    this.wMax = this.congestionWindow;
    this.ssthresh = Math.max(Math.floor(this.congestionWindow * this.beta), this.minWindow);
    this.congestionWindow = this.ssthresh;
    this.epochStart = null;
    this.state = CongestionState.RECOVERY;
  }
  onEcnCe(now = 0) {
    this.onPacketsLost([], now);
  }
  onPersistentCongestion() {
    this.congestionWindow = this.minWindow;
    this.ssthresh = this.minWindow;
    this.wMax = this.minWindow;
    this.epochStart = null;
  }
  snapshot() {
    return {
      algorithm: "cubic-lite", state: this.state, congestionWindow: this.congestionWindow,
      ssthresh: this.ssthresh === Infinity ? null : this.ssthresh, wMax: this.wMax,
      bytesInFlight: this.bytesInFlight, available: this.available,
    };
  }
}
export class Pacer {
  constructor(options = {}) {
    this.rateBytesPerSec = options.rateBytesPerSec || 1250000;
    this.burstBytes = options.burstBytes || 12000;
    this.tokens = this.burstBytes;
    this.lastRefillAt = options.now || 0;
    this.enabled = options.enabled !== false;
    this.totalPacedBytes = 0;
    this.totalDelayed = 0;
  }
  setRateFromWindow(congestionWindow, rttMs) {
    if (rttMs <= 0) return this.rateBytesPerSec;
    this.rateBytesPerSec = Math.max(1000, Math.floor(congestionWindow * 1000 / rttMs * 1.25));
    return this.rateBytesPerSec;
  }
  refill(now) {
    if (now <= this.lastRefillAt) return this.tokens;
    const elapsedSeconds = (now - this.lastRefillAt) / 1000;
    this.tokens = Math.min(this.burstBytes, this.tokens + elapsedSeconds * this.rateBytesPerSec);
    this.lastRefillAt = now;
    return this.tokens;
  }
  canSend(bytes, now) {
    if (!this.enabled) return true;
    this.refill(now);
    return this.tokens >= bytes || this.tokens >= this.burstBytes / 2;
  }
  consume(bytes, now) {
    if (!this.enabled) return 0;
    this.refill(now);
    this.tokens -= bytes;
    this.totalPacedBytes += bytes;
    if (this.tokens < 0) {
      this.totalDelayed++;
      return Math.ceil(-this.tokens / this.rateBytesPerSec * 1000);
    }
    return 0;
  }
  delayFor(bytes, now) {
    this.refill(now);
    if (this.tokens >= bytes) return 0;
    return Math.ceil((bytes - this.tokens) / this.rateBytesPerSec * 1000);
  }
  nextSendTime(bytes, now) {
    return now + this.delayFor(bytes, now);
  }
  snapshot() {
    return { rateBytesPerSec: this.rateBytesPerSec, burstBytes: this.burstBytes, tokens: Math.floor(this.tokens), totalPacedBytes: this.totalPacedBytes, totalDelayed: this.totalDelayed };
  }
}
export function createCongestionController(name = "newreno", options = {}) {
  if (name === "cubic" || name === "cubic-lite") return new CubicLite(options);
  if (name === "newreno" || name === "reno") return new NewReno(options);
  throw new CongestionError("unknown congestion algorithm " + name);
}
export function isPersistentCongestion(lostPackets, ptoMs) {
  if (lostPackets.length < 2) return false;
  const sorted = lostPackets.slice().sort((a, b) => a.sentAt - b.sentAt);
  const duration = sorted[sorted.length - 1].sentAt - sorted[0].sentAt;
  return duration >= ptoMs;
}
export function estimateBandwidth(ackedBytes, rttMs) {
  if (rttMs <= 0) return 0;
  return Math.floor(ackedBytes * 1000 / rttMs);
}
export class EcnTracker {
  constructor() {
    this.ect0Sent = 0;
    this.ect1Sent = 0;
    this.ceReceived = 0;
    this.lastCeCount = 0;
    this.validationState = "unknown";
  }
  markSent(mark = "ect0") {
    if (mark === "ect0") this.ect0Sent++;
    if (mark === "ect1") this.ect1Sent++;
  }
  onAckEcn(ect0, ect1, ecnCe) {
    const newCe = ecnCe > this.lastCeCount;
    this.ceReceived = ecnCe;
    this.lastCeCount = ecnCe;
    if (ect0 + ect1 > 0) this.validationState = "capable";
    return { newCe, ceCount: ecnCe };
  }
  snapshot() {
    return { ect0Sent: this.ect0Sent, ect1Sent: this.ect1Sent, ceReceived: this.ceReceived, validationState: this.validationState };
  }
}
