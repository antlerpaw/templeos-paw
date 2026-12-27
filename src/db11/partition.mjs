import { OffsetOutOfRangeError, ValidationError } from "./errors.mjs";
import { byteLength, deepClone, normalizeHeaders } from "./util.mjs";
export class Segment {
  constructor(baseOffset) {
    this.baseOffset = baseOffset;
    this.records = [];
    this.sizeBytes = 0;
    this.createdAt = Date.now();
    this.maxTimestamp = 0;
    this.explicitNextOffset = null;
  }
  get nextOffset() {
    if (this.explicitNextOffset !== null) return this.explicitNextOffset;
    return this.baseOffset + this.records.length;
  }
  get lastOffset() {
    return this.records.length === 0 ? this.baseOffset - 1 : this.records[this.records.length - 1].offset;
  }
  append(record) {
    this.records.push(record);
    if (this.explicitNextOffset !== null) this.explicitNextOffset = record.offset + 1;
    this.sizeBytes += record.sizeBytes;
    this.maxTimestamp = Math.max(this.maxTimestamp, record.timestamp);
    return record.offset;
  }
  read(fromOffset, maxRecords) {
    const out = [];
    for (const record of this.records) {
      if (record.offset < fromOffset) continue;
      if (out.length >= maxRecords) break;
      out.push(record);
    }
    return out;
  }
  toJSON() {
    return { baseOffset: this.baseOffset, sizeBytes: this.sizeBytes, createdAt: this.createdAt, maxTimestamp: this.maxTimestamp, records: this.records, explicitNextOffset: this.explicitNextOffset };
  }
  static fromJSON(data) {
    const segment = new Segment(data.baseOffset);
    segment.records = data.records;
    segment.sizeBytes = data.sizeBytes;
    segment.createdAt = data.createdAt;
    segment.maxTimestamp = data.maxTimestamp;
    segment.explicitNextOffset = data.explicitNextOffset ?? null;
    return segment;
  }
}
export class PartitionLog {
  constructor(topic, partition, config = {}) {
    this.topic = topic;
    this.partition = partition;
    this.config = {
      segmentBytes: config.segmentBytes ?? 1048576,
      retentionMs: config.retentionMs ?? 604800000,
      retentionBytes: config.retentionBytes ?? -1,
      cleanupPolicy: config.cleanupPolicy ?? "delete",
      maxMessageBytes: config.maxMessageBytes ?? 1048576,
      deleteRetentionMs: config.deleteRetentionMs ?? 86400000,
      minCleanableRatio: config.minCleanableRatio ?? 0.5,
    };
    this.segments = [new Segment(0)];
    this.logStartOffset = 0;
    this.highWatermark = 0;
    this.leaderEpoch = 0;
    this.totalAppended = 0;
    this.totalBytesAppended = 0;
    this.compactedRecords = 0;
    this.deletedRecords = 0;
  }
  get activeSegment() {
    return this.segments[this.segments.length - 1];
  }
  get logEndOffset() {
    return this.activeSegment.nextOffset;
  }
  get sizeBytes() {
    return this.segments.reduce((sum, segment) => sum + segment.sizeBytes, 0);
  }
  get recordCount() {
    return this.segments.reduce((sum, segment) => sum + segment.records.length, 0);
  }
  append({ key = null, value = null, headers = {}, timestamp, producerId = null, sequence = null, priority = 0, transactionId = null }) {
    const sizeBytes = byteLength(key) + byteLength(value) + byteLength(headers) + 64;
    if (sizeBytes > this.config.maxMessageBytes) {
      throw new ValidationError(`record size ${sizeBytes} exceeds maxMessageBytes ${this.config.maxMessageBytes}`);
    }
    if (this.activeSegment.sizeBytes >= this.config.segmentBytes && this.activeSegment.records.length > 0) this.rollSegment();
    const record = {
      topic: this.topic,
      partition: this.partition,
      offset: this.logEndOffset,
      key: key === null ? null : String(key),
      value: deepClone(value),
      headers: normalizeHeaders(headers),
      timestamp: timestamp ?? Date.now(),
      producerId,
      sequence,
      priority,
      transactionId,
      sizeBytes,
      leaderEpoch: this.leaderEpoch,
    };
    this.activeSegment.append(record);
    this.totalAppended += 1;
    this.totalBytesAppended += sizeBytes;
    return deepClone(record);
  }
  appendBatch(records) {
    return records.map((record) => this.append(record));
  }
  rollSegment() {
    const segment = new Segment(this.logEndOffset);
    this.segments.push(segment);
    return segment;
  }
  read(fromOffset, maxRecords = 100, { maxBytes = Infinity, isolationLevel = "read_uncommitted", abortedTransactions = new Set() } = {}) {
    if (!Number.isInteger(fromOffset) || fromOffset < 0) throw new ValidationError("fromOffset must be a non-negative integer");
    if (fromOffset < this.logStartOffset) throw new OffsetOutOfRangeError(this.topic, this.partition, fromOffset, this.logStartOffset, this.logEndOffset);
    if (fromOffset > this.logEndOffset) throw new OffsetOutOfRangeError(this.topic, this.partition, fromOffset, this.logStartOffset, this.logEndOffset);
    const out = [];
    let bytes = 0;
    for (const segment of this.segments) {
      for (const record of segment.records) {
        if (record.offset < fromOffset) continue;
        if (isolationLevel === "read_committed" && record.transactionId && abortedTransactions.has(record.transactionId)) continue;
        if (out.length >= maxRecords) return out.map((item) => deepClone(item));
        if (bytes + record.sizeBytes > maxBytes && out.length > 0) return out.map((item) => deepClone(item));
        out.push(record);
        bytes += record.sizeBytes;
      }
    }
    return out.map((item) => deepClone(item));
  }
  readOne(offset) {
    const records = this.read(offset, 1);
    return records[0] ?? null;
  }
  allRecords() {
    const out = [];
    for (const segment of this.segments) out.push(...segment.records);
    return out.map((record) => deepClone(record));
  }
  findByKey(key, limit = 100) {
    return this.allRecords().filter((record) => record.key === String(key)).slice(0, limit);
  }
  latestByKey(key) {
    const records = this.findByKey(key, Infinity);
    return records.length === 0 ? null : records[records.length - 1];
  }
  offsetForTimestamp(timestamp) {
    for (const segment of this.segments) {
      for (const record of segment.records) {
        if (record.timestamp >= timestamp) return record.offset;
      }
    }
    return this.logEndOffset;
  }
  truncateTo(offset) {
    if (offset < this.logStartOffset || offset > this.logEndOffset) throw new OffsetOutOfRangeError(this.topic, this.partition, offset, this.logStartOffset, this.logEndOffset);
    let removed = 0;
    for (const segment of this.segments) {
      const before = segment.records.length;
      segment.records = segment.records.filter((record) => record.offset < offset);
      removed += before - segment.records.length;
      segment.sizeBytes = segment.records.reduce((sum, record) => sum + record.sizeBytes, 0);
    }
    this.segments = this.segments.filter((segment, index) => segment.records.length > 0 || index === this.segments.length - 1);
    if (this.segments.length === 0) this.segments = [new Segment(offset)];
    if (this.highWatermark > offset) this.highWatermark = offset;
    return removed;
  }
  advanceHighWatermark(offset) {
    const clamped = Math.min(offset, this.logEndOffset);
    if (clamped > this.highWatermark) this.highWatermark = clamped;
    return this.highWatermark;
  }
  applyRetention(now = Date.now()) {
    let removedRecords = 0;
    let removedSegments = 0;
    if (this.config.retentionMs >= 0) {
      const cutoff = now - this.config.retentionMs;
      while (this.segments.length > 1) {
        const first = this.segments[0];
        if (first.maxTimestamp >= cutoff) break;
        removedRecords += first.records.length;
        this.logStartOffset = first.nextOffset;
        this.segments.shift();
        removedSegments += 1;
      }
      const active = this.activeSegment;
      const beforeActive = active.records.length;
      active.records = active.records.filter((record) => record.timestamp >= cutoff);
      const removedActive = beforeActive - active.records.length;
      if (removedActive > 0 && this.segments.length === 1) {
        removedRecords += removedActive;
        active.sizeBytes = active.records.reduce((sum, record) => sum + record.sizeBytes, 0);
        this.logStartOffset = active.records.length > 0 ? active.records[0].offset : active.nextOffset;
      }
    }
    if (this.config.retentionBytes >= 0) {
      while (this.sizeBytes > this.config.retentionBytes && this.segments.length > 1) {
        const first = this.segments[0];
        removedRecords += first.records.length;
        this.logStartOffset = first.nextOffset;
        this.segments.shift();
        removedSegments += 1;
      }
      while (this.sizeBytes > this.config.retentionBytes && this.activeSegment.records.length > 0) {
        const removed = this.activeSegment.records.shift();
        this.activeSegment.sizeBytes -= removed.sizeBytes;
        this.logStartOffset = removed.offset + 1;
        removedRecords += 1;
      }
    }
    this.deletedRecords += removedRecords;
    return { removedRecords, removedSegments, logStartOffset: this.logStartOffset, sizeBytes: this.sizeBytes };
  }
  compact(now = Date.now()) {
    if (!this.config.cleanupPolicy.includes("compact")) return { removedRecords: 0, keptRecords: this.recordCount, skipped: true };
    const latestOffsetByKey = new Map();
    const all = [];
    for (const segment of this.segments) all.push(...segment.records);
    for (const record of all) {
      if (record.key !== null) latestOffsetByKey.set(record.key, record.offset);
    }
    const kept = [];
    let removed = 0;
    for (const record of all) {
      if (record.key === null) {
        kept.push(record);
        continue;
      }
      const isLatest = latestOffsetByKey.get(record.key) === record.offset;
      if (!isLatest) {
        removed += 1;
        continue;
      }
      if (record.value === null && now - record.timestamp > this.config.deleteRetentionMs) {
        removed += 1;
        continue;
      }
      kept.push(record);
    }
    const nextOffset = this.logEndOffset;
    const segment = new Segment(kept.length > 0 ? kept[0].offset : nextOffset);
    segment.records = kept;
    segment.sizeBytes = kept.reduce((sum, record) => sum + record.sizeBytes, 0);
    segment.maxTimestamp = kept.reduce((max, record) => Math.max(max, record.timestamp), 0);
    if (kept.length === 0) segment.baseOffset = nextOffset;
    segment.explicitNextOffset = nextOffset;
    this.segments = [segment];
    this.logStartOffset = kept.length > 0 ? kept[0].offset : nextOffset;
    this.compactedRecords += removed;
    return { removedRecords: removed, keptRecords: kept.length, logStartOffset: this.logStartOffset, logEndOffset: nextOffset };
  }
  dirtyRatio() {
    const all = this.allRecords();
    if (all.length === 0) return 0;
    const keys = new Set(all.filter((r) => r.key !== null).map((r) => r.key));
    const keyed = all.filter((r) => r.key !== null).length;
    if (keyed === 0) return 0;
    return (keyed - keys.size) / all.length;
  }
  shouldCompact() {
    return this.config.cleanupPolicy.includes("compact") && this.dirtyRatio() >= this.config.minCleanableRatio;
  }
  describe() {
    return {
      topic: this.topic,
      partition: this.partition,
      logStartOffset: this.logStartOffset,
      logEndOffset: this.logEndOffset,
      highWatermark: this.highWatermark,
      recordCount: this.recordCount,
      sizeBytes: this.sizeBytes,
      segmentCount: this.segments.length,
      leaderEpoch: this.leaderEpoch,
      totalAppended: this.totalAppended,
      totalBytesAppended: this.totalBytesAppended,
      compactedRecords: this.compactedRecords,
      deletedRecords: this.deletedRecords,
      dirtyRatio: this.dirtyRatio(),
      config: { ...this.config },
    };
  }
  snapshot() {
    return {
      topic: this.topic,
      partition: this.partition,
      config: { ...this.config },
      logStartOffset: this.logStartOffset,
      highWatermark: this.highWatermark,
      leaderEpoch: this.leaderEpoch,
      totalAppended: this.totalAppended,
      totalBytesAppended: this.totalBytesAppended,
      compactedRecords: this.compactedRecords,
      deletedRecords: this.deletedRecords,
      logEndOffset: this.logEndOffset,
      segments: this.segments.map((segment) => segment.toJSON()),
    };
  }
  static restore(snapshot) {
    const log = new PartitionLog(snapshot.topic, snapshot.partition, snapshot.config);
    log.logStartOffset = snapshot.logStartOffset;
    log.highWatermark = snapshot.highWatermark;
    log.leaderEpoch = snapshot.leaderEpoch;
    log.totalAppended = snapshot.totalAppended;
    log.totalBytesAppended = snapshot.totalBytesAppended;
    log.compactedRecords = snapshot.compactedRecords;
    log.deletedRecords = snapshot.deletedRecords;
    log.segments = snapshot.segments.map((segment) => Segment.fromJSON(deepClone(segment)));
    const last = log.segments[log.segments.length - 1];
    if (last && last.nextOffset !== snapshot.logEndOffset) {
      last.explicitNextOffset = snapshot.logEndOffset;
    }
    return log;
  }
}
