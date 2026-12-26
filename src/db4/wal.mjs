import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { ByteReader, ByteWriter, crc32 } from './bitstream.mjs';
import { normalizePoint } from './model.mjs';
export const WAL_MAGIC = 'PWWL';
const FIELD_FLOAT = 1;
const FIELD_STRING = 2;
const FIELD_BOOL = 3;
export function encodePointBinary(point) {
  const writer = new ByteWriter();
  writer.svarint(point.ts);
  writer.string(point.metric);
  const tagEntries = Object.entries(point.tags).sort();
  writer.uvarint(tagEntries.length);
  for (const [key, value] of tagEntries) {
    writer.string(key);
    writer.string(value);
  }
  const fieldEntries = Object.entries(point.fields);
  writer.uvarint(fieldEntries.length);
  for (const [key, value] of fieldEntries) {
    writer.string(key);
    if (typeof value === 'number') {
      writer.u8(FIELD_FLOAT);
      writer.f64(value);
    } else if (typeof value === 'boolean') {
      writer.u8(FIELD_BOOL);
      writer.bool(value);
    } else {
      writer.u8(FIELD_STRING);
      writer.string(String(value));
    }
  }
  return writer.toBuffer();
}
export function decodePointBinary(buffer, offset = 0) {
  const reader = new ByteReader(buffer, offset);
  const ts = Number(reader.svarint());
  const metric = reader.string();
  const tagCount = Number(reader.uvarint());
  const tags = {};
  for (let i = 0; i < tagCount; i += 1) {
    const key = reader.string();
    tags[key] = reader.string();
  }
  const fieldCount = Number(reader.uvarint());
  const fields = {};
  for (let i = 0; i < fieldCount; i += 1) {
    const key = reader.string();
    const type = reader.u8();
    if (type === FIELD_FLOAT) {
      fields[key] = reader.f64();
    } else if (type === FIELD_BOOL) {
      fields[key] = reader.bool();
    } else if (type === FIELD_STRING) {
      fields[key] = reader.string();
    } else {
      throw new RangeError(`unknown field type ${type}`);
    }
  }
  return {
    point: { metric, tags, fields, ts },
    bytesRead: reader.offset - offset,
    nextOffset: reader.offset,
  };
}
export function encodeWalEntry(point, sequence) {
  const payloadWriter = new ByteWriter();
  payloadWriter.uvarint(sequence);
  payloadWriter.raw(encodePointBinary(point));
  const payload = payloadWriter.toBuffer();
  const writer = new ByteWriter();
  writer.u32(payload.length);
  writer.u32(crc32(payload));
  writer.raw(payload);
  return writer.toBuffer();
}
export function decodeWalBuffer(buffer) {
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const entries = [];
  let offset = 0;
  let corruptTailBytes = 0;
  let truncated = false;
  while (offset < b.length) {
    if (b.length - offset < 8) {
      truncated = true;
      corruptTailBytes = b.length - offset;
      break;
    }
    const length = b.readUInt32BE(offset);
    const expectedCrc = b.readUInt32BE(offset + 4);
    if (length > b.length - offset - 8) {
      truncated = true;
      corruptTailBytes = b.length - offset;
      break;
    }
    const payload = b.subarray(offset + 8, offset + 8 + length);
    if (crc32(payload) !== expectedCrc) {
      corruptTailBytes = b.length - offset;
      break;
    }
    try {
      const reader = new ByteReader(payload);
      const sequence = Number(reader.uvarint());
      const decoded = decodePointBinary(payload, reader.offset);
      entries.push({ sequence, point: decoded.point });
    } catch {
      corruptTailBytes = b.length - offset;
      break;
    }
    offset += 8 + length;
  }
  return {
    entries,
    bytesConsumed: offset,
    corruptTailBytes,
    truncated,
    ok: corruptTailBytes === 0,
  };
}
export class WriteAheadLog {
  constructor(options = {}) {
    this.path = options.path ?? null;
    this.sequence = options.startSequence ?? 0;
    this.entries = [];
    this.bytes = 0;
    this.appended = 0;
    this.syncWrites = options.syncWrites ?? true;
    if (this.path && options.truncate && existsSync(this.path)) {
      writeFileSync(this.path, Buffer.alloc(0));
    }
  }
  append(rawPoint) {
    const point = normalizePoint(rawPoint);
    this.sequence += 1;
    const entry = encodeWalEntry(point, this.sequence);
    this.entries.push(entry);
    this.bytes += entry.length;
    this.appended += 1;
    if (this.path) {
      appendFileSync(this.path, entry);
    }
    return { sequence: this.sequence, bytes: entry.length, point };
  }
  appendBatch(points) {
    const results = [];
    for (const point of points) {
      results.push(this.append(point));
    }
    return results;
  }
  toBuffer() {
    if (this.path && existsSync(this.path)) {
      return readFileSync(this.path);
    }
    return Buffer.concat(this.entries, this.bytes);
  }
  replay(handler) {
    const decoded = decodeWalBuffer(this.toBuffer());
    let applied = 0;
    let lastSequence = 0;
    for (const entry of decoded.entries) {
      handler(entry.point, entry.sequence);
      applied += 1;
      lastSequence = entry.sequence;
    }
    return {
      applied,
      lastSequence,
      corruptTailBytes: decoded.corruptTailBytes,
      truncated: decoded.truncated,
      ok: decoded.ok,
    };
  }
  truncateBefore(sequence) {
    const kept = [];
    let keptBytes = 0;
    let removed = 0;
    for (const entryBuffer of this.entries) {
      const decoded = decodeWalBuffer(entryBuffer);
      const entry = decoded.entries[0];
      if (entry && entry.sequence < sequence) {
        removed += 1;
        continue;
      }
      kept.push(entryBuffer);
      keptBytes += entryBuffer.length;
    }
    this.entries = kept;
    this.bytes = keptBytes;
    if (this.path) {
      writeFileSync(this.path, Buffer.concat(kept, keptBytes));
    }
    return { removed, kept: kept.length, bytes: keptBytes };
  }
  checkpoint() {
    const info = {
      sequence: this.sequence,
      appended: this.appended,
      bytes: this.bytes,
      path: this.path,
    };
    this.entries = [];
    this.bytes = 0;
    if (this.path) {
      writeFileSync(this.path, Buffer.alloc(0));
    }
    return info;
  }
  stats() {
    return {
      sequence: this.sequence,
      appended: this.appended,
      bufferedEntries: this.entries.length,
      bytes: this.bytes,
      path: this.path,
    };
  }
  static recover(buffer, handler) {
    const decoded = decodeWalBuffer(buffer);
    let applied = 0;
    for (const entry of decoded.entries) {
      handler(entry.point, entry.sequence);
      applied += 1;
    }
    return {
      applied,
      entries: decoded.entries,
      corruptTailBytes: decoded.corruptTailBytes,
      truncated: decoded.truncated,
      ok: decoded.ok,
      lastSequence: decoded.entries.length
        ? decoded.entries[decoded.entries.length - 1].sequence
        : 0,
    };
  }
  static fromFile(path, handler) {
    if (!existsSync(path)) {
      return { applied: 0, ok: true, corruptTailBytes: 0, truncated: false };
    }
    return WriteAheadLog.recover(readFileSync(path), handler);
  }
}
