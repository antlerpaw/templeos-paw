import { clamp } from './rng.mjs';

export class Histogram {
  constructor(bucketEdges = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]) {
    this.bucketEdges = bucketEdges;
    this.buckets = new Array(bucketEdges.length + 1).fill(0);
    this.count = 0;
    this.sum = 0;
    this.min = Infinity;
    this.max = -Infinity;
    this.samples = [];
  }
  record(value) {
    this.count++;
    this.sum += value;
    this.min = Math.min(this.min, value);
    this.max = Math.max(this.max, value);
    let bucket = this.bucketEdges.findIndex((edge) => value <= edge);
    if (bucket < 0) bucket = this.bucketEdges.length;
    this.buckets[bucket]++;
    if (this.samples.length < 4096) this.samples.push(value);
    else this.samples[this.count % 4096] = value;
  }
  mean() {
    return this.count ? this.sum / this.count : 0;
  }
  percentile(p) {
    if (!this.samples.length) return 0;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const index = clamp(Math.floor((p / 100) * sorted.length), 0, sorted.length - 1);
    return sorted[index];
  }
  snapshot() {
    return {
      count: this.count,
      mean: this.mean(),
      min: this.count ? this.min : 0,
      max: this.count ? this.max : 0,
      p50: this.percentile(50),
      p95: this.percentile(95),
      p99: this.percentile(99),
      buckets: [...this.buckets],
      bucketEdges: [...this.bucketEdges],
    };
  }
}

export class RateTracker {
  constructor() {
    this.lastBytes = null;
    this.lastTimeMs = null;
    this.rateBps = 0;
  }
  update(totalBytes, nowMs) {
    if (this.lastBytes !== null && nowMs > this.lastTimeMs) {
      const deltaBytes = Math.max(0, totalBytes - this.lastBytes);
      const instant = (deltaBytes * 8 * 1000) / (nowMs - this.lastTimeMs);
      this.rateBps = this.rateBps === 0 ? instant : this.rateBps * 0.7 + instant * 0.3;
    }
    this.lastBytes = totalBytes;
    this.lastTimeMs = nowMs;
    return this.rateBps;
  }
}

export function estimateMos(options) {
  const lossRate = clamp(options.lossRate ?? 0, 0, 1);
  const jitterMs = options.jitterMs ?? 0;
  const rttMs = options.rttMs ?? 50;
  const bitrateBps = options.bitrateBps ?? 1000000;
  const kind = options.kind || 'video';
  const delayMs = rttMs / 2 + jitterMs * 2 + 40;
  let rFactor = 93.2;
  rFactor -= delayMs > 150 ? (delayMs - 150) * 0.11 : delayMs * 0.024;
  const lossPercent = lossRate * 100;
  rFactor -= kind === 'audio' ? lossPercent * 2.5 : lossPercent * 1.8;
  if (kind === 'video') {
    if (bitrateBps < 150000) rFactor -= 25;
    else if (bitrateBps < 500000) rFactor -= 12;
    else if (bitrateBps < 1000000) rFactor -= 5;
  } else if (bitrateBps < 16000) {
    rFactor -= 15;
  }
  rFactor = clamp(rFactor, 0, 100);
  let mos;
  if (rFactor <= 0) mos = 1;
  else if (rFactor >= 100) mos = 4.5;
  else mos = 1 + 0.035 * rFactor + 0.000007 * rFactor * (rFactor - 60) * (100 - rFactor);
  mos = clamp(mos, 1, 4.5);
  const category = mos >= 4 ? 'excellent' : mos >= 3.5 ? 'good' : mos >= 3 ? 'fair' : mos >= 2 ? 'poor' : 'bad';
  return { mos: Math.round(mos * 100) / 100, rFactor: Math.round(rFactor * 10) / 10, category, delayMs };
}

export class StatsCollector {
  constructor(peerId) {
    this.peerId = peerId;
    this.codecs = new Map();
    this.outbound = new Map();
    this.inbound = new Map();
    this.remoteInbound = new Map();
    this.dataChannels = new Map();
    this.candidatePairs = [];
    this.localCandidates = [];
    this.remoteCandidates = [];
    this.transport = {
      bytesSent: 0,
      bytesReceived: 0,
      packetsSent: 0,
      packetsReceived: 0,
      dtlsState: 'new',
      iceState: 'new',
      selectedCandidatePairId: null,
    };
    this.frameTimeHistogram = new Histogram([5, 10, 16, 33, 50, 100, 200]);
    this.jitterHistogram = new Histogram([1, 5, 10, 20, 50, 100]);
    this.sendRate = new RateTracker();
    this.receiveRate = new RateTracker();
    this.startedAtMs = 0;
  }
  registerCodec(mid, codec) {
    const id = `codec-${mid}-${codec.payloadType}`;
    this.codecs.set(id, {
      id,
      type: 'codec',
      payloadType: codec.payloadType,
      mimeType: `${codec.kind || 'video'}/${codec.name}`,
      clockRate: codec.clockRate,
      channels: codec.channels,
      sdpFmtpLine: codec.fmtp || '',
    });
    return id;
  }
  outboundRtp(mid, ssrc) {
    const key = `${mid}:${ssrc}`;
    if (!this.outbound.has(key)) {
      this.outbound.set(key, {
        id: `outbound-rtp-${mid}-${ssrc}`,
        type: 'outbound-rtp',
        mid: String(mid),
        ssrc,
        kind: 'video',
        packetsSent: 0,
        bytesSent: 0,
        framesSent: 0,
        framesEncoded: 0,
        keyFramesEncoded: 0,
        totalEncodeTime: 0,
        retransmittedPacketsSent: 0,
        nackCount: 0,
        pliCount: 0,
        firCount: 0,
        targetBitrate: 0,
        rid: null,
        frameWidth: 0,
        frameHeight: 0,
        framesPerSecond: 0,
      });
    }
    return this.outbound.get(key);
  }
  inboundRtp(mid, ssrc) {
    const key = `${mid}:${ssrc}`;
    if (!this.inbound.has(key)) {
      this.inbound.set(key, {
        id: `inbound-rtp-${mid}-${ssrc}`,
        type: 'inbound-rtp',
        mid: String(mid),
        ssrc,
        kind: 'video',
        packetsReceived: 0,
        bytesReceived: 0,
        packetsLost: 0,
        jitter: 0,
        framesReceived: 0,
        framesDecoded: 0,
        framesDropped: 0,
        keyFramesDecoded: 0,
        totalDecodeTime: 0,
        nackCount: 0,
        pliCount: 0,
        firCount: 0,
        jitterBufferDelay: 0,
        jitterBufferEmittedCount: 0,
        frameWidth: 0,
        frameHeight: 0,
        framesPerSecond: 0,
      });
    }
    return this.inbound.get(key);
  }
  recordTransportSent(bytes) {
    this.transport.bytesSent += bytes;
    this.transport.packetsSent++;
  }
  recordTransportReceived(bytes) {
    this.transport.bytesReceived += bytes;
    this.transport.packetsReceived++;
  }
  setCandidatePair(pair, localCandidates, remoteCandidates) {
    this.localCandidates = localCandidates.map((c, i) => ({
      id: `local-candidate-${i}`,
      type: 'local-candidate',
      candidateType: c.type,
      ip: c.ip,
      port: c.port,
      protocol: c.transport,
      priority: c.priority,
    }));
    this.remoteCandidates = remoteCandidates.map((c, i) => ({
      id: `remote-candidate-${i}`,
      type: 'remote-candidate',
      candidateType: c.type,
      ip: c.ip,
      port: c.port,
      protocol: c.transport,
      priority: c.priority,
    }));
    if (pair) {
      const localIndex = localCandidates.findIndex((c) => c.ip === pair.local.ip && c.port === pair.local.port);
      const remoteIndex = remoteCandidates.findIndex((c) => c.ip === pair.remote.ip && c.port === pair.remote.port);
      this.candidatePairs = [
        {
          id: 'candidate-pair-selected',
          type: 'candidate-pair',
          localCandidateId: `local-candidate-${Math.max(0, localIndex)}`,
          remoteCandidateId: `remote-candidate-${Math.max(0, remoteIndex)}`,
          state: 'succeeded',
          nominated: pair.nominated,
          priority: Number(pair.priority ?? 0n),
          currentRoundTripTime: (pair.rttMs || 0) / 1000,
          totalRoundTripTime: (pair.rttMs || 0) / 1000,
          responsesReceived: 1,
          bytesSent: this.transport.bytesSent,
          bytesReceived: this.transport.bytesReceived,
        },
      ];
      this.transport.selectedCandidatePairId = 'candidate-pair-selected';
    }
  }
  updateDataChannel(channel) {
    this.dataChannels.set(channel.id, {
      id: `data-channel-${channel.id}`,
      type: 'data-channel',
      label: channel.label,
      protocol: channel.protocol,
      dataChannelIdentifier: channel.id,
      state: channel.readyState,
      messagesSent: channel.messagesSent,
      messagesReceived: channel.messagesReceived,
      bytesSent: channel.bytesSent,
      bytesReceived: channel.bytesReceived,
    });
  }
  getStats(nowMs) {
    const reports = [];
    const timestamp = nowMs;
    for (const codec of this.codecs.values()) reports.push({ ...codec, timestamp });
    for (const outbound of this.outbound.values()) reports.push({ ...outbound, timestamp });
    for (const inbound of this.inbound.values()) reports.push({ ...inbound, timestamp });
    for (const remote of this.remoteInbound.values()) reports.push({ ...remote, timestamp });
    for (const pair of this.candidatePairs) {
      reports.push({ ...pair, timestamp, bytesSent: this.transport.bytesSent, bytesReceived: this.transport.bytesReceived });
    }
    for (const candidate of this.localCandidates) reports.push({ ...candidate, timestamp });
    for (const candidate of this.remoteCandidates) reports.push({ ...candidate, timestamp });
    for (const channel of this.dataChannels.values()) reports.push({ ...channel, timestamp });
    reports.push({
      id: 'transport-0',
      type: 'transport',
      timestamp,
      bytesSent: this.transport.bytesSent,
      bytesReceived: this.transport.bytesReceived,
      packetsSent: this.transport.packetsSent,
      packetsReceived: this.transport.packetsReceived,
      dtlsState: this.transport.dtlsState,
      iceState: this.transport.iceState,
      selectedCandidatePairId: this.transport.selectedCandidatePairId,
      tlsVersion: 'DTLS 1.2',
      dtlsCipher: 'TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256',
      srtpCipher: 'AES_CM_128_HMAC_SHA1_80',
    });
    reports.push({
      id: 'peer-connection-0',
      type: 'peer-connection',
      timestamp,
      dataChannelsOpened: [...this.dataChannels.values()].filter((c) => c.state === 'open').length,
      dataChannelsClosed: [...this.dataChannels.values()].filter((c) => c.state === 'closed').length,
    });
    const sendRateBps = this.sendRate.update(this.transport.bytesSent, nowMs);
    const receiveRateBps = this.receiveRate.update(this.transport.bytesReceived, nowMs);
    return {
      timestamp,
      reports,
      byType: (type) => reports.filter((r) => r.type === type),
      get: (id) => reports.find((r) => r.id === id) || null,
      summary: {
        sendRateBps: Math.round(sendRateBps),
        receiveRateBps: Math.round(receiveRateBps),
        frameTime: this.frameTimeHistogram.snapshot(),
        jitter: this.jitterHistogram.snapshot(),
      },
    };
  }
  qualitySummary(nowMs) {
    const stats = this.getStats(nowMs);
    const inbound = stats.byType('inbound-rtp');
    let packetsReceived = 0;
    let packetsLost = 0;
    let jitterMs = 0;
    for (const report of inbound) {
      packetsReceived += report.packetsReceived;
      packetsLost += Math.max(0, report.packetsLost);
      jitterMs = Math.max(jitterMs, report.jitter * 1000);
    }
    const lossRate = packetsReceived + packetsLost > 0 ? packetsLost / (packetsReceived + packetsLost) : 0;
    const pair = stats.byType('candidate-pair')[0];
    const rttMs = pair ? pair.currentRoundTripTime * 1000 : 50;
    return {
      ...estimateMos({ lossRate, jitterMs, rttMs, bitrateBps: stats.summary.receiveRateBps || 1000000 }),
      lossRate,
      jitterMs,
      rttMs,
      packetsReceived,
      packetsLost,
    };
  }
}

export function diffStats(before, after) {
  const beforeById = new Map(before.reports.map((r) => [r.id, r]));
  const diffs = [];
  const intervalMs = Math.max(1, after.timestamp - before.timestamp);
  for (const report of after.reports) {
    const previous = beforeById.get(report.id);
    if (!previous) continue;
    const diff = { id: report.id, type: report.type, intervalMs };
    for (const key of ['bytesSent', 'bytesReceived', 'packetsSent', 'packetsReceived', 'framesDecoded', 'framesEncoded']) {
      if (typeof report[key] === 'number' && typeof previous[key] === 'number') {
        diff[key] = report[key] - previous[key];
      }
    }
    if (diff.bytesSent !== undefined) diff.sendBitrateBps = Math.round((diff.bytesSent * 8 * 1000) / intervalMs);
    if (diff.bytesReceived !== undefined) diff.receiveBitrateBps = Math.round((diff.bytesReceived * 8 * 1000) / intervalMs);
    diffs.push(diff);
  }
  return diffs;
}
