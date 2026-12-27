import { ByteWriter, ByteReader } from './bytes.mjs';
import { clamp, Ewma } from './rng.mjs';
import { seqDiff, unwrapSequence } from './rtp.mjs';

export const FRAME_MAGIC = 0x4e3137;

export function makeFramePayload(options) {
  const size = Math.max(24, options.sizeBytes || 1024);
  const writer = new ByteWriter();
  writer.u24(FRAME_MAGIC);
  writer.u8((options.keyframe ? 0x80 : 0) | (options.layerId & 0x3f));
  writer.u32(options.frameId >>> 0);
  writer.u32(options.captureTimeMs >>> 0);
  writer.u16(options.width || 0);
  writer.u16(options.height || 0);
  writer.u8(options.spatialLayer ?? 0);
  writer.u8(options.temporalLayer ?? 0);
  writer.u16(options.fps || 30);
  const header = writer.toBuffer();
  const payload = Buffer.alloc(size);
  header.copy(payload, 0);
  let state = (options.frameId * 2654435761 + (options.layerId + 1) * 40503) >>> 0;
  for (let i = header.length; i < size; i++) {
    state = (Math.imul(state ^ (state >>> 13), 0x5bd1e995) + i) >>> 0;
    payload[i] = (state >>> 16) & 0xff;
  }
  return payload;
}

export function parseFramePayload(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24) return null;
  const reader = new ByteReader(buffer);
  if (reader.u24() !== FRAME_MAGIC) return null;
  const flags = reader.u8();
  return {
    keyframe: (flags & 0x80) !== 0,
    layerId: flags & 0x3f,
    frameId: reader.u32(),
    captureTimeMs: reader.u32(),
    width: reader.u16(),
    height: reader.u16(),
    spatialLayer: reader.u8(),
    temporalLayer: reader.u8(),
    fps: reader.u16(),
    sizeBytes: buffer.length,
  };
}

export function verifyFramePayload(buffer) {
  const meta = parseFramePayload(buffer);
  if (!meta) return false;
  const regenerated = makeFramePayload({
    frameId: meta.frameId,
    layerId: meta.layerId,
    keyframe: meta.keyframe,
    captureTimeMs: meta.captureTimeMs,
    width: meta.width,
    height: meta.height,
    spatialLayer: meta.spatialLayer,
    temporalLayer: meta.temporalLayer,
    fps: meta.fps,
    sizeBytes: meta.sizeBytes,
  });
  return regenerated.equals(buffer);
}

class FrameAssembly {
  constructor(timestamp, firstPacket) {
    this.timestamp = timestamp;
    this.packets = new Map();
    this.firstArrivalMs = firstPacket.arrivalMs;
    this.lastArrivalMs = firstPacket.arrivalMs;
    this.markerSeq = null;
    this.minSeq = firstPacket.extendedSeq;
    this.maxSeq = firstPacket.extendedSeq;
    this.meta = null;
    this.layerId = firstPacket.layerId ?? 0;
    this.rid = firstPacket.rid || null;
  }
  add(packet) {
    this.packets.set(packet.extendedSeq, packet);
    this.lastArrivalMs = Math.max(this.lastArrivalMs, packet.arrivalMs);
    this.minSeq = Math.min(this.minSeq, packet.extendedSeq);
    this.maxSeq = Math.max(this.maxSeq, packet.extendedSeq);
    if (packet.marker) this.markerSeq = packet.extendedSeq;
    if (packet.extendedSeq === this.minSeq) {
      const meta = parseFramePayload(packet.payload);
      if (meta) this.meta = meta;
    }
  }
  get complete() {
    if (this.markerSeq === null) return false;
    for (let seq = this.minSeq; seq <= this.markerSeq; seq++) {
      if (!this.packets.has(seq)) return false;
    }
    return true;
  }
  missingSeqs() {
    const end = this.markerSeq ?? this.maxSeq;
    const missing = [];
    for (let seq = this.minSeq; seq <= end; seq++) {
      if (!this.packets.has(seq)) missing.push(seq & 0xffff);
    }
    return missing;
  }
  assemble() {
    const seqs = [...this.packets.keys()].sort((a, b) => a - b);
    return Buffer.concat(seqs.map((seq) => this.packets.get(seq).payload));
  }
  byteLength() {
    let total = 0;
    for (const packet of this.packets.values()) total += packet.payload.length;
    return total;
  }
}

export class JitterBuffer {
  constructor(options = {}) {
    this.clockRate = options.clockRate || 90000;
    this.minDelayMs = options.minDelayMs ?? 20;
    this.maxDelayMs = options.maxDelayMs ?? 400;
    this.targetDelayMs = options.initialDelayMs ?? 80;
    this.maxPackets = options.maxPackets ?? 512;
    this.maxFrames = options.maxFrames ?? 120;
    this.nackIntervalMs = options.nackIntervalMs ?? 30;
    this.kind = options.kind || 'video';
    this.frames = new Map();
    this.seenSeqs = new Set();
    this.highestExtendedSeq = null;
    this.nextPlayoutTimestamp = null;
    this.lastReleasedTimestamp = null;
    this.lastReleasedFrameId = null;
    this.waitingForKeyframe = false;
    this.jitterEwma = new Ewma(0.1, 5);
    this.lastTransitMs = null;
    this.lastNackAtBySeq = new Map();
    this.stats = {
      packetsReceived: 0,
      packetsDuplicate: 0,
      packetsLate: 0,
      packetsDroppedOverflow: 0,
      framesDecoded: 0,
      framesDropped: 0,
      framesConcealed: 0,
      nacksGenerated: 0,
      keyframeRequests: 0,
      bytesDecoded: 0,
      totalPlayoutDelayMs: 0,
      maxPlayoutDelayMs: 0,
    };
  }
  insert(packet, arrivalMs) {
    const extendedSeq =
      this.highestExtendedSeq === null ? packet.sequenceNumber : unwrapSequence(packet.sequenceNumber, this.highestExtendedSeq);
    if (this.seenSeqs.has(extendedSeq)) {
      this.stats.packetsDuplicate++;
      return { accepted: false, reason: 'duplicate', extendedSeq };
    }
    if (this.lastReleasedTimestamp !== null && packet.timestamp <= this.lastReleasedTimestamp && this.kind === 'video') {
      const alreadyReleasedFrame = this.frames.has(packet.timestamp) === false;
      if (alreadyReleasedFrame && packet.timestamp < this.lastReleasedTimestamp) {
        this.stats.packetsLate++;
        return { accepted: false, reason: 'late', extendedSeq };
      }
    }
    if (this.totalPackets() >= this.maxPackets) {
      this.evictOldestFrame();
      this.stats.packetsDroppedOverflow++;
    }
    this.seenSeqs.add(extendedSeq);
    if (this.highestExtendedSeq === null || extendedSeq > this.highestExtendedSeq) this.highestExtendedSeq = extendedSeq;
    this.stats.packetsReceived++;
    const transitMs = arrivalMs - (packet.timestamp / this.clockRate) * 1000;
    if (this.lastTransitMs !== null) {
      const deviation = Math.abs(transitMs - this.lastTransitMs);
      this.jitterEwma.update(deviation);
      const desired = clamp(this.minDelayMs + this.jitterEwma.get() * 4, this.minDelayMs, this.maxDelayMs);
      this.targetDelayMs += (desired - this.targetDelayMs) * 0.05;
    }
    this.lastTransitMs = transitMs;
    const enriched = {
      ...packet,
      extendedSeq,
      arrivalMs,
      layerId: packet.layerId ?? 0,
      rid: packet.rid || null,
    };
    let frame = this.frames.get(packet.timestamp);
    if (!frame) {
      if (this.frames.size >= this.maxFrames) this.evictOldestFrame();
      frame = new FrameAssembly(packet.timestamp, enriched);
      this.frames.set(packet.timestamp, frame);
    }
    frame.add(enriched);
    if (this.nextPlayoutTimestamp === null) this.nextPlayoutTimestamp = packet.timestamp;
    return { accepted: true, extendedSeq, frameComplete: frame.complete };
  }
  totalPackets() {
    let total = 0;
    for (const frame of this.frames.values()) total += frame.packets.size;
    return total;
  }
  bufferedDurationMs() {
    if (this.frames.size === 0) return 0;
    const timestamps = [...this.frames.keys()].sort((a, b) => a - b);
    return ((timestamps[timestamps.length - 1] - timestamps[0]) / this.clockRate) * 1000;
  }
  evictOldestFrame() {
    const timestamps = [...this.frames.keys()].sort((a, b) => a - b);
    if (!timestamps.length) return null;
    const frame = this.frames.get(timestamps[0]);
    this.frames.delete(timestamps[0]);
    this.stats.framesDropped++;
    return frame;
  }
  missingSequenceNumbers(nowMs) {
    const missing = [];
    const frames = [...this.frames.values()].sort((a, b) => a.timestamp - b.timestamp);
    for (const frame of frames) {
      for (const seq of frame.missingSeqs()) {
        const lastNack = this.lastNackAtBySeq.get(seq);
        if (lastNack === undefined || nowMs - lastNack >= this.nackIntervalMs) {
          missing.push(seq);
          this.lastNackAtBySeq.set(seq, nowMs);
        }
      }
    }
    if (this.highestExtendedSeq !== null && frames.length) {
      const firstFrame = frames[0];
      for (let seq = firstFrame.minSeq - 1; seq >= firstFrame.minSeq - 32; seq--) {
        if (!this.seenSeqs.has(seq) && this.lastReleasedTimestamp !== null) {
          const wireSeq = seq & 0xffff;
          const lastNack = this.lastNackAtBySeq.get(wireSeq);
          if (lastNack === undefined || nowMs - lastNack >= this.nackIntervalMs) {
            missing.push(wireSeq);
            this.lastNackAtBySeq.set(wireSeq, nowMs);
          }
        }
      }
    }
    const unique = [...new Set(missing)];
    this.stats.nacksGenerated += unique.length;
    return unique;
  }
  releaseDue(nowMs, options = {}) {
    const force = options.force || false;
    const released = [];
    const timestamps = [...this.frames.keys()].sort((a, b) => a - b);
    for (const timestamp of timestamps) {
      const frame = this.frames.get(timestamp);
      if (!frame) continue;
      const playoutAtMs = frame.firstArrivalMs + this.targetDelayMs;
      const deadlineMs = frame.firstArrivalMs + this.maxDelayMs;
      const isNext = this.lastReleasedTimestamp === null || timestamp > this.lastReleasedTimestamp;
      if (!isNext) {
        this.frames.delete(timestamp);
        continue;
      }
      if (frame.complete && (force || nowMs >= playoutAtMs || this.frames.size > 3)) {
        const data = frame.assemble();
        const meta = frame.meta || parseFramePayload(data);
        if (this.waitingForKeyframe && meta && !meta.keyframe && this.kind === 'video') {
          this.frames.delete(timestamp);
          this.stats.framesDropped++;
          continue;
        }
        this.waitingForKeyframe = false;
        this.frames.delete(timestamp);
        this.lastReleasedTimestamp = timestamp;
        this.lastReleasedFrameId = meta ? meta.frameId : null;
        const delay = Math.max(0, nowMs - frame.firstArrivalMs);
        this.stats.framesDecoded++;
        this.stats.bytesDecoded += data.length;
        this.stats.totalPlayoutDelayMs += delay;
        this.stats.maxPlayoutDelayMs = Math.max(this.stats.maxPlayoutDelayMs, delay);
        released.push({
          timestamp,
          data,
          meta,
          keyframe: meta ? meta.keyframe : false,
          frameId: meta ? meta.frameId : null,
          layerId: frame.layerId,
          rid: frame.rid,
          packetCount: frame.packets.size,
          playoutDelayMs: delay,
          concealed: false,
        });
        continue;
      }
      if (!frame.complete && (force || nowMs >= deadlineMs)) {
        this.frames.delete(timestamp);
        this.lastReleasedTimestamp = timestamp;
        if (this.kind === 'audio') {
          this.stats.framesConcealed++;
          released.push({
            timestamp,
            data: Buffer.alloc(0),
            meta: frame.meta,
            keyframe: false,
            frameId: frame.meta ? frame.meta.frameId : null,
            layerId: frame.layerId,
            rid: frame.rid,
            packetCount: frame.packets.size,
            playoutDelayMs: nowMs - frame.firstArrivalMs,
            concealed: true,
          });
        } else {
          this.stats.framesDropped++;
          if (!this.waitingForKeyframe) {
            this.waitingForKeyframe = true;
            this.stats.keyframeRequests++;
          }
          released.push({
            timestamp,
            data: null,
            meta: frame.meta,
            keyframe: false,
            frameId: frame.meta ? frame.meta.frameId : null,
            layerId: frame.layerId,
            rid: frame.rid,
            packetCount: frame.packets.size,
            playoutDelayMs: nowMs - frame.firstArrivalMs,
            concealed: false,
            dropped: true,
            needsKeyframe: true,
          });
        }
        continue;
      }
      break;
    }
    return released;
  }
  flush(nowMs) {
    return this.releaseDue(nowMs, { force: true });
  }
  reset() {
    this.frames.clear();
    this.seenSeqs.clear();
    this.highestExtendedSeq = null;
    this.nextPlayoutTimestamp = null;
    this.lastReleasedTimestamp = null;
    this.waitingForKeyframe = false;
    this.lastNackAtBySeq.clear();
  }
  snapshot() {
    return {
      ...this.stats,
      targetDelayMs: this.targetDelayMs,
      jitterMs: this.jitterEwma.get(),
      bufferedFrames: this.frames.size,
      bufferedPackets: this.totalPackets(),
      bufferedDurationMs: this.bufferedDurationMs(),
      waitingForKeyframe: this.waitingForKeyframe,
      averagePlayoutDelayMs: this.stats.framesDecoded ? this.stats.totalPlayoutDelayMs / this.stats.framesDecoded : 0,
    };
  }
}

export class AudioJitterBuffer extends JitterBuffer {
  constructor(options = {}) {
    super({ ...options, kind: 'audio', clockRate: options.clockRate || 48000, minDelayMs: options.minDelayMs ?? 10, maxDelayMs: options.maxDelayMs ?? 200 });
  }
  plcFrameSamples(sampleRate = 48000, frameMs = 20) {
    return Math.round((sampleRate * frameMs) / 1000);
  }
}

export function estimateRequiredDelay(jitterMs, rttMs, lossRate) {
  const base = 20 + jitterMs * 3 + Math.min(100, rttMs * 0.5);
  const lossCompensation = lossRate > 0.02 ? 60 : lossRate > 0.005 ? 30 : 0;
  return clamp(base + lossCompensation, 20, 500);
}

export function seqGapSize(previousSeq, nextSeq) {
  const diff = seqDiff(nextSeq, previousSeq);
  return diff > 1 ? diff - 1 : 0;
}
