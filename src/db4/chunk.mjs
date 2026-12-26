import { ByteReader, ByteWriter, crc32 } from './bitstream.mjs';
import {
  chooseFloatEncoding,
  decodeDeltaOfDelta,
  decodeFloatEncoding,
  encodeDeltaOfDelta,
} from './gorilla.mjs';
import { bucketStart, insertSorted, lowerBound } from './model.mjs';
export const CHUNK_MAGIC = 'PWCK';
export class Chunk {
  constructor(seriesKeyValue, field, windowStart, windowMs) {
    this.seriesKey = seriesKeyValue;
    this.field = field;
    this.windowStart = windowStart;
    this.windowMs = windowMs;
    this.windowEnd = windowStart + windowMs;
    this.points = [];
    this.sealed = false;
    this.encoded = null;
    this.createdAt = Date.now();
    this.sealedAt = null;
  }
  get count() {
    return this.points.length;
  }
  get minTs() {
    return this.points.length ? this.points[0].ts : null;
  }
  get maxTs() {
    return this.points.length ? this.points[this.points.length - 1].ts : null;
  }
  contains(ts) {
    return ts >= this.windowStart && ts < this.windowEnd;
  }
  append(ts, value) {
    if (!this.contains(ts)) {
      throw new RangeError(`point ${ts} outside chunk window`);
    }
    const result = insertSorted(this.points, { ts, value });
    if (this.sealed) {
      this.sealed = false;
      this.encoded = null;
      this.sealedAt = null;
    }
    return result;
  }
  removeBefore(ts) {
    const index = lowerBound(this.points, ts);
    const removed = this.points.splice(0, index).length;
    if (removed > 0) {
      this.encoded = null;
      this.sealed = false;
    }
    return removed;
  }
  removeRange(from, to) {
    const before = this.points.length;
    this.points = this.points.filter((point) => point.ts < from || point.ts >= to);
    const removed = before - this.points.length;
    if (removed > 0) {
      this.encoded = null;
      this.sealed = false;
    }
    return removed;
  }
  slice(from, to) {
    return this.points.filter((point) => {
      if (from !== null && from !== undefined && point.ts < from) {
        return false;
      }
      if (to !== null && to !== undefined && point.ts >= to) {
        return false;
      }
      return true;
    });
  }
  seal() {
    this.encoded = encodeChunkPoints(this.points);
    this.sealed = true;
    this.sealedAt = Date.now();
    return this.encoded;
  }
  encodedBytes() {
    if (!this.encoded) {
      this.seal();
    }
    return this.encoded.length;
  }
  rawBytes() {
    return this.points.length * 16;
  }
  stats() {
    const encoded = this.encodedBytes();
    const raw = this.rawBytes();
    return {
      seriesKey: this.seriesKey,
      field: this.field,
      windowStart: this.windowStart,
      windowEnd: this.windowEnd,
      count: this.count,
      minTs: this.minTs,
      maxTs: this.maxTs,
      sealed: this.sealed,
      rawBytes: raw,
      encodedBytes: encoded,
      ratio: encoded === 0 ? 0 : raw / encoded,
      bytesPerPoint: this.count === 0 ? 0 : encoded / this.count,
    };
  }
  static decode(buffer, seriesKeyValue, field, windowStart, windowMs) {
    const chunk = new Chunk(seriesKeyValue, field, windowStart, windowMs);
    chunk.points = decodeChunkPoints(buffer);
    chunk.encoded = Buffer.from(buffer);
    chunk.sealed = true;
    return chunk;
  }
}
export function encodeChunkPoints(points) {
  const sorted = [...points].sort((a, b) => a.ts - b.ts);
  const timestamps = sorted.map((point) => point.ts);
  const values = sorted.map((point) => point.value);
  const timeEncoded = encodeDeltaOfDelta(timestamps);
  const floatEncoded = chooseFloatEncoding(values);
  const writer = new ByteWriter();
  writer.raw(Buffer.from(CHUNK_MAGIC, 'ascii'));
  writer.u8(1);
  writer.uvarint(sorted.length);
  writer.svarint(timeEncoded.first);
  writer.svarint(timeEncoded.firstDelta);
  writer.uvarint(timeEncoded.bitLength);
  writer.bytes(timeEncoded.buffer);
  writer.string(floatEncoded.mode);
  writer.uvarint(floatEncoded.bitLength);
  writer.bytes(floatEncoded.buffer);
  const body = writer.toBuffer();
  const trailer = new ByteWriter();
  trailer.u32(crc32(body));
  return Buffer.concat([body, trailer.toBuffer()]);
}
export function decodeChunkPoints(buffer) {
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (b.length < 4) {
    throw new RangeError('chunk too small');
  }
  const body = b.subarray(0, b.length - 4);
  const expectedCrc = b.readUInt32BE(b.length - 4);
  if (crc32(body) !== expectedCrc) {
    throw new RangeError('chunk crc mismatch');
  }
  const reader = new ByteReader(body);
  const magic = reader.raw(4).toString('ascii');
  if (magic !== CHUNK_MAGIC) {
    throw new RangeError(`bad chunk magic ${magic}`);
  }
  const version = reader.u8();
  if (version !== 1) {
    throw new RangeError(`unsupported chunk version ${version}`);
  }
  const count = Number(reader.uvarint());
  const first = Number(reader.svarint());
  const firstDelta = Number(reader.svarint());
  const timeBitLength = Number(reader.uvarint());
  const timeBuffer = reader.bytes();
  const mode = reader.string();
  const floatBitLength = Number(reader.uvarint());
  const floatBuffer = reader.bytes();
  const timestamps = decodeDeltaOfDelta({
    buffer: timeBuffer,
    bitLength: timeBitLength,
    count,
    first,
    firstDelta,
  });
  const values = decodeFloatEncoding({
    mode,
    buffer: floatBuffer,
    bitLength: floatBitLength,
    count,
  });
  const points = [];
  for (let i = 0; i < count; i += 1) {
    points.push({ ts: timestamps[i], value: values[i] });
  }
  return points;
}
export class Shard {
  constructor(windowStart, windowMs) {
    this.windowStart = windowStart;
    this.windowMs = windowMs;
    this.windowEnd = windowStart + windowMs;
    this.chunks = new Map();
  }
  chunkId(seriesKeyValue, field) {
    return `${seriesKeyValue}\x1f${field}`;
  }
  getOrCreate(seriesKeyValue, field) {
    const id = this.chunkId(seriesKeyValue, field);
    let chunk = this.chunks.get(id);
    if (!chunk) {
      chunk = new Chunk(seriesKeyValue, field, this.windowStart, this.windowMs);
      this.chunks.set(id, chunk);
    }
    return chunk;
  }
  get(seriesKeyValue, field) {
    return this.chunks.get(this.chunkId(seriesKeyValue, field)) ?? null;
  }
  pointCount() {
    let total = 0;
    for (const chunk of this.chunks.values()) {
      total += chunk.count;
    }
    return total;
  }
  sealAll() {
    let bytes = 0;
    for (const chunk of this.chunks.values()) {
      bytes += chunk.seal().length;
    }
    return bytes;
  }
  pruneEmpty() {
    let removed = 0;
    for (const [id, chunk] of [...this.chunks.entries()]) {
      if (chunk.count === 0) {
        this.chunks.delete(id);
        removed += 1;
      }
    }
    return removed;
  }
  stats() {
    let points = 0;
    let rawBytes = 0;
    let encodedBytes = 0;
    for (const chunk of this.chunks.values()) {
      points += chunk.count;
      rawBytes += chunk.rawBytes();
      encodedBytes += chunk.encodedBytes();
    }
    return {
      windowStart: this.windowStart,
      windowEnd: this.windowEnd,
      chunks: this.chunks.size,
      points,
      rawBytes,
      encodedBytes,
      ratio: encodedBytes === 0 ? 0 : rawBytes / encodedBytes,
    };
  }
}
export class ChunkStore {
  constructor(windowMs = 3_600_000) {
    if (!windowMs || windowMs <= 0) {
      throw new RangeError('chunk window must be positive');
    }
    this.windowMs = windowMs;
    this.shards = new Map();
  }
  windowFor(ts) {
    return bucketStart(ts, this.windowMs);
  }
  shardFor(ts, create = true) {
    const start = this.windowFor(ts);
    let shard = this.shards.get(start);
    if (!shard && create) {
      shard = new Shard(start, this.windowMs);
      this.shards.set(start, shard);
    }
    return shard ?? null;
  }
  append(seriesKeyValue, field, ts, value) {
    const shard = this.shardFor(ts, true);
    const chunk = shard.getOrCreate(seriesKeyValue, field);
    return chunk.append(ts, value);
  }
  points(seriesKeyValue, field, from = null, to = null) {
    const out = [];
    const starts = [...this.shards.keys()].sort((a, b) => a - b);
    for (const start of starts) {
      if (to !== null && start >= to) {
        continue;
      }
      if (from !== null && start + this.windowMs <= from) {
        continue;
      }
      const chunk = this.shards.get(start).get(seriesKeyValue, field);
      if (chunk) {
        out.push(...chunk.slice(from, to));
      }
    }
    out.sort((a, b) => a.ts - b.ts);
    return out;
  }
  fieldsFor(seriesKeyValue) {
    const fields = new Set();
    for (const shard of this.shards.values()) {
      for (const chunk of shard.chunks.values()) {
        if (chunk.seriesKey === seriesKeyValue) {
          fields.add(chunk.field);
        }
      }
    }
    return [...fields].sort();
  }
  dropBefore(ts) {
    let removedPoints = 0;
    let removedShards = 0;
    for (const [start, shard] of [...this.shards.entries()]) {
      if (start + this.windowMs <= ts) {
        removedPoints += shard.pointCount();
        this.shards.delete(start);
        removedShards += 1;
        continue;
      }
      if (start < ts) {
        for (const chunk of shard.chunks.values()) {
          removedPoints += chunk.removeBefore(ts);
        }
        shard.pruneEmpty();
      }
    }
    return { removedPoints, removedShards };
  }
  dropSeries(seriesKeyValue) {
    let removed = 0;
    for (const shard of this.shards.values()) {
      for (const [id, chunk] of [...shard.chunks.entries()]) {
        if (chunk.seriesKey === seriesKeyValue) {
          removed += chunk.count;
          shard.chunks.delete(id);
        }
      }
    }
    return removed;
  }
  sealOlderThan(ts) {
    let sealed = 0;
    let bytes = 0;
    for (const shard of this.shards.values()) {
      if (shard.windowEnd <= ts) {
        bytes += shard.sealAll();
        sealed += shard.chunks.size;
      }
    }
    return { sealedChunks: sealed, encodedBytes: bytes };
  }
  compact() {
    let sealed = 0;
    let pruned = 0;
    for (const shard of this.shards.values()) {
      pruned += shard.pruneEmpty();
      shard.sealAll();
      sealed += shard.chunks.size;
    }
    for (const [start, shard] of [...this.shards.entries()]) {
      if (shard.chunks.size === 0) {
        this.shards.delete(start);
      }
    }
    return { sealedChunks: sealed, prunedChunks: pruned, shards: this.shards.size };
  }
  allChunks() {
    const out = [];
    const starts = [...this.shards.keys()].sort((a, b) => a - b);
    for (const start of starts) {
      out.push(...this.shards.get(start).chunks.values());
    }
    return out;
  }
  stats() {
    let chunks = 0;
    let points = 0;
    let rawBytes = 0;
    let encodedBytes = 0;
    let sealedChunks = 0;
    for (const chunk of this.allChunks()) {
      chunks += 1;
      points += chunk.count;
      rawBytes += chunk.rawBytes();
      encodedBytes += chunk.encodedBytes();
      if (chunk.sealed) {
        sealedChunks += 1;
      }
    }
    return {
      shards: this.shards.size,
      chunks,
      sealedChunks,
      points,
      rawBytes,
      encodedBytes,
      ratio: encodedBytes === 0 ? 0 : rawBytes / encodedBytes,
      bytesPerPoint: points === 0 ? 0 : encodedBytes / points,
      windowMs: this.windowMs,
    };
  }
}
export function mergeChunks(chunks, windowMs) {
  const points = [];
  for (const chunk of chunks) {
    points.push(...chunk.points);
  }
  points.sort((a, b) => a.ts - b.ts);
  const deduped = [];
  for (const point of points) {
    const last = deduped[deduped.length - 1];
    if (last && last.ts === point.ts) {
      deduped[deduped.length - 1] = point;
    } else {
      deduped.push(point);
    }
  }
  if (deduped.length === 0) {
    return null;
  }
  const start = bucketStart(deduped[0].ts, windowMs);
  const merged = new Chunk(chunks[0].seriesKey, chunks[0].field, start, windowMs);
  merged.points = deduped.filter((point) => merged.contains(point.ts));
  return merged;
}
